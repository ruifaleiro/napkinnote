import 'dart:async';
import 'dart:convert';
import 'dart:io';
import '../models/napkin_models.dart';

class ApiHealthResult {
  const ApiHealthResult({
    required this.reachable,
    required this.region,
    required this.datingModeEnabled,
    this.errorMessage,
  });

  final bool reachable;
  final String region;
  final bool datingModeEnabled;
  final String? errorMessage;
}

class ModerationFeedbackModel {
  const ModerationFeedbackModel({
    required this.reasonCode,
    required this.privateMessage,
    required this.gentleSuggestion,
    required this.canRequestHumanReview,
  });

  final String reasonCode;
  final String privateMessage;
  final String gentleSuggestion;
  final bool canRequestHumanReview;
}

class BondSendResult {
  const BondSendResult({
    required this.status,
    this.pointsAwarded = 0,
    this.moderationFeedback,
    this.errorMessage,
  });

  /// SENT_TO_SERVER | HELD | ERROR
  final String status;
  final int pointsAwarded;
  final ModerationFeedbackModel? moderationFeedback;
  final String? errorMessage;
}

class ServerProtocolResult {
  const ServerProtocolResult({
    required this.confirmedByServer,
    this.protocolCode,
    this.status,
    this.errorMessage,
  });

  final bool confirmedByServer;
  final String? protocolCode;
  final String? status;
  final String? errorMessage;
}

class DsarApiResult {
  const DsarApiResult({
    required this.ok,
    this.status,
    this.summary,
    this.errorMessage,
  });

  final bool ok;
  final String? status;
  final String? summary;
  final String? errorMessage;
}

class CircleSessionStartResult {
  const CircleSessionStartResult({
    required this.ok,
    this.sessionId,
    this.rotatingBleToken,
    this.errorMessage,
  });

  final bool ok;
  final String? sessionId;
  final String? rotatingBleToken;
  final String? errorMessage;
}

class CircleAuthorizeResult {
  const CircleAuthorizeResult({
    required this.status,
    this.authorizationId,
    this.bodySha256,
    this.moderationFeedback,
    this.errorMessage,
  });

  /// APPROVED | HELD | UNAVAILABLE | ERROR
  final String status;
  final String? authorizationId;
  final String? bodySha256;
  final ModerationFeedbackModel? moderationFeedback;
  final String? errorMessage;
}

/// URL padrão da API injetável em tempo de build (`--dart-define=NAPKIN_API_BASE_URL=https://...`).
/// Em testes locais no Wi-Fi de casa, mantém o fallback local; na Oracle Cloud, basta apontar para HTTPS.
const String kDefaultNapkinApiBaseUrl = String.fromEnvironment(
  'NAPKIN_API_BASE_URL',
  defaultValue: 'http://192.168.1.3:3000',
);

/// Cliente HTTP minimalista usando apenas `dart:io` (zero SDKs de rastreamento ou analytics).
class NapkinApiClient {
  NapkinApiClient({
    this.baseUrl = kDefaultNapkinApiBaseUrl,
    this.bearerToken,
    this.timeout = const Duration(seconds: 8),
  });

  String baseUrl;
  String? bearerToken;
  final Duration timeout;

  static String categoryToApi(NoteCategory category) {
    return switch (category) {
      NoteCategory.friendship => 'FRIENDSHIP',
      NoteCategory.family => 'FAMILY',
      NoteCategory.flirt => 'FLIRT',
      NoteCategory.romance => 'ROMANCE',
    };
  }

  Future<Map<String, dynamic>> _requestJson(
    String method,
    String path, {
    Map<String, dynamic>? body,
  }) async {
    final client = HttpClient()..connectionTimeout = timeout;
    try {
      final uri = Uri.parse('$baseUrl$path');
      final req = await client.openUrl(method, uri).timeout(timeout);
      req.headers.set(HttpHeaders.acceptHeader, 'application/json');
      if (bearerToken != null && bearerToken!.isNotEmpty) {
        req.headers.set(HttpHeaders.authorizationHeader, 'Bearer $bearerToken');
      }
      if (body != null) {
        req.headers.contentType = ContentType.json;
        req.write(jsonEncode(body));
      }
      final res = await req.close().timeout(timeout);
      final raw = await res.transform(utf8.decoder).join().timeout(timeout);
      final decoded = raw.isNotEmpty ? jsonDecode(raw) : <String, dynamic>{};
      return <String, dynamic>{
        '_statusCode': res.statusCode,
        if (decoded is Map<String, dynamic>) ...decoded,
      };
    } finally {
      client.close(force: true);
    }
  }

  Future<ApiHealthResult> checkHealth() async {
    try {
      final data = await _requestJson('GET', '/v1/health');
      if (data['_statusCode'] == 200) {
        return ApiHealthResult(
          reachable: true,
          region: (data['region'] as String?) ?? 'BR',
          datingModeEnabled: data['datingModeEnabled'] == true,
        );
      }
      return ApiHealthResult(
        reachable: false,
        region: '-',
        datingModeEnabled: false,
        errorMessage: 'HTTP ${data['_statusCode']}',
      );
    } catch (e) {
      return ApiHealthResult(
        reachable: false,
        region: '-',
        datingModeEnabled: false,
        errorMessage: 'Servidor indisponível no momento ($e)',
      );
    }
  }

  Future<bool> bootstrapDevAccount({
    required String accountId,
    required String nickname,
    required AvatarChoice avatar,
  }) async {
    try {
      final data = await _requestJson('POST', '/v1/dev/bootstrap-account', body: {
        'accountId': accountId,
        'nickname': nickname.isEmpty ? 'Participante' : nickname,
        'avatarId': avatar.name,
      });
      if (data['_statusCode'] == 200 && data['bearerToken'] is String) {
        bearerToken = data['bearerToken'] as String;
        return true;
      }
      return false;
    } catch (_) {
      return false;
    }
  }

  Future<CircleSessionStartResult> startCircleSession({
    required String approximateCellId,
    required String bleEphemeralPublicKeyBase64,
  }) async {
    try {
      final data = await _requestJson('POST', '/v1/circle/sessions', body: {
        'approximateCellId': approximateCellId,
        'bleEphemeralPublicKeyBase64': bleEphemeralPublicKeyBase64,
        'explicitPresenceConsent': true,
      });
      if (data['_statusCode'] == 201 &&
          data['sessionId'] is String &&
          data['rotatingBleToken'] is String) {
        return CircleSessionStartResult(
          ok: true,
          sessionId: data['sessionId'] as String,
          rotatingBleToken: data['rotatingBleToken'] as String,
        );
      }
      return CircleSessionStartResult(
        ok: false,
        errorMessage: (data['message'] as String?) ?? 'Não foi possível iniciar sessão no Círculo.',
      );
    } catch (_) {
      return CircleSessionStartResult(
        ok: false,
        errorMessage: 'Sem conexão com a API ($baseUrl). Confira o Wi-Fi e o IP em Perfil → Diagnóstico.',
      );
    }
  }

  Future<String?> heartbeatCircleSession({
    required String sessionId,
    required String approximateCellId,
  }) async {
    try {
      final data = await _requestJson('POST', '/v1/circle/sessions/$sessionId/heartbeat', body: {
        'approximateCellId': approximateCellId,
        'foreground': true,
      });
      if (data['_statusCode'] == 200 && data['rotatingBleToken'] is String) {
        return data['rotatingBleToken'] as String;
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  Future<List<NearbyPeerModel>> discoverNearbyPeers({
    required String sessionId,
    required List<String> observedBleTokens,
  }) async {
    if (observedBleTokens.isEmpty) return const <NearbyPeerModel>[];
    try {
      final data = await _requestJson('POST', '/v1/circle/nearby', body: {
        'sessionId': sessionId,
        'observedBleTokens': observedBleTokens,
      });
      if (data['_statusCode'] != 200 || data['peers'] is! List) {
        return const <NearbyPeerModel>[];
      }
      final rawPeers = data['peers'] as List<dynamic>;
      return rawPeers.whereType<Map<String, dynamic>>().map((p) {
        final avatarStr = (p['avatarId'] as String?) ?? 'nappi';
        final avatar = AvatarChoice.values.firstWhere(
          (a) => a.name == avatarStr,
          orElse: () => AvatarChoice.nappi,
        );
        final interests = (p['interests'] is List)
            ? (p['interests'] as List<dynamic>).map((e) => e.toString()).toList(growable: false)
            : const <String>[];
        return NearbyPeerModel(
          sessionId: (p['sessionId'] as String?) ?? '',
          nickname: (p['nickname'] as String?) ?? 'Participante',
          avatar: avatar,
          interests: interests,
          hasApprovedDetailPhoto: p['hasApprovedDetailPhoto'] == true,
          detailCaption: null,
          canReceiveFirstNote: true,
          observedBleToken: (p['observedBleToken'] as String?) ?? '',
        );
      }).toList(growable: false);
    } catch (_) {
      return const <NearbyPeerModel>[];
    }
  }

  Future<void> endCircleSession(String sessionId) async {
    try {
      await _requestJson('DELETE', '/v1/circle/sessions/$sessionId');
    } catch (_) {
      // Melhor esforço ao sair
    }
  }

  Future<CircleAuthorizeResult> authorizeCircleNote({
    required String messageId,
    required String senderSessionId,
    required String recipientSessionId,
    required NoteCategory category,
    required String body,
    String kind = 'FIRST_NOTE',
  }) async {
    try {
      final data = await _requestJson('POST', '/v1/notes/authorize', body: {
        'messageId': messageId,
        'senderSessionId': senderSessionId,
        'recipientSessionId': recipientSessionId,
        'kind': kind,
        'category': categoryToApi(category),
        'body': body,
        'locale': 'pt-BR',
      });
      final status = (data['status'] as String?) ?? 'ERROR';
      if (status == 'APPROVED' && data['authorization'] is Map<String, dynamic>) {
        final auth = data['authorization'] as Map<String, dynamic>;
        return CircleAuthorizeResult(
          status: 'APPROVED',
          authorizationId: auth['authorizationId'] as String?,
          bodySha256: auth['bodySha256'] as String?,
        );
      }
      if (status == 'HELD') {
        final fb = (data['moderationFeedback'] as Map<String, dynamic>?) ?? const {};
        return CircleAuthorizeResult(
          status: 'HELD',
          moderationFeedback: ModerationFeedbackModel(
            reasonCode: (fb['reasonCode'] as String?) ?? 'MODERATION_HELD',
            privateMessage: (fb['privateMessage'] as String?) ?? 'Recado retido pela moderação.',
            gentleSuggestion: (fb['gentleSuggestion'] as String?) ??
                'Tente reescrever de forma gentil e sem contatos externos.',
            canRequestHumanReview: fb['canRequestHumanReview'] == true,
          ),
        );
      }
      return CircleAuthorizeResult(
        status: status,
        errorMessage: (data['message'] as String?) ?? 'Destinatário indisponível no Círculo agora.',
      );
    } catch (_) {
      return const CircleAuthorizeResult(
        status: 'ERROR',
        errorMessage: 'Sem conexão com o servidor para revisão de segurança.',
      );
    }
  }

  Future<void> confirmDeliveryReceipt({
    required String authorizationId,
    required String messageId,
    required String recipientSessionId,
    required String bodySha256,
  }) async {
    try {
      await _requestJson('POST', '/v1/notes/receipts', body: {
        'authorizationId': authorizationId,
        'messageId': messageId,
        'recipientSessionId': recipientSessionId,
        'bodySha256': bodySha256,
      });
    } catch (_) {
      // Melhor esforço
    }
  }

  Future<BondSendResult> sendBondMessage({
    required String bondId,
    required String messageId,
    required NoteCategory category,
    required String body,
    String locale = 'pt-BR',
  }) async {
    try {
      final data = await _requestJson(
        'POST',
        '/v1/bonds/$bondId/messages',
        body: {
          'messageId': messageId,
          'category': categoryToApi(category),
          'body': body,
          'locale': locale,
        },
      );
      final status = data['status'] as String?;
      if (status == 'SENT_TO_SERVER') {
        return BondSendResult(
          status: 'SENT_TO_SERVER',
          pointsAwarded: (data['pointsAwarded'] as num?)?.toInt() ?? 0,
        );
      }
      if (status == 'HELD') {
        final fb = (data['moderationFeedback'] as Map<String, dynamic>?) ?? const {};
        return BondSendResult(
          status: 'HELD',
          moderationFeedback: ModerationFeedbackModel(
            reasonCode: (fb['reasonCode'] as String?) ?? 'MODERATION_HELD',
            privateMessage: (fb['privateMessage'] as String?) ??
                'Este recado ficou retido pela moderação de segurança.',
            gentleSuggestion: (fb['gentleSuggestion'] as String?) ??
                'Tente reescrever de forma gentil e compatível com o tipo escolhido.',
            canRequestHumanReview: fb['canRequestHumanReview'] == true,
          ),
        );
      }
      return BondSendResult(
        status: data['_statusCode'] == 429 ? 'CADENCE_WAIT' : 'ERROR',
        errorMessage: (data['message'] as String?) ?? 'Não foi possível enviar o recadinho agora.',
      );
    } catch (_) {
      return const BondSendResult(
        status: 'ERROR',
        errorMessage: 'Sem conexão com o servidor para moderação e envio do Laço.',
      );
    }
  }

  static AvatarChoice _parseAvatar(String? raw) {
    return AvatarChoice.values.firstWhere(
      (a) => a.name == (raw ?? 'nappi'),
      orElse: () => AvatarChoice.nappi,
    );
  }

  static PlantStage _parsePlantStage(String? raw) {
    return switch (raw) {
      'BROTO' => PlantStage.broto,
      'FLOR' => PlantStage.flor,
      'FRUTO' => PlantStage.fruto,
      _ => PlantStage.semente,
    };
  }

  static NoteCategory _parseCategory(String? raw) {
    return switch (raw) {
      'FAMILY' => NoteCategory.family,
      'FLIRT' => NoteCategory.flirt,
      'ROMANCE' => NoteCategory.romance,
      _ => NoteCategory.friendship,
    };
  }

  Future<List<BondModel>> fetchBonds() async {
    try {
      final data = await _requestJson('GET', '/v1/bonds');
      if (data['_statusCode'] != 200 || data['bonds'] is! List) return const <BondModel>[];
      final list = data['bonds'] as List<dynamic>;
      return list.whereType<Map<String, dynamic>>().map((item) {
        final b = (item['bond'] as Map<String, dynamic>?) ?? const <String, dynamic>{};
        final bondTypeStr = (b['bondType'] as String?) ?? 'CASUAL';
        final bondType = switch (bondTypeStr) {
          'FRIENDSHIP' => BondType.friendship,
          'ROMANCE' => BondType.romance,
          _ => BondType.casual,
        };
        final stageStr = b['romanceStage'] as String?;
        final romanceStage = switch (stageStr) {
          'DATING' => RomanceStage.dating,
          'ENGAGED' => RomanceStage.engaged,
          'MARRIED' => RomanceStage.married,
          _ => null,
        };
        final rawBar = (item['romanceProgressBar'] ??
            item['friendshipProgressBar'] ??
            item['flirtProgressBar']) as Map<String, dynamic>?;
        ProgressBarModel? bar;
        if (rawBar != null) {
          bar = ProgressBarModel(
            kind: (rawBar['kind'] as String?) ?? 'FRIENDSHIP',
            percent: (rawBar['percent'] as num?)?.toInt() ?? 0,
            plantStage: _parsePlantStage(rawBar['plantStage'] as String?),
            vitalityScore: (rawBar['vitalityScore'] as num?)?.toInt() ?? 60,
            cultivationPoints: (rawBar['cultivationPoints'] as num?)?.toInt() ?? 0,
            stepLabel: (rawBar['stepLabel'] as String?) ?? 'Cultivando laço',
            daysUntilRenewal: (rawBar['daysUntilRenewal'] as num?)?.toInt() ?? 7,
            needsWatering: rawBar['needsWatering'] == true,
          );
        }
        final rawCadence = (item['cadence'] as Map<String, dynamic>?) ?? const <String, dynamic>{};
        final cadence = BondCadenceModel(
          canSendNow: rawCadence['canSendNow'] != false,
          cooldownRemainingSeconds: (rawCadence['cooldownRemainingSeconds'] as num?)?.toInt() ?? 0,
          waitingForReply: rawCadence['waitingForReply'] == true,
        );
        final suggestions = (item['celebrationSuggestions'] is List)
            ? (item['celebrationSuggestions'] as List<dynamic>).map((e) => e.toString()).toList()
            : const <String>[];
        final step = (b['lifecycleStep'] as String?) ?? 'CASUAL_INITIAL_7D';
        final lifecycleLabel = switch (step) {
          'CASUAL_RENEWAL_7D' => 'Renovação 7d',
          'CASUAL_RENEWAL_15D_1' => 'Ciclo 15d (1/3)',
          'CASUAL_RENEWAL_15D_2' => 'Ciclo 15d (2/3)',
          'CASUAL_RENEWAL_15D_3' => 'Ciclo 15d (3/3)',
          'FRIENDSHIP_30D' => 'Renovação 30d',
          'ROMANCE_30D' => 'Celebração 30d',
          _ => '7 dias',
        };
        return BondModel(
          bondId: (b['bondId'] as String?) ?? '',
          peerNickname: (item['peerNickname'] as String?) ?? 'Participante',
          peerAvatar: _parseAvatar(item['peerAvatarId'] as String?),
          bondType: bondType,
          romanceStage: romanceStage,
          lifecycleLabel: lifecycleLabel,
          isMutualFlirt: item['isMutualFlirt'] == true,
          peerRomanceCandidateCount: (item['peerRomanceCandidateCount'] as num?)?.toInt(),
          progressBar: bar,
          celebrationSuggestions: suggestions,
          muted: false,
          cadence: cadence,
          lastMessagePreview: item['lastMessagePreview'] as String?,
        );
      }).toList(growable: false);
    } catch (_) {
      return const <BondModel>[];
    }
  }

  Future<List<BondMessageModel>> fetchBondMessages({
    required String bondId,
    required String selfAccountId,
  }) async {
    try {
      final data = await _requestJson('GET', '/v1/bonds/$bondId/messages');
      if (data['_statusCode'] != 200 || data['messages'] is! List) return const <BondMessageModel>[];
      return (data['messages'] as List<dynamic>).whereType<Map<String, dynamic>>().map((m) {
        final senderId = (m['senderAccountId'] as String?) ?? '';
        return BondMessageModel(
          messageId: (m['messageId'] as String?) ?? '',
          fromSelf: senderId == selfAccountId,
          category: _parseCategory(m['category'] as String?),
          body: (m['body'] as String?) ?? '',
          sentLabel: senderId == selfAccountId ? 'Recebido pelo serviço' : 'Recadinho recebido',
        );
      }).toList(growable: false);
    } catch (_) {
      return const <BondMessageModel>[];
    }
  }

  Future<({bool ok, List<PendingBondInviteModel> received, List<PendingBondInviteModel> sent})>
      fetchPendingInvites() async {
    try {
      final data = await _requestJson('GET', '/v1/bonds/invites');
      if (data['_statusCode'] != 200) {
        return (
          ok: false,
          received: const <PendingBondInviteModel>[],
          sent: const <PendingBondInviteModel>[],
        );
      }
      List<PendingBondInviteModel> parseList(dynamic raw, bool isReceived) {
        if (raw is! List) return const <PendingBondInviteModel>[];
        return raw.whereType<Map<String, dynamic>>().map((inv) {
          final src = (inv['source'] as String?) == 'INVITE_CODE'
              ? 'Via código temporário'
              : 'Do Círculo presencial';
          return PendingBondInviteModel(
            inviteId: (inv['inviteId'] as String?) ?? '',
            peerNickname: (inv['peerNickname'] as String?) ?? 'Participante',
            peerAvatar: _parseAvatar(inv['peerAvatarId'] as String?),
            isReceived: isReceived,
            sourceLabel: src,
          );
        }).toList(growable: false);
      }

      return (
        ok: true,
        received: parseList(data['received'], true),
        sent: parseList(data['sent'], false),
      );
    } catch (_) {
      return (
        ok: false,
        received: const <PendingBondInviteModel>[],
        sent: const <PendingBondInviteModel>[],
      );
    }
  }

  Future<String?> generateInviteCode() async {
    try {
      final data = await _requestJson('POST', '/v1/bonds/invite-codes');
      if (data['_statusCode'] == 201 && data['code'] is String) {
        return data['code'] as String;
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  Future<({bool ok, String message})> redeemInviteCode(String code) async {
    try {
      final data = await _requestJson('POST', '/v1/bonds/invite-codes/redeem', body: {
        'code': code.trim().toUpperCase(),
      });
      if (data['_statusCode'] == 201) {
        return (
          ok: true,
          message: 'Convite enviado! A outra pessoa já pode aceitar em Laços → Novos Laços.',
        );
      }
      return (
        ok: false,
        message: (data['message'] as String?) ?? 'Código inválido ou expirado.',
      );
    } catch (_) {
      return (ok: false, message: 'Sem conexão com a API para validar o código.');
    }
  }

  Future<({bool ok, String message})> createCircleBondInvite({
    required String inviteeSessionId,
    required String circleSessionId,
  }) async {
    try {
      final data = await _requestJson('POST', '/v1/bonds/invites', body: {
        'inviteeSessionId': inviteeSessionId,
        'circleSessionId': circleSessionId,
      });
      if (data['_statusCode'] == 201) {
        return (ok: true, message: 'Convite enviado! Aguardando aceite mútuo em Novos Laços.');
      }
      return (
        ok: false,
        message: (data['message'] as String?) ?? 'Convite disponível apenas após resposta recíproca.',
      );
    } catch (_) {
      return (ok: false, message: 'Sem conexão com a API para enviar convite.');
    }
  }

  Future<bool> respondToBondInvite({required String inviteId, required bool accept}) async {
    try {
      final data = await _requestJson('POST', '/v1/bonds/invites/$inviteId/respond', body: {
        'accept': accept,
      });
      return data['_statusCode'] == 200;
    } catch (_) {
      return false;
    }
  }

  Future<void> recordBondReaction({
    required String bondId,
    required String messageId,
    required String reactionCode,
  }) async {
    try {
      await _requestJson('POST', '/v1/bonds/$bondId/reactions', body: {
        'messageId': messageId,
        'reactionCode': reactionCode,
      });
    } catch (_) {}
  }

  Future<ServerProtocolResult> submitReport({
    required String reportedAccountId,
    required String reasonCode,
    String? selectedEvidenceExcerpt,
    bool alsoBlock = true,
    bool postExitSupportChannel = false,
  }) async {
    try {
      final data = await _requestJson(
        'POST',
        '/v1/safety/reports',
        body: {
          'reportedAccountId': reportedAccountId,
          'reasonCode': reasonCode,
          'locale': 'pt-BR',
          if (selectedEvidenceExcerpt != null && selectedEvidenceExcerpt.isNotEmpty)
            'selectedEvidenceExcerpt': selectedEvidenceExcerpt,
          'alsoBlock': alsoBlock,
          'postExitSupportChannel': postExitSupportChannel,
        },
      );
      if (data['_statusCode'] == 201 && data['protocolCode'] is String) {
        return ServerProtocolResult(
          confirmedByServer: true,
          protocolCode: data['protocolCode'] as String,
          status: (data['status'] as String?) ?? 'OPEN',
        );
      }
      return ServerProtocolResult(
        confirmedByServer: false,
        errorMessage: (data['message'] as String?) ?? 'Servidor não confirmou a denúncia.',
      );
    } catch (_) {
      return const ServerProtocolResult(
        confirmedByServer: false,
        errorMessage:
            'Bloqueio local já aplicado. Não foi possível confirmar a denúncia no servidor agora — tente novamente com conexão.',
      );
    }
  }

  Future<ServerProtocolResult> submitAppeal({
    required String circleSessionId,
    required String reasonCode,
  }) async {
    try {
      final data = await _requestJson(
        'POST',
        '/v1/moderation/appeals',
        body: {
          'circleSessionId': circleSessionId,
          'reasonCode': reasonCode,
        },
      );
      if (data['_statusCode'] == 201 && data['protocolCode'] is String) {
        return ServerProtocolResult(
          confirmedByServer: true,
          protocolCode: data['protocolCode'] as String,
          status: (data['status'] as String?) ?? 'OPEN',
        );
      }
      return ServerProtocolResult(
        confirmedByServer: false,
        errorMessage: (data['message'] as String?) ?? 'Servidor não confirmou o recurso.',
      );
    } catch (_) {
      return const ServerProtocolResult(
        confirmedByServer: false,
        errorMessage: 'Não foi possível registrar o recurso sem conexão com o servidor.',
      );
    }
  }

  Future<DsarApiResult> requestDataExport() async {
    try {
      final data = await _requestJson('POST', '/v1/privacy/export', body: {'jurisdiction': 'BR'});
      if (data['_statusCode'] == 200) {
        return DsarApiResult(
          ok: true,
          status: (data['status'] as String?) ?? 'COMPLETED',
          summary: 'Exportação pronta. Recados temporários do Círculo não são armazenados no servidor.',
        );
      }
      return DsarApiResult(
        ok: false,
        errorMessage: (data['message'] as String?) ?? 'Erro ao solicitar exportação.',
      );
    } catch (_) {
      return const DsarApiResult(
        ok: false,
        errorMessage: 'Conecte-se ao servidor para gerar o pacote de exportação dos seus dados.',
      );
    }
  }

  Future<DsarApiResult> requestAccountDeletion() async {
    try {
      final data =
          await _requestJson('POST', '/v1/privacy/delete-account', body: {'jurisdiction': 'BR'});
      if (data['_statusCode'] == 200) {
        final status = (data['status'] as String?) ?? 'COMPLETED';
        final retained = status == 'PARTIALLY_RETAINED_LEGAL';
        return DsarApiResult(
          ok: true,
          status: status,
          summary: retained
              ? 'Conta anonimizada e mídia removida. Registros mínimos vinculados a denúncias graves permanecem retidos sob obrigação legal.'
              : 'Exclusão concluída e conta marcada com proteção anti-ressurreição.',
        );
      }
      return DsarApiResult(
        ok: false,
        errorMessage: (data['message'] as String?) ?? 'Erro ao solicitar exclusão.',
      );
    } catch (_) {
      return const DsarApiResult(
        ok: false,
        errorMessage: 'Conecte-se ao servidor para concluir o pedido de exclusão de conta.',
      );
    }
  }
}
