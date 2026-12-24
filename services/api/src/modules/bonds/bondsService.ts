import { randomUUID } from 'node:crypto';
import { TamperEvidentAuditLog } from '../../domain/audit.ts';
import {
  DomainError,
  makePairKey,
  type AppConfig,
  type BondInviteRecord,
  type Locale,
} from '../../domain/types.ts';
import type {
  ModerationProviderPort,
  ModerationReasonCode,
  PositiveContentKind,
} from '../moderation/moderationService.ts';
import {
  BusinessRulesRegistry,
  type BusinessRulesConfig,
  type NoteCategory,
} from '../rules/rulesEngine.ts';
import type { BondsSnapshotV1 } from '../../adapters/file/durableStateStore.ts';
import type { ClockPort, StoragePort } from '../../ports/repositories.ts';

export type BondType = 'CASUAL' | 'FRIENDSHIP' | 'ROMANCE';
export type RomanceStage = 'DATING' | 'ENGAGED' | 'MARRIED';
export type BondLifecycleStep =
  | 'CASUAL_INITIAL_7D'
  | 'CASUAL_RENEWAL_7D'
  | 'CASUAL_RENEWAL_15D_1'
  | 'CASUAL_RENEWAL_15D_2'
  | 'CASUAL_RENEWAL_15D_3'
  | 'FRIENDSHIP_30D'
  | 'ROMANCE_30D';

export type PlantStage = 'SEMENTE' | 'BROTO' | 'FLOR' | 'FRUTO';
export type PositiveReactionCode = 'WARMED_MY_HEART' | 'GRATEFUL' | 'ENCOURAGING' | 'CELEBRATING';

export interface BondGardenState {
  cultivationPoints: number;
  vitalityScore: number; // 0..100 (vitalidade efetiva atual)
  vitalityAtLastInteraction: number; // Base para decaimento idempotente
  plantStage: PlantStage;
  needsWatering: boolean;
  lastInteractionAtMs: number;
  lastSenderAccountId: string | null;
  dailyWateringsDayKey: string;
  dailyWateringsCount: number;
}

export interface ProgressBarView {
  kind: 'FLIRT' | 'FRIENDSHIP' | 'ROMANCE';
  percent: number; // 0..100
  plantStage: PlantStage;
  vitalityScore: number;
  cultivationPoints: number;
  currentStepLabel: string;
  daysUntilRenewal: number;
  visibleTo: 'SELF_AND_FLIRT_PARTNER_OR_PROSPECT' | 'BOND_MEMBERS_ONLY';
}

export interface FlirtProfileProgressView {
  targetAccountId: string;
  isFlirtingActive: boolean;
  flirtProgressBar: ProgressBarView | null;
  activeCandidateSlotsUsed: number;
  maxCandidateSlots: number;
  canViewerFlirtWithTarget: boolean;
}

export interface AccountCareProgress {
  accountId: string;
  totalCarePoints: number;
  positiveReactionsReceived: number;
  bondsStrengthened: number;
}

export interface BondRecord {
  bondId: string;
  pairKey: string;
  accountAId: string;
  accountBId: string;
  bondType: BondType;
  romanceStage: RomanceStage | null;
  lifecycleStep: BondLifecycleStep;
  casualStepIndex: number; // Índice dinâmico em rules.bonds.casualScheduleDays
  casual15dRenewals: number;
  renewalCount: number;
  status: 'ACTIVE' | 'EXPIRED' | 'UNBONDED' | 'BLOCKED_TERMINATED';
  mutedByAccountIds: string[];
  flirtIntentAccountIds: string[]; // Só ativo em CASUAL
  createdAtMs: number;
  expiresAtMs: number;
  endedAtMs: number | null;
  garden: BondGardenState;
}

export interface BondMessageRecord {
  messageId: string;
  bondId: string;
  senderAccountId: string;
  category: NoteCategory;
  body: string;
  positiveContentKind: PositiveContentKind;
  deliveryStatus: 'SENT_TO_SERVER'; // Sem recibo de leitura (§2)
  sentAtMs: number;
}

export interface BondCadenceStatus {
  canSendNow: boolean;
  cooldownRemainingSeconds: number;
  nextAllowedSendAtMs: number | null;
  waitingForReply: boolean;
  consecutiveUnansweredBySender: number;
}

export interface EphemeralInviteCodeRecord {
  code: string;
  creatorAccountId: string;
  createdAtMs: number;
  expiresAtMs: number;
  used: boolean;
}

export interface BondViewForUser {
  bond: BondRecord;
  isMutualFlirt: boolean;
  /**
   * Sinalização discreta (1, 2 ou 3 Candidatos a Laço de Romance) exibida SOMENTE
   * em Laços Casuais entre pessoas que estão flertando mutuamente, antes da
   * concretização de um Laço de Romance. Nunca expõe nomes ou mensagens.
   */
  peerRomanceCandidateCount: number | null;
  flirtProgressBar: ProgressBarView | null;
  friendshipProgressBar: ProgressBarView | null;
  romanceProgressBar: ProgressBarView | null;
  canEvolveToFriendship: boolean;
  canEvolveToRomance: boolean;
  celebrationSuggestions: string[];
  cadence: BondCadenceStatus;
  lastMessagePreview: string | null;
  lastMessageAtMs: number | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const ROMANCE_CELEBRATION_SUGGESTIONS: Record<Locale, string[]> = {
  'pt-BR': [
    'Escreva um recadinho contando uma qualidade que você admirou neste mês juntos.',
    'Lembrem juntos de um momento simples que fez vocês sorrirem nos últimos 30 dias.',
    'Planejem um café tranquilo para renovar o cuidado e a escuta deste Laço de Romance.',
  ],
  'en-US': [
    'Write a little note sharing one quality you appreciated most over the past month.',
    'Remember together one simple moment that made you both smile in the last 30 days.',
    'Plan a calm coffee together to renew care and listening in this Romance Bond.',
  ],
};

function computePlantStage(points: number, cfg: BusinessRulesConfig): PlantStage {
  const t = cfg.garden.stageThresholds;
  if (points >= t.FRUTO) return 'FRUTO';
  if (points >= t.FLOR) return 'FLOR';
  if (points >= t.BROTO) return 'BROTO';
  return 'SEMENTE';
}

function dayKeyUtc(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function stepNameForIndex(index: number): BondLifecycleStep {
  if (index <= 0) return 'CASUAL_INITIAL_7D';
  if (index === 1) return 'CASUAL_RENEWAL_7D';
  if (index === 2) return 'CASUAL_RENEWAL_15D_1';
  if (index === 3) return 'CASUAL_RENEWAL_15D_2';
  return 'CASUAL_RENEWAL_15D_3';
}

export class BondsService {
  private readonly storage: StoragePort;
  private readonly moderation: ModerationProviderPort;
  private readonly clock: ClockPort;
  private readonly config: AppConfig;
  private readonly audit: TamperEvidentAuditLog;
  private readonly rulesRegistry: BusinessRulesRegistry;

  private readonly bondsById = new Map<string, BondRecord>();
  private readonly bondIdByPairKey = new Map<string, string>();
  private readonly messagesByBondId = new Map<string, BondMessageRecord[]>();
  private readonly reactionsByMessageId = new Map<string, Set<string>>();
  private readonly activeRomanceBondByAccount = new Map<string, string>(); // Exclusividade 1:1
  private readonly careProgressByAccount = new Map<string, AccountCareProgress>();
  private readonly unbondedTombstones = new Set<string>();
  private readonly inviteRecordsById = new Map<string, BondInviteRecord>();
  private readonly ephemeralInviteCodes = new Map<string, EphemeralInviteCodeRecord>();

  constructor(deps: {
    storage: StoragePort;
    moderation: ModerationProviderPort;
    clock: ClockPort;
    config: AppConfig;
    audit: TamperEvidentAuditLog;
    rulesRegistry?: BusinessRulesRegistry;
  }) {
    this.storage = deps.storage;
    this.moderation = deps.moderation;
    this.clock = deps.clock;
    this.config = deps.config;
    this.audit = deps.audit;
    this.rulesRegistry = deps.rulesRegistry ?? new BusinessRulesRegistry({ audit: deps.audit });
  }

  private getOrInitCareProgress(accountId: string): AccountCareProgress {
    let p = this.careProgressByAccount.get(accountId);
    if (!p) {
      p = {
        accountId,
        totalCarePoints: 0,
        positiveReactionsReceived: 0,
        bondsStrengthened: 0,
      };
      this.careProgressByAccount.set(accountId, p);
    }
    return p;
  }

  isAccountInExclusiveRomance(accountId: string): boolean {
    const bondId = this.activeRomanceBondByAccount.get(accountId);
    if (!bondId) return false;
    const bond = this.bondsById.get(bondId);
    return Boolean(bond && bond.status === 'ACTIVE' && bond.bondType === 'ROMANCE');
  }

  countActiveFlirtCandidates(accountId: string): number {
    let count = 0;
    for (const bond of this.bondsById.values()) {
      if (bond.status !== 'ACTIVE' || bond.bondType !== 'CASUAL') continue;
      if (bond.accountAId !== accountId && bond.accountBId !== accountId) continue;
      if (bond.flirtIntentAccountIds.includes(accountId)) {
        count += 1;
      }
    }
    return count;
  }

  applyInactivityDecay(bond: BondRecord, nowMs: number): BondGardenState {
    const rulesCfg = this.rulesRegistry.getConfig();
    const elapsedDays = Math.floor((nowMs - bond.garden.lastInteractionAtMs) / DAY_MS);
    if (elapsedDays <= rulesCfg.garden.inactivityGraceDays) {
      bond.garden.vitalityScore = bond.garden.vitalityAtLastInteraction;
      bond.garden.needsWatering = bond.garden.vitalityScore < rulesCfg.garden.needsWateringThreshold;
      return { ...bond.garden };
    }
    const decayDays = elapsedDays - rulesCfg.garden.inactivityGraceDays;
    const decayedVitality = Math.max(
      0,
      bond.garden.vitalityAtLastInteraction - decayDays * rulesCfg.garden.inactivityDecayPerDay,
    );
    bond.garden.vitalityScore = decayedVitality;
    bond.garden.needsWatering = decayedVitality < rulesCfg.garden.needsWateringThreshold;
    return { ...bond.garden };
  }

  private waterPlant(params: {
    bond: BondRecord;
    senderAccountId: string;
    positiveContentKind: PositiveContentKind;
    nowMs: number;
  }): number {
    const rulesCfg = this.rulesRegistry.getConfig();
    const { bond, senderAccountId, positiveContentKind, nowMs } = params;
    const today = dayKeyUtc(nowMs);
    if (bond.garden.dailyWateringsDayKey !== today) {
      bond.garden.dailyWateringsDayKey = today;
      bond.garden.dailyWateringsCount = 0;
    }

    const isReciprocalTurn =
      bond.garden.lastSenderAccountId !== null && bond.garden.lastSenderAccountId !== senderAccountId;

    let awarded = 0;
    if (bond.garden.dailyWateringsCount < rulesCfg.garden.maxScoredWateringsPerDay) {
      bond.garden.dailyWateringsCount += 1;
      awarded += rulesCfg.garden.pointsBaseNote;
      if (positiveContentKind !== 'NEUTRAL') awarded += rulesCfg.garden.pointsPositiveContentBonus;
      if (isReciprocalTurn) awarded += rulesCfg.garden.pointsReciprocityBonus;

      bond.garden.cultivationPoints += awarded;
      bond.garden.plantStage = computePlantStage(bond.garden.cultivationPoints, rulesCfg);

      const senderProgress = this.getOrInitCareProgress(senderAccountId);
      senderProgress.totalCarePoints += awarded;
    }

    const updatedVitality = Math.min(100, bond.garden.vitalityScore + rulesCfg.garden.vitalityGainPerNote);
    bond.garden.vitalityScore = updatedVitality;
    bond.garden.vitalityAtLastInteraction = updatedVitality;
    bond.garden.needsWatering = updatedVitality < rulesCfg.garden.needsWateringThreshold;
    bond.garden.lastInteractionAtMs = nowMs;
    bond.garden.lastSenderAccountId = senderAccountId;
    return awarded;
  }

  private buildProgressBars(bond: BondRecord, nowMs: number, isMutualFlirt: boolean): {
    flirtProgressBar: ProgressBarView | null;
    friendshipProgressBar: ProgressBarView | null;
    romanceProgressBar: ProgressBarView | null;
  } {
    const rulesCfg = this.rulesRegistry.getConfig();
    const daysUntilRenewal = Math.max(0, Math.ceil((bond.expiresAtMs - nowMs) / DAY_MS));
    const maxFruitPoints = Math.max(1, rulesCfg.garden.stageThresholds.FRUTO);
    const gardenPercent = Math.min(100, Math.round((bond.garden.cultivationPoints / maxFruitPoints) * 100));

    if (bond.bondType === 'CASUAL') {
      const totalCasualSteps = Math.max(1, rulesCfg.bonds.casualScheduleDays.length);
      const stepRatio = Math.min(1, (bond.casualStepIndex + 1) / totalCasualSteps);
      const flirtPercent = Math.min(100, Math.round(stepRatio * 60 + (gardenPercent / 100) * 40));

      const hasAnyFlirt = bond.flirtIntentAccountIds.length > 0;
      const flirtProgressBar: ProgressBarView | null = hasAnyFlirt
        ? {
            kind: 'FLIRT',
            percent: flirtPercent,
            plantStage: bond.garden.plantStage,
            vitalityScore: bond.garden.vitalityScore,
            cultivationPoints: bond.garden.cultivationPoints,
            currentStepLabel: isMutualFlirt
              ? `Flerte mútuo • etapa ${bond.casualStepIndex + 1}/${totalCasualSteps}`
              : `Flerte em andamento • etapa ${bond.casualStepIndex + 1}/${totalCasualSteps}`,
            daysUntilRenewal,
            visibleTo: 'SELF_AND_FLIRT_PARTNER_OR_PROSPECT',
          }
        : null;

      return {
        flirtProgressBar,
        friendshipProgressBar: null,
        romanceProgressBar: null,
      };
    }

    if (bond.bondType === 'FRIENDSHIP') {
      return {
        flirtProgressBar: null,
        friendshipProgressBar: {
          kind: 'FRIENDSHIP',
          percent: gardenPercent,
          plantStage: bond.garden.plantStage,
          vitalityScore: bond.garden.vitalityScore,
          cultivationPoints: bond.garden.cultivationPoints,
          currentStepLabel: `Amizade • ${bond.garden.plantStage}`,
          daysUntilRenewal,
          visibleTo: 'BOND_MEMBERS_ONLY',
        },
        romanceProgressBar: null,
      };
    }

    return {
      flirtProgressBar: null,
      friendshipProgressBar: null,
      romanceProgressBar: {
        kind: 'ROMANCE',
        percent: gardenPercent,
        plantStage: bond.garden.plantStage,
        vitalityScore: bond.garden.vitalityScore,
        cultivationPoints: bond.garden.cultivationPoints,
        currentStepLabel: `Romance (${bond.romanceStage ?? 'DATING'}) • ${bond.garden.plantStage}`,
        daysUntilRenewal,
        visibleTo: 'BOND_MEMBERS_ONLY',
      },
    };
  }

  /**
   * Barrinha de progressão de flerte exibida na tela de quem está flertando
   * (para o próprio usuário e para quem está flertando ou quer flertar com ele),
   * sem jamais revelar conteúdo ou identidades de terceiros.
   */
  getFlirtProgressForViewer(params: {
    targetAccountId: string;
    viewerAccountId: string;
    bondId?: string;
  }): FlirtProfileProgressView {
    const nowMs = this.clock.nowMs();
    const rulesCfg = this.rulesRegistry.getConfig();
    const activeSlots = this.countActiveFlirtCandidates(params.targetAccountId);
    const targetInRomance = this.isAccountInExclusiveRomance(params.targetAccountId);
    const viewerInRomance = this.isAccountInExclusiveRomance(params.viewerAccountId);

    const canViewerFlirtWithTarget =
      this.config.datingModeEnabled &&
      !targetInRomance &&
      !viewerInRomance &&
      params.targetAccountId !== params.viewerAccountId &&
      activeSlots < rulesCfg.bonds.maxFlirtCandidates;

    if (targetInRomance || activeSlots === 0) {
      return {
        targetAccountId: params.targetAccountId,
        isFlirtingActive: false,
        flirtProgressBar: null,
        activeCandidateSlotsUsed: 0,
        maxCandidateSlots: rulesCfg.bonds.maxFlirtCandidates,
        canViewerFlirtWithTarget,
      };
    }

    // Se um bondId específico foi informado e viewer faz parte dele, mostra a barra daquele flerte
    if (params.bondId) {
      const bond = this.bondsById.get(params.bondId);
      if (
        bond &&
        bond.status === 'ACTIVE' &&
        bond.bondType === 'CASUAL' &&
        (bond.accountAId === params.viewerAccountId || bond.accountBId === params.viewerAccountId)
      ) {
        this.applyInactivityDecay(bond, nowMs);
        const isMutual =
          bond.flirtIntentAccountIds.includes(bond.accountAId) &&
          bond.flirtIntentAccountIds.includes(bond.accountBId);
        const bars = this.buildProgressBars(bond, nowMs, isMutual);
        return {
          targetAccountId: params.targetAccountId,
          isFlirtingActive: true,
          flirtProgressBar: bars.flirtProgressBar,
          activeCandidateSlotsUsed: activeSlots,
          maxCandidateSlots: rulesCfg.bonds.maxFlirtCandidates,
          canViewerFlirtWithTarget: isMutual || canViewerFlirtWithTarget,
        };
      }
    }

    // Caso contrário, resume a barra de progressão de flerte do usuário alvo (para ele mesmo ou pretendente)
    // agregando o maior progresso de flerte atual sem expor conteúdo nem nomes de terceiros.
    let bestBar: ProgressBarView | null = null;
    for (const bond of this.bondsById.values()) {
      if (bond.status !== 'ACTIVE' || bond.bondType !== 'CASUAL') continue;
      if (!bond.flirtIntentAccountIds.includes(params.targetAccountId)) continue;
      this.applyInactivityDecay(bond, nowMs);
      const isMutual =
        bond.flirtIntentAccountIds.includes(bond.accountAId) &&
        bond.flirtIntentAccountIds.includes(bond.accountBId);
      const bar = this.buildProgressBars(bond, nowMs, isMutual).flirtProgressBar;
      if (bar && (!bestBar || bar.percent > bestBar.percent)) {
        bestBar = bar;
      }
    }

    return {
      targetAccountId: params.targetAccountId,
      isFlirtingActive: bestBar !== null,
      flirtProgressBar: bestBar,
      activeCandidateSlotsUsed: activeSlots,
      maxCandidateSlots: rulesCfg.bonds.maxFlirtCandidates,
      canViewerFlirtWithTarget,
    };
  }

  async createBondInvite(params: {
    inviterAccountId: string;
    inviteeAccountId: string;
    circleSessionId: string;
  }): Promise<BondInviteRecord> {
    const nowMs = this.clock.nowMs();
    if (params.inviterAccountId === params.inviteeAccountId) {
      throw new DomainError(400, 'SELF_INVITE_FORBIDDEN', 'Não é possível convidar a si mesmo.');
    }

    const session = await this.storage.getSession(params.circleSessionId);
    if (!session || session.status !== 'ACTIVE' || nowMs > session.expiresAtMs) {
      throw new DomainError(409, 'SESSION_NOT_ACTIVE', 'Sessão do Círculo não está ativa.');
    }

    const blocked = await this.storage.isBlockedEitherWay(
      params.inviterAccountId,
      params.inviteeAccountId,
    );
    if (blocked) {
      throw new DomainError(409, 'INVITE_UNAVAILABLE', 'Não foi possível enviar o convite.');
    }

    const pairKey = makePairKey(params.inviterAccountId, params.inviteeAccountId);
    const contactState = await this.storage.getPairContactState(pairKey);
    if (!contactState || contactState.status !== 'RECIPROCAL') {
      throw new DomainError(
        403,
        'RECIPROCITY_REQUIRED',
        'Um convite de Laço só pode ser enviado após resposta recíproca no Círculo.',
      );
    }

    const existingInvites = await this.storage.getBondInvitesForSession(params.circleSessionId);
    if (existingInvites.some((i) => i.pairKey === pairKey && i.status === 'PENDING')) {
      throw new DomainError(409, 'INVITE_ALREADY_PENDING', 'Já existe um convite pendente para esta dupla.');
    }

    const invite: BondInviteRecord = {
      inviteId: randomUUID(),
      pairKey,
      inviterAccountId: params.inviterAccountId,
      inviteeAccountId: params.inviteeAccountId,
      circleSessionId: params.circleSessionId,
      status: 'PENDING',
      createdAtMs: nowMs,
    };

    await this.storage.addPendingBondInvite(invite);
    this.inviteRecordsById.set(invite.inviteId, invite);
    this.audit.append({
      occurredAtMs: nowMs,
      actorType: 'USER',
      actorId: params.inviterAccountId,
      action: 'BOND_INVITE_CREATED',
      resourceType: 'bond_invite',
      resourceId: invite.inviteId,
      metadata: { circleSessionId: params.circleSessionId },
    });

    return invite;
  }

  createEphemeralInviteCode(creatorAccountId: string): EphemeralInviteCodeRecord {
    const nowMs = this.clock.nowMs();
    const ttlSec = this.rulesRegistry.getConfig().cadence.inviteCodeTtlSeconds;
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    do {
      code = '';
      const seed = randomUUID().replace(/-/g, '');
      for (let i = 0; i < 6; i += 1) {
        const idx = parseInt(seed.slice(i * 2, i * 2 + 2), 16) % alphabet.length;
        code += alphabet[idx]!;
      }
    } while (this.ephemeralInviteCodes.has(code));

    const record: EphemeralInviteCodeRecord = {
      code,
      creatorAccountId,
      createdAtMs: nowMs,
      expiresAtMs: nowMs + ttlSec * 1000,
      used: false,
    };
    this.ephemeralInviteCodes.set(code, record);

    this.audit.append({
      occurredAtMs: nowMs,
      actorType: 'USER',
      actorId: creatorAccountId,
      action: 'BOND_INVITE_CODE_GENERATED',
      resourceType: 'bond_invite_code',
      resourceId: code,
    });

    return { ...record };
  }

  async redeemInviteCode(params: {
    redeemerAccountId: string;
    code: string;
  }): Promise<BondInviteRecord> {
    const nowMs = this.clock.nowMs();
    const normalized = params.code.trim().toUpperCase();
    const entry = this.ephemeralInviteCodes.get(normalized);
    if (!entry || entry.used || nowMs > entry.expiresAtMs) {
      throw new DomainError(404, 'INVITE_CODE_INVALID', 'Código de convite inválido ou expirado.');
    }
    if (entry.creatorAccountId === params.redeemerAccountId) {
      throw new DomainError(400, 'SELF_INVITE_FORBIDDEN', 'Você não pode usar o próprio código de convite.');
    }
    const blocked = await this.storage.isBlockedEitherWay(
      params.redeemerAccountId,
      entry.creatorAccountId,
    );
    if (blocked) {
      throw new DomainError(409, 'INVITE_UNAVAILABLE', 'Não foi possível concluir este convite.');
    }

    const pairKey = makePairKey(params.redeemerAccountId, entry.creatorAccountId);
    const existingBondId = this.bondIdByPairKey.get(pairKey);
    if (existingBondId) {
      const existingBond = this.bondsById.get(existingBondId);
      if (existingBond && existingBond.status === 'ACTIVE' && !this.unbondedTombstones.has(existingBondId)) {
        throw new DomainError(409, 'BOND_ALREADY_ACTIVE', 'Vocês já possuem um Laço ativo.');
      }
    }

    entry.used = true;
    const invite: BondInviteRecord = {
      inviteId: randomUUID(),
      pairKey,
      inviterAccountId: params.redeemerAccountId,
      inviteeAccountId: entry.creatorAccountId,
      circleSessionId: `code:${normalized}`,
      status: 'PENDING',
      createdAtMs: nowMs,
    };
    this.inviteRecordsById.set(invite.inviteId, invite);

    this.audit.append({
      occurredAtMs: nowMs,
      actorType: 'USER',
      actorId: params.redeemerAccountId,
      action: 'BOND_INVITE_CODE_REDEEMED',
      resourceType: 'bond_invite',
      resourceId: invite.inviteId,
    });

    return { ...invite };
  }

  listPendingInvitesForUser(accountId: string): {
    received: BondInviteRecord[];
    sent: BondInviteRecord[];
  } {
    const received: BondInviteRecord[] = [];
    const sent: BondInviteRecord[] = [];
    for (const inv of this.inviteRecordsById.values()) {
      if (inv.status !== 'PENDING') continue;
      if (inv.inviteeAccountId === accountId) received.push({ ...inv });
      if (inv.inviterAccountId === accountId) sent.push({ ...inv });
    }
    return { received, sent };
  }

  async respondToInviteById(params: {
    inviteId: string;
    responderAccountId: string;
    accept: boolean;
  }): Promise<{ status: 'ACCEPTED' | 'DECLINED'; bond?: BondRecord }> {
    const cached = this.inviteRecordsById.get(params.inviteId);
    if (!cached) {
      throw new DomainError(404, 'INVITE_NOT_FOUND', 'Convite não encontrado.');
    }
    if (!cached.circleSessionId.startsWith('code:')) {
      const res = await this.respondToBondInvite({
        inviteId: cached.inviteId,
        circleSessionId: cached.circleSessionId,
        responderAccountId: params.responderAccountId,
        accept: params.accept,
      });
      cached.status = res.status;
      return res;
    }

    // Fluxo de convite por código efêmero de 6 caracteres (consentimento mútuo explícito)
    const nowMs = this.clock.nowMs();
    const rulesCfg = this.rulesRegistry.getConfig();
    if (cached.inviteeAccountId !== params.responderAccountId) {
      throw new DomainError(403, 'NOT_INVITEE', 'Apenas quem gerou o código pode aceitar o convite.');
    }
    if (cached.status !== 'PENDING') {
      throw new DomainError(409, 'INVITE_NO_LONGER_VALID', 'Este convite já foi processado.');
    }
    const blocked = await this.storage.isBlockedEitherWay(
      cached.inviterAccountId,
      cached.inviteeAccountId,
    );
    if (blocked) {
      cached.status = 'INVALIDATED';
      throw new DomainError(409, 'INVITE_BLOCKED', 'Convite indisponível.');
    }

    if (!params.accept) {
      cached.status = 'DECLINED';
      return { status: 'DECLINED' };
    }

    const [accountAId, accountBId] =
      cached.inviterAccountId < cached.inviteeAccountId
        ? [cached.inviterAccountId, cached.inviteeAccountId]
        : [cached.inviteeAccountId, cached.inviterAccountId];

    const initialDays = rulesCfg.bonds.casualScheduleDays[0] ?? 7;
    const initialVitality = rulesCfg.garden.initialVitality;

    const bond: BondRecord = {
      bondId: randomUUID(),
      pairKey: cached.pairKey,
      accountAId,
      accountBId,
      bondType: 'CASUAL',
      romanceStage: null,
      lifecycleStep: stepNameForIndex(0),
      casualStepIndex: 0,
      casual15dRenewals: 0,
      renewalCount: 0,
      status: 'ACTIVE',
      mutedByAccountIds: [],
      flirtIntentAccountIds: [],
      createdAtMs: nowMs,
      expiresAtMs: nowMs + initialDays * DAY_MS,
      endedAtMs: null,
      garden: {
        cultivationPoints: 0,
        vitalityScore: initialVitality,
        vitalityAtLastInteraction: initialVitality,
        plantStage: 'SEMENTE',
        needsWatering: false,
        lastInteractionAtMs: nowMs,
        lastSenderAccountId: null,
        dailyWateringsDayKey: dayKeyUtc(nowMs),
        dailyWateringsCount: 0,
      },
    };

    cached.status = 'ACCEPTED';
    this.bondsById.set(bond.bondId, bond);
    this.bondIdByPairKey.set(bond.pairKey, bond.bondId);
    this.messagesByBondId.set(bond.bondId, []);

    this.audit.append({
      occurredAtMs: nowMs,
      actorType: 'USER',
      actorId: params.responderAccountId,
      action: 'CASUAL_BOND_CREATED_FROM_CODE',
      resourceType: 'bond',
      resourceId: bond.bondId,
    });

    return { status: 'ACCEPTED', bond: this.cloneBond(bond) };
  }

  getCadenceStatusForSender(bondId: string, senderAccountId: string, nowMs: number): BondCadenceStatus {
    const cfg = this.rulesRegistry.getConfig().cadence;
    const msgs = this.messagesByBondId.get(bondId) ?? [];

    let consecutiveUnanswered = 0;
    for (let i = msgs.length - 1; i >= 0; i -= 1) {
      if (msgs[i]!.senderAccountId === senderAccountId) {
        consecutiveUnanswered += 1;
      } else {
        break;
      }
    }

    let lastSentBySenderAtMs: number | null = null;
    for (let i = msgs.length - 1; i >= 0; i -= 1) {
      if (msgs[i]!.senderAccountId === senderAccountId) {
        lastSentBySenderAtMs = msgs[i]!.sentAtMs;
        break;
      }
    }

    if (!cfg.enabled) {
      return {
        canSendNow: true,
        cooldownRemainingSeconds: 0,
        nextAllowedSendAtMs: null,
        waitingForReply: false,
        consecutiveUnansweredBySender: consecutiveUnanswered,
      };
    }

    const waitingForReply =
      cfg.maxUnansweredConsecutiveNotesPerBond > 0 &&
      consecutiveUnanswered >= cfg.maxUnansweredConsecutiveNotesPerBond;

    const nextAllowed =
      lastSentBySenderAtMs !== null
        ? lastSentBySenderAtMs + cfg.sameBondCooldownSeconds * 1000
        : null;
    const remainingMs = nextAllowed !== null ? Math.max(0, nextAllowed - nowMs) : 0;
    const cooldownRemainingSeconds = Math.ceil(remainingMs / 1000);

    return {
      canSendNow: !waitingForReply && cooldownRemainingSeconds === 0,
      cooldownRemainingSeconds,
      nextAllowedSendAtMs: cooldownRemainingSeconds > 0 ? nextAllowed : null,
      waitingForReply,
      consecutiveUnansweredBySender: consecutiveUnanswered,
    };
  }

  async respondToBondInvite(params: {
    inviteId: string;
    circleSessionId: string;
    responderAccountId: string;
    accept: boolean;
  }): Promise<{ status: 'ACCEPTED' | 'DECLINED'; bond?: BondRecord }> {
    const nowMs = this.clock.nowMs();
    const rulesCfg = this.rulesRegistry.getConfig();
    const invites = await this.storage.getBondInvitesForSession(params.circleSessionId);
    const invite = invites.find((i) => i.inviteId === params.inviteId);

    if (!invite) throw new DomainError(404, 'INVITE_NOT_FOUND', 'Convite não encontrado.');
    if (invite.inviteeAccountId !== params.responderAccountId) {
      throw new DomainError(403, 'NOT_INVITEE', 'Apenas a pessoa convidada pode responder ao convite.');
    }
    if (invite.status !== 'PENDING') {
      throw new DomainError(409, 'INVITE_NO_LONGER_VALID', 'O convite expirou ou foi invalidado.');
    }

    const session = await this.storage.getSession(invite.circleSessionId);
    if (!session || session.status !== 'ACTIVE' || nowMs > session.expiresAtMs) {
      await this.storage.invalidatePendingBondInvitesForSession(invite.circleSessionId);
      throw new DomainError(409, 'SESSION_ENDED', 'O círculo encerrou antes do aceite.');
    }

    const blocked = await this.storage.isBlockedEitherWay(
      invite.inviterAccountId,
      invite.inviteeAccountId,
    );
    if (blocked) {
      await this.storage.invalidatePendingBondInvitesForSession(invite.circleSessionId);
      throw new DomainError(409, 'INVITE_BLOCKED', 'Convite indisponível.');
    }

    if (!params.accept) {
      await this.storage.invalidatePendingBondInvitesForSession(invite.circleSessionId);
      this.audit.append({
        occurredAtMs: nowMs,
        actorType: 'USER',
        actorId: params.responderAccountId,
        action: 'BOND_INVITE_DECLINED',
        resourceType: 'bond_invite',
        resourceId: invite.inviteId,
      });
      return { status: 'DECLINED' };
    }

    const [accountAId, accountBId] =
      invite.inviterAccountId < invite.inviteeAccountId
        ? [invite.inviterAccountId, invite.inviteeAccountId]
        : [invite.inviteeAccountId, invite.inviterAccountId];

    const initialDays = rulesCfg.bonds.casualScheduleDays[0] ?? 7;
    const initialVitality = rulesCfg.garden.initialVitality;

    const bond: BondRecord = {
      bondId: randomUUID(),
      pairKey: invite.pairKey,
      accountAId,
      accountBId,
      bondType: 'CASUAL',
      romanceStage: null,
      lifecycleStep: stepNameForIndex(0),
      casualStepIndex: 0,
      casual15dRenewals: 0,
      renewalCount: 0,
      status: 'ACTIVE',
      mutedByAccountIds: [],
      flirtIntentAccountIds: [],
      createdAtMs: nowMs,
      expiresAtMs: nowMs + initialDays * DAY_MS,
      endedAtMs: null,
      garden: {
        cultivationPoints: 0,
        vitalityScore: initialVitality,
        vitalityAtLastInteraction: initialVitality,
        plantStage: 'SEMENTE',
        needsWatering: false,
        lastInteractionAtMs: nowMs,
        lastSenderAccountId: null,
        dailyWateringsDayKey: dayKeyUtc(nowMs),
        dailyWateringsCount: 0,
      },
    };

    this.bondsById.set(bond.bondId, bond);
    this.bondIdByPairKey.set(bond.pairKey, bond.bondId);
    this.messagesByBondId.set(bond.bondId, []);
    await this.storage.invalidatePendingBondInvitesForSession(invite.circleSessionId);
    const cachedInvite = this.inviteRecordsById.get(invite.inviteId);
    if (cachedInvite) cachedInvite.status = 'ACCEPTED';

    this.audit.append({
      occurredAtMs: nowMs,
      actorType: 'USER',
      actorId: params.responderAccountId,
      action: 'CASUAL_BOND_CREATED',
      resourceType: 'bond',
      resourceId: bond.bondId,
      metadata: { lifecycleStep: bond.lifecycleStep, initialDays, importedTemporaryHistory: false },
    });

    return { status: 'ACCEPTED', bond: this.cloneBond(bond) };
  }

  async setCasualFlirtIntent(params: {
    bondId: string;
    accountId: string;
    flirting: boolean;
  }): Promise<BondViewForUser> {
    const nowMs = this.clock.nowMs();
    const rulesCfg = this.rulesRegistry.getConfig();
    const bond = this.requireActiveBondMember(params.bondId, params.accountId, nowMs);

    if (bond.bondType !== 'CASUAL') {
      throw new DomainError(
        409,
        'FLIRT_ONLY_IN_CASUAL_BOND',
        'O flerte de candidatura a Romance só ocorre em Laços Casuais.',
      );
    }

    const peerId = bond.accountAId === params.accountId ? bond.accountBId : bond.accountAId;

    if (params.flirting) {
      if (!this.config.datingModeEnabled) {
        throw new DomainError(
          403,
          'ROMANCE_MODE_DISABLED',
          'O modo Romance está desativado no servidor para este piloto.',
        );
      }
      if (
        rulesCfg.bonds.romanceExclusiveOneToOne &&
        (this.isAccountInExclusiveRomance(params.accountId) || this.isAccountInExclusiveRomance(peerId))
      ) {
        throw new DomainError(
          409,
          'EXCLUSIVE_ROMANCE_ACTIVE',
          'Não é possível iniciar flerte quando uma das pessoas já possui um Laço de Romance exclusivo.',
        );
      }

      const customCheck = this.rulesRegistry.evaluateScope('BOND_FLIRT', {
        bondId: bond.bondId,
        accountId: params.accountId,
        peerId,
        activeFlirtCount: this.countActiveFlirtCandidates(params.accountId),
      });
      if (!customCheck.allowed) {
        throw new DomainError(
          409,
          customCheck.code ?? 'FLIRT_RULE_BLOCKED',
          customCheck.message ?? 'Regra de negócio impediu ativar o flerte.',
        );
      }

      const alreadyFlirtingHere = bond.flirtIntentAccountIds.includes(params.accountId);
      const maxFlirts = rulesCfg.bonds.maxFlirtCandidates;
      if (!alreadyFlirtingHere && this.countActiveFlirtCandidates(params.accountId) >= maxFlirts) {
        throw new DomainError(
          409,
          'MAX_FLIRT_CANDIDATES_REACHED',
          `Você já atingiu o limite máximo de ${maxFlirts} contatos de flerte simultâneos.`,
        );
      }

      if (!alreadyFlirtingHere) {
        bond.flirtIntentAccountIds.push(params.accountId);
      }
    } else {
      bond.flirtIntentAccountIds = bond.flirtIntentAccountIds.filter((id) => id !== params.accountId);
    }

    this.audit.append({
      occurredAtMs: nowMs,
      actorType: 'USER',
      actorId: params.accountId,
      action: params.flirting ? 'CASUAL_FLIRT_ENABLED' : 'CASUAL_FLIRT_DISABLED',
      resourceType: 'bond',
      resourceId: bond.bondId,
    });

    return this.getBondViewForUser(bond.bondId, params.accountId, 'pt-BR');
  }

  async renewBond(params: {
    bondId: string;
    confirmedByAccountIds: [string, string];
    locale?: Locale;
    celebrationNoteAccepted?: boolean;
  }): Promise<{ bond: BondRecord; celebrationSuggestions: string[] }> {
    const nowMs = this.clock.nowMs();
    const rulesCfg = this.rulesRegistry.getConfig();
    const bond = this.bondsById.get(params.bondId);
    if (!bond || bond.status !== 'ACTIVE' || this.unbondedTombstones.has(bond.bondId)) {
      throw new DomainError(404, 'BOND_NOT_ACTIVE', 'Laço não está ativo.');
    }

    const confirmedSet = new Set(params.confirmedByAccountIds);
    if (!confirmedSet.has(bond.accountAId) || !confirmedSet.has(bond.accountBId)) {
      throw new DomainError(403, 'MUTUAL_CONSENT_REQUIRED', 'A renovação exige aceite dos dois participantes.');
    }

    const customCheck = this.rulesRegistry.evaluateScope('BOND_RENEWAL', {
      bondId: bond.bondId,
      bondType: bond.bondType,
      renewalCount: bond.renewalCount,
      cultivationPoints: bond.garden.cultivationPoints,
    });
    if (!customCheck.allowed) {
      throw new DomainError(
        409,
        customCheck.code ?? 'RENEWAL_RULE_BLOCKED',
        customCheck.message ?? 'Regra de negócio impediu a renovação.',
      );
    }

    const locale = params.locale ?? 'pt-BR';
    let celebrationSuggestions: string[] = [];

    if (bond.bondType === 'CASUAL') {
      const schedule = rulesCfg.bonds.casualScheduleDays;
      const nextIndex = bond.casualStepIndex + 1;
      if (nextIndex >= schedule.length) {
        throw new DomainError(
          409,
          'CASUAL_EVOLUTION_DECISION_REQUIRED',
          'Após completar os ciclos de renovação do Laço Casual, decidam juntos evoluir para Laço de Amizade ou Laço de Romance.',
        );
      }
      const nextDays = schedule[nextIndex]!;
      bond.casualStepIndex = nextIndex;
      bond.lifecycleStep = stepNameForIndex(nextIndex);
      if (nextDays >= 15) {
        bond.casual15dRenewals += 1;
      }
      bond.expiresAtMs = nowMs + nextDays * DAY_MS;
    } else if (bond.bondType === 'FRIENDSHIP') {
      bond.lifecycleStep = 'FRIENDSHIP_30D';
      bond.expiresAtMs = nowMs + rulesCfg.bonds.friendshipRenewalDays * DAY_MS;
      bond.garden.cultivationPoints += rulesCfg.garden.pointsFriendshipRenewal;
      bond.garden.vitalityScore = 100;
      bond.garden.vitalityAtLastInteraction = 100;
      bond.garden.plantStage = computePlantStage(bond.garden.cultivationPoints, rulesCfg);
    } else {
      bond.lifecycleStep = 'ROMANCE_30D';
      bond.expiresAtMs = nowMs + rulesCfg.bonds.romanceRenewalDays * DAY_MS;
      celebrationSuggestions = [...ROMANCE_CELEBRATION_SUGGESTIONS[locale]];
      const celebrationBonus = params.celebrationNoteAccepted
        ? rulesCfg.garden.pointsRomanceCelebration
        : Math.max(1, Math.floor(rulesCfg.garden.pointsRomanceCelebration * 0.6));
      bond.garden.cultivationPoints += celebrationBonus;
      bond.garden.vitalityScore = 100;
      bond.garden.vitalityAtLastInteraction = 100;
      bond.garden.plantStage = computePlantStage(bond.garden.cultivationPoints, rulesCfg);
    }

    bond.renewalCount += 1;
    bond.garden.lastInteractionAtMs = nowMs;
    bond.garden.needsWatering = false;

    this.audit.append({
      occurredAtMs: nowMs,
      actorType: 'USER',
      actorId: bond.accountAId,
      action: 'BOND_RENEWED',
      resourceType: 'bond',
      resourceId: bond.bondId,
      metadata: {
        bondType: bond.bondType,
        lifecycleStep: bond.lifecycleStep,
        renewalCount: bond.renewalCount,
      },
    });

    return { bond: this.cloneBond(bond), celebrationSuggestions };
  }

  async evolveCasualBond(params: {
    bondId: string;
    targetType: 'FRIENDSHIP' | 'ROMANCE';
    romanceStage?: RomanceStage;
    confirmedByAccountIds: [string, string];
    locale?: Locale;
  }): Promise<{ bond: BondRecord; cancelledOtherFlirtsCount: number; celebrationSuggestions: string[] }> {
    const nowMs = this.clock.nowMs();
    const rulesCfg = this.rulesRegistry.getConfig();
    const bond = this.bondsById.get(params.bondId);
    if (!bond || bond.status !== 'ACTIVE' || this.unbondedTombstones.has(bond.bondId)) {
      throw new DomainError(404, 'BOND_NOT_ACTIVE', 'Laço não está ativo.');
    }
    if (bond.bondType !== 'CASUAL') {
      throw new DomainError(409, 'NOT_A_CASUAL_BOND', 'Apenas Laços Casuais podem passar por esta evolução.');
    }

    const confirmedSet = new Set(params.confirmedByAccountIds);
    if (!confirmedSet.has(bond.accountAId) || !confirmedSet.has(bond.accountBId)) {
      throw new DomainError(403, 'MUTUAL_CONSENT_REQUIRED', 'A evolução exige consentimento mútuo dos dois.');
    }

    const blocked = await this.storage.isBlockedEitherWay(bond.accountAId, bond.accountBId);
    if (blocked) {
      throw new DomainError(409, 'BOND_UNAVAILABLE', 'Operação indisponível.');
    }

    // Executa regras customizadas plugadas no escopo BOND_EVOLUTION
    const customCheck = this.rulesRegistry.evaluateScope('BOND_EVOLUTION', {
      bondId: bond.bondId,
      targetType: params.targetType,
      casual15dRenewals: bond.casual15dRenewals,
      cultivationPoints: bond.garden.cultivationPoints,
      plantStage: bond.garden.plantStage,
    });
    if (!customCheck.allowed) {
      throw new DomainError(
        409,
        customCheck.code ?? 'EVOLUTION_RULE_BLOCKED',
        customCheck.message ?? 'Regra de negócio impediu a evolução do Laço.',
      );
    }

    if (params.targetType === 'FRIENDSHIP') {
      if (bond.casual15dRenewals < rulesCfg.bonds.min15dRenewalsForFriendship) {
        throw new DomainError(
          409,
          'CASUAL_MATURATION_REQUIRED',
          'Complete os ciclos iniciais antes de firmar o Laço de Amizade.',
        );
      }

      bond.bondType = 'FRIENDSHIP';
      bond.romanceStage = null;
      bond.lifecycleStep = 'FRIENDSHIP_30D';
      bond.expiresAtMs = nowMs + rulesCfg.bonds.friendshipRenewalDays * DAY_MS;
      bond.flirtIntentAccountIds = [];
      bond.garden.cultivationPoints += 12;
      bond.garden.vitalityScore = 100;
      bond.garden.vitalityAtLastInteraction = 100;
      bond.garden.plantStage = computePlantStage(bond.garden.cultivationPoints, rulesCfg);
      this.getOrInitCareProgress(bond.accountAId).bondsStrengthened += 1;
      this.getOrInitCareProgress(bond.accountBId).bondsStrengthened += 1;

      this.audit.append({
        occurredAtMs: nowMs,
        actorType: 'USER',
        actorId: bond.accountAId,
        action: 'BOND_EVOLVED_TO_FRIENDSHIP',
        resourceType: 'bond',
        resourceId: bond.bondId,
      });

      return { bond: this.cloneBond(bond), cancelledOtherFlirtsCount: 0, celebrationSuggestions: [] };
    }

    if (!this.config.datingModeEnabled) {
      throw new DomainError(
        403,
        'ROMANCE_MODE_DISABLED',
        'O modo Romance está desativado no servidor até aprovação regulatória e operacional.',
      );
    }
    if (bond.casual15dRenewals < rulesCfg.bonds.min15dRenewalsForRomance) {
      throw new DomainError(
        409,
        'ROMANCE_REQUIRES_THREE_15D_RENEWALS',
        `Para firmar um Laço de Romance, complete antes ${rulesCfg.bonds.min15dRenewalsForRomance} renovações de 15 dias juntos.`,
      );
    }

    const isMutualFlirt =
      bond.flirtIntentAccountIds.includes(bond.accountAId) &&
      bond.flirtIntentAccountIds.includes(bond.accountBId);
    if (!isMutualFlirt) {
      throw new DomainError(
        409,
        'MUTUAL_FLIRT_REQUIRED',
        'O Laço de Romance exige interesse romântico mútuo antes da formalização.',
      );
    }

    if (
      rulesCfg.bonds.romanceExclusiveOneToOne &&
      (this.isAccountInExclusiveRomance(bond.accountAId) ||
        this.isAccountInExclusiveRomance(bond.accountBId))
    ) {
      throw new DomainError(
        409,
        'EXCLUSIVE_ROMANCE_ALREADY_EXISTS',
        'Cada pessoa pode manter apenas um único Laço de Romance ativo.',
      );
    }

    bond.bondType = 'ROMANCE';
    bond.romanceStage = params.romanceStage ?? 'DATING';
    bond.lifecycleStep = 'ROMANCE_30D';
    bond.expiresAtMs = nowMs + rulesCfg.bonds.romanceRenewalDays * DAY_MS;
    bond.flirtIntentAccountIds = [];
    bond.garden.cultivationPoints += 20;
    bond.garden.vitalityScore = 100;
    bond.garden.vitalityAtLastInteraction = 100;
    bond.garden.plantStage = computePlantStage(bond.garden.cultivationPoints, rulesCfg);

    this.activeRomanceBondByAccount.set(bond.accountAId, bond.bondId);
    this.activeRomanceBondByAccount.set(bond.accountBId, bond.bondId);
    this.getOrInitCareProgress(bond.accountAId).bondsStrengthened += 1;
    this.getOrInitCareProgress(bond.accountBId).bondsStrengthened += 1;

    let cancelledOtherFlirtsCount = 0;
    for (const other of this.bondsById.values()) {
      if (other.bondId === bond.bondId || other.status !== 'ACTIVE') continue;
      const involvesCoupleMember =
        other.accountAId === bond.accountAId ||
        other.accountBId === bond.accountAId ||
        other.accountAId === bond.accountBId ||
        other.accountBId === bond.accountBId;
      if (involvesCoupleMember && other.flirtIntentAccountIds.length > 0) {
        other.flirtIntentAccountIds = [];
        cancelledOtherFlirtsCount += 1;
      }
    }

    this.audit.append({
      occurredAtMs: nowMs,
      actorType: 'USER',
      actorId: bond.accountAId,
      action: 'BOND_EVOLVED_TO_EXCLUSIVE_ROMANCE',
      resourceType: 'bond',
      resourceId: bond.bondId,
      metadata: {
        romanceStage: bond.romanceStage,
        cancelledOtherFlirtsCount,
      },
    });

    const locale = params.locale ?? 'pt-BR';
    return {
      bond: this.cloneBond(bond),
      cancelledOtherFlirtsCount,
      celebrationSuggestions: [...ROMANCE_CELEBRATION_SUGGESTIONS[locale]],
    };
  }

  async updateRomanceStage(params: {
    bondId: string;
    newStage: RomanceStage;
    confirmedByAccountIds: [string, string];
  }): Promise<BondRecord> {
    const nowMs = this.clock.nowMs();
    const rulesCfg = this.rulesRegistry.getConfig();
    const bond = this.bondsById.get(params.bondId);
    if (!bond || bond.status !== 'ACTIVE' || bond.bondType !== 'ROMANCE') {
      throw new DomainError(409, 'NOT_ACTIVE_ROMANCE_BOND', 'Apenas um Laço de Romance ativo pode avançar de estágio.');
    }
    const set = new Set(params.confirmedByAccountIds);
    if (!set.has(bond.accountAId) || !set.has(bond.accountBId)) {
      throw new DomainError(403, 'MUTUAL_CONSENT_REQUIRED', 'Mudança de estágio exige confirmação dos dois.');
    }
    bond.romanceStage = params.newStage;
    bond.garden.cultivationPoints += 15;
    bond.garden.vitalityScore = 100;
    bond.garden.vitalityAtLastInteraction = 100;
    bond.garden.plantStage = computePlantStage(bond.garden.cultivationPoints, rulesCfg);
    this.audit.append({
      occurredAtMs: nowMs,
      actorType: 'USER',
      actorId: bond.accountAId,
      action: 'ROMANCE_STAGE_UPDATED',
      resourceType: 'bond',
      resourceId: bond.bondId,
      metadata: { romanceStage: params.newStage },
    });
    return this.cloneBond(bond);
  }

  async sendBondMessage(params: {
    bondId: string;
    senderAccountId: string;
    messageId: string;
    body: string;
    locale: Locale;
    category?: NoteCategory;
  }): Promise<
    | { status: 'SENT_TO_SERVER'; message: BondMessageRecord; garden: BondGardenState; pointsAwarded: number }
    | {
        status: 'HELD';
        moderationFeedback: {
          reasonCode: ModerationReasonCode;
          privateMessage: string;
          gentleSuggestion: string;
          canRequestHumanReview: boolean;
        };
      }
  > {
    const nowMs = this.clock.nowMs();
    const rulesCfg = this.rulesRegistry.getConfig();
    const bond = this.requireActiveBondMember(params.bondId, params.senderAccountId, nowMs);

    const peerId = bond.accountAId === params.senderAccountId ? bond.accountBId : bond.accountAId;
    const blocked = await this.storage.isBlockedEitherWay(params.senderAccountId, peerId);
    if (blocked) {
      this.terminateBondInternal(bond, 'BLOCKED_TERMINATED', nowMs);
      throw new DomainError(409, 'BOND_UNAVAILABLE', 'Laço indisponível.');
    }

    const declaredCategory: NoteCategory =
      params.category ?? (bond.bondType === 'ROMANCE' ? 'ROMANCE' : 'FRIENDSHIP');

    if (!rulesCfg.noteCategories.enabledCategories.includes(declaredCategory)) {
      throw new DomainError(400, 'NOTE_CATEGORY_DISABLED', 'Tipo de recadinho não habilitado.');
    }

    const peerOrSenderHasExclusiveRomanceElsewhere =
      bond.bondType !== 'ROMANCE' &&
      rulesCfg.bonds.romanceExclusiveOneToOne &&
      (this.isAccountInExclusiveRomance(peerId) || this.isAccountInExclusiveRomance(params.senderAccountId));
    const isMutualFlirtInCasual =
      bond.bondType === 'CASUAL' &&
      bond.flirtIntentAccountIds.includes(bond.accountAId) &&
      bond.flirtIntentAccountIds.includes(bond.accountBId);

    // 1. Valida se o tipo de recadinho declarado é permitido no contexto atual pelas regras configuráveis
    let allowedCategories: NoteCategory[];
    if (peerOrSenderHasExclusiveRomanceElsewhere) {
      allowedCategories = rulesCfg.noteCategories.allowedTowardsExclusiveRomancePartnerByThirdParty;
    } else if (bond.bondType === 'FRIENDSHIP') {
      allowedCategories = rulesCfg.noteCategories.allowedInFriendshipBond;
    } else if (bond.bondType === 'ROMANCE') {
      allowedCategories = rulesCfg.noteCategories.allowedInRomanceBond;
    } else {
      allowedCategories = isMutualFlirtInCasual
        ? rulesCfg.noteCategories.allowedInCasualWithMutualFlirt
        : rulesCfg.noteCategories.allowedInCasualWithoutMutualFlirt;
    }

    if (!allowedCategories.includes(declaredCategory)) {
      throw new DomainError(
        403,
        'NOTE_CATEGORY_NOT_ALLOWED_IN_BOND',
        `O tipo de recadinho "${declaredCategory}" não é permitido neste Laço.`,
      );
    }

    // 2. Avalia regras customizadas plugadas no escopo NOTE_SEND
    const customCheck = this.rulesRegistry.evaluateScope('NOTE_SEND', {
      bondId: bond.bondId,
      bondType: bond.bondType,
      senderAccountId: params.senderAccountId,
      peerId,
      category: declaredCategory,
    });
    if (!customCheck.allowed) {
      throw new DomainError(
        403,
        customCheck.code ?? 'NOTE_SEND_RULE_BLOCKED',
        customCheck.message ?? 'Regra de negócio impediu o envio deste recadinho.',
      );
    }

    const disallowRomanticContent =
      bond.bondType === 'FRIENDSHIP' ||
      peerOrSenderHasExclusiveRomanceElsewhere ||
      (bond.bondType === 'CASUAL' && !isMutualFlirtInCasual && declaredCategory !== 'FLIRT');

    // 3. Moderação + checagem semântica da IA se o texto corresponde ao tipo escolhido
    const mod = await this.moderation.moderateNote({
      text: params.body,
      locale: params.locale,
      maxGraphemes: this.config.noteMaxGraphemes,
      context: {
        disallowRomanticContent,
        romanticRestrictionContext: peerOrSenderHasExclusiveRomanceElsewhere
          ? 'EXCLUSIVE_ROMANCE_PROTECTION'
          : 'FRIENDSHIP_BOND',
        declaredCategory,
        enforceSemanticCategoryCheck: rulesCfg.noteCategories.enforceSemanticCategoryCheck,
      },
    });

    if (mod.decision !== 'ALLOW') {
      return {
        status: 'HELD',
        moderationFeedback: {
          reasonCode: mod.reasonCode!,
          privateMessage: mod.privateMessage!,
          gentleSuggestion: mod.gentleSuggestion!,
          canRequestHumanReview: mod.canRequestHumanReview,
        },
      };
    }

    const list = this.messagesByBondId.get(bond.bondId) ?? [];
    const existing = list.find((m) => m.messageId === params.messageId);
    if (existing) {
      return {
        status: 'SENT_TO_SERVER',
        message: { ...existing },
        garden: { ...bond.garden },
        pointsAwarded: 0,
      };
    }

    // 4. Envio cadenciado (ritmo de guardanapo, anti-mensageiro instantâneo — ADR-010)
    const cadence = this.getCadenceStatusForSender(bond.bondId, params.senderAccountId, nowMs);
    if (cadence.waitingForReply) {
      throw new DomainError(
        429,
        'BOND_WAIT_FOR_REPLY',
        'A Napkin Note cuida do ritmo das palavras: aguarde a resposta neste Laço antes de enviar mais recadinhos — que tal cuidar de outro Laço enquanto isso?',
      );
    }
    if (cadence.cooldownRemainingSeconds > 0) {
      const mins = Math.max(1, Math.ceil(cadence.cooldownRemainingSeconds / 60));
      throw new DomainError(
        429,
        'BOND_CADENCE_COOLDOWN',
        `Recadinho recente neste Laço! Aguarde cerca de ${mins} min para o próximo envio aqui — aproveite para escolher outro Laço.`,
      );
    }

    this.applyInactivityDecay(bond, nowMs);
    const pointsAwarded = this.waterPlant({
      bond,
      senderAccountId: params.senderAccountId,
      positiveContentKind: mod.positiveContentKind,
      nowMs,
    });

    const msg: BondMessageRecord = {
      messageId: params.messageId,
      bondId: bond.bondId,
      senderAccountId: params.senderAccountId,
      category: declaredCategory,
      body: mod.normalizedText,
      positiveContentKind: mod.positiveContentKind,
      deliveryStatus: 'SENT_TO_SERVER',
      sentAtMs: nowMs,
    };
    list.push(msg);
    this.messagesByBondId.set(bond.bondId, list);

    this.audit.append({
      occurredAtMs: nowMs,
      actorType: 'USER',
      actorId: params.senderAccountId,
      action: 'BOND_MESSAGE_SENT',
      resourceType: 'bond',
      resourceId: bond.bondId,
      metadata: {
        messageId: params.messageId,
        bondType: bond.bondType,
        category: declaredCategory,
        positiveContentKind: mod.positiveContentKind,
        pointsAwarded,
      },
    });

    return {
      status: 'SENT_TO_SERVER',
      message: { ...msg },
      garden: { ...bond.garden },
      pointsAwarded,
    };
  }

  async recordPositiveReaction(params: {
    bondId: string;
    messageId: string;
    reactorAccountId: string;
    reactionCode: PositiveReactionCode;
  }): Promise<{ garden: BondGardenState; senderCareProgress: AccountCareProgress }> {
    const nowMs = this.clock.nowMs();
    const rulesCfg = this.rulesRegistry.getConfig();
    const bond = this.requireActiveBondMember(params.bondId, params.reactorAccountId, nowMs);
    const msgs = this.messagesByBondId.get(bond.bondId) ?? [];
    const msg = msgs.find((m) => m.messageId === params.messageId);
    if (!msg) throw new DomainError(404, 'MESSAGE_NOT_FOUND', 'Recado não encontrado neste Laço.');
    if (msg.senderAccountId === params.reactorAccountId) {
      throw new DomainError(400, 'CANNOT_REACT_OWN_NOTE', 'Apenas quem recebeu o recadinho pode registrar reação positiva.');
    }

    let reactors = this.reactionsByMessageId.get(msg.messageId);
    if (!reactors) {
      reactors = new Set<string>();
      this.reactionsByMessageId.set(msg.messageId, reactors);
    }
    if (reactors.has(params.reactorAccountId)) {
      return {
        garden: { ...bond.garden },
        senderCareProgress: { ...this.getOrInitCareProgress(msg.senderAccountId) },
      };
    }

    reactors.add(params.reactorAccountId);
    bond.garden.cultivationPoints += rulesCfg.garden.pointsPositiveReaction;
    const newVitality = Math.min(100, bond.garden.vitalityScore + rulesCfg.garden.vitalityGainPerReaction);
    bond.garden.vitalityScore = newVitality;
    bond.garden.vitalityAtLastInteraction = newVitality;
    bond.garden.needsWatering = newVitality < rulesCfg.garden.needsWateringThreshold;
    bond.garden.plantStage = computePlantStage(bond.garden.cultivationPoints, rulesCfg);
    bond.garden.lastInteractionAtMs = nowMs;

    const senderProgress = this.getOrInitCareProgress(msg.senderAccountId);
    senderProgress.totalCarePoints += rulesCfg.garden.pointsPositiveReaction;
    senderProgress.positiveReactionsReceived += 1;

    this.audit.append({
      occurredAtMs: nowMs,
      actorType: 'USER',
      actorId: params.reactorAccountId,
      action: 'BOND_POSITIVE_REACTION_RECORDED',
      resourceType: 'bond',
      resourceId: bond.bondId,
      metadata: { reactionCode: params.reactionCode, plantStage: bond.garden.plantStage },
    });

    return {
      garden: { ...bond.garden },
      senderCareProgress: { ...senderProgress },
    };
  }

  getBondViewForUser(bondId: string, viewerAccountId: string, locale: Locale = 'pt-BR'): BondViewForUser {
    const nowMs = this.clock.nowMs();
    const rulesCfg = this.rulesRegistry.getConfig();
    const bond = this.requireActiveBondMember(bondId, viewerAccountId, nowMs);
    this.applyInactivityDecay(bond, nowMs);

    const peerId = bond.accountAId === viewerAccountId ? bond.accountBId : bond.accountAId;
    const isMutualFlirt =
      bond.bondType === 'CASUAL' &&
      bond.flirtIntentAccountIds.includes(bond.accountAId) &&
      bond.flirtIntentAccountIds.includes(bond.accountBId);

    let peerRomanceCandidateCount: number | null = null;
    if (isMutualFlirt && !this.isAccountInExclusiveRomance(peerId)) {
      const count = this.countActiveFlirtCandidates(peerId);
      if (count >= 1) {
        peerRomanceCandidateCount = count;
      }
    }

    const bars = this.buildProgressBars(bond, nowMs, isMutualFlirt);

    const canEvolveToFriendship =
      bond.bondType === 'CASUAL' &&
      bond.casual15dRenewals >= rulesCfg.bonds.min15dRenewalsForFriendship;
    const canEvolveToRomance =
      this.config.datingModeEnabled &&
      bond.bondType === 'CASUAL' &&
      bond.casual15dRenewals >= rulesCfg.bonds.min15dRenewalsForRomance &&
      isMutualFlirt &&
      !this.isAccountInExclusiveRomance(bond.accountAId) &&
      !this.isAccountInExclusiveRomance(bond.accountBId);

    const cadence = this.getCadenceStatusForSender(bond.bondId, viewerAccountId, nowMs);
    const msgs = this.messagesByBondId.get(bond.bondId) ?? [];
    const lastMsg = msgs.length > 0 ? msgs[msgs.length - 1]! : null;

    return {
      bond: this.cloneBond(bond),
      isMutualFlirt,
      peerRomanceCandidateCount,
      flirtProgressBar: bars.flirtProgressBar,
      friendshipProgressBar: bars.friendshipProgressBar,
      romanceProgressBar: bars.romanceProgressBar,
      canEvolveToFriendship,
      canEvolveToRomance,
      celebrationSuggestions:
        bond.bondType === 'ROMANCE' ? [...ROMANCE_CELEBRATION_SUGGESTIONS[locale]] : [],
      cadence,
      lastMessagePreview: lastMsg ? lastMsg.body.slice(0, 72) : null,
      lastMessageAtMs: lastMsg ? lastMsg.sentAtMs : null,
    };
  }

  async muteBond(params: { bondId: string; accountId: string; muted: boolean }): Promise<BondRecord> {
    const bond = this.requireActiveBondMember(params.bondId, params.accountId, this.clock.nowMs());
    const set = new Set(bond.mutedByAccountIds);
    if (params.muted) set.add(params.accountId);
    else set.delete(params.accountId);
    bond.mutedByAccountIds = [...set];
    return this.cloneBond(bond);
  }

  async unbond(params: { bondId: string; accountId: string }): Promise<{ unbonded: true }> {
    const nowMs = this.clock.nowMs();
    const bond = this.bondsById.get(params.bondId);
    if (!bond) throw new DomainError(404, 'BOND_NOT_FOUND', 'Laço não encontrado.');
    if (bond.accountAId !== params.accountId && bond.accountBId !== params.accountId) {
      throw new DomainError(403, 'NOT_BOND_MEMBER', 'Sem permissão para desfazer este Laço.');
    }
    this.terminateBondInternal(bond, 'UNBONDED', nowMs);
    this.audit.append({
      occurredAtMs: nowMs,
      actorType: 'USER',
      actorId: params.accountId,
      action: 'BOND_UNBONDED',
      resourceType: 'bond',
      resourceId: bond.bondId,
    });
    return { unbonded: true };
  }

  private terminateBondInternal(
    bond: BondRecord,
    status: 'UNBONDED' | 'BLOCKED_TERMINATED' | 'EXPIRED',
    nowMs: number,
  ): void {
    bond.status = status;
    bond.endedAtMs = nowMs;
    bond.flirtIntentAccountIds = [];
    this.unbondedTombstones.add(bond.bondId);
    if (bond.bondType === 'ROMANCE') {
      if (this.activeRomanceBondByAccount.get(bond.accountAId) === bond.bondId) {
        this.activeRomanceBondByAccount.delete(bond.accountAId);
      }
      if (this.activeRomanceBondByAccount.get(bond.accountBId) === bond.bondId) {
        this.activeRomanceBondByAccount.delete(bond.accountBId);
      }
    }
  }

  private requireActiveBondMember(bondId: string, accountId: string, nowMs: number): BondRecord {
    const bond = this.bondsById.get(bondId);
    if (!bond || bond.status !== 'ACTIVE' || this.unbondedTombstones.has(bond.bondId)) {
      throw new DomainError(404, 'BOND_NOT_ACTIVE', 'Laço não está ativo.');
    }
    if (nowMs > bond.expiresAtMs) {
      this.terminateBondInternal(bond, 'EXPIRED', nowMs);
      throw new DomainError(409, 'BOND_EXPIRED', 'O prazo deste Laço expirou sem renovação.');
    }
    if (bond.accountAId !== accountId && bond.accountBId !== accountId) {
      throw new DomainError(403, 'NOT_BOND_MEMBER', 'Sem permissão para este Laço.');
    }
    return bond;
  }

  private cloneBond(bond: BondRecord): BondRecord {
    return {
      ...bond,
      mutedByAccountIds: [...bond.mutedByAccountIds],
      flirtIntentAccountIds: [...bond.flirtIntentAccountIds],
      garden: { ...bond.garden },
    };
  }

  getAccountCareProgress(accountId: string): AccountCareProgress {
    return { ...this.getOrInitCareProgress(accountId) };
  }

  listActiveBondsForUser(viewerAccountId: string, locale: Locale = 'pt-BR'): BondViewForUser[] {
    const nowMs = this.clock.nowMs();
    const views: BondViewForUser[] = [];
    for (const bond of this.bondsById.values()) {
      if (bond.status !== 'ACTIVE' || this.unbondedTombstones.has(bond.bondId)) continue;
      if (bond.accountAId !== viewerAccountId && bond.accountBId !== viewerAccountId) continue;
      if (nowMs > bond.expiresAtMs) {
        this.terminateBondInternal(bond, 'EXPIRED', nowMs);
        continue;
      }
      views.push(this.getBondViewForUser(bond.bondId, viewerAccountId, locale));
    }
    return views;
  }

  getBondMessagesForMember(bondId: string, accountId: string): BondMessageRecord[] {
    this.requireActiveBondMember(bondId, accountId, this.clock.nowMs());
    return this.getBondMessages(bondId);
  }

  getBond(bondId: string): BondRecord | null {
    const found = this.bondsById.get(bondId);
    return found ? this.cloneBond(found) : null;
  }

  getBondMessages(bondId: string): BondMessageRecord[] {
    return (this.messagesByBondId.get(bondId) ?? []).map((m) => ({ ...m }));
  }

  getUnbondedTombstones(): ReadonlySet<string> {
    return this.unbondedTombstones;
  }

  exportSnapshot(): BondsSnapshotV1 {
    const messagesByBondId: Record<string, BondMessageRecord[]> = {};
    for (const [bondId, msgs] of this.messagesByBondId.entries()) {
      messagesByBondId[bondId] = msgs.map((m) => ({ ...m }));
    }
    const reactionsByMessageId: Record<string, string[]> = {};
    for (const [msgId, set] of this.reactionsByMessageId.entries()) {
      reactionsByMessageId[msgId] = Array.from(set.values());
    }
    const activeRomanceBondByAccount: Record<string, string> = {};
    for (const [accId, bondId] of this.activeRomanceBondByAccount.entries()) {
      activeRomanceBondByAccount[accId] = bondId;
    }
    const careProgressByAccount: Record<string, AccountCareProgress> = {};
    for (const [accId, care] of this.careProgressByAccount.entries()) {
      careProgressByAccount[accId] = { ...care };
    }
    return {
      bonds: Array.from(this.bondsById.values()).map((b) => this.cloneBond(b)),
      messagesByBondId,
      reactionsByMessageId,
      activeRomanceBondByAccount,
      careProgressByAccount,
      unbondedTombstones: Array.from(this.unbondedTombstones.values()),
      inviteRecords: Array.from(this.inviteRecordsById.values()).map((inv) => ({ ...inv })),
      ephemeralInviteCodes: Array.from(this.ephemeralInviteCodes.values()).map((c) => ({ ...c })),
    };
  }

  importSnapshot(snapshot: BondsSnapshotV1): void {
    this.bondsById.clear();
    this.bondIdByPairKey.clear();
    for (const b of snapshot.bonds) {
      const cloned = this.cloneBond(b);
      this.bondsById.set(cloned.bondId, cloned);
      if (cloned.status === 'ACTIVE') {
        this.bondIdByPairKey.set(cloned.pairKey, cloned.bondId);
      }
    }
    this.messagesByBondId.clear();
    for (const [bondId, msgs] of Object.entries(snapshot.messagesByBondId)) {
      this.messagesByBondId.set(
        bondId,
        msgs.map((m) => ({ ...m })),
      );
    }
    this.reactionsByMessageId.clear();
    for (const [msgId, list] of Object.entries(snapshot.reactionsByMessageId)) {
      this.reactionsByMessageId.set(msgId, new Set(list));
    }
    this.activeRomanceBondByAccount.clear();
    for (const [accId, bondId] of Object.entries(snapshot.activeRomanceBondByAccount)) {
      this.activeRomanceBondByAccount.set(accId, bondId);
    }
    this.careProgressByAccount.clear();
    for (const [accId, care] of Object.entries(snapshot.careProgressByAccount)) {
      this.careProgressByAccount.set(accId, { ...care });
    }
    this.unbondedTombstones.clear();
    for (const id of snapshot.unbondedTombstones) {
      this.unbondedTombstones.add(id);
    }
    this.inviteRecordsById.clear();
    for (const inv of snapshot.inviteRecords) {
      this.inviteRecordsById.set(inv.inviteId, { ...inv });
    }
    this.ephemeralInviteCodes.clear();
    for (const c of snapshot.ephemeralInviteCodes) {
      this.ephemeralInviteCodes.set(c.code, { ...c });
    }
  }
}
