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

/// Cliente HTTP minimalista usando apenas `dart:io` (zero SDKs de rastreamento ou analytics).
class NapkinApiClient {
  NapkinApiClient({
    this.baseUrl = 'http://192.168.1.3:3000',
    this.bearerToken,
    this.timeout = const Duration(seconds: 6),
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
        status: 'ERROR',
        errorMessage: (data['message'] as String?) ?? 'Não foi possível enviar o recadinho agora.',
      );
    } catch (_) {
      return const BondSendResult(
        status: 'ERROR',
        errorMessage: 'Sem conexão com o servidor para moderação e envio do Laço.',
      );
    }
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
