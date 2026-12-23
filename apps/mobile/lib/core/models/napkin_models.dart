/// Modelos de domínio do aplicativo Flutter alinhados ao contrato OpenAPI v1 e ADR-007/ADR-008.

enum AvatarChoice { nappi, notty, cacau, mel }

String avatarAssetPath(AvatarChoice choice) {
  return switch (choice) {
    AvatarChoice.nappi => 'assets/brand/Nappi.svg',
    AvatarChoice.notty => 'assets/brand/Notty.svg',
    AvatarChoice.cacau => 'assets/brand/Cacau.svg',
    AvatarChoice.mel => 'assets/brand/Mel.svg',
  };
}

enum NoteCategory { friendship, family, flirt, romance }

enum BondType { casual, friendship, romance }

enum RomanceStage { dating, engaged, married }

enum PlantStage { semente, broto, flor, fruto }

enum NoteDeliveryStatus {
  draft,
  reviewing,
  held,
  sendingBle,
  deliveredToDevice,
  unconfirmed,
  expired,
}

enum CirclePresenceState {
  off,
  paused,
  active,
  proximityUncertain,
  ended,
}

class ProgressBarModel {
  const ProgressBarModel({
    required this.kind,
    required this.percent,
    required this.plantStage,
    required this.vitalityScore,
    required this.cultivationPoints,
    required this.stepLabel,
    required this.daysUntilRenewal,
    required this.needsWatering,
  });

  final String kind; // FLIRT | FRIENDSHIP | ROMANCE
  final int percent; // 0..100
  final PlantStage plantStage;
  final int vitalityScore; // 0..100
  final int cultivationPoints;
  final String stepLabel;
  final int daysUntilRenewal;
  final bool needsWatering;
}

class NearbyPeerModel {
  const NearbyPeerModel({
    required this.sessionId,
    required this.nickname,
    required this.avatar,
    required this.interests,
    required this.hasApprovedDetailPhoto,
    required this.detailCaption,
    required this.canReceiveFirstNote,
    this.observedBleToken = '',
    this.flirtProgressBar,
  });

  final String sessionId;
  final String nickname;
  final AvatarChoice avatar;
  final List<String> interests;
  final bool hasApprovedDetailPhoto;
  final String? detailCaption;
  final bool canReceiveFirstNote;
  final String observedBleToken;
  final ProgressBarModel? flirtProgressBar;
}

class CircleNoteModel {
  const CircleNoteModel({
    required this.messageId,
    required this.peerSessionId,
    required this.peerNickname,
    required this.peerAvatar,
    required this.category,
    required this.body,
    required this.isReply,
    required this.receivedLabel,
    required this.canInviteBond,
  });

  final String messageId;
  final String peerSessionId;
  final String peerNickname;
  final AvatarChoice peerAvatar;
  final NoteCategory category;
  final String body;
  final bool isReply;
  final String receivedLabel;
  final bool canInviteBond;
}

class BondCadenceModel {
  const BondCadenceModel({
    this.canSendNow = true,
    this.cooldownRemainingSeconds = 0,
    this.waitingForReply = false,
  });

  final bool canSendNow;
  final int cooldownRemainingSeconds;
  final bool waitingForReply;
}

class PendingBondInviteModel {
  const PendingBondInviteModel({
    required this.inviteId,
    required this.peerNickname,
    required this.peerAvatar,
    required this.isReceived,
    required this.sourceLabel,
  });

  final String inviteId;
  final String peerNickname;
  final AvatarChoice peerAvatar;
  final bool isReceived;
  final String sourceLabel;
}

class BondModel {
  const BondModel({
    required this.bondId,
    required this.peerNickname,
    required this.peerAvatar,
    required this.bondType,
    required this.romanceStage,
    required this.lifecycleLabel,
    required this.isMutualFlirt,
    required this.peerRomanceCandidateCount,
    required this.progressBar,
    required this.celebrationSuggestions,
    required this.muted,
    this.cadence = const BondCadenceModel(),
    this.lastMessagePreview,
  });

  final String bondId;
  final String peerNickname;
  final AvatarChoice peerAvatar;
  final BondType bondType;
  final RomanceStage? romanceStage;
  final String lifecycleLabel;
  final bool isMutualFlirt;
  /// Ícone 1/2/3 exibido SOMENTE em Laços Casuais entre pessoas que flertam mutuamente.
  final int? peerRomanceCandidateCount;
  final ProgressBarModel? progressBar;
  final List<String> celebrationSuggestions;
  final bool muted;
  final BondCadenceModel cadence;
  final String? lastMessagePreview;
}

class SavedDrawerNoteModel {
  const SavedDrawerNoteModel({
    required this.messageId,
    required this.bondId,
    required this.peerNickname,
    required this.peerAvatar,
    required this.bondType,
    required this.category,
    required this.body,
    required this.savedAtLabel,
  });

  final String messageId;
  final String bondId;
  final String peerNickname;
  final AvatarChoice peerAvatar;
  final BondType bondType;
  final NoteCategory category;
  final String body;
  final String savedAtLabel;

  Map<String, dynamic> toJson() => {
        'messageId': messageId,
        'bondId': bondId,
        'peerNickname': peerNickname,
        'peerAvatar': peerAvatar.name,
        'bondType': bondType.name,
        'category': category.name,
        'body': body,
        'savedAtLabel': savedAtLabel,
      };

  static SavedDrawerNoteModel? fromJson(Map<String, dynamic> map) {
    final id = map['messageId'] as String?;
    final body = map['body'] as String?;
    if (id == null || id.isEmpty || body == null || body.isEmpty) return null;
    final avatar = AvatarChoice.values.firstWhere(
      (a) => a.name == (map['peerAvatar'] as String? ?? 'nappi'),
      orElse: () => AvatarChoice.nappi,
    );
    final bondType = BondType.values.firstWhere(
      (b) => b.name == (map['bondType'] as String? ?? 'friendship'),
      orElse: () => BondType.friendship,
    );
    final category = NoteCategory.values.firstWhere(
      (c) => c.name == (map['category'] as String? ?? 'friendship'),
      orElse: () => NoteCategory.friendship,
    );
    return SavedDrawerNoteModel(
      messageId: id,
      bondId: (map['bondId'] as String?) ?? '',
      peerNickname: (map['peerNickname'] as String?) ?? 'Participante',
      peerAvatar: avatar,
      bondType: bondType,
      category: category,
      body: body,
      savedAtLabel: (map['savedAtLabel'] as String?) ?? 'Guardado na gavetinha',
    );
  }
}

class BondMessageModel {
  const BondMessageModel({
    required this.messageId,
    required this.fromSelf,
    required this.category,
    required this.body,
    required this.sentLabel,
    this.positiveReactionCode,
  });

  final String messageId;
  final bool fromSelf;
  final NoteCategory category;
  final String body;
  final String sentLabel;
  final String? positiveReactionCode;
}
