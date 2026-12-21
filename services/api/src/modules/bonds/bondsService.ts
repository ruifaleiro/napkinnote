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
  body: string;
  positiveContentKind: PositiveContentKind;
  deliveryStatus: 'SENT_TO_SERVER'; // Sem recibo de leitura (§2)
  sentAtMs: number;
}

export interface BondViewForUser {
  bond: BondRecord;
  isMutualFlirt: boolean;
  /**
   * Sinalização discreta (1, 2 ou 3 Candidatos a Laço de Romance) exibida SOMENTE
   * em Laços Casuais entre pessoas que estão flertando mutuamente, antes da
   * concretização de um Laço de Romance. Nunca expõe nomes ou mensagens.
   */
  peerRomanceCandidateCount: 1 | 2 | 3 | null;
  canEvolveToFriendship: boolean;
  canEvolveToRomance: boolean;
  celebrationSuggestions: string[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_FLIRT_CANDIDATES = 3;
const MAX_SCORED_WATERINGS_PER_DAY = 3;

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

function computePlantStage(points: number): PlantStage {
  if (points >= 100) return 'FRUTO';
  if (points >= 60) return 'FLOR';
  if (points >= 25) return 'BROTO';
  return 'SEMENTE';
}

function dayKeyUtc(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export class BondsService {
  private readonly storage: StoragePort;
  private readonly moderation: ModerationProviderPort;
  private readonly clock: ClockPort;
  private readonly config: AppConfig;
  private readonly audit: TamperEvidentAuditLog;

  private readonly bondsById = new Map<string, BondRecord>();
  private readonly bondIdByPairKey = new Map<string, string>();
  private readonly messagesByBondId = new Map<string, BondMessageRecord[]>();
  private readonly reactionsByMessageId = new Map<string, Set<string>>();
  private readonly activeRomanceBondByAccount = new Map<string, string>(); // Exclusividade 1:1
  private readonly careProgressByAccount = new Map<string, AccountCareProgress>();
  private readonly unbondedTombstones = new Set<string>();

  constructor(deps: {
    storage: StoragePort;
    moderation: ModerationProviderPort;
    clock: ClockPort;
    config: AppConfig;
    audit: TamperEvidentAuditLog;
  }) {
    this.storage = deps.storage;
    this.moderation = deps.moderation;
    this.clock = deps.clock;
    this.config = deps.config;
    this.audit = deps.audit;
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

  /**
   * Conta quantos contatos ativos de flerte ("Candidatos a Laço de Romance") um usuário possui
   * em Laços Casuais ativos (máximo 3).
   */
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

  /**
   * Aplica enfraquecimento gentil e IDEMPOTENTE da plantinha por dias sem recadinhos entre os dois.
   */
  applyInactivityDecay(bond: BondRecord, nowMs: number): BondGardenState {
    const elapsedDays = Math.floor((nowMs - bond.garden.lastInteractionAtMs) / DAY_MS);
    if (elapsedDays <= 3) {
      bond.garden.vitalityScore = bond.garden.vitalityAtLastInteraction;
      bond.garden.needsWatering = bond.garden.vitalityScore < 40;
      return { ...bond.garden };
    }
    const decayDays = elapsedDays - 3;
    const decayedVitality = Math.max(0, bond.garden.vitalityAtLastInteraction - decayDays * 8);
    bond.garden.vitalityScore = decayedVitality;
    bond.garden.needsWatering = decayedVitality < 40;
    return { ...bond.garden };
  }

  private waterPlant(params: {
    bond: BondRecord;
    senderAccountId: string;
    positiveContentKind: PositiveContentKind;
    nowMs: number;
  }): number {
    const { bond, senderAccountId, positiveContentKind, nowMs } = params;
    const today = dayKeyUtc(nowMs);
    if (bond.garden.dailyWateringsDayKey !== today) {
      bond.garden.dailyWateringsDayKey = today;
      bond.garden.dailyWateringsCount = 0;
    }

    // Reciprocidade real (a outra pessoa respondeu) fortalece mais
    const isReciprocalTurn =
      bond.garden.lastSenderAccountId !== null && bond.garden.lastSenderAccountId !== senderAccountId;

    let awarded = 0;
    if (bond.garden.dailyWateringsCount < MAX_SCORED_WATERINGS_PER_DAY) {
      bond.garden.dailyWateringsCount += 1;
      awarded += 4;
      if (positiveContentKind !== 'NEUTRAL') awarded += 3;
      if (isReciprocalTurn) awarded += 3;

      bond.garden.cultivationPoints += awarded;
      bond.garden.plantStage = computePlantStage(bond.garden.cultivationPoints);

      const senderProgress = this.getOrInitCareProgress(senderAccountId);
      senderProgress.totalCarePoints += awarded;
    }

    const updatedVitality = Math.min(100, bond.garden.vitalityScore + 12);
    bond.garden.vitalityScore = updatedVitality;
    bond.garden.vitalityAtLastInteraction = updatedVitality;
    bond.garden.needsWatering = updatedVitality < 40;
    bond.garden.lastInteractionAtMs = nowMs;
    bond.garden.lastSenderAccountId = senderAccountId;
    return awarded;
  }

  /**
   * Permite convite de Laço (inicia sempre como Laço Casual de 7 dias por proximidade)
   * SOMENTE após resposta recíproca no Círculo (§2, §3.6, ADR-007).
   */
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

  /**
   * Aceite mútuo cria um Laço Casual inicial de 7 dias (sem importar histórico temporário BLE).
   */
  async respondToBondInvite(params: {
    inviteId: string;
    circleSessionId: string;
    responderAccountId: string;
    accept: boolean;
  }): Promise<{ status: 'ACCEPTED' | 'DECLINED'; bond?: BondRecord }> {
    const nowMs = this.clock.nowMs();
    const invites = await this.storage.getBondInvitesForSession(params.circleSessionId);
    const invite = invites.find((i) => i.inviteId === params.inviteId);

    if (!invite) {
      throw new DomainError(404, 'INVITE_NOT_FOUND', 'Convite não encontrado.');
    }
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

    const bond: BondRecord = {
      bondId: randomUUID(),
      pairKey: invite.pairKey,
      accountAId,
      accountBId,
      bondType: 'CASUAL',
      romanceStage: null,
      lifecycleStep: 'CASUAL_INITIAL_7D',
      casual15dRenewals: 0,
      renewalCount: 0,
      status: 'ACTIVE',
      mutedByAccountIds: [],
      flirtIntentAccountIds: [],
      createdAtMs: nowMs,
      expiresAtMs: nowMs + 7 * DAY_MS,
      endedAtMs: null,
      garden: {
        cultivationPoints: 0,
        vitalityScore: 60,
        vitalityAtLastInteraction: 60,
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

    this.audit.append({
      occurredAtMs: nowMs,
      actorType: 'USER',
      actorId: params.responderAccountId,
      action: 'CASUAL_BOND_CREATED',
      resourceType: 'bond',
      resourceId: bond.bondId,
      metadata: { lifecycleStep: bond.lifecycleStep, importedTemporaryHistory: false },
    });

    return { status: 'ACCEPTED', bond: this.cloneBond(bond) };
  }

  /**
   * Ativa/desativa flerte em um Laço Casual.
   * - Exige modo Romance habilitado no servidor.
   * - Proibido se qualquer um dos dois já tiver um Laço de Romance exclusivo (1:1).
   * - Limite estrito de até 3 Candidatos a Laço de Romance ativos por usuário.
   */
  async setCasualFlirtIntent(params: {
    bondId: string;
    accountId: string;
    flirting: boolean;
  }): Promise<BondViewForUser> {
    const nowMs = this.clock.nowMs();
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
      if (this.isAccountInExclusiveRomance(params.accountId) || this.isAccountInExclusiveRomance(peerId)) {
        throw new DomainError(
          409,
          'EXCLUSIVE_ROMANCE_ACTIVE',
          'Não é possível iniciar flerte quando uma das pessoas já possui um Laço de Romance exclusivo.',
        );
      }

      const alreadyFlirtingHere = bond.flirtIntentAccountIds.includes(params.accountId);
      if (!alreadyFlirtingHere && this.countActiveFlirtCandidates(params.accountId) >= MAX_FLIRT_CANDIDATES) {
        throw new DomainError(
          409,
          'MAX_FLIRT_CANDIDATES_REACHED',
          `Você já atingiu o limite máximo de ${MAX_FLIRT_CANDIDATES} contatos de flerte simultâneos.`,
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

  /**
   * Renova o ciclo do Laço mediante acordo mútuo:
   * - Casual: 7d -> +7d -> +15d (#1) -> +15d (#2) -> +15d (#3)
   * - Amizade: +30 dias
   * - Romance: +30 dias + sugestões de celebração da Napkin Note
   */
  async renewBond(params: {
    bondId: string;
    confirmedByAccountIds: [string, string];
    locale?: Locale;
    celebrationNoteAccepted?: boolean;
  }): Promise<{ bond: BondRecord; celebrationSuggestions: string[] }> {
    const nowMs = this.clock.nowMs();
    const bond = this.bondsById.get(params.bondId);
    if (!bond || bond.status !== 'ACTIVE' || this.unbondedTombstones.has(bond.bondId)) {
      throw new DomainError(404, 'BOND_NOT_ACTIVE', 'Laço não está ativo.');
    }

    const confirmedSet = new Set(params.confirmedByAccountIds);
    if (!confirmedSet.has(bond.accountAId) || !confirmedSet.has(bond.accountBId)) {
      throw new DomainError(403, 'MUTUAL_CONSENT_REQUIRED', 'A renovação exige aceite dos dois participantes.');
    }

    const locale = params.locale ?? 'pt-BR';
    let celebrationSuggestions: string[] = [];

    if (bond.bondType === 'CASUAL') {
      if (bond.lifecycleStep === 'CASUAL_INITIAL_7D') {
        bond.lifecycleStep = 'CASUAL_RENEWAL_7D';
        bond.expiresAtMs = nowMs + 7 * DAY_MS;
      } else if (bond.lifecycleStep === 'CASUAL_RENEWAL_7D') {
        bond.lifecycleStep = 'CASUAL_RENEWAL_15D_1';
        bond.casual15dRenewals = 1;
        bond.expiresAtMs = nowMs + 15 * DAY_MS;
      } else if (bond.lifecycleStep === 'CASUAL_RENEWAL_15D_1') {
        bond.lifecycleStep = 'CASUAL_RENEWAL_15D_2';
        bond.casual15dRenewals = 2;
        bond.expiresAtMs = nowMs + 15 * DAY_MS;
      } else if (bond.lifecycleStep === 'CASUAL_RENEWAL_15D_2') {
        bond.lifecycleStep = 'CASUAL_RENEWAL_15D_3';
        bond.casual15dRenewals = 3;
        bond.expiresAtMs = nowMs + 15 * DAY_MS;
      } else {
        throw new DomainError(
          409,
          'CASUAL_EVOLUTION_DECISION_REQUIRED',
          'Após 3 renovações de 15 dias, decidam juntos evoluir para Laço de Amizade ou Laço de Romance.',
        );
      }
    } else if (bond.bondType === 'FRIENDSHIP') {
      bond.lifecycleStep = 'FRIENDSHIP_30D';
      bond.expiresAtMs = nowMs + 30 * DAY_MS;
      bond.garden.cultivationPoints += 8;
      bond.garden.vitalityScore = 100;
      bond.garden.vitalityAtLastInteraction = 100;
      bond.garden.plantStage = computePlantStage(bond.garden.cultivationPoints);
    } else {
      // ROMANCE: renovação a cada 30 dias com sugestões de celebração da Napkin Note
      bond.lifecycleStep = 'ROMANCE_30D';
      bond.expiresAtMs = nowMs + 30 * DAY_MS;
      celebrationSuggestions = [...ROMANCE_CELEBRATION_SUGGESTIONS[locale]];
      const celebrationBonus = params.celebrationNoteAccepted ? 10 : 6;
      bond.garden.cultivationPoints += celebrationBonus;
      bond.garden.vitalityScore = 100;
      bond.garden.vitalityAtLastInteraction = 100;
      bond.garden.plantStage = computePlantStage(bond.garden.cultivationPoints);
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

  /**
   * Evolui um Laço Casual (mediante decisão mútua dos dois):
   * - Para FRIENDSHIP (30d): disponível a partir da 1ª renovação de 15 dias (ou após as 3 renovações de 15d).
   * - Para ROMANCE (30d exclusivo 1:1): exige modo Romance ativo, 3 renovações de 15d concluídas,
   *   flerte mútuo ativo e ambos livres de outro Laço de Romance. Encerra automaticamente todos
   *   os outros flertes dos dois com terceiros.
   */
  async evolveCasualBond(params: {
    bondId: string;
    targetType: 'FRIENDSHIP' | 'ROMANCE';
    romanceStage?: RomanceStage;
    confirmedByAccountIds: [string, string];
    locale?: Locale;
  }): Promise<{ bond: BondRecord; cancelledOtherFlirtsCount: number; celebrationSuggestions: string[] }> {
    const nowMs = this.clock.nowMs();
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

    if (params.targetType === 'FRIENDSHIP') {
      if (bond.casual15dRenewals < 1) {
        throw new DomainError(
          409,
          'CASUAL_MATURATION_REQUIRED',
          'Complete os ciclos iniciais (7d + 7d + 15d) antes de firmar o Laço de Amizade.',
        );
      }

      bond.bondType = 'FRIENDSHIP';
      bond.romanceStage = null;
      bond.lifecycleStep = 'FRIENDSHIP_30D';
      bond.expiresAtMs = nowMs + 30 * DAY_MS;
      bond.flirtIntentAccountIds = []; // Amizade não possui flerte
      bond.garden.cultivationPoints += 12;
      bond.garden.vitalityScore = 100;
      bond.garden.vitalityAtLastInteraction = 100;
      bond.garden.plantStage = computePlantStage(bond.garden.cultivationPoints);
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

    // Evolução para ROMANCE (exclusivo 1:1)
    if (!this.config.datingModeEnabled) {
      throw new DomainError(
        403,
        'ROMANCE_MODE_DISABLED',
        'O modo Romance está desativado no servidor até aprovação regulatória e operacional.',
      );
    }
    if (bond.casual15dRenewals < 3) {
      throw new DomainError(
        409,
        'ROMANCE_REQUIRES_THREE_15D_RENEWALS',
        'Para firmar um Laço de Romance, complete antes as 3 renovações de 15 dias juntos.',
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
      this.isAccountInExclusiveRomance(bond.accountAId) ||
      this.isAccountInExclusiveRomance(bond.accountBId)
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
    bond.expiresAtMs = nowMs + 30 * DAY_MS;
    bond.flirtIntentAccountIds = [];
    bond.garden.cultivationPoints += 20;
    bond.garden.vitalityScore = 100;
    bond.garden.plantStage = computePlantStage(bond.garden.cultivationPoints);

    this.activeRomanceBondByAccount.set(bond.accountAId, bond.bondId);
    this.activeRomanceBondByAccount.set(bond.accountBId, bond.bondId);
    this.getOrInitCareProgress(bond.accountAId).bondsStrengthened += 1;
    this.getOrInitCareProgress(bond.accountBId).bondsStrengthened += 1;

    // Encerra automaticamente TODOS os flertes de A e B com quaisquer terceiros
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

  /**
   * Atualiza o sub-estágio do Laço de Romance (namoro -> noivado -> casamento) com aceite mútuo.
   */
  async updateRomanceStage(params: {
    bondId: string;
    newStage: RomanceStage;
    confirmedByAccountIds: [string, string];
  }): Promise<BondRecord> {
    const nowMs = this.clock.nowMs();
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
    bond.garden.plantStage = computePlantStage(bond.garden.cultivationPoints);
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
    const bond = this.requireActiveBondMember(params.bondId, params.senderAccountId, nowMs);

    const peerId = bond.accountAId === params.senderAccountId ? bond.accountBId : bond.accountAId;
    const blocked = await this.storage.isBlockedEitherWay(params.senderAccountId, peerId);
    if (blocked) {
      this.terminateBondInternal(bond, 'BLOCKED_TERMINATED', nowMs);
      throw new DomainError(409, 'BOND_UNAVAILABLE', 'Laço indisponível.');
    }

    // Regra crítica de moderação contextual:
    // 1. Em Laço de Amizade: SEMPRE proibir conteúdo romântico.
    // 2. Em Laço Casual: se qualquer um dos dois possui Laço de Romance exclusivo com outra pessoa
    //    (ou se não há flerte mútuo), bloquear conteúdo romântico!
    const peerOrSenderHasExclusiveRomanceElsewhere =
      bond.bondType !== 'ROMANCE' &&
      (this.isAccountInExclusiveRomance(peerId) || this.isAccountInExclusiveRomance(params.senderAccountId));
    const isMutualFlirtInCasual =
      bond.bondType === 'CASUAL' &&
      bond.flirtIntentAccountIds.includes(bond.accountAId) &&
      bond.flirtIntentAccountIds.includes(bond.accountBId);

    const disallowRomanticContent =
      bond.bondType === 'FRIENDSHIP' ||
      peerOrSenderHasExclusiveRomanceElsewhere ||
      (bond.bondType === 'CASUAL' && !isMutualFlirtInCasual);

    const mod = await this.moderation.moderateNote({
      text: params.body,
      locale: params.locale,
      maxGraphemes: this.config.noteMaxGraphemes,
      context: {
        disallowRomanticContent,
        romanticRestrictionContext: peerOrSenderHasExclusiveRomanceElsewhere
          ? 'EXCLUSIVE_ROMANCE_PROTECTION'
          : 'FRIENDSHIP_BOND',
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

    // Aplica eventual decaimento antes de regar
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

  /**
   * Interação positiva privada de quem recebeu o recadinho ("Alegrou meu dia", "Gratidão", etc.):
   * fortalece a plantinha do laço e soma pontos privados de cultivo para quem enviou o recadinho.
   */
  async recordPositiveReaction(params: {
    bondId: string;
    messageId: string;
    reactorAccountId: string;
    reactionCode: PositiveReactionCode;
  }): Promise<{ garden: BondGardenState; senderCareProgress: AccountCareProgress }> {
    const nowMs = this.clock.nowMs();
    const bond = this.requireActiveBondMember(params.bondId, params.reactorAccountId, nowMs);
    const msgs = this.messagesByBondId.get(bond.bondId) ?? [];
    const msg = msgs.find((m) => m.messageId === params.messageId);
    if (!msg) {
      throw new DomainError(404, 'MESSAGE_NOT_FOUND', 'Recado não encontrado neste Laço.');
    }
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
    bond.garden.cultivationPoints += 5;
    bond.garden.vitalityScore = Math.min(100, bond.garden.vitalityScore + 8);
    bond.garden.vitalityAtLastInteraction = bond.garden.vitalityScore;
    bond.garden.needsWatering = bond.garden.vitalityScore < 40;
    bond.garden.plantStage = computePlantStage(bond.garden.cultivationPoints);
    bond.garden.lastInteractionAtMs = nowMs;

    const senderProgress = this.getOrInitCareProgress(msg.senderAccountId);
    senderProgress.totalCarePoints += 5;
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
    const bond = this.requireActiveBondMember(bondId, viewerAccountId, nowMs);
    this.applyInactivityDecay(bond, nowMs);

    const peerId = bond.accountAId === viewerAccountId ? bond.accountBId : bond.accountAId;
    const isMutualFlirt =
      bond.bondType === 'CASUAL' &&
      bond.flirtIntentAccountIds.includes(bond.accountAId) &&
      bond.flirtIntentAccountIds.includes(bond.accountBId);

    // Sinalização 1/2/3 Candidatos a Laço de Romance:
    // SOMENTE em Laços Casuais entre pessoas que estão flertando mutuamente, antes de concretizar Romance.
    let peerRomanceCandidateCount: 1 | 2 | 3 | null = null;
    if (isMutualFlirt && !this.isAccountInExclusiveRomance(peerId)) {
      const count = this.countActiveFlirtCandidates(peerId);
      if (count >= 1 && count <= 3) {
        peerRomanceCandidateCount = count as 1 | 2 | 3;
      }
    }

    const canEvolveToFriendship = bond.bondType === 'CASUAL' && bond.casual15dRenewals >= 1;
    const canEvolveToRomance =
      this.config.datingModeEnabled &&
      bond.bondType === 'CASUAL' &&
      bond.casual15dRenewals >= 3 &&
      isMutualFlirt &&
      !this.isAccountInExclusiveRomance(bond.accountAId) &&
      !this.isAccountInExclusiveRomance(bond.accountBId);

    return {
      bond: this.cloneBond(bond),
      isMutualFlirt,
      peerRomanceCandidateCount,
      canEvolveToFriendship,
      canEvolveToRomance,
      celebrationSuggestions:
        bond.bondType === 'ROMANCE' ? [...ROMANCE_CELEBRATION_SUGGESTIONS[locale]] : [],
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
}
