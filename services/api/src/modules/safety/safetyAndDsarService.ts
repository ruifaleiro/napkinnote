import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { TamperEvidentAuditLog } from '../../domain/audit.ts';
import { DomainError, type AccountRecord, type Locale } from '../../domain/types.ts';
import type { ClockPort, StoragePort } from '../../ports/repositories.ts';

export type ReportSeverity = 'IMMINENT_THREAT' | 'CHILD_SAFETY' | 'NCII' | 'HIGH' | 'STANDARD';
export type ReportReasonCode =
  | 'IMMINENT_THREAT'
  | 'SUSPECTED_MINOR_OR_CSAE'
  | 'NON_CONSENSUAL_INTIMATE_IMAGE'
  | 'HARASSMENT_OR_INSISTENCE'
  | 'PROFANITY_OR_INSULT'
  | 'SEXUAL_CONTENT'
  | 'PERSONAL_DATA_EXPOSURE'
  | 'RELIGIOUS_PRESSURE'
  | 'SCAM_OR_SPAM'
  | 'OTHER';

export interface SafetyReportRecord {
  reportId: string;
  protocolCode: string;
  reporterAccountId: string;
  reportedAccountId: string;
  severity: ReportSeverity;
  reasonCode: ReportReasonCode;
  locale: Locale;
  jurisdiction: string;
  postExitSupportChannel: boolean;
  evidenceCiphertextBase64: string | null;
  evidenceNonceBase64: string | null;
  evidenceAuthTagBase64: string | null;
  legalHold: boolean;
  status: 'OPEN' | 'IN_REVIEW' | 'RESOLVED' | 'ESCALATED';
  slaDueAtMs: number;
  createdAtMs: number;
  resolvedAtMs: number | null;
  resolutionOutcome?: string;
}

export interface ModerationAppealRecord {
  appealId: string;
  protocolCode: string;
  accountId: string;
  circleSessionId: string;
  reasonCode: string;
  status: 'OPEN' | 'UPHELD' | 'OVERTURNED_NOT_DELIVERED' | 'EXPIRED';
  deliveredAfterAppeal: false; // Invariante (§4): NUNCA liberar automaticamente mensagem vencida após recurso
  createdAtMs: number;
  decidedAtMs: number | null;
}

export type DsarType =
  | 'ACCESS'
  | 'PORTABILITY'
  | 'CORRECTION'
  | 'DELETION'
  | 'OBJECTION'
  | 'CONSENT_REVOCATION';

export interface DsarRecord {
  dsarId: string;
  accountId: string;
  requestType: DsarType;
  jurisdiction: string;
  status: 'RECEIVED' | 'COMPLETED' | 'PARTIALLY_RETAINED_LEGAL';
  dueAtMs: number;
  retainedLegalHoldReportIds: string[];
  exportBundle?: Record<string, unknown>;
  createdAtMs: number;
  completedAtMs: number | null;
}

export interface BackupSnapshot {
  capturedAtMs: number;
  accounts: AccountRecord[];
  activeSessionIds: string[];
  activeBondIds: string[];
}

const SEVERITY_PRIORITY: Record<ReportSeverity, number> = {
  IMMINENT_THREAT: 1,
  CHILD_SAFETY: 2,
  NCII: 3,
  HIGH: 4,
  STANDARD: 5,
};

const SEVERITY_SLA_MS: Record<ReportSeverity, number> = {
  IMMINENT_THREAT: 15 * 60 * 1000, // 15 min
  CHILD_SAFETY: 30 * 60 * 1000, // 30 min (avaliação imediata + preservação 18 USC 2258A / autoridades)
  NCII: 4 * 60 * 60 * 1000, // 4h meta interna (teto legal TAKE IT DOWN Act: 48h)
  HIGH: 12 * 60 * 60 * 1000, // 12h
  STANDARD: 24 * 60 * 60 * 1000, // 24h
};

function mapSeverity(reason: ReportReasonCode): ReportSeverity {
  if (reason === 'IMMINENT_THREAT') return 'IMMINENT_THREAT';
  if (reason === 'SUSPECTED_MINOR_OR_CSAE') return 'CHILD_SAFETY';
  if (reason === 'NON_CONSENSUAL_INTIMATE_IMAGE') return 'NCII';
  if (reason === 'HARASSMENT_OR_INSISTENCE' || reason === 'PERSONAL_DATA_EXPOSURE' || reason === 'SEXUAL_CONTENT') {
    return 'HIGH';
  }
  return 'STANDARD';
}

export class SafetyAndDsarService {
  private readonly storage: StoragePort;
  private readonly clock: ClockPort;
  private readonly audit: TamperEvidentAuditLog;
  private readonly evidenceKey: Buffer;

  private readonly reports = new Map<string, SafetyReportRecord>();
  private readonly appeals = new Map<string, ModerationAppealRecord>();
  private readonly dsars = new Map<string, DsarRecord>();

  // Tombstones anti-ressurreição para restauração de backups (§6, §8.4)
  private readonly deletedAccountTombstones = new Set<string>();
  private readonly expiredSessionTombstones = new Set<string>();

  constructor(deps: {
    storage: StoragePort;
    clock: ClockPort;
    audit: TamperEvidentAuditLog;
  }) {
    this.storage = deps.storage;
    this.clock = deps.clock;
    this.audit = deps.audit;
    this.evidenceKey = randomBytes(32); // Em produção: envelope encryption via KMS
  }

  private encryptEvidence(evidenceText: string): {
    ciphertextBase64: string;
    nonceBase64: string;
    authTagBase64: string;
  } {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.evidenceKey, nonce);
    const ciphertext = Buffer.concat([cipher.update(evidenceText, 'utf8'), cipher.final()]);
    return {
      ciphertextBase64: ciphertext.toString('base64'),
      nonceBase64: nonce.toString('base64'),
      authTagBase64: cipher.getAuthTag().toString('base64'),
    };
  }

  decryptEvidenceForAuthorizedModerator(params: {
    reportId: string;
    moderatorActorId: string;
    justification: string;
  }): string | null {
    const report = this.reports.get(params.reportId);
    if (!report) throw new DomainError(404, 'REPORT_NOT_FOUND', 'Denúncia não encontrada.');
    if (params.justification.trim().length < 10) {
      throw new DomainError(400, 'JUSTIFICATION_REQUIRED', 'Justificativa detalhada obrigatória para acessar evidência.');
    }

    this.audit.append({
      occurredAtMs: this.clock.nowMs(),
      actorType: 'ADMIN',
      actorId: params.moderatorActorId,
      action: 'SAFETY_EVIDENCE_ACCESSED',
      resourceType: 'safety_report',
      resourceId: report.reportId,
      metadata: {
        severity: report.severity,
        justificationLength: params.justification.trim().length,
      },
    });

    if (!report.evidenceCiphertextBase64 || !report.evidenceNonceBase64 || !report.evidenceAuthTagBase64) {
      return null;
    }
    const decipher = createDecipheriv(
      'aes-256-gcm',
      this.evidenceKey,
      Buffer.from(report.evidenceNonceBase64, 'base64'),
    );
    decipher.setAuthTag(Buffer.from(report.evidenceAuthTagBase64, 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(report.evidenceCiphertextBase64, 'base64')),
      decipher.final(),
    ]).toString('utf8');
  }

  async submitReport(params: {
    reporterAccountId: string;
    reportedAccountId: string;
    reasonCode: ReportReasonCode;
    locale: Locale;
    jurisdiction: string;
    selectedEvidenceExcerpt?: string;
    alsoBlock: boolean;
    postExitSupportChannel?: boolean;
  }): Promise<SafetyReportRecord> {
    const nowMs = this.clock.nowMs();
    const severity = mapSeverity(params.reasonCode);
    const reportId = randomUUID();
    const protocolCode = `NN-RPT-${reportId.slice(0, 8).toUpperCase()}`;

    const encrypted = params.selectedEvidenceExcerpt
      ? this.encryptEvidence(params.selectedEvidenceExcerpt.slice(0, 500))
      : null;

    // Retenção legal obrigatória em casos graves (ameaça iminente, segurança infantil, NCII)
    const legalHold =
      severity === 'IMMINENT_THREAT' || severity === 'CHILD_SAFETY' || severity === 'NCII';

    const record: SafetyReportRecord = {
      reportId,
      protocolCode,
      reporterAccountId: params.reporterAccountId,
      reportedAccountId: params.reportedAccountId,
      severity,
      reasonCode: params.reasonCode,
      locale: params.locale,
      jurisdiction: params.jurisdiction,
      postExitSupportChannel: params.postExitSupportChannel === true,
      evidenceCiphertextBase64: encrypted?.ciphertextBase64 ?? null,
      evidenceNonceBase64: encrypted?.nonceBase64 ?? null,
      evidenceAuthTagBase64: encrypted?.authTagBase64 ?? null,
      legalHold,
      status: 'OPEN',
      slaDueAtMs: nowMs + SEVERITY_SLA_MS[severity],
      createdAtMs: nowMs,
      resolvedAtMs: null,
    };

    this.reports.set(reportId, record);

    if (params.alsoBlock) {
      await this.storage.addBlock(params.reporterAccountId, params.reportedAccountId, nowMs);
    }

    this.audit.append({
      occurredAtMs: nowMs,
      actorType: 'USER',
      actorId: params.reporterAccountId,
      action: 'SAFETY_REPORT_SUBMITTED',
      resourceType: 'safety_report',
      resourceId: reportId,
      metadata: {
        protocolCode,
        severity,
        legalHold,
        postExitSupportChannel: record.postExitSupportChannel,
      },
    });

    return { ...record };
  }

  listPrioritizedReportQueue(): SafetyReportRecord[] {
    return [...this.reports.values()]
      .filter((r) => r.status === 'OPEN' || r.status === 'IN_REVIEW')
      .sort((a, b) => {
        const diff = SEVERITY_PRIORITY[a.severity] - SEVERITY_PRIORITY[b.severity];
        return diff !== 0 ? diff : a.slaDueAtMs - b.slaDueAtMs;
      })
      .map((r) => ({ ...r }));
  }

  async resolveReport(params: {
    reportId: string;
    moderatorActorId: string;
    outcome: 'NO_ACTION' | 'WARNING' | 'RESTRICTED' | 'SUSPENDED' | 'BANNED' | 'ESCALATED_SPECIALIST';
  }): Promise<SafetyReportRecord> {
    const nowMs = this.clock.nowMs();
    const report = this.reports.get(params.reportId);
    if (!report) throw new DomainError(404, 'REPORT_NOT_FOUND', 'Denúncia não encontrada.');

    report.status = params.outcome === 'ESCALATED_SPECIALIST' ? 'ESCALATED' : 'RESOLVED';
    report.resolvedAtMs = nowMs;
    report.resolutionOutcome = params.outcome;

    this.audit.append({
      occurredAtMs: nowMs,
      actorType: 'ADMIN',
      actorId: params.moderatorActorId,
      action: 'SAFETY_REPORT_RESOLVED',
      resourceType: 'safety_report',
      resourceId: report.reportId,
      metadata: { outcome: params.outcome, severity: report.severity },
    });

    return { ...report };
  }

  async submitModerationAppeal(params: {
    accountId: string;
    circleSessionId: string;
    reasonCode: string;
  }): Promise<ModerationAppealRecord> {
    const nowMs = this.clock.nowMs();
    const appealId = randomUUID();
    const protocolCode = `NN-APL-${appealId.slice(0, 8).toUpperCase()}`;

    const record: ModerationAppealRecord = {
      appealId,
      protocolCode,
      accountId: params.accountId,
      circleSessionId: params.circleSessionId,
      reasonCode: params.reasonCode,
      status: 'OPEN',
      deliveredAfterAppeal: false,
      createdAtMs: nowMs,
      decidedAtMs: null,
    };
    this.appeals.set(appealId, record);

    this.audit.append({
      occurredAtMs: nowMs,
      actorType: 'USER',
      actorId: params.accountId,
      action: 'MODERATION_APPEAL_SUBMITTED',
      resourceType: 'moderation_appeal',
      resourceId: appealId,
      metadata: { protocolCode, reasonCode: params.reasonCode },
    });

    return { ...record };
  }

  /**
   * Revisão humana de recurso: mesmo quando favorável (OVERTURNED), NUNCA dispara envio tardio
   * de mensagem vencida ou de sessão já encerrada (§4, Tela 22).
   */
  async decideModerationAppeal(params: {
    appealId: string;
    moderatorActorId: string;
    overturn: boolean;
  }): Promise<ModerationAppealRecord> {
    const nowMs = this.clock.nowMs();
    const appeal = this.appeals.get(params.appealId);
    if (!appeal) throw new DomainError(404, 'APPEAL_NOT_FOUND', 'Recurso não encontrado.');

    appeal.status = params.overturn ? 'OVERTURNED_NOT_DELIVERED' : 'UPHELD';
    appeal.decidedAtMs = nowMs;
    appeal.deliveredAfterAppeal = false;

    this.audit.append({
      occurredAtMs: nowMs,
      actorType: 'ADMIN',
      actorId: params.moderatorActorId,
      action: 'MODERATION_APPEAL_DECIDED',
      resourceType: 'moderation_appeal',
      resourceId: appeal.appealId,
      metadata: { status: appeal.status, deliveredAfterAppeal: false },
    });

    return { ...appeal };
  }

  async submitDsar(params: {
    accountId: string;
    requestType: DsarType;
    jurisdiction: string;
    onRemoveAccountMedia?: (accountId: string) => void;
  }): Promise<DsarRecord> {
    const nowMs = this.clock.nowMs();
    const account = await this.storage.getAccount(params.accountId);
    if (!account) {
      throw new DomainError(404, 'ACCOUNT_NOT_FOUND', 'Conta não encontrada.');
    }

    const dsarId = randomUUID();
    // Prazos conservadores: LGPD 15 dias para acesso/portabilidade completa; CCPA 45 dias -> usamos 15 dias
    const dueAtMs = nowMs + 15 * 24 * 60 * 60 * 1000;

    if (params.requestType === 'DELETION') {
      const legalHoldReports = [...this.reports.values()]
        .filter(
          (r) =>
            r.legalHold &&
            (r.reportedAccountId === params.accountId || r.reporterAccountId === params.accountId),
        )
        .map((r) => r.reportId);

      // Anonimiza perfil público e remove mídia; grava tombstone anti-ressurreição
      params.onRemoveAccountMedia?.(params.accountId);
      await this.storage.saveAccount({
        ...account,
        status: 'DELETED',
        nickname: 'deleted-account',
        interests: [],
        hasApprovedDetailPhoto: false,
      });
      this.deletedAccountTombstones.add(params.accountId);

      const record: DsarRecord = {
        dsarId,
        accountId: params.accountId,
        requestType: 'DELETION',
        jurisdiction: params.jurisdiction,
        status: legalHoldReports.length > 0 ? 'PARTIALLY_RETAINED_LEGAL' : 'COMPLETED',
        dueAtMs,
        retainedLegalHoldReportIds: legalHoldReports,
        createdAtMs: nowMs,
        completedAtMs: nowMs,
      };
      this.dsars.set(dsarId, record);

      this.audit.append({
        occurredAtMs: nowMs,
        actorType: 'USER',
        actorId: params.accountId,
        action: 'DSAR_DELETION_EXECUTED',
        resourceType: 'dsar',
        resourceId: dsarId,
        metadata: {
          status: record.status,
          retainedLegalHoldCount: legalHoldReports.length,
        },
      });
      return { ...record };
    }

    const exportBundle =
      params.requestType === 'ACCESS' || params.requestType === 'PORTABILITY'
        ? {
            accountId: account.accountId,
            regionCode: account.regionCode,
            nickname: account.nickname,
            avatarId: account.avatarId,
            interests: account.interests,
            locale: account.locale,
            ageStatus: account.ageStatus,
            consentVersion: account.consentVersion,
            noteAboutTemporaryCircleMessages:
              'Recados temporários do Círculo não são armazenados no servidor e não constam em exportações.',
          }
        : undefined;

    const record: DsarRecord = {
      dsarId,
      accountId: params.accountId,
      requestType: params.requestType,
      jurisdiction: params.jurisdiction,
      status: 'COMPLETED',
      dueAtMs,
      retainedLegalHoldReportIds: [],
      ...(exportBundle ? { exportBundle } : {}),
      createdAtMs: nowMs,
      completedAtMs: nowMs,
    };
    this.dsars.set(dsarId, record);

    this.audit.append({
      occurredAtMs: nowMs,
      actorType: 'USER',
      actorId: params.accountId,
      action: 'DSAR_COMPLETED',
      resourceType: 'dsar',
      resourceId: dsarId,
      metadata: { requestType: params.requestType },
    });

    return { ...record };
  }

  getAppealForAccount(appealId: string, accountId: string): ModerationAppealRecord {
    const appeal = this.appeals.get(appealId);
    if (!appeal || appeal.accountId !== accountId) {
      throw new DomainError(404, 'APPEAL_NOT_FOUND', 'Recurso não encontrado.');
    }
    return { ...appeal };
  }

  listAppealsForAccount(accountId: string): ModerationAppealRecord[] {
    return [...this.appeals.values()]
      .filter((a) => a.accountId === accountId)
      .map((a) => ({ ...a }));
  }

  listReportsSubmittedBy(accountId: string): Array<{
    reportId: string;
    protocolCode: string;
    severity: ReportSeverity;
    reasonCode: ReportReasonCode;
    status: SafetyReportRecord['status'];
    createdAtMs: number;
  }> {
    return [...this.reports.values()]
      .filter((r) => r.reporterAccountId === accountId)
      .map((r) => ({
        reportId: r.reportId,
        protocolCode: r.protocolCode,
        severity: r.severity,
        reasonCode: r.reasonCode,
        status: r.status,
        createdAtMs: r.createdAtMs,
      }));
  }

  registerExpiredSessionTombstone(sessionId: string): void {
    this.expiredSessionTombstones.add(sessionId);
  }

  /**
   * Procedimento de restauração segura de backup (§6, §8.4):
   * aplica tombstones para garantir que contas excluídas, sessões expiradas e laços desfeitos
   * NUNCA sejam ressuscitados ao restaurar um snapshot anterior.
   */
  restoreFromBackupSnapshot(
    snapshot: BackupSnapshot,
    unbondedTombstones: ReadonlySet<string>,
  ): {
    restoredAccounts: AccountRecord[];
    restoredActiveSessions: string[];
    restoredActiveBonds: string[];
    suppressedDeletedAccounts: number;
    suppressedExpiredSessions: number;
    suppressedUnbondedLinks: number;
  } {
    const restoredAccounts = snapshot.accounts.filter(
      (a) => !this.deletedAccountTombstones.has(a.accountId),
    );
    const restoredActiveSessions = snapshot.activeSessionIds.filter(
      (sid) => !this.expiredSessionTombstones.has(sid),
    );
    const restoredActiveBonds = snapshot.activeBondIds.filter(
      (bid) => !unbondedTombstones.has(bid),
    );

    return {
      restoredAccounts,
      restoredActiveSessions,
      restoredActiveBonds,
      suppressedDeletedAccounts: snapshot.accounts.length - restoredAccounts.length,
      suppressedExpiredSessions: snapshot.activeSessionIds.length - restoredActiveSessions.length,
      suppressedUnbondedLinks: snapshot.activeBondIds.length - restoredActiveBonds.length,
    };
  }
}
