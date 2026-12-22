import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  sha256Hex,
  signAuthorization,
  type SigningKeyPair,
  type SignedSendAuthorization,
} from '../../../../../packages/ble-protocol/src/crypto.ts';
import { TamperEvidentAuditLog } from '../../domain/audit.ts';
import {
  DomainError,
  makePairKey,
  type AppConfig,
  type CircleSessionRecord,
  type Locale,
  type NoteKind,
  type SharedIntent,
} from '../../domain/types.ts';
import type { ModerationProviderPort, ModerationReasonCode } from '../moderation/moderationService.ts';
import type { NoteCategory } from '../rules/rulesEngine.ts';
import type { ClockPort, PresenceStorePort, StoragePort } from '../../ports/repositories.ts';

export interface StartSessionInput {
  accountId: string;
  approximateCellId: string;
  bleEphemeralPublicKeyBase64: string;
  explicitPresenceConsent: boolean;
}

export interface StartSessionOutput {
  sessionId: string;
  rotatingBleToken: string;
  tokenRotatesAt: string;
  heartbeatExpiresAt: string;
  sessionExpiresAt: string;
}

export interface NearbyPeerView {
  sessionId: string;
  nickname: string;
  avatarId: string;
  interests: string[];
  sharedIntent: SharedIntent;
  bleEphemeralPublicKeyBase64: string;
  observedBleToken: string;
  hasApprovedDetailPhoto: boolean;
}

export interface AuthorizeNoteInput {
  senderAccountId: string;
  messageId: string;
  senderSessionId: string;
  recipientSessionId: string;
  kind: NoteKind;
  category?: NoteCategory;
  body: string;
  locale: Locale;
}

export interface AuthorizeNoteOutput {
  status: 'APPROVED' | 'HELD' | 'UNAVAILABLE';
  authorization?: SignedSendAuthorization & { recipientBlePublicKeyBase64: string };
  moderationFeedback?: {
    reasonCode: ModerationReasonCode;
    privateMessage: string;
    gentleSuggestion: string;
    canRequestHumanReview: boolean;
  };
}

function generateOpaqueBleToken(): string {
  // 16 bytes opacos (32 hex chars) — zero metadados de perfil, conta ou aparelho
  return randomBytes(16).toString('hex');
}

function validateApproximateCellId(cellId: string): void {
  // Impede envio acidental de coordenadas exatas lat/lng no campo de célula aproximada
  if (!/^[a-zA-Z0-9_-]{4,32}$/.test(cellId)) {
    throw new DomainError(
      400,
      'INVALID_APPROXIMATE_CELL',
      'A célula aproximada deve ser um identificador de área grossa (4–32 caracteres alfanuméricos), nunca coordenadas exatas.',
    );
  }
}

export class CircleService {
  private readonly storage: StoragePort;
  private readonly presence: PresenceStorePort;
  private readonly moderation: ModerationProviderPort;
  private readonly clock: ClockPort;
  private readonly config: AppConfig;
  private readonly signingKeys: SigningKeyPair;
  private readonly audit: TamperEvidentAuditLog;
  private readonly isAccountInExclusiveRomance: (accountId: string) => boolean;

  constructor(deps: {
    storage: StoragePort;
    presence: PresenceStorePort;
    moderation: ModerationProviderPort;
    clock: ClockPort;
    config: AppConfig;
    signingKeys: SigningKeyPair;
    audit: TamperEvidentAuditLog;
    isAccountInExclusiveRomance?: (accountId: string) => boolean;
  }) {
    this.storage = deps.storage;
    this.presence = deps.presence;
    this.moderation = deps.moderation;
    this.clock = deps.clock;
    this.config = deps.config;
    this.signingKeys = deps.signingKeys;
    this.audit = deps.audit;
    this.isAccountInExclusiveRomance = deps.isAccountInExclusiveRomance ?? (() => false);
  }

  getPublicSigningKey(): { keyId: string; algorithm: 'Ed25519'; publicKeyPem: string } {
    return {
      keyId: this.signingKeys.keyId,
      algorithm: 'Ed25519',
      publicKeyPem: this.signingKeys.publicKeyPem,
    };
  }

  async startSession(input: StartSessionInput): Promise<StartSessionOutput> {
    if (input.explicitPresenceConsent !== true) {
      throw new DomainError(
        400,
        'PRESENCE_CONSENT_REQUIRED',
        'A presença no Círculo inicia desligada e exige aceite explícito.',
      );
    }
    validateApproximateCellId(input.approximateCellId);

    const account = await this.storage.getAccount(input.accountId);
    if (!account || account.status !== 'ACTIVE') {
      throw new DomainError(403, 'ACCOUNT_INELIGIBLE', 'Conta não elegível para entrar no Círculo.');
    }
    if (!account.contactVerified) {
      throw new DomainError(403, 'CONTACT_UNVERIFIED', 'Verificação de contato pendente.');
    }
    if (this.config.requireAgeVerification18Plus && account.ageStatus !== 'VERIFIED_18_PLUS') {
      throw new DomainError(
        403,
        'AGE_VERIFICATION_REQUIRED',
        'A entrada no Círculo exige confirmação etária 18+.',
      );
    }
    if (account.consentVersion !== this.config.requiredConsentVersion) {
      throw new DomainError(403, 'CONSENT_OUTDATED', 'Aceite dos termos vigentes necessário.');
    }

    const nowMs = this.clock.nowMs();
    const sessionId = randomUUID();
    const sessionExpiresAtMs = nowMs + this.config.circleSessionTtlMs;
    const heartbeatExpiresAtMs = Math.min(
      sessionExpiresAtMs,
      nowMs + this.config.presenceHeartbeatTtlMs,
    );
    const tokenRotatesAtMs = nowMs + this.config.tokenRotationIntervalMs;
    const rotatingBleToken = generateOpaqueBleToken();

    const sessionRecord: CircleSessionRecord = {
      sessionId,
      accountId: account.accountId,
      status: 'ACTIVE',
      blePublicKeyBase64: input.bleEphemeralPublicKeyBase64,
      startedAtMs: nowMs,
      expiresAtMs: sessionExpiresAtMs,
      endedAtMs: null,
    };

    await this.storage.createSession(sessionRecord);
    await this.presence.upsertPresence({
      sessionId,
      accountId: account.accountId,
      approximateCellId: input.approximateCellId,
      rotatingBleToken,
      previousBleToken: null,
      tokenRotatesAtMs,
      heartbeatExpiresAtMs,
      sessionExpiresAtMs,
      foreground: true,
    });

    this.audit.append({
      occurredAtMs: nowMs,
      actorType: 'USER',
      actorId: account.accountId,
      action: 'CIRCLE_SESSION_STARTED',
      resourceType: 'circle_session',
      resourceId: sessionId,
      metadata: {
        region: this.config.region,
        expiresAt: new Date(sessionExpiresAtMs).toISOString(),
      },
    });

    return {
      sessionId,
      rotatingBleToken,
      tokenRotatesAt: new Date(tokenRotatesAtMs).toISOString(),
      heartbeatExpiresAt: new Date(heartbeatExpiresAtMs).toISOString(),
      sessionExpiresAt: new Date(sessionExpiresAtMs).toISOString(),
    };
  }

  async heartbeatSession(params: {
    accountId: string;
    sessionId: string;
    approximateCellId: string;
    foreground: boolean;
  }): Promise<StartSessionOutput | { status: 'PAUSED_BACKGROUND' }> {
    validateApproximateCellId(params.approximateCellId);
    const nowMs = this.clock.nowMs();
    const session = await this.storage.getSession(params.sessionId);

    if (!session || session.accountId !== params.accountId) {
      throw new DomainError(404, 'SESSION_NOT_FOUND', 'Sessão não encontrada.');
    }
    if (session.status !== 'ACTIVE' || nowMs > session.expiresAtMs) {
      await this.endSession({ accountId: params.accountId, sessionId: params.sessionId, reason: 'EXPIRED' });
      throw new DomainError(409, 'SESSION_EXPIRED', 'Sessão encerrada ou expirada.');
    }

    // Piloto restrito ao primeiro plano (§3.3): ao ir para segundo plano, pausa imediatamente e não reativa sem escolha
    if (!params.foreground) {
      await this.endSession({ accountId: params.accountId, sessionId: params.sessionId, reason: 'PAUSED' });
      return { status: 'PAUSED_BACKGROUND' };
    }

    const currentPresence = await this.presence.getPresenceBySessionId(params.sessionId, nowMs);
    if (!currentPresence) {
      await this.endSession({ accountId: params.accountId, sessionId: params.sessionId, reason: 'EXPIRED' });
      throw new DomainError(409, 'PRESENCE_STALE', 'Presença expirou por ausência de confirmação.');
    }

    const shouldRotate = nowMs >= currentPresence.tokenRotatesAtMs;
    const nextToken = shouldRotate ? generateOpaqueBleToken() : currentPresence.rotatingBleToken;
    const previousToken = shouldRotate ? currentPresence.rotatingBleToken : currentPresence.previousBleToken;
    const nextRotateAtMs = shouldRotate
      ? nowMs + this.config.tokenRotationIntervalMs
      : currentPresence.tokenRotatesAtMs;
    const heartbeatExpiresAtMs = Math.min(
      session.expiresAtMs,
      nowMs + this.config.presenceHeartbeatTtlMs,
    );

    await this.presence.upsertPresence({
      ...currentPresence,
      approximateCellId: params.approximateCellId,
      rotatingBleToken: nextToken,
      previousBleToken: previousToken,
      tokenRotatesAtMs: nextRotateAtMs,
      heartbeatExpiresAtMs,
      foreground: true,
    });

    return {
      sessionId: session.sessionId,
      rotatingBleToken: nextToken,
      tokenRotatesAt: new Date(nextRotateAtMs).toISOString(),
      heartbeatExpiresAt: new Date(heartbeatExpiresAtMs).toISOString(),
      sessionExpiresAt: new Date(session.expiresAtMs).toISOString(),
    };
  }

  async endSession(params: {
    accountId: string;
    sessionId: string;
    reason?: 'PAUSED' | 'ENDED' | 'EXPIRED';
  }): Promise<{ ended: true; invalidatedInvites: number; revokedAuthorizations: number }> {
    const nowMs = this.clock.nowMs();
    const session = await this.storage.getSession(params.sessionId);
    if (!session || session.accountId !== params.accountId) {
      throw new DomainError(404, 'SESSION_NOT_FOUND', 'Sessão não encontrada.');
    }

    const finalStatus = params.reason ?? 'ENDED';
    await this.presence.removePresence(params.sessionId);
    await this.storage.updateSessionStatus(params.sessionId, finalStatus, nowMs);
    const invalidatedInvites = await this.storage.invalidatePendingBondInvitesForSession(params.sessionId);
    const revokedAuthorizations = await this.storage.revokeAuthorizationsForSession(params.sessionId);

    this.audit.append({
      occurredAtMs: nowMs,
      actorType: 'USER',
      actorId: params.accountId,
      action: 'CIRCLE_SESSION_ENDED',
      resourceType: 'circle_session',
      resourceId: params.sessionId,
      metadata: { finalStatus, invalidatedInvites, revokedAuthorizations },
    });

    return { ended: true, invalidatedInvites, revokedAuthorizations };
  }

  async discoverNearby(params: {
    accountId: string;
    sessionId: string;
    observedBleTokens: readonly string[];
  }): Promise<{ orderingNote: string; peers: NearbyPeerView[] }> {
    const nowMs = this.clock.nowMs();
    const callerSession = await this.storage.getSession(params.sessionId);
    if (!callerSession || callerSession.accountId !== params.accountId || callerSession.status !== 'ACTIVE') {
      throw new DomainError(409, 'SESSION_NOT_ACTIVE', 'Entre no Círculo antes de buscar pessoas por perto.');
    }

    const callerPresence = await this.presence.getPresenceBySessionId(params.sessionId, nowMs);
    if (!callerPresence) {
      throw new DomainError(409, 'PRESENCE_NOT_ACTIVE', 'Presença expirada ou pausada.');
    }

    const callerAccount = await this.storage.getAccount(params.accountId);
    if (!callerAccount || callerAccount.status !== 'ACTIVE') {
      throw new DomainError(403, 'ACCOUNT_INELIGIBLE', 'Conta não elegível.');
    }

    const candidates = await this.presence.findActiveByCellAndTokens(
      callerPresence.approximateCellId,
      params.observedBleTokens,
      nowMs,
    );

    const peers: NearbyPeerView[] = [];
    for (const candidate of candidates) {
      if (candidate.accountId === params.accountId) continue;

      // Fonte de verdade de bloqueios no StoragePort (nunca só cache)
      const blocked = await this.storage.isBlockedEitherWay(params.accountId, candidate.accountId);
      if (blocked) continue;

      const peerSession = await this.storage.getSession(candidate.sessionId);
      if (!peerSession || peerSession.status !== 'ACTIVE' || nowMs > peerSession.expiresAtMs) {
        continue;
      }

      const peerAccount = await this.storage.getAccount(candidate.accountId);
      if (!peerAccount || peerAccount.status !== 'ACTIVE') continue;
      if (this.config.requireAgeVerification18Plus && peerAccount.ageStatus !== 'VERIFIED_18_PLUS') {
        continue;
      }

      // Modo namoro somente se flag do servidor estiver ativa, ambos escolheram mutuamente
      // E nenhum dos dois já possui um Laço de Romance exclusivo ativo (ADR-007)
      const mutualDating =
        this.config.datingModeEnabled &&
        callerAccount.openToDating &&
        peerAccount.openToDating &&
        !this.isAccountInExclusiveRomance(callerAccount.accountId) &&
        !this.isAccountInExclusiveRomance(peerAccount.accountId);

      const matchedToken =
        params.observedBleTokens.find((obs) => {
          const low = obs.trim().toLowerCase();
          const cur = candidate.rotatingBleToken.toLowerCase();
          return low.length >= 16 && (cur === low || cur.startsWith(low) || low.startsWith(cur));
        }) ?? candidate.rotatingBleToken;

      peers.push({
        sessionId: peerSession.sessionId,
        nickname: peerAccount.nickname,
        avatarId: peerAccount.avatarId,
        interests: [...peerAccount.interests],
        sharedIntent: mutualDating ? 'FRIENDSHIP_AND_DATING' : 'FRIENDSHIP',
        bleEphemeralPublicKeyBase64: peerSession.blePublicKeyBase64,
        observedBleToken: matchedToken,
        hasApprovedDetailPhoto: peerAccount.hasApprovedDetailPhoto,
      });
    }

    // Ordenação neutra determinística por hash da sessão (NUNCA por RSSI, sinal ou ordem de entrada)
    peers.sort((a, b) => {
      const ha = createHash('sha256').update(`${params.sessionId}:${a.sessionId}`).digest('hex');
      const hb = createHash('sha256').update(`${params.sessionId}:${b.sessionId}`).digest('hex');
      return ha.localeCompare(hb);
    });

    return {
      orderingNote: 'A ordem não indica distância ou intensidade de sinal.',
      peers,
    };
  }

  async authorizeNoteForBle(input: AuthorizeNoteInput): Promise<AuthorizeNoteOutput> {
    const nowMs = this.clock.nowMs();

    // Idempotência: se o mesmo messageId já tem autorização ativa e não expirada, não gera duplicata
    const existingAuth = await this.storage.getSendAuthorizationByMessageId(input.messageId);
    if (existingAuth) {
      throw new DomainError(409, 'DUPLICATE_MESSAGE_ID', 'Identificador de mensagem já utilizado.');
    }

    const senderSession = await this.storage.getSession(input.senderSessionId);
    const recipientSession = await this.storage.getSession(input.recipientSessionId);

    if (!senderSession || senderSession.accountId !== input.senderAccountId || senderSession.status !== 'ACTIVE') {
      throw new DomainError(409, 'SENDER_SESSION_INACTIVE', 'Sua sessão no Círculo não está ativa.');
    }

    // Não revelar motivo específico de indisponibilidade do destinatário (bloqueio, saída ou recusa) (§3.6)
    if (!recipientSession || recipientSession.status !== 'ACTIVE' || nowMs > recipientSession.expiresAtMs) {
      return { status: 'UNAVAILABLE' };
    }
    if (senderSession.accountId === recipientSession.accountId) {
      throw new DomainError(400, 'SELF_MESSAGE_FORBIDDEN', 'Não é possível enviar recado para si mesmo.');
    }

    const senderPresence = await this.presence.getPresenceBySessionId(senderSession.sessionId, nowMs);
    const recipientPresence = await this.presence.getPresenceBySessionId(recipientSession.sessionId, nowMs);
    if (
      !senderPresence ||
      !recipientPresence ||
      senderPresence.approximateCellId !== recipientPresence.approximateCellId
    ) {
      return { status: 'UNAVAILABLE' };
    }

    const senderAccount = await this.storage.getAccount(senderSession.accountId);
    const recipientAccount = await this.storage.getAccount(recipientSession.accountId);
    if (
      !senderAccount ||
      !recipientAccount ||
      senderAccount.status !== 'ACTIVE' ||
      recipientAccount.status !== 'ACTIVE'
    ) {
      return { status: 'UNAVAILABLE' };
    }
    if (
      this.config.requireAgeVerification18Plus &&
      (senderAccount.ageStatus !== 'VERIFIED_18_PLUS' ||
        recipientAccount.ageStatus !== 'VERIFIED_18_PLUS')
    ) {
      return { status: 'UNAVAILABLE' };
    }

    // Bloqueio bidirecional consultado na fonte de verdade persistente — sem revelar motivo ao remetente
    const blocked = await this.storage.isBlockedEitherWay(
      senderAccount.accountId,
      recipientAccount.accountId,
    );
    if (blocked) {
      return { status: 'UNAVAILABLE' };
    }

    // Regra de contato (§3.6): 1 primeiro recado por dupla até resposta (inclusive entre sessões); recusa bloqueia novas tentativas
    const pairKey = makePairKey(senderAccount.accountId, recipientAccount.accountId);
    const pairState = await this.storage.getPairContactState(pairKey);

    if (pairState?.status === 'DECLINED') {
      return { status: 'UNAVAILABLE' };
    }

    if (input.kind === 'FIRST_NOTE') {
      if (
        pairState &&
        pairState.status === 'FIRST_NOTE_PENDING_REPLY' &&
        pairState.initiatorAccountId === senderAccount.accountId
      ) {
        return { status: 'UNAVAILABLE' };
      }
    } else {
      // REPLY só é válida se existe um FIRST_NOTE recebido da outra pessoa ou conversa recíproca ativa
      if (!pairState) {
        return { status: 'UNAVAILABLE' };
      }
      if (
        pairState.status === 'FIRST_NOTE_PENDING_REPLY' &&
        pairState.initiatorAccountId === senderAccount.accountId
      ) {
        // Remetente original tentando mandar segundo recado disfarçado de resposta antes do outro responder
        return { status: 'UNAVAILABLE' };
      }
    }

    // Triagem de moderação obrigatória no servidor (PT-BR / EN-US, fail-closed)
    // Blindagem ADR-007: se destinatário ou remetente já possui Laço de Romance exclusivo (1:1),
    // ou se modo Romance está desligado / não é mútuo, bloquear mensagens de cunho romântico.
    const eitherInExclusiveRomance =
      this.isAccountInExclusiveRomance(recipientAccount.accountId) ||
      this.isAccountInExclusiveRomance(senderAccount.accountId);
    const mutualRomanceOpen =
      this.config.datingModeEnabled &&
      senderAccount.openToDating &&
      recipientAccount.openToDating &&
      !eitherInExclusiveRomance;

    const declaredCategory: NoteCategory = input.category ?? 'FRIENDSHIP';
    if (
      (declaredCategory === 'FLIRT' || declaredCategory === 'ROMANCE') &&
      !mutualRomanceOpen
    ) {
      return {
        status: 'HELD',
        moderationFeedback: {
          reasonCode: eitherInExclusiveRomance
            ? 'RECIPIENT_IN_EXCLUSIVE_ROMANCE_BOND'
            : 'ROMANTIC_CONTENT_NOT_ALLOWED_IN_FRIENDSHIP',
          privateMessage:
            input.locale === 'en-US'
              ? 'Flirt or romance notes are not available for this contact right now.'
              : 'Recadinhos de flerte ou romance não estão disponíveis para este contato.',
          gentleSuggestion:
            input.locale === 'en-US'
              ? 'You can still send a friendly or family-style note.'
              : 'Você ainda pode enviar um recadinho gentil de amizade ou familiar.',
          canRequestHumanReview: false,
        },
      };
    }

    const moderation = await this.moderation.moderateNote({
      text: input.body,
      locale: input.locale,
      maxGraphemes: this.config.noteMaxGraphemes,
      context: {
        disallowRomanticContent: !mutualRomanceOpen,
        romanticRestrictionContext: eitherInExclusiveRomance
          ? 'EXCLUSIVE_ROMANCE_PROTECTION'
          : 'FRIENDSHIP_BOND',
        declaredCategory,
        enforceSemanticCategoryCheck: true,
      },
    });

    if (moderation.decision !== 'ALLOW') {
      this.audit.append({
        occurredAtMs: nowMs,
        actorType: 'SYSTEM',
        actorId: 'moderation-engine',
        action: 'NOTE_HELD_BY_MODERATION',
        resourceType: 'note_authorization',
        resourceId: input.messageId,
        metadata: {
          reasonCode: moderation.reasonCode ?? 'UNKNOWN',
          graphemeCount: moderation.graphemeCount,
          locale: input.locale,
          // ATENÇÃO: corpo do recado NUNCA é gravado aqui!
        },
      });

      return {
        status: 'HELD',
        moderationFeedback: {
          reasonCode: moderation.reasonCode!,
          privateMessage: moderation.privateMessage!,
          gentleSuggestion: moderation.gentleSuggestion!,
          canRequestHumanReview: moderation.canRequestHumanReview,
        },
      };
    }

    const authorizationId = randomUUID();
    const expiresAtMs = Math.min(
      nowMs + this.config.sendTokenTtlMs,
      senderSession.expiresAtMs,
      recipientSession.expiresAtMs,
    );
    const bodySha256 = sha256Hex(moderation.normalizedText);

    const signed = signAuthorization(
      {
        authorizationId,
        messageId: input.messageId,
        senderSessionId: senderSession.sessionId,
        recipientSessionId: recipientSession.sessionId,
        noteKind: input.kind,
        bodySha256,
        issuedAt: new Date(nowMs).toISOString(),
        expiresAt: new Date(expiresAtMs).toISOString(),
        keyId: this.signingKeys.keyId,
      },
      this.signingKeys.privateKeyPem,
    );

    await this.storage.createSendAuthorization({
      authorizationId,
      messageId: input.messageId,
      senderAccountId: senderAccount.accountId,
      recipientAccountId: recipientAccount.accountId,
      senderSessionId: senderSession.sessionId,
      recipientSessionId: recipientSession.sessionId,
      noteKind: input.kind,
      bodySha256,
      status: 'ISSUED',
      issuedAtMs: nowMs,
      expiresAtMs,
      consumedAtMs: null,
    });

    this.audit.append({
      occurredAtMs: nowMs,
      actorType: 'USER',
      actorId: senderAccount.accountId,
      action: 'NOTE_SEND_AUTHORIZED',
      resourceType: 'send_authorization',
      resourceId: authorizationId,
      metadata: {
        messageId: input.messageId,
        noteKind: input.kind,
        graphemeCount: moderation.graphemeCount,
        // Corpo do recado NUNCA registrado
      },
    });

    return {
      status: 'APPROVED',
      authorization: {
        ...signed,
        recipientBlePublicKeyBase64: recipientSession.blePublicKeyBase64,
      },
    };
  }

  async confirmDeliveryReceipt(params: {
    recipientAccountId: string;
    authorizationId: string;
    messageId: string;
    recipientSessionId: string;
    bodySha256: string;
  }): Promise<{ receiptId: string; deliveredAt: string; alreadyConfirmed: boolean }> {
    const nowMs = this.clock.nowMs();

    // Idempotência para o mesmo destinatário reenviando confirmação de rede
    const existingReceipt = await this.storage.getDeliveryReceiptByMessageId(params.messageId);
    if (existingReceipt && existingReceipt.recipientSessionId === params.recipientSessionId) {
      return {
        receiptId: existingReceipt.receiptId,
        deliveredAt: new Date(existingReceipt.deliveredAtMs).toISOString(),
        alreadyConfirmed: true,
      };
    }

    const auth = await this.storage.getSendAuthorizationById(params.authorizationId);
    if (!auth) {
      throw new DomainError(404, 'AUTHORIZATION_NOT_FOUND', 'Autorização não encontrada.');
    }
    if (
      auth.recipientAccountId !== params.recipientAccountId ||
      auth.recipientSessionId !== params.recipientSessionId ||
      auth.messageId !== params.messageId
    ) {
      throw new DomainError(403, 'AUTHORIZATION_MISMATCH', 'Autorização não pertence a este destinatário.');
    }
    if (auth.bodySha256 !== params.bodySha256) {
      throw new DomainError(409, 'BODY_HASH_MISMATCH', 'Hash do texto diverge da autorização.');
    }
    if (auth.status !== 'ISSUED' || nowMs > auth.expiresAtMs) {
      throw new DomainError(409, 'AUTHORIZATION_UNUSABLE', 'Autorização já consumida, revogada ou expirada.');
    }

    // Revalidar bloqueio e sessões no recebimento (corrida de bloqueio durante o envio)
    const blocked = await this.storage.isBlockedEitherWay(
      auth.senderAccountId,
      auth.recipientAccountId,
    );
    if (blocked) {
      throw new DomainError(409, 'DELIVERY_BLOCKED', 'Entrega bloqueada pela política de proteção.');
    }

    const recipientSession = await this.storage.getSession(auth.recipientSessionId);
    const senderSession = await this.storage.getSession(auth.senderSessionId);
    if (
      !recipientSession ||
      recipientSession.status !== 'ACTIVE' ||
      !senderSession ||
      senderSession.status !== 'ACTIVE'
    ) {
      throw new DomainError(409, 'SESSION_ENDED', 'Sessão encerrada antes da confirmação.');
    }

    const consumed = await this.storage.consumeSendAuthorization(auth.authorizationId, nowMs);
    if (!consumed) {
      throw new DomainError(409, 'AUTHORIZATION_ALREADY_CONSUMED', 'Autorização já foi utilizada.');
    }

    const receiptId = randomUUID();
    await this.storage.saveDeliveryReceipt({
      receiptId,
      authorizationId: auth.authorizationId,
      messageId: auth.messageId,
      recipientSessionId: auth.recipientSessionId,
      deliveredAtMs: nowMs,
    });

    // Atualiza máquina de estados da dupla
    const pairKey = makePairKey(auth.senderAccountId, auth.recipientAccountId);
    const accountAId =
      auth.senderAccountId < auth.recipientAccountId ? auth.senderAccountId : auth.recipientAccountId;
    const accountBId =
      auth.senderAccountId < auth.recipientAccountId ? auth.recipientAccountId : auth.senderAccountId;

    if (auth.noteKind === 'FIRST_NOTE') {
      await this.storage.upsertPairContactState({
        pairKey,
        accountAId,
        accountBId,
        initiatorAccountId: auth.senderAccountId,
        status: 'FIRST_NOTE_PENDING_REPLY',
        updatedAtMs: nowMs,
      });
    } else {
      await this.storage.upsertPairContactState({
        pairKey,
        accountAId,
        accountBId,
        initiatorAccountId: auth.recipientAccountId,
        status: 'RECIPROCAL',
        updatedAtMs: nowMs,
      });
    }

    this.audit.append({
      occurredAtMs: nowMs,
      actorType: 'USER',
      actorId: params.recipientAccountId,
      action: 'NOTE_DELIVERED_TO_DEVICE',
      resourceType: 'delivery_receipt',
      resourceId: receiptId,
      metadata: {
        messageId: auth.messageId,
        noteKind: auth.noteKind,
      },
    });

    return {
      receiptId,
      deliveredAt: new Date(nowMs).toISOString(),
      alreadyConfirmed: false,
    };
  }

  async declineFirstNote(params: {
    recipientAccountId: string;
    messageId: string;
    recipientSessionId: string;
  }): Promise<{ declined: true }> {
    const nowMs = this.clock.nowMs();
    const auth = await this.storage.getSendAuthorizationByMessageId(params.messageId);
    if (
      !auth ||
      auth.recipientAccountId !== params.recipientAccountId ||
      auth.recipientSessionId !== params.recipientSessionId
    ) {
      throw new DomainError(404, 'NOTE_NOT_FOUND', 'Recado não encontrado para recusa.');
    }

    const pairKey = makePairKey(auth.senderAccountId, auth.recipientAccountId);
    const accountAId =
      auth.senderAccountId < auth.recipientAccountId ? auth.senderAccountId : auth.recipientAccountId;
    const accountBId =
      auth.senderAccountId < auth.recipientAccountId ? auth.recipientAccountId : auth.senderAccountId;

    await this.storage.upsertPairContactState({
      pairKey,
      accountAId,
      accountBId,
      initiatorAccountId: auth.senderAccountId,
      status: 'DECLINED',
      updatedAtMs: nowMs,
    });

    this.audit.append({
      occurredAtMs: nowMs,
      actorType: 'USER',
      actorId: params.recipientAccountId,
      action: 'FIRST_NOTE_DECLINED_SILENTLY',
      resourceType: 'pair_contact_state',
      resourceId: pairKey,
    });

    return { declined: true };
  }

  async blockPeerBySession(params: {
    blockerAccountId: string;
    targetSessionId: string;
  }): Promise<{ blocked: true }> {
    const nowMs = this.clock.nowMs();
    const targetSession = await this.storage.getSession(params.targetSessionId);
    if (!targetSession) {
      throw new DomainError(404, 'TARGET_NOT_FOUND', 'Contato não encontrado.');
    }
    if (targetSession.accountId === params.blockerAccountId) {
      throw new DomainError(400, 'CANNOT_BLOCK_SELF', 'Não é possível bloquear a própria conta.');
    }

    await this.storage.addBlock(params.blockerAccountId, targetSession.accountId, nowMs);
    await this.storage.revokeAuthorizationsForSession(targetSession.sessionId);

    this.audit.append({
      occurredAtMs: nowMs,
      actorType: 'USER',
      actorId: params.blockerAccountId,
      action: 'USER_BLOCKED_BIDIRECTIONALLY',
      resourceType: 'block',
      resourceId: makePairKey(params.blockerAccountId, targetSession.accountId),
    });

    return { blocked: true };
  }
}
