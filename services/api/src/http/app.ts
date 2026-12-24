import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import {
  generateSigningKeyPair,
  type SigningKeyPair,
} from '../../../../packages/ble-protocol/src/crypto.ts';
import { DurableStateStore } from '../adapters/file/durableStateStore.ts';
import { InMemoryPresenceAdapter } from '../adapters/memory/inMemoryPresence.ts';
import { InMemoryStorageAdapter } from '../adapters/memory/inMemoryStorage.ts';
import { TamperEvidentAuditLog } from '../domain/audit.ts';
import {
  DEFAULT_APP_CONFIG,
  DomainError,
  type AppConfig,
  type AvatarId,
  type Locale,
  type NoteKind,
} from '../domain/types.ts';
import {
  BondsService,
  type PositiveReactionCode,
  type RomanceStage,
} from '../modules/bonds/bondsService.ts';
import { DetailMediaService, LocalDeterministicMediaInspector } from '../modules/media/mediaService.ts';
import {
  HybridLocalModerationProvider,
  type NoteCategory,
} from '../modules/moderation/moderationService.ts';
import { CircleService } from '../modules/presence/circleService.ts';
import { BusinessRulesRegistry } from '../modules/rules/rulesEngine.ts';
import {
  SafetyAndDsarService,
  type ReportReasonCode,
} from '../modules/safety/safetyAndDsarService.ts';
import { SystemClock, type ClockPort, type PresenceStorePort, type StoragePort } from '../ports/repositories.ts';

export interface ApiRuntime {
  server: Server;
  circleService: CircleService;
  bondsService: BondsService;
  mediaService: DetailMediaService;
  safetyService: SafetyAndDsarService;
  rulesRegistry: BusinessRulesRegistry;
  storage: StoragePort;
  presence: PresenceStorePort;
  moderation: HybridLocalModerationProvider;
  audit: TamperEvidentAuditLog;
  config: AppConfig;
  signingKeys: SigningKeyPair;
  setAcceptingNewCircleEntries: (accepting: boolean) => void;
  flushState: () => void;
}

const MAX_BODY_BYTES = 16 * 1024;

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > MAX_BODY_BYTES) {
      throw new DomainError(413, 'PAYLOAD_TOO_LARGE', 'Corpo da requisição excede o limite permitido.');
    }
    chunks.push(buf);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new DomainError(400, 'INVALID_JSON', 'JSON inválido no corpo da requisição.');
  }
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(payload);
}

function logDevHttpOutcome(
  isProduction: boolean,
  method: string,
  path: string,
  statusCode: number,
  extra?: Record<string, unknown>,
): void {
  if (isProduction) return;
  // Nunca registra corpo de recado, apelido, token BLE ou coordenadas
  console.log(
    JSON.stringify({
      event: 'dev_http_trace',
      method,
      path,
      statusCode,
      ...(extra ?? {}),
    }),
  );
}

/**
 * Autenticação de desenvolvimento/teste local da fatia 1:
 * aceita `Authorization: Bearer dev:<accountId>` apenas em ambiente não produtivo.
 * Em homologação/produção é substituída por validação JWT/OIDC (JWKS + revogação).
 */
function extractAuthenticatedAccountId(req: IncomingMessage, isProduction: boolean): string {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    throw new DomainError(401, 'UNAUTHORIZED', 'Credencial Bearer obrigatória.');
  }
  const token = header.slice('Bearer '.length).trim();
  if (!isProduction && token.startsWith('dev:')) {
    const accountId = token.slice('dev:'.length).trim();
    if (accountId.length > 0) return accountId;
  }
  throw new DomainError(401, 'INVALID_TOKEN', 'Token de autenticação inválido.');
}

export function createNapkinNoteApi(options?: {
  config?: Partial<AppConfig>;
  storage?: StoragePort;
  presence?: PresenceStorePort;
  moderation?: HybridLocalModerationProvider;
  clock?: ClockPort;
  signingKeys?: SigningKeyPair;
  audit?: TamperEvidentAuditLog;
  isProduction?: boolean;
  stateFilePath?: string;
}): ApiRuntime {
  const config: AppConfig = { ...DEFAULT_APP_CONFIG, ...(options?.config ?? {}) };
  const clock = options?.clock ?? new SystemClock();
  const durableStore = options?.stateFilePath ? new DurableStateStore(options.stateFilePath) : null;
  const inMemoryStorage =
    options?.storage instanceof InMemoryStorageAdapter
      ? options.storage
      : !options?.storage
        ? new InMemoryStorageAdapter({ durable: durableStore !== null })
        : null;
  const storage: StoragePort = options?.storage ?? inMemoryStorage!;
  const presence = options?.presence ?? new InMemoryPresenceAdapter(config.presenceStaleToleranceMs);
  const moderation = options?.moderation ?? new HybridLocalModerationProvider();
  const signingKeys = options?.signingKeys ?? generateSigningKeyPair('ed25519-local-slice1');
  const audit = options?.audit ?? new TamperEvidentAuditLog();
  const isProduction = options?.isProduction ?? false;

  let acceptingNewCircleEntries = true;

  const rulesRegistry = new BusinessRulesRegistry({
    audit,
    getNowMs: () => clock.nowMs(),
  });

  // Invariante de segurança protegido: não pode ser removido ou desativado via catálogo de regras
  rulesRegistry.registerRule(
    {
      id: 'safety-invariant-no-bypass',
      name: 'Proteção obrigatória 18+, moderação e bloqueios',
      scope: 'NOTE_SEND',
      priority: 1,
      enabled: true,
      safetyInvariant: true,
      description: 'Garante que alterações de regras de negócio nunca contornem proteção 18+, bloqueios ou moderação.',
      evaluate: () => ({ allowed: true }),
    },
    'system-bootstrap',
  );

  const bondsService = new BondsService({
    storage,
    moderation,
    clock,
    config,
    audit,
    rulesRegistry,
  });

  const circleService = new CircleService({
    storage,
    presence,
    moderation,
    clock,
    config,
    signingKeys,
    audit,
    isAccountInExclusiveRomance: (accountId) => bondsService.isAccountInExclusiveRomance(accountId),
  });

  const mediaService = new DetailMediaService({
    storage,
    inspector: new LocalDeterministicMediaInspector(),
    clock,
    audit,
  });

  const safetyService = new SafetyAndDsarService({
    storage,
    clock,
    audit,
  });

  const flushState = (): void => {
    if (!durableStore || !inMemoryStorage) return;
    durableStore.save({
      storage: inMemoryStorage.exportSnapshot(),
      bonds: bondsService.exportSnapshot(),
    });
  };

  if (durableStore && inMemoryStorage) {
    const restored = durableStore.load();
    if (restored) {
      inMemoryStorage.importSnapshot(restored.storage);
      bondsService.importSnapshot(restored.bonds);
    }
  }

  const server = createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    if (durableStore && (method === 'POST' || method === 'PATCH' || method === 'PUT' || method === 'DELETE')) {
      res.on('finish', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          try {
            flushState();
          } catch {
            // Falha de flush não derruba processo; será retentada na próxima mutação/shutdown
          }
        }
      });
    }
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const path = url.pathname;

      if (method === 'GET' && (path === '/v1/health' || path === '/healthz')) {
        sendJson(res, 200, {
          status: 'ok',
          region: config.region,
          adapters: {
            storage: storage.adapterName,
            presence: presence.adapterName,
            moderation: moderation.adapterName,
          },
          datingModeEnabled: config.datingModeEnabled,
          timestamp: new Date(clock.nowMs()).toISOString(),
        });
        return;
      }

      if (method === 'GET' && path === '/v1/keys/signing') {
        sendJson(res, 200, circleService.getPublicSigningKey());
        return;
      }

      // Rota exclusiva de teste local (Etapa 2 BLE): NUNCA habilitada em produção
      if (!isProduction && method === 'POST' && path === '/v1/dev/bootstrap-account') {
        const body = await readJsonBody(req);
        const requestedId = String(body.accountId ?? '').trim();
        if (!/^[a-zA-Z0-9_-]{4,64}$/.test(requestedId)) {
          throw new DomainError(400, 'INVALID_ACCOUNT_ID', 'Identificador de conta de teste inválido.');
        }
        const rawNick = String(body.nickname ?? 'Participante').trim().slice(0, 30) || 'Participante';
        const rawAvatar = String(body.avatarId ?? 'nappi');
        const avatarId: AvatarId =
          rawAvatar === 'nappi' || rawAvatar === 'notty' || rawAvatar === 'cacau' || rawAvatar === 'mel'
            ? rawAvatar
            : 'nappi';
        const existing = await storage.getAccount(requestedId);
        await storage.saveAccount({
          accountId: requestedId,
          regionCode: 'BR',
          status: 'ACTIVE',
          contactVerified: true,
          identityLevel: 'BASIC_CREDENTIAL',
          ageStatus: 'VERIFIED_18_PLUS',
          consentVersion: config.requiredConsentVersion,
          nickname: rawNick,
          avatarId,
          interests: existing?.interests ?? ['Café', 'Conversa gentil'],
          openToDating: false,
          locale: 'pt-BR',
          hasApprovedDetailPhoto: false,
        });
        sendJson(res, 200, {
          accountId: requestedId,
          bearerToken: `dev:${requestedId}`,
          nickname: rawNick,
          avatarId,
        });
        return;
      }

      // Rotas autenticadas
      const accountId = extractAuthenticatedAccountId(req, isProduction);

      if (method === 'POST' && path === '/v1/circle/sessions') {
        if (!acceptingNewCircleEntries) {
          throw new DomainError(
            503,
            'CIRCLE_ENTRIES_SUSPENDED',
            'Novas entradas no Círculo estão temporariamente suspensas por proteção operacional.',
          );
        }
        const body = await readJsonBody(req);
        const result = await circleService.startSession({
          accountId,
          approximateCellId: String(body.approximateCellId ?? ''),
          bleEphemeralPublicKeyBase64: String(body.bleEphemeralPublicKeyBase64 ?? ''),
          explicitPresenceConsent: body.explicitPresenceConsent === true,
        });
        logDevHttpOutcome(isProduction, method, path, 201, { sessionStarted: true });
        sendJson(res, 201, result);
        return;
      }

      const heartbeatMatch = /^\/v1\/circle\/sessions\/([^/]+)\/heartbeat$/.exec(path);
      if (method === 'POST' && heartbeatMatch) {
        const body = await readJsonBody(req);
        const result = await circleService.heartbeatSession({
          accountId,
          sessionId: heartbeatMatch[1]!,
          approximateCellId: String(body.approximateCellId ?? ''),
          foreground: body.foreground === true,
        });
        sendJson(res, 200, result);
        return;
      }

      const sessionMatch = /^\/v1\/circle\/sessions\/([^/]+)$/.exec(path);
      if (method === 'DELETE' && sessionMatch) {
        const result = await circleService.endSession({
          accountId,
          sessionId: sessionMatch[1]!,
          reason: 'ENDED',
        });
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && path === '/v1/circle/nearby') {
        const body = await readJsonBody(req);
        const observed = Array.isArray(body.observedBleTokens)
          ? body.observedBleTokens.map(String).slice(0, 50)
          : [];
        const result = await circleService.discoverNearby({
          accountId,
          sessionId: String(body.sessionId ?? ''),
          observedBleTokens: observed,
        });
        logDevHttpOutcome(isProduction, method, path, 200, {
          observedCount: observed.length,
          matchedPeers: result.peers.length,
        });
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && path === '/v1/notes/authorize') {
        const body = await readJsonBody(req);
        const kind: NoteKind = body.kind === 'REPLY' ? 'REPLY' : 'FIRST_NOTE';
        const locale: Locale = body.locale === 'en-US' ? 'en-US' : 'pt-BR';
        const rawCategory = typeof body.category === 'string' ? body.category : undefined;
        const category: NoteCategory | undefined =
          rawCategory === 'FRIENDSHIP' ||
          rawCategory === 'FAMILY' ||
          rawCategory === 'FLIRT' ||
          rawCategory === 'ROMANCE'
            ? rawCategory
            : undefined;
        const result = await circleService.authorizeNoteForBle({
          senderAccountId: accountId,
          messageId: String(body.messageId ?? ''),
          senderSessionId: String(body.senderSessionId ?? ''),
          recipientSessionId: String(body.recipientSessionId ?? ''),
          kind,
          ...(category ? { category } : {}),
          body: String(body.body ?? ''),
          locale,
        });
        logDevHttpOutcome(isProduction, method, path, 200, {
          authorizeStatus: result.status,
          kind,
          reasonCode: result.moderationFeedback?.reasonCode ?? null,
        });
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && path === '/v1/notes/receipts') {
        const body = await readJsonBody(req);
        const result = await circleService.confirmDeliveryReceipt({
          recipientAccountId: accountId,
          authorizationId: String(body.authorizationId ?? ''),
          messageId: String(body.messageId ?? ''),
          recipientSessionId: String(body.recipientSessionId ?? ''),
          bodySha256: String(body.bodySha256 ?? ''),
        });
        logDevHttpOutcome(isProduction, method, path, 200, { receiptConfirmed: true });
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && path === '/v1/notes/decline') {
        const body = await readJsonBody(req);
        const result = await circleService.declineFirstNote({
          recipientAccountId: accountId,
          messageId: String(body.messageId ?? ''),
          recipientSessionId: String(body.recipientSessionId ?? ''),
        });
        sendJson(res, 200, result);
        return;
      }

      if (method === 'GET' && path === '/v1/profile') {
        const account = await storage.getAccount(accountId);
        if (!account) {
          throw new DomainError(404, 'ACCOUNT_NOT_FOUND', 'Conta não encontrada.');
        }
        sendJson(res, 200, {
          accountId: account.accountId,
          regionCode: account.regionCode,
          status: account.status,
          ageStatus: account.ageStatus,
          nickname: account.nickname,
          avatarId: account.avatarId,
          interests: account.interests,
          locale: account.locale,
          hasApprovedDetailPhoto: account.hasApprovedDetailPhoto,
          careProgress: bondsService.getAccountCareProgress(accountId),
          datingModeEnabled: config.datingModeEnabled,
        });
        return;
      }

      if (method === 'PUT' && path === '/v1/profile') {
        const account = await storage.getAccount(accountId);
        if (!account || account.status !== 'ACTIVE') {
          throw new DomainError(404, 'ACCOUNT_NOT_FOUND', 'Conta não encontrada ou inativa.');
        }
        const body = await readJsonBody(req);
        const nextNickname = typeof body.nickname === 'string' ? body.nickname.trim() : account.nickname;
        if (nextNickname.length < 2 || nextNickname.length > 32) {
          throw new DomainError(400, 'INVALID_NICKNAME', 'Apelido deve ter entre 2 e 32 caracteres.');
        }
        const nickCheck = await moderation.moderateNote({
          text: nextNickname,
          locale: account.locale,
          maxGraphemes: 32,
        });
        if (nickCheck.decision !== 'ALLOW') {
          throw new DomainError(400, 'NICKNAME_MODERATED', 'Escolha outro apelido respeitoso e sem contatos externos.');
        }
        const rawAvatar = typeof body.avatarId === 'string' ? body.avatarId : account.avatarId;
        const avatarId: AvatarId =
          rawAvatar === 'nappi' || rawAvatar === 'notty' || rawAvatar === 'cacau' || rawAvatar === 'mel'
            ? rawAvatar
            : account.avatarId;
        const interests = Array.isArray(body.interests)
          ? body.interests.map((x) => String(x).trim()).filter(Boolean).slice(0, 6)
          : account.interests;

        const updated = { ...account, nickname: nextNickname, avatarId, interests };
        await storage.saveAccount(updated);
        sendJson(res, 200, {
          accountId: updated.accountId,
          nickname: updated.nickname,
          avatarId: updated.avatarId,
          interests: updated.interests,
        });
        return;
      }

      if (method === 'GET' && path === '/v1/rules') {
        sendJson(res, 200, {
          config: rulesRegistry.getConfig(),
          activeRules: rulesRegistry.listRules(),
        });
        return;
      }

      if (method === 'GET' && path === '/v1/bonds') {
        const locale: Locale = url.searchParams.get('locale') === 'en-US' ? 'en-US' : 'pt-BR';
        const rawViews = bondsService.listActiveBondsForUser(accountId, locale);
        const enrichedBonds = await Promise.all(
          rawViews.map(async (view) => {
            const peerAccountId =
              view.bond.accountAId === accountId ? view.bond.accountBId : view.bond.accountAId;
            const peerAccount = await storage.getAccount(peerAccountId);
            return {
              ...view,
              peerAccountId,
              peerNickname: peerAccount?.nickname ?? 'Participante',
              peerAvatarId: peerAccount?.avatarId ?? 'nappi',
            };
          }),
        );
        sendJson(res, 200, {
          bonds: enrichedBonds,
          careProgress: bondsService.getAccountCareProgress(accountId),
          cadenceConfig: rulesRegistry.getConfig().cadence,
        });
        return;
      }

      if (method === 'GET' && path === '/v1/bonds/invites') {
        const pending = bondsService.listPendingInvitesForUser(accountId);
        const enrichInvite = async (inv: (typeof pending.received)[number]) => {
          const peerAccountId =
            inv.inviterAccountId === accountId ? inv.inviteeAccountId : inv.inviterAccountId;
          const peer = await storage.getAccount(peerAccountId);
          return {
            ...inv,
            peerAccountId,
            peerNickname: peer?.nickname ?? 'Participante',
            peerAvatarId: peer?.avatarId ?? 'nappi',
            source: inv.circleSessionId.startsWith('code:') ? 'INVITE_CODE' : 'CIRCLE',
          };
        };
        sendJson(res, 200, {
          received: await Promise.all(pending.received.map(enrichInvite)),
          sent: await Promise.all(pending.sent.map(enrichInvite)),
        });
        return;
      }

      if (method === 'POST' && path === '/v1/bonds/invite-codes') {
        const record = bondsService.createEphemeralInviteCode(accountId);
        logDevHttpOutcome(isProduction, method, path, 201, { inviteCodeGenerated: true });
        sendJson(res, 201, record);
        return;
      }

      if (method === 'POST' && path === '/v1/bonds/invite-codes/redeem') {
        const body = await readJsonBody(req);
        const invite = await bondsService.redeemInviteCode({
          redeemerAccountId: accountId,
          code: String(body.code ?? ''),
        });
        logDevHttpOutcome(isProduction, method, path, 201, { inviteCodeRedeemed: true });
        sendJson(res, 201, invite);
        return;
      }

      if (method === 'POST' && path === '/v1/bonds/invites') {
        const body = await readJsonBody(req);
        let inviteeAccountId = String(body.inviteeAccountId ?? '').trim();
        const inviteeSessionId = String(body.inviteeSessionId ?? '').trim();
        if (!inviteeAccountId && inviteeSessionId) {
          const peerSession = await storage.getSession(inviteeSessionId);
          if (peerSession) {
            inviteeAccountId = peerSession.accountId;
          }
        }
        const invite = await bondsService.createBondInvite({
          inviterAccountId: accountId,
          inviteeAccountId,
          circleSessionId: String(body.circleSessionId ?? ''),
        });
        logDevHttpOutcome(isProduction, method, path, 201, { bondInviteCreated: true });
        sendJson(res, 201, invite);
        return;
      }

      const bondInviteRespondMatch = /^\/v1\/bonds\/invites\/([^/]+)\/respond$/.exec(path);
      if (method === 'POST' && bondInviteRespondMatch) {
        const body = await readJsonBody(req);
        const result = await bondsService.respondToInviteById({
          inviteId: bondInviteRespondMatch[1]!,
          responderAccountId: accountId,
          accept: body.accept === true,
        });
        logDevHttpOutcome(isProduction, method, path, 200, { bondInviteStatus: result.status });
        sendJson(res, 200, result);
        return;
      }

      const bondMessagesMatch = /^\/v1\/bonds\/([^/]+)\/messages$/.exec(path);
      if (method === 'GET' && bondMessagesMatch) {
        const messages = bondsService.getBondMessagesForMember(bondMessagesMatch[1]!, accountId);
        sendJson(res, 200, { messages });
        return;
      }
      if (method === 'POST' && bondMessagesMatch) {
        const body = await readJsonBody(req);
        const locale: Locale = body.locale === 'en-US' ? 'en-US' : 'pt-BR';
        const rawCategory = typeof body.category === 'string' ? body.category : undefined;
        const category: NoteCategory | undefined =
          rawCategory === 'FRIENDSHIP' ||
          rawCategory === 'FAMILY' ||
          rawCategory === 'FLIRT' ||
          rawCategory === 'ROMANCE'
            ? rawCategory
            : undefined;
        const result = await bondsService.sendBondMessage({
          bondId: bondMessagesMatch[1]!,
          senderAccountId: accountId,
          messageId: String(body.messageId ?? ''),
          body: String(body.body ?? ''),
          locale,
          ...(category ? { category } : {}),
        });
        sendJson(res, result.status === 'SENT_TO_SERVER' ? 201 : 200, result);
        return;
      }

      const bondReactionMatch = /^\/v1\/bonds\/([^/]+)\/reactions$/.exec(path);
      if (method === 'POST' && bondReactionMatch) {
        const body = await readJsonBody(req);
        const rawCode = String(body.reactionCode ?? 'GRATEFUL');
        const reactionCode: PositiveReactionCode =
          rawCode === 'WARM' || rawCode === 'ENCOURAGING' || rawCode === 'CARE' || rawCode === 'GRATEFUL'
            ? rawCode
            : 'GRATEFUL';
        const result = await bondsService.recordPositiveReaction({
          bondId: bondReactionMatch[1]!,
          messageId: String(body.messageId ?? ''),
          reactorAccountId: accountId,
          reactionCode,
        });
        sendJson(res, 200, result);
        return;
      }

      const bondFlirtMatch = /^\/v1\/bonds\/([^/]+)\/flirt$/.exec(path);
      if (method === 'POST' && bondFlirtMatch) {
        const body = await readJsonBody(req);
        const result = await bondsService.setCasualFlirtIntent({
          bondId: bondFlirtMatch[1]!,
          accountId,
          flirting: body.flirting === true,
        });
        sendJson(res, 200, result);
        return;
      }

      const bondRenewMatch = /^\/v1\/bonds\/([^/]+)\/renew$/.exec(path);
      if (method === 'POST' && bondRenewMatch) {
        const body = await readJsonBody(req);
        const peerAccountId = String(body.peerAccountId ?? '');
        const locale: Locale = body.locale === 'en-US' ? 'en-US' : 'pt-BR';
        const result = await bondsService.renewBond({
          bondId: bondRenewMatch[1]!,
          confirmedByAccountIds: [accountId, peerAccountId],
          locale,
          celebrationNoteAccepted: body.celebrationNoteAccepted === true,
        });
        sendJson(res, 200, result);
        return;
      }

      const bondEvolveMatch = /^\/v1\/bonds\/([^/]+)\/evolve$/.exec(path);
      if (method === 'POST' && bondEvolveMatch) {
        const body = await readJsonBody(req);
        const targetType = body.targetType === 'ROMANCE' ? 'ROMANCE' : 'FRIENDSHIP';
        const rawStage = typeof body.romanceStage === 'string' ? body.romanceStage : undefined;
        const romanceStage: RomanceStage | undefined =
          rawStage === 'DATING' || rawStage === 'ENGAGED' || rawStage === 'MARRIED'
            ? rawStage
            : undefined;
        const locale: Locale = body.locale === 'en-US' ? 'en-US' : 'pt-BR';
        const result = await bondsService.evolveCasualBond({
          bondId: bondEvolveMatch[1]!,
          targetType,
          ...(romanceStage ? { romanceStage } : {}),
          confirmedByAccountIds: [accountId, String(body.peerAccountId ?? '')],
          locale,
        });
        sendJson(res, 200, result);
        return;
      }

      const bondMuteMatch = /^\/v1\/bonds\/([^/]+)\/mute$/.exec(path);
      if (method === 'POST' && bondMuteMatch) {
        const body = await readJsonBody(req);
        const result = await bondsService.muteBond({
          bondId: bondMuteMatch[1]!,
          accountId,
          muted: body.muted === true,
        });
        sendJson(res, 200, result);
        return;
      }

      const bondDeleteMatch = /^\/v1\/bonds\/([^/]+)$/.exec(path);
      if (method === 'DELETE' && bondDeleteMatch) {
        const result = await bondsService.unbond({
          bondId: bondDeleteMatch[1]!,
          accountId,
        });
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && path === '/v1/safety/blocks') {
        const body = await readJsonBody(req);
        const result = await circleService.blockPeerBySession({
          blockerAccountId: accountId,
          targetSessionId: String(body.targetSessionId ?? ''),
        });
        sendJson(res, 201, result);
        return;
      }

      if (method === 'POST' && path === '/v1/safety/reports') {
        const body = await readJsonBody(req);
        const locale: Locale = body.locale === 'en-US' ? 'en-US' : 'pt-BR';
        const validReasons: ReportReasonCode[] = [
          'HARASSMENT_OR_INSISTENCE',
          'PROFANITY_OR_INSULT',
          'SEXUAL_OR_INAPPROPRIATE',
          'PERSONAL_DATA_EXPOSURE',
          'IMMINENT_THREAT',
          'RELIGIOUS_PRESSURE',
          'SUSPECTED_MINOR_OR_CSAE',
          'NON_CONSENSUAL_INTIMATE_IMAGE',
          'OTHER',
        ];
        const rawReason = String(body.reasonCode ?? 'OTHER');
        const reasonCode: ReportReasonCode = validReasons.includes(rawReason as ReportReasonCode)
          ? (rawReason as ReportReasonCode)
          : 'OTHER';
        const excerpt =
          typeof body.selectedEvidenceExcerpt === 'string' && body.selectedEvidenceExcerpt.trim().length > 0
            ? body.selectedEvidenceExcerpt.trim()
            : undefined;
        const report = await safetyService.submitReport({
          reporterAccountId: accountId,
          reportedAccountId: String(body.reportedAccountId ?? ''),
          reasonCode,
          locale,
          jurisdiction: String(body.jurisdiction ?? config.region),
          ...(excerpt ? { selectedEvidenceExcerpt: excerpt } : {}),
          alsoBlock: body.alsoBlock !== false,
          postExitSupportChannel: body.postExitSupportChannel === true,
        });
        // Nunca devolver texto cifrado de evidência na resposta ao usuário
        sendJson(res, 201, {
          reportId: report.reportId,
          protocolCode: report.protocolCode,
          severity: report.severity,
          status: report.status,
          legalHold: report.legalHold,
          createdAtMs: report.createdAtMs,
        });
        return;
      }

      if (method === 'GET' && path === '/v1/safety/reports') {
        sendJson(res, 200, { reports: safetyService.listReportsSubmittedBy(accountId) });
        return;
      }

      if (method === 'POST' && path === '/v1/moderation/appeals') {
        const body = await readJsonBody(req);
        const appeal = await safetyService.submitModerationAppeal({
          accountId,
          circleSessionId: String(body.circleSessionId ?? ''),
          reasonCode: String(body.reasonCode ?? 'HELD_BY_MODERATION'),
        });
        sendJson(res, 201, appeal);
        return;
      }

      if (method === 'GET' && path === '/v1/moderation/appeals') {
        sendJson(res, 200, { appeals: safetyService.listAppealsForAccount(accountId) });
        return;
      }

      const appealGetMatch = /^\/v1\/moderation\/appeals\/([^/]+)$/.exec(path);
      if (method === 'GET' && appealGetMatch) {
        const appeal = safetyService.getAppealForAccount(appealGetMatch[1]!, accountId);
        sendJson(res, 200, appeal);
        return;
      }

      if (method === 'POST' && path === '/v1/privacy/export') {
        const body = await readJsonBody(req);
        const dsar = await safetyService.submitDsar({
          accountId,
          requestType: 'PORTABILITY',
          jurisdiction: String(body.jurisdiction ?? config.region),
        });
        sendJson(res, 200, dsar);
        return;
      }

      if (method === 'POST' && path === '/v1/privacy/delete-account') {
        const body = await readJsonBody(req);
        const dsar = await safetyService.submitDsar({
          accountId,
          requestType: 'DELETION',
          jurisdiction: String(body.jurisdiction ?? config.region),
          onRemoveAccountMedia: (id) => mediaService.removePhotoForDeletion(id),
        });
        sendJson(res, 200, dsar);
        return;
      }

      sendJson(res, 404, { code: 'NOT_FOUND', message: 'Rota não encontrada.' });
    } catch (err) {
      if (err instanceof DomainError) {
        sendJson(res, err.statusCode, { code: err.code, message: err.message });
        return;
      }
      sendJson(res, 500, { code: 'INTERNAL_ERROR', message: 'Erro interno inesperado.' });
    }
  });

  return {
    server,
    circleService,
    bondsService,
    mediaService,
    safetyService,
    rulesRegistry,
    storage,
    presence,
    moderation,
    audit,
    config,
    signingKeys,
    setAcceptingNewCircleEntries: (accepting: boolean) => {
      acceptingNewCircleEntries = accepting;
    },
    flushState,
  };
}
