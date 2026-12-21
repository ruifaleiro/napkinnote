import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import {
  generateSigningKeyPair,
  type SigningKeyPair,
} from '../../../../packages/ble-protocol/src/crypto.ts';
import { InMemoryPresenceAdapter } from '../adapters/memory/inMemoryPresence.ts';
import { InMemoryStorageAdapter } from '../adapters/memory/inMemoryStorage.ts';
import { TamperEvidentAuditLog } from '../domain/audit.ts';
import {
  DEFAULT_APP_CONFIG,
  DomainError,
  type AppConfig,
  type Locale,
  type NoteKind,
} from '../domain/types.ts';
import { BondsService } from '../modules/bonds/bondsService.ts';
import { DetailMediaService, LocalDeterministicMediaInspector } from '../modules/media/mediaService.ts';
import { HybridLocalModerationProvider } from '../modules/moderation/moderationService.ts';
import { CircleService } from '../modules/presence/circleService.ts';
import { BusinessRulesRegistry } from '../modules/rules/rulesEngine.ts';
import { SafetyAndDsarService } from '../modules/safety/safetyAndDsarService.ts';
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
}): ApiRuntime {
  const config: AppConfig = { ...DEFAULT_APP_CONFIG, ...(options?.config ?? {}) };
  const clock = options?.clock ?? new SystemClock();
  const storage = options?.storage ?? new InMemoryStorageAdapter();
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

  const server = createServer(async (req, res) => {
    try {
      const method = req.method ?? 'GET';
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const path = url.pathname;

      if (method === 'GET' && path === '/v1/health') {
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
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && path === '/v1/notes/authorize') {
        const body = await readJsonBody(req);
        const kind: NoteKind = body.kind === 'REPLY' ? 'REPLY' : 'FIRST_NOTE';
        const locale: Locale = body.locale === 'en-US' ? 'en-US' : 'pt-BR';
        const result = await circleService.authorizeNoteForBle({
          senderAccountId: accountId,
          messageId: String(body.messageId ?? ''),
          senderSessionId: String(body.senderSessionId ?? ''),
          recipientSessionId: String(body.recipientSessionId ?? ''),
          kind,
          body: String(body.body ?? ''),
          locale,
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

      if (method === 'POST' && path === '/v1/safety/blocks') {
        const body = await readJsonBody(req);
        const result = await circleService.blockPeerBySession({
          blockerAccountId: accountId,
          targetSessionId: String(body.targetSessionId ?? ''),
        });
        sendJson(res, 201, result);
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
  };
}
