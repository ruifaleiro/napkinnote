import 'dart:async';
import 'dart:convert';
import 'dart:math';
import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import '../ble/ble_transport_channel.dart';
import '../models/napkin_models.dart';
import '../network/napkin_api_client.dart';

class ProtocolRecordModel {
  const ProtocolRecordModel({
    required this.protocolCode,
    required this.kind,
    required this.detail,
    required this.createdLabel,
  });

  final String protocolCode;
  final String kind; // REPORT | APPEAL
  final String detail;
  final String createdLabel;
}

class CircleSendOutcome {
  const CircleSendOutcome({
    required this.state,
    this.moderationFeedback,
    this.reason,
  });

  /// DELIVERED_TO_DEVICE | HELD | UNCONFIRMED
  final String state;
  final ModerationFeedbackModel? moderationFeedback;
  final String? reason;
}

/// Controlador de estado local da aplicação Napkin Note.
/// Regras estruturais preservadas:
/// - Presença no Círculo SEMPRE inicia desligada (`CirclePresenceState.off`).
/// - Reflexões cristãs SEMPRE iniciam desligadas e são armazenadas apenas localmente (`devotionalEnabledLocally = false`).
/// - Sem envio de dados devocionais, coordenadas exatas, MAC BLE ou RSSI para o servidor.
/// - Modo Romance/Flerte respeita feature flag do servidor (`romanceModeEnabledByServer`).
class NapkinAppController extends ChangeNotifier {
  NapkinAppController({
    NapkinApiClient? apiClient,
    BleTransportChannel? bleChannel,
    FlutterSecureStorage? secureStorage,
  })  : apiClient = apiClient ?? NapkinApiClient(),
        bleChannel = bleChannel ?? NativePlatformBleTransport(),
        _secureStorage = secureStorage ?? const FlutterSecureStorage();

  static const String _defaultApproximateCellId = 'cell-br-piloto-local';

  final NapkinApiClient apiClient;
  final BleTransportChannel bleChannel;
  final FlutterSecureStorage _secureStorage;

  bool onboardingCompleted = false;
  bool preferReadableNoteFont = false; // Alternativa legível em Nunito para Caveat (WCAG 2.2 AA)
  bool devotionalEnabledLocally = false; // Sempre desligada por padrão, salva apenas localmente
  bool romanceModeEnabledByServer = false; // Controlada pelo servidor (piloto inicia em amizade)
  bool notificationSoundFifiEnabled = true; // Som oficial Fi-fí Alegre (ADR-009)
  bool hideNotificationPreview = true; // Sempre oculta prévia na tela bloqueada (§2)

  String nickname = '';
  AvatarChoice selectedAvatar = AvatarChoice.nappi;
  String? detailPhotoAltText;

  CirclePresenceState presenceState = CirclePresenceState.off;
  int remainingSessionMinutes = 0;
  int selectedTabIndex = 0; // 0=Círculo, 1=Recados, 2=Laços, 3=Perfil
  String? bondsHeaderBanner;

  // Estado ao vivo da sessão do Círculo (API + BLE em primeiro plano)
  String? activeCircleSessionId;
  String? activeRotatingBleToken;
  String? circleStatusBanner;
  bool circleBusy = false;
  int observedBleTokenCount = 0;
  String _deviceAccountId = _generateRandomAccountId();

  // Painel de Novos Laços e Convites
  final List<PendingBondInviteModel> receivedBondInvites = <PendingBondInviteModel>[];
  final List<PendingBondInviteModel> sentBondInvites = <PendingBondInviteModel>[];
  String? myGeneratedInviteCode;
  bool bondsRefreshing = false;

  // A Gavetinha de Recadinhos (ADR-011 — persistida localmente cifrada no aparelho)
  final List<SavedDrawerNoteModel> drawerNotes = <SavedDrawerNoteModel>[];

  // Animação pitoresca de chegada de recadinho (ADR-012)
  String? pendingArrivalSenderNickname;

  Timer? _circlePollTimer;
  StreamSubscription<List<String>>? _scanSub;
  StreamSubscription<Uint8List>? _incomingSub;
  final Set<String> _observedBleTokens = <String>{};

  final List<NearbyPeerModel> nearbyPeers = <NearbyPeerModel>[];
  final List<CircleNoteModel> circleNotes = <CircleNoteModel>[];
  final List<BondModel> bonds = <BondModel>[];
  final Map<String, List<BondMessageModel>> bondMessages = <String, List<BondMessageModel>>{};
  final Set<String> locallyBlockedRefs = <String>{}; // Bloqueio local imediato mesmo offline (§4)
  final List<ProtocolRecordModel> confirmedProtocols = <ProtocolRecordModel>[];

  String? lastApiRegion;
  bool lastApiReachable = false;

  static String _generateRandomAccountId() {
    final rng = Random.secure();
    final hex = List<String>.generate(12, (_) => rng.nextInt(16).toRadixString(16)).join();
    return 'dev-phone-$hex';
  }

  static String _generateEphemeralPublicKeyStubBase64() {
    final rng = Random.secure();
    final bytes = Uint8List.fromList(List<int>.generate(44, (_) => rng.nextInt(256)));
    return base64Encode(bytes);
  }

  Future<void> loadLocalPreferences() async {
    try {
      final readable = await _secureStorage.read(key: 'pref_readable_font');
      final devotional = await _secureStorage.read(key: 'pref_local_devotional');
      final fifi = await _secureStorage.read(key: 'pref_fifi_sound');
      final savedApiUrl = await _secureStorage.read(key: 'pref_dev_api_url');
      final savedAccountId = await _secureStorage.read(key: 'pref_dev_account_id');
      if (readable != null) preferReadableNoteFont = readable == 'true';
      if (devotional != null) devotionalEnabledLocally = devotional == 'true';
      if (fifi != null) notificationSoundFifiEnabled = fifi != 'false';
      if (savedApiUrl != null && savedApiUrl.trim().isNotEmpty) {
        apiClient.baseUrl = savedApiUrl.trim();
      }
      if (savedAccountId != null && savedAccountId.trim().isNotEmpty) {
        _deviceAccountId = savedAccountId.trim();
      } else {
        await _secureStorage.write(key: 'pref_dev_account_id', value: _deviceAccountId);
      }
      final savedDrawerJson = await _secureStorage.read(key: 'napkin_keepsake_drawer_v1');
      if (savedDrawerJson != null && savedDrawerJson.isNotEmpty) {
        final decoded = jsonDecode(savedDrawerJson);
        if (decoded is List) {
          drawerNotes
            ..clear()
            ..addAll(
              decoded
                  .whereType<Map<String, dynamic>>()
                  .map(SavedDrawerNoteModel.fromJson)
                  .whereType<SavedDrawerNoteModel>(),
            );
        }
      }
      notifyListeners();
    } catch (_) {
      // Em testes sem canal nativo de secure storage, mantém padrões seguros (tudo desligado).
    }
  }

  Future<void> saveApiBaseUrl(String url) async {
    final trimmed = url.trim();
    if (trimmed.isEmpty) return;
    apiClient.baseUrl = trimmed;
    try {
      await _secureStorage.write(key: 'pref_dev_api_url', value: trimmed);
    } catch (_) {}
    notifyListeners();
  }

  Future<void> _persistPref(String key, bool value) async {
    try {
      await _secureStorage.write(key: key, value: value.toString());
    } catch (_) {
      // Ignora indisponibilidade de canal em testes unitários.
    }
  }

  void completeOnboarding({
    required String userNickname,
    required AvatarChoice avatar,
    String? detailAlt,
  }) {
    nickname = userNickname.trim();
    selectedAvatar = avatar;
    detailPhotoAltText = detailAlt?.trim().isEmpty == true ? null : detailAlt?.trim();
    onboardingCompleted = true;
    // Presença permanece explicitamente desligada até aceite contextual no Círculo
    presenceState = CirclePresenceState.off;
    notifyListeners();
  }

  void setReadableNoteFont(bool value) {
    preferReadableNoteFont = value;
    _persistPref('pref_readable_font', value);
    notifyListeners();
  }

  /// Preferência devocional mantida estritamente no aparelho, nunca sincronizada ao perfil.
  void setLocalDevotionalEnabled(bool value) {
    devotionalEnabledLocally = value;
    _persistPref('pref_local_devotional', value);
    notifyListeners();
  }

  void setNotificationSoundFifi(bool value) {
    notificationSoundFifiEnabled = value;
    _persistPref('pref_fifi_sound', value);
    notifyListeners();
  }

  bool isNoteInDrawer(String messageId) {
    return drawerNotes.any((n) => n.messageId == messageId);
  }

  Future<void> _persistDrawerNotes() async {
    try {
      final encoded = jsonEncode(drawerNotes.map((n) => n.toJson()).toList(growable: false));
      await _secureStorage.write(key: 'napkin_keepsake_drawer_v1', value: encoded);
    } catch (_) {}
  }

  Future<void> toggleSaveBondNoteInDrawer({
    required BondModel bond,
    required BondMessageModel message,
  }) async {
    if (isNoteInDrawer(message.messageId)) {
      drawerNotes.removeWhere((n) => n.messageId == message.messageId);
    } else {
      final now = DateTime.now();
      final day = now.day.toString().padLeft(2, '0');
      final mon = now.month.toString().padLeft(2, '0');
      drawerNotes.insert(
        0,
        SavedDrawerNoteModel(
          messageId: message.messageId,
          bondId: bond.bondId,
          peerNickname: message.fromSelf ? 'Para ${bond.peerNickname}' : bond.peerNickname,
          peerAvatar: message.fromSelf ? selectedAvatar : bond.peerAvatar,
          bondType: bond.bondType,
          category: message.category,
          body: message.body,
          savedAtLabel: 'Guardado em $day/$mon',
        ),
      );
    }
    notifyListeners();
    await _persistDrawerNotes();
  }

  Future<void> removeNoteFromDrawer(String messageId) async {
    drawerNotes.removeWhere((n) => n.messageId == messageId);
    notifyListeners();
    await _persistDrawerNotes();
  }

  void triggerArrivalAnimationPreview(String senderNickname) {
    pendingArrivalSenderNickname = senderNickname;
    notifyListeners();
  }

  void dismissArrivalAnimation() {
    pendingArrivalSenderNickname = null;
    notifyListeners();
  }

  Future<void> previewFifiSound() async {
    await bleChannel.playFifiSound();
  }

  /// Ao voltar ao primeiro plano (ex.: após desbloquear tela ou fechar diálogo de permissão),
  /// religa o anúncio BLE e envia heartbeat imediato se o Círculo estiver ativo.
  Future<void> resumeCircleForegroundBle() async {
    if (presenceState != CirclePresenceState.active) return;
    final token = activeRotatingBleToken;
    if (token != null) {
      try {
        await bleChannel.startForegroundAdvertising(token);
      } catch (_) {}
    }
    await refreshNearbyPeersNow();
  }

  void switchToTab(int idx, {String? bondsBanner}) {
    selectedTabIndex = idx;
    if (bondsBanner != null) {
      bondsHeaderBanner = bondsBanner;
    }
    notifyListeners();
    if (idx == 2) {
      refreshBondsAndInvites();
    }
  }

  void clearBondsBanner() {
    bondsHeaderBanner = null;
    notifyListeners();
  }

  Future<void> _ensureDevAccountBootstrapped() async {
    if (apiClient.bearerToken == null || apiClient.bearerToken!.isEmpty) {
      await apiClient.bootstrapDevAccount(
        accountId: _deviceAccountId,
        nickname: nickname.isEmpty ? 'Participante' : nickname,
        avatar: selectedAvatar,
      );
    }
  }

  Future<void> refreshBondsAndInvites() async {
    if (bondsRefreshing) return;
    bondsRefreshing = true;
    notifyListeners();
    try {
      await _ensureDevAccountBootstrapped();
      final fetchedBonds = await apiClient.fetchBonds();
      final fetchedInvites = await apiClient.fetchPendingInvites();
      if (fetchedBonds.isNotEmpty || lastApiReachable) {
        bonds
          ..clear()
          ..addAll(fetchedBonds);
      }
      if (fetchedInvites.ok) {
        receivedBondInvites
          ..clear()
          ..addAll(fetchedInvites.received);
        sentBondInvites
          ..clear()
          ..addAll(fetchedInvites.sent);
      }
    } finally {
      bondsRefreshing = false;
      notifyListeners();
    }
  }

  Future<void> loadBondMessages(String bondId) async {
    await _ensureDevAccountBootstrapped();
    final fetched = await apiClient.fetchBondMessages(
      bondId: bondId,
      selfAccountId: _deviceAccountId,
    );
    if (fetched.isNotEmpty) {
      bondMessages[bondId] = fetched;
      notifyListeners();
    }
  }

  Future<String?> generateMyInviteCode() async {
    await _ensureDevAccountBootstrapped();
    final code = await apiClient.generateInviteCode();
    if (code != null) {
      myGeneratedInviteCode = code;
      notifyListeners();
    }
    return code;
  }

  Future<({bool ok, String message})> redeemPeerInviteCode(String code) async {
    await _ensureDevAccountBootstrapped();
    final res = await apiClient.redeemInviteCode(code);
    if (res.ok) {
      await refreshBondsAndInvites();
    }
    return res;
  }

  Future<({bool ok, String message})> inviteCirclePeerToBond(String peerSessionId) async {
    await _ensureDevAccountBootstrapped();
    final circleSessionId = activeCircleSessionId;
    if (circleSessionId == null) {
      return (ok: false, message: 'Entre no Círculo primeiro para enviar convite presencial.');
    }
    final res = await apiClient.createCircleBondInvite(
      inviteeSessionId: peerSessionId,
      circleSessionId: circleSessionId,
    );
    if (res.ok) {
      await refreshBondsAndInvites();
    }
    return res;
  }

  Future<bool> respondToPendingInvite(String inviteId, {required bool accept}) async {
    await _ensureDevAccountBootstrapped();
    final ok = await apiClient.respondToBondInvite(inviteId: inviteId, accept: accept);
    if (ok) {
      await refreshBondsAndInvites();
    }
    return ok;
  }

  Future<ApiHealthResult> checkApiHealth() async {
    final result = await apiClient.checkHealth();
    lastApiReachable = result.reachable;
    if (result.reachable) {
      lastApiRegion = result.region;
      romanceModeEnabledByServer = result.datingModeEnabled;
    }
    notifyListeners();
    return result;
  }

  /// Fluxo real de entrada consentida no Círculo:
  /// 1) Solicita permissões nativas em contexto (Localização aproximada + Bluetooth)
  /// 2) Inicia sessão na API e recebe token BLE opaco rotativo
  /// 3) Inicia anúncio + varredura BLE em primeiro plano e consulta `/v1/circle/nearby`
  Future<void> enterCircleWithExplicitConsent() async {
    if (circleBusy) return;
    circleBusy = true;
    circleStatusBanner = 'Solicitando permissões e conectando ao Círculo...';
    notifyListeners();

    try {
      final perm = await bleChannel.requestCirclePermissions();
      final granted = perm['granted'] == true;
      final btEnabled = perm['bluetoothEnabled'] == true;
      if (!granted) {
        circleStatusBanner =
            'Permissão de Bluetooth/Localização aproximada necessária para descobrir pessoas por perto.';
      } else if (!btEnabled) {
        circleStatusBanner = 'Ative o Bluetooth do celular para aparecer no Círculo.';
      }

      // Garante conta de teste no servidor de desenvolvimento (se alcançável)
      if (apiClient.bearerToken == null || apiClient.bearerToken!.isEmpty) {
        await apiClient.bootstrapDevAccount(
          accountId: _deviceAccountId,
          nickname: nickname.isEmpty ? 'Participante' : nickname,
          avatar: selectedAvatar,
        );
      }

      final startRes = await apiClient.startCircleSession(
        approximateCellId: _defaultApproximateCellId,
        bleEphemeralPublicKeyBase64: _generateEphemeralPublicKeyStubBase64(),
      );

      presenceState = CirclePresenceState.active;
      remainingSessionMinutes = 30;

      if (startRes.ok && startRes.sessionId != null && startRes.rotatingBleToken != null) {
        activeCircleSessionId = startRes.sessionId;
        activeRotatingBleToken = startRes.rotatingBleToken;
        lastApiReachable = true;
        circleStatusBanner = granted && btEnabled
            ? 'Bluetooth em primeiro plano ativo • buscando aparelhos próximos...'
            : (circleStatusBanner ?? 'Sessão conectada na API • ative Bluetooth e permissões.');

        try {
          await bleChannel.startForegroundAdvertising(startRes.rotatingBleToken!);
        } catch (_) {
          circleStatusBanner =
              'Sessão conectada na API, mas o rádio Bluetooth não pôde anunciar neste aparelho.';
        }

        _startBleSubscriptionsAndPolling();
        await refreshNearbyPeersNow();
      } else {
        lastApiReachable = false;
        circleStatusBanner = startRes.errorMessage ??
            'Não foi possível conectar à API (${apiClient.baseUrl}). Confira o Wi-Fi em Perfil → Diagnóstico.';
      }
    } finally {
      circleBusy = false;
      notifyListeners();
    }
  }

  void _startBleSubscriptionsAndPolling() {
    _stopBleSubscriptionsAndPolling();

    try {
      _scanSub = bleChannel.observeNearbyOpaqueTokens().listen((tokens) {
        _observedBleTokens
          ..clear()
          ..addAll(tokens);
        observedBleTokenCount = _observedBleTokens.length;
        notifyListeners();
        refreshNearbyPeersNow();
      }, onError: (_) {});
    } catch (_) {}

    try {
      _incomingSub = bleChannel.observeIncomingEnvelopes().listen((bytes) {
        _handleIncomingBleEnvelope(bytes);
      }, onError: (_) {});
    } catch (_) {}

    _circlePollTimer = Timer.periodic(const Duration(seconds: 3), (_) {
      refreshNearbyPeersNow();
    });
  }

  void _stopBleSubscriptionsAndPolling() {
    _circlePollTimer?.cancel();
    _circlePollTimer = null;
    _scanSub?.cancel();
    _scanSub = null;
    _incomingSub?.cancel();
    _incomingSub = null;
  }

  Future<void> refreshNearbyPeersNow() async {
    final sessionId = activeCircleSessionId;
    if (sessionId == null || presenceState != CirclePresenceState.active) return;

    final snap = await bleChannel.getObservedTokensSnapshot();
    if (snap.isNotEmpty) {
      _observedBleTokens.addAll(snap);
      observedBleTokenCount = _observedBleTokens.length;
    }

    final rotatedToken = await apiClient.heartbeatCircleSession(
      sessionId: sessionId,
      approximateCellId: _defaultApproximateCellId,
    );
    if (rotatedToken != null && rotatedToken != activeRotatingBleToken) {
      activeRotatingBleToken = rotatedToken;
      try {
        await bleChannel.startForegroundAdvertising(rotatedToken);
      } catch (_) {}
    }

    if (_observedBleTokens.isEmpty) {
      circleStatusBanner = 'Bluetooth ativo • aguardando outro aparelho da Napkin Note por perto...';
      notifyListeners();
      return;
    }

    final discovered = await apiClient.discoverNearbyPeers(
      sessionId: sessionId,
      observedBleTokens: _observedBleTokens.toList(growable: false),
    );
    final filtered = discovered
        .where((p) => !locallyBlockedRefs.contains(p.sessionId) && !locallyBlockedRefs.contains(p.nickname))
        .toList(growable: false);

    nearbyPeers
      ..clear()
      ..addAll(filtered);

    circleStatusBanner = filtered.isEmpty
        ? 'Sinal BLE detectado (${_observedBleTokens.length} token), validando participação no mesmo Círculo...'
        : '${filtered.length} pessoa(s) encontrada(s) por perto via Bluetooth!';
    notifyListeners();
  }

  Future<CircleSendOutcome> sendCircleNoteToPeer({
    required NearbyPeerModel peer,
    required NoteCategory category,
    required String body,
    bool isReply = false,
  }) async {
    final senderSessionId = activeCircleSessionId;
    if (senderSessionId == null) {
      return const CircleSendOutcome(
        state: 'UNCONFIRMED',
        reason: 'Sessão do Círculo não está conectada à API.',
      );
    }

    final messageId = 'note-${DateTime.now().microsecondsSinceEpoch}';
    final auth = await apiClient.authorizeCircleNote(
      messageId: messageId,
      senderSessionId: senderSessionId,
      recipientSessionId: peer.sessionId,
      category: category,
      body: body,
      kind: isReply ? 'REPLY' : 'FIRST_NOTE',
    );

    if (auth.status == 'HELD') {
      return CircleSendOutcome(
        state: 'HELD',
        moderationFeedback: auth.moderationFeedback,
      );
    }
    if (auth.status != 'APPROVED' || auth.authorizationId == null || auth.bodySha256 == null) {
      return CircleSendOutcome(
        state: 'UNCONFIRMED',
        reason: auth.errorMessage ?? 'Não foi possível autorizar o envio agora.',
      );
    }

    final payloadJson = jsonEncode({
      'v': 1,
      'messageId': messageId,
      'authorizationId': auth.authorizationId,
      'bodySha256': auth.bodySha256,
      'senderSessionId': senderSessionId,
      'senderNickname': nickname.isEmpty ? 'Participante' : nickname,
      'senderAvatar': selectedAvatar.name,
      'category': NapkinApiClient.categoryToApi(category),
      'isReply': isReply,
      'body': body.trim(),
    });
    final payloadBytes = Uint8List.fromList(utf8.encode(payloadJson));

    Map<String, dynamic> delivery;
    try {
      delivery = await bleChannel.sendEncryptedEnvelope(
        targetBleTokenHex: peer.observedBleToken.isNotEmpty ? peer.observedBleToken : peer.sessionId,
        encryptedEnvelopeBytes: payloadBytes,
      );
    } catch (_) {
      delivery = const {'state': 'UNCONFIRMED', 'reason': 'BLE_CHANNEL_UNAVAILABLE'};
    }

    if (delivery['state'] == 'DELIVERED_TO_DEVICE') {
      return const CircleSendOutcome(state: 'DELIVERED_TO_DEVICE');
    }

    return CircleSendOutcome(
      state: 'UNCONFIRMED',
      reason:
          'Entrega Bluetooth não confirmada (${delivery['reason'] ?? 'UNCONFIRMED'}). Sem envio automático pela nuvem.',
    );
  }

  Future<void> _handleIncomingBleEnvelope(Uint8List bytes) async {
    try {
      final decoded = jsonDecode(utf8.decode(bytes));
      if (decoded is! Map<String, dynamic>) return;
      final messageId = (decoded['messageId'] as String?) ?? '';
      final senderSessionId = (decoded['senderSessionId'] as String?) ?? '';
      final senderNickname = (decoded['senderNickname'] as String?) ?? 'Participante';
      final body = (decoded['body'] as String?) ?? '';
      if (messageId.isEmpty || body.isEmpty) return;
      if (locallyBlockedRefs.contains(senderSessionId) || locallyBlockedRefs.contains(senderNickname)) {
        return;
      }
      if (circleNotes.any((n) => n.messageId == messageId)) return;

      final avatarName = (decoded['senderAvatar'] as String?) ?? 'nappi';
      final avatar = AvatarChoice.values.firstWhere(
        (a) => a.name == avatarName,
        orElse: () => AvatarChoice.nappi,
      );
      final rawCat = (decoded['category'] as String?) ?? 'FRIENDSHIP';
      final category = switch (rawCat) {
        'FAMILY' => NoteCategory.family,
        'FLIRT' => NoteCategory.flirt,
        'ROMANCE' => NoteCategory.romance,
        _ => NoteCategory.friendship,
      };
      final isReply = decoded['isReply'] == true;

      circleNotes.insert(
        0,
        CircleNoteModel(
          messageId: messageId,
          peerSessionId: senderSessionId,
          peerNickname: senderNickname,
          peerAvatar: avatar,
          category: category,
          body: body,
          isReply: isReply,
          receivedLabel: 'agora (Bluetooth)',
          canInviteBond: isReply,
        ),
      );
      if (notificationSoundFifiEnabled) {
        bleChannel.playFifiSound();
      }
      pendingArrivalSenderNickname = senderNickname;
      notifyListeners();

      final recipientSessionId = activeCircleSessionId;
      final authId = decoded['authorizationId'] as String?;
      final bodySha256 = decoded['bodySha256'] as String?;
      if (recipientSessionId != null && authId != null && bodySha256 != null) {
        await apiClient.confirmDeliveryReceipt(
          authorizationId: authId,
          messageId: messageId,
          recipientSessionId: recipientSessionId,
          bodySha256: bodySha256,
        );
      }
    } catch (_) {
      // Ignora envelopes malformados
    }
  }

  void pausePresence() {
    _stopBleSubscriptionsAndPolling();
    presenceState = CirclePresenceState.paused;
    circleStatusBanner = null;
    bleChannel.stopAllBleActivity().catchError((_) {});
    notifyListeners();
  }

  /// Encerrar presença remove perfis e recados temporários da caixa imediatamente (§3.6).
  void leaveCircle() {
    _stopBleSubscriptionsAndPolling();
    final sessionId = activeCircleSessionId;
    activeCircleSessionId = null;
    activeRotatingBleToken = null;
    circleStatusBanner = null;
    _observedBleTokens.clear();
    observedBleTokenCount = 0;
    presenceState = CirclePresenceState.ended;
    remainingSessionMinutes = 0;
    nearbyPeers.clear();
    circleNotes.clear();
    bleChannel.stopAllBleActivity().catchError((_) {});
    if (sessionId != null) {
      apiClient.endCircleSession(sessionId).catchError((_) {});
    }
    notifyListeners();
  }

  /// Bloqueio local imediato mesmo sem conexão, removendo o contato de todas as listas (§4).
  void blockContactLocally(String peerRef) {
    locallyBlockedRefs.add(peerRef);
    nearbyPeers.removeWhere((p) => p.sessionId == peerRef || p.nickname == peerRef);
    circleNotes.removeWhere((n) => n.peerSessionId == peerRef || n.peerNickname == peerRef);
    bonds.removeWhere((b) => b.bondId == peerRef || b.peerNickname == peerRef);
    drawerNotes.removeWhere((d) => d.bondId == peerRef || d.peerNickname == peerRef);
    _persistDrawerNotes();
    notifyListeners();
  }

  void declineFirstNoteSilently(String messageId) {
    circleNotes.removeWhere((n) => n.messageId == messageId);
    notifyListeners();
  }

  void toggleMuteBond(String bondId) {
    final idx = bonds.indexWhere((b) => b.bondId == bondId);
    if (idx == -1) return;
    final b = bonds[idx];
    bonds[idx] = BondModel(
      bondId: b.bondId,
      peerNickname: b.peerNickname,
      peerAvatar: b.peerAvatar,
      bondType: b.bondType,
      romanceStage: b.romanceStage,
      lifecycleLabel: b.lifecycleLabel,
      isMutualFlirt: b.isMutualFlirt,
      peerRomanceCandidateCount: b.peerRomanceCandidateCount,
      progressBar: b.progressBar,
      celebrationSuggestions: b.celebrationSuggestions,
      muted: !b.muted,
    );
    notifyListeners();
  }

  Future<BondSendResult> sendBondMessage({
    required String bondId,
    required NoteCategory category,
    required String body,
  }) async {
    final msgId = 'msg-${DateTime.now().microsecondsSinceEpoch}';
    final result = await apiClient.sendBondMessage(
      bondId: bondId,
      messageId: msgId,
      category: category,
      body: body,
    );
    if (result.status == 'SENT_TO_SERVER') {
      final list = bondMessages.putIfAbsent(bondId, () => <BondMessageModel>[]);
      list.add(
        BondMessageModel(
          messageId: msgId,
          fromSelf: true,
          category: category,
          body: body.trim(),
          sentLabel: 'Recebido pelo serviço',
        ),
      );
      notifyListeners();
    }
    return result;
  }

  void recordLocalPositiveReaction(String bondId, String messageId, String reactionCode) {
    final list = bondMessages[bondId];
    if (list == null) return;
    final idx = list.indexWhere((m) => m.messageId == messageId);
    if (idx == -1) return;
    final existing = list[idx];
    final mutable = List<BondMessageModel>.of(list);
    mutable[idx] = BondMessageModel(
      messageId: existing.messageId,
      fromSelf: existing.fromSelf,
      category: existing.category,
      body: existing.body,
      sentLabel: existing.sentLabel,
      positiveReactionCode: reactionCode,
    );
    bondMessages[bondId] = mutable;
    apiClient.recordBondReaction(
      bondId: bondId,
      messageId: messageId,
      reactionCode: reactionCode,
    );
    notifyListeners();
  }

  Future<ServerProtocolResult> submitReportAndBlock({
    required String targetRef,
    required String reasonCode,
    String? excerpt,
    bool postExit = false,
  }) async {
    // Bloqueio local é imediato, mesmo offline (§4)
    blockContactLocally(targetRef);
    final res = await apiClient.submitReport(
      reportedAccountId: targetRef,
      reasonCode: reasonCode,
      selectedEvidenceExcerpt: excerpt,
      alsoBlock: true,
      postExitSupportChannel: postExit,
    );
    if (res.confirmedByServer && res.protocolCode != null) {
      confirmedProtocols.insert(
        0,
        ProtocolRecordModel(
          protocolCode: res.protocolCode!,
          kind: 'REPORT',
          detail: reasonCode,
          createdLabel: 'Confirmado pelo servidor',
        ),
      );
      notifyListeners();
    }
    return res;
  }

  Future<ServerProtocolResult> submitModerationAppeal({
    required String circleSessionId,
    required String reasonCode,
  }) async {
    final res = await apiClient.submitAppeal(
      circleSessionId: circleSessionId,
      reasonCode: reasonCode,
    );
    if (res.confirmedByServer && res.protocolCode != null) {
      confirmedProtocols.insert(
        0,
        ProtocolRecordModel(
          protocolCode: res.protocolCode!,
          kind: 'APPEAL',
          detail: 'Revisão solicitada (nunca dispara envio tardio)',
          createdLabel: 'Confirmado pelo servidor',
        ),
      );
      notifyListeners();
    }
    return res;
  }

  void unbondLocally(String bondId) {
    bonds.removeWhere((b) => b.bondId == bondId);
    bondMessages.remove(bondId);
    notifyListeners();
  }

  @override
  void dispose() {
    _stopBleSubscriptionsAndPolling();
    super.dispose();
  }
}
