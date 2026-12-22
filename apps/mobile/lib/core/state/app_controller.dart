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

  final List<NearbyPeerModel> nearbyPeers = <NearbyPeerModel>[];
  final List<CircleNoteModel> circleNotes = <CircleNoteModel>[];
  final List<BondModel> bonds = <BondModel>[];
  final Map<String, List<BondMessageModel>> bondMessages = <String, List<BondMessageModel>>{};
  final Set<String> locallyBlockedRefs = <String>{}; // Bloqueio local imediato mesmo offline (§4)
  final List<ProtocolRecordModel> confirmedProtocols = <ProtocolRecordModel>[];

  String? lastApiRegion;
  bool lastApiReachable = false;

  Future<void> loadLocalPreferences() async {
    try {
      final readable = await _secureStorage.read(key: 'pref_readable_font');
      final devotional = await _secureStorage.read(key: 'pref_local_devotional');
      final fifi = await _secureStorage.read(key: 'pref_fifi_sound');
      if (readable != null) preferReadableNoteFont = readable == 'true';
      if (devotional != null) devotionalEnabledLocally = devotional == 'true';
      if (fifi != null) notificationSoundFifiEnabled = fifi != 'false';
      notifyListeners();
    } catch (_) {
      // Em testes sem canal nativo de secure storage, mantém padrões seguros (tudo desligado).
    }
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

  void enterCircleWithExplicitConsent() {
    presenceState = CirclePresenceState.active;
    remainingSessionMinutes = 30;
    notifyListeners();
  }

  void pausePresence() {
    presenceState = CirclePresenceState.paused;
    bleChannel.stopAllBleActivity().catchError((_) {});
    notifyListeners();
  }

  /// Encerrar presença remove perfis e recados temporários da caixa imediatamente (§3.6).
  void leaveCircle() {
    presenceState = CirclePresenceState.ended;
    remainingSessionMinutes = 0;
    nearbyPeers.clear();
    circleNotes.clear();
    bleChannel.stopAllBleActivity().catchError((_) {});
    notifyListeners();
  }

  /// Bloqueio local imediato mesmo sem conexão, removendo o contato de todas as listas (§4).
  void blockContactLocally(String peerRef) {
    locallyBlockedRefs.add(peerRef);
    nearbyPeers.removeWhere((p) => p.sessionId == peerRef || p.nickname == peerRef);
    circleNotes.removeWhere((n) => n.peerSessionId == peerRef || n.peerNickname == peerRef);
    bonds.removeWhere((b) => b.bondId == peerRef || b.peerNickname == peerRef);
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
}
