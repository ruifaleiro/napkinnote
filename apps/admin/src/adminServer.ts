import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import type { TamperEvidentAuditLog } from '../../../services/api/src/domain/audit.ts';
import { DomainError } from '../../../services/api/src/domain/types.ts';
import type { SafetyAndDsarService } from '../../../services/api/src/modules/safety/safetyAndDsarService.ts';
import type { ClockPort } from '../../../services/api/src/ports/repositories.ts';
import { verifyTotpCode } from './totp.ts';

/**
 * Segregação estrita de funções (§4 e §6):
 * suporte ≠ moderação ≠ especialista segurança infantil/NCII ≠ auditoria ≠ infraestrutura.
 */
export type AdminRole =
  | 'SUPPORT'
  | 'MODERATOR'
  | 'SPECIALIST_CHILD_SAFETY'
  | 'AUDITOR'
  | 'INFRA';

export interface AdminOperator {
  operatorId: string;
  email: string;
  role: AdminRole;
  passwordSalt: string;
  passwordHashHex: string;
  totpSecret: Buffer;
}

interface AdminSession {
  token: string;
  operatorId: string;
  role: AdminRole;
  expiresAtMs: number;
}

export function hashOperatorPassword(password: string, salt: string): string {
  return scryptSync(password, salt, 32).toString('hex');
}

function verifyPassword(password: string, salt: string, expectedHex: string): boolean {
  const actual = Buffer.from(hashOperatorPassword(password, salt), 'hex');
  const expected = Buffer.from(expectedHex, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-frame-options': 'DENY',
    'x-content-type-options': 'nosniff',
  });
  res.end(JSON.stringify(body));
}

export interface AdminPanelRuntime {
  server: Server;
  registerOperator: (op: AdminOperator) => void;
  getEmergencyEntrySuspension: () => boolean;
}

export function createAdminPanel(deps: {
  safetyService: SafetyAndDsarService;
  audit: TamperEvidentAuditLog;
  clock: ClockPort;
  onToggleCircleEntries?: (accepting: boolean) => void;
}): AdminPanelRuntime {
  const operators = new Map<string, AdminOperator>(); // email -> op
  const sessions = new Map<string, AdminSession>(); // token -> session
  let circleEntriesSuspended = false;

  const requireAdminSession = (req: IncomingMessage, allowedRoles: AdminRole[]): AdminSession => {
    const auth = req.headers.authorization;
    if (!auth?.startsWith('Bearer ')) {
      throw new DomainError(401, 'ADMIN_UNAUTHORIZED', 'Sessão administrativa com MFA obrigatória.');
    }
    const token = auth.slice('Bearer '.length).trim();
    const session = sessions.get(token);
    if (!session || deps.clock.nowMs() > session.expiresAtMs) {
      throw new DomainError(401, 'ADMIN_SESSION_EXPIRED', 'Sessão administrativa expirada.');
    }
    if (!allowedRoles.includes(session.role)) {
      throw new DomainError(403, 'RBAC_FORBIDDEN', `Função ${session.role} sem permissão para esta operação.`);
    }
    return session;
  };

  const server = createServer(async (req, res) => {
    try {
      const method = req.method ?? 'GET';
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const path = url.pathname;

      // Painel web sóbrio (sem ilustrações festivas em fluxos de proteção/denúncia — Plano Visual p. 03)
      if (method === 'GET' && path === '/') {
        const html = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>Napkin Note — Painel de Proteção e Operação</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #FFFAF4; color: #38253F; margin: 2rem; max-width: 900px; }
    h1 { color: #623589; }
    .card { background: #fff; border: 1px solid #E5D8CE; border-radius: 12px; padding: 1rem 1.25rem; margin-bottom: 1rem; }
    .badge { display: inline-block; padding: 0.2rem 0.6rem; border-radius: 999px; background: #EFE5FA; color: #38253F; font-size: 0.85rem; }
  </style>
</head>
<body>
  <h1>Napkin Note — Painel Administrativo Isolado</h1>
  <div class="card">
    <span class="badge">MFA TOTP obrigatório</span>
    <span class="badge">RBAC segregado</span>
    <span class="badge">Auditoria append-only</span>
    <p>Todas as visualizações de evidências exigem justificativa registrada. Evidências de segurança infantil e NCII são restritas à função <strong>SPECIALIST_CHILD_SAFETY</strong>.</p>
  </div>
  <div class="card">
    <strong>Estado de novas entradas no Círculo:</strong> ${circleEntriesSuspended ? 'SUSPENSO POR EMERGÊNCIA' : 'OPERACIONAL'}
  </div>
</body>
</html>`;
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'x-frame-options': 'DENY' });
        res.end(html);
        return;
      }

      if (method === 'POST' && path === '/admin/auth/login') {
        const body = await readJson(req);
        const email = String(body.email ?? '').toLowerCase();
        const password = String(body.password ?? '');
        const totpCode = String(body.totpCode ?? '');

        const op = operators.get(email);
        if (!op || !verifyPassword(password, op.passwordSalt, op.passwordHashHex)) {
          throw new DomainError(401, 'INVALID_CREDENTIALS', 'Credenciais inválidas.');
        }
        if (!verifyTotpCode(op.totpSecret, totpCode, deps.clock.nowMs())) {
          throw new DomainError(401, 'MFA_REQUIRED_OR_INVALID', 'Código MFA TOTP inválido ou ausente.');
        }

        const token = randomBytes(32).toString('base64url');
        const expiresAtMs = deps.clock.nowMs() + 30 * 60 * 1000;
        sessions.set(token, { token, operatorId: op.operatorId, role: op.role, expiresAtMs });

        deps.audit.append({
          occurredAtMs: deps.clock.nowMs(),
          actorType: 'ADMIN',
          actorId: op.operatorId,
          action: 'ADMIN_LOGIN_MFA_VERIFIED',
          resourceType: 'admin_session',
          resourceId: randomUUID(),
          metadata: { role: op.role },
        });

        sendJson(res, 200, { token, role: op.role, expiresAt: new Date(expiresAtMs).toISOString() });
        return;
      }

      if (method === 'GET' && path === '/admin/reports/queue') {
        const session = requireAdminSession(req, ['MODERATOR', 'SPECIALIST_CHILD_SAFETY']);
        const queue = deps.safetyService.listPrioritizedReportQueue().filter((r) => {
          // Segrega evidências de menores/NCII/ameaça iminente para equipe especializada (§4)
          const restricted =
            r.severity === 'CHILD_SAFETY' || r.severity === 'NCII' || r.severity === 'IMMINENT_THREAT';
          if (restricted && session.role !== 'SPECIALIST_CHILD_SAFETY') return false;
          return true;
        });
        sendJson(res, 200, {
          queue: queue.map((r) => ({
            reportId: r.reportId,
            protocolCode: r.protocolCode,
            severity: r.severity,
            reasonCode: r.reasonCode,
            locale: r.locale,
            jurisdiction: r.jurisdiction,
            slaDueAt: new Date(r.slaDueAtMs).toISOString(),
            status: r.status,
          })),
        });
        return;
      }

      const evidenceMatch = /^\/admin\/reports\/([^/]+)\/evidence$/.exec(path);
      if (method === 'POST' && evidenceMatch) {
        const session = requireAdminSession(req, ['MODERATOR', 'SPECIALIST_CHILD_SAFETY']);
        const reportId = evidenceMatch[1]!;
        const queueItem = deps.safetyService.listPrioritizedReportQueue().find((r) => r.reportId === reportId);
        if (
          queueItem &&
          (queueItem.severity === 'CHILD_SAFETY' ||
            queueItem.severity === 'NCII' ||
            queueItem.severity === 'IMMINENT_THREAT') &&
          session.role !== 'SPECIALIST_CHILD_SAFETY'
        ) {
          throw new DomainError(
            403,
            'SPECIALIST_ROLE_REQUIRED',
            'Evidência restrita à equipe especializada de proteção.',
          );
        }
        const body = await readJson(req);
        const evidence = deps.safetyService.decryptEvidenceForAuthorizedModerator({
          reportId,
          moderatorActorId: session.operatorId,
          justification: String(body.justification ?? ''),
        });
        sendJson(res, 200, { reportId, evidence });
        return;
      }

      if (method === 'GET' && path === '/admin/audit') {
        requireAdminSession(req, ['AUDITOR']);
        sendJson(res, 200, {
          chainValid: deps.audit.verifyChainIntegrity(),
          totalEvents: deps.audit.list().length,
          events: deps.audit.list(),
        });
        return;
      }

      if (method === 'POST' && path === '/admin/infra/circle-entries') {
        const session = requireAdminSession(req, ['INFRA']);
        const body = await readJson(req);
        const suspended = body.suspended === true;
        circleEntriesSuspended = suspended;
        deps.onToggleCircleEntries?.(!suspended);
        deps.audit.append({
          occurredAtMs: deps.clock.nowMs(),
          actorType: 'ADMIN',
          actorId: session.operatorId,
          action: suspended ? 'EMERGENCY_CIRCLE_ENTRIES_SUSPENDED' : 'EMERGENCY_CIRCLE_ENTRIES_RESUMED',
          resourceType: 'system_switch',
          resourceId: 'circle_entries',
          metadata: { suspended },
        });
        sendJson(res, 200, { circleEntriesSuspended });
        return;
      }

      sendJson(res, 404, { code: 'NOT_FOUND', message: 'Rota administrativa não encontrada.' });
    } catch (err) {
      if (err instanceof DomainError) {
        sendJson(res, err.statusCode, { code: err.code, message: err.message });
        return;
      }
      sendJson(res, 500, { code: 'INTERNAL_ERROR', message: 'Erro interno.' });
    }
  });

  return {
    server,
    registerOperator: (op: AdminOperator) => {
      operators.set(op.email.toLowerCase(), op);
    },
    getEmergencyEntrySuspension: () => circleEntriesSuspended,
  };
}
