import 'package:flutter/foundation.dart';
import '../models/napkin_models.dart';

/// Controlador de estado local da aplicação Napkin Note.
/// Regras estruturais preservadas:
/// - Presença no Círculo SEMPRE inicia desligada (`CirclePresenceState.off`).
/// - Reflexões cristãs SEMPRE iniciam desligadas e são armazenadas apenas localmente (`devotionalEnabledLocally = false`).
/// - Sem envio de dados devocionais, coordenadas exatas, MAC BLE ou RSSI para o servidor.
/// - Modo Romance/Flerte respeita feature flag do servidor (`romanceModeEnabledByServer`).
class NapkinAppController extends ChangeNotifier {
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
    notifyListeners();
  }

  /// Preferência devocional mantida estritamente no aparelho, nunca sincronizada ao perfil.
  void setLocalDevotionalEnabled(bool value) {
    devotionalEnabledLocally = value;
    notifyListeners();
  }

  void setNotificationSoundFifi(bool value) {
    notificationSoundFifiEnabled = value;
    notifyListeners();
  }

  void enterCircleWithExplicitConsent() {
    presenceState = CirclePresenceState.active;
    remainingSessionMinutes = 30;
    notifyListeners();
  }

  void pausePresence() {
    presenceState = CirclePresenceState.paused;
    notifyListeners();
  }

  /// Encerrar presença remove perfis e recados temporários da caixa imediatamente (§3.6).
  void leaveCircle() {
    presenceState = CirclePresenceState.ended;
    remainingSessionMinutes = 0;
    nearbyPeers.clear();
    circleNotes.clear();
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

  void unbondLocally(String bondId) {
    bonds.removeWhere((b) => b.bondId == bondId);
    bondMessages.remove(bondId);
    notifyListeners();
  }
}
