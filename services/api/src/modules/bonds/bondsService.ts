import { randomUUID } from 'node:crypto';
import { TamperEvidentAuditLog } from '../../domain/audit.ts';
import {
  DomainError,
  makePairKey,
  type AppConfig,
  type BondInviteRecord,
  type Locale,
} from '../../domain/types.ts';
import type { ModerationProviderPort, ModerationReasonCode } from '../moderation/moderationService.ts';
import type { ClockPort, StoragePort } from '../../ports/repositories.ts';

export interface BondRecord {
  bondId: string;
  pairKey: string;
  accountAId: string;
  accountBId: string;
  bondType: 'FRIENDSHIP' | 'DATING';
  status: 'ACTIVE' | 'UNBONDED' | 'BLOCKED_TERMINATED';
  mutedByAccountIds: string[];
  createdAtMs: number;
  endedAtMs: number | null;
}

export interface BondMessageRecord {
  messageId: string;
  bondId: string;
  senderAccountId: string;
  body: string;
  deliveryStatus: 'SENT_TO_SERVER'; // Sem recibo de leitura (§2)
  sentAtMs: number;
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
  private readonly unbondedTombstones = new Set<string>(); // Impede ressurreição após restore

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

  /**
   * Permite convite de Laço SOMENTE após resposta recíproca no Círculo (§2, §3.6, §8.4).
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

    // Verifica se já existe convite pendente para a dupla nesta sessão (convite único)
    const existingInvites = await this.storage.getBondInvitesForSession(params.circleSessionId);
    const duplicate = existingInvites.find(
      (i) => i.pairKey === pairKey && i.status === 'PENDING',
    );
    if (duplicate) {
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
   * Resolução transacional de corridas entre aceite, bloqueio, saída e expiração (§3.6).
   * Só o aceite dos dois cria um vínculo duradouro (sem importar histórico temporário).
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
      bondType: 'FRIENDSHIP',
      status: 'ACTIVE',
      mutedByAccountIds: [],
      createdAtMs: nowMs,
      endedAtMs: null,
    };

    // Garantia explícita (§2): caixa de Laço começa vazia — ZERO importação de histórico temporário BLE
    this.bondsById.set(bond.bondId, bond);
    this.bondIdByPairKey.set(bond.pairKey, bond.bondId);
    this.messagesByBondId.set(bond.bondId, []);
    await this.storage.invalidatePendingBondInvitesForSession(invite.circleSessionId);

    this.audit.append({
      occurredAtMs: nowMs,
      actorType: 'USER',
      actorId: params.responderAccountId,
      action: 'BOND_CREATED',
      resourceType: 'bond',
      resourceId: bond.bondId,
      metadata: { bondType: bond.bondType, importedTemporaryHistory: false },
    });

    return { status: 'ACCEPTED', bond: { ...bond } };
  }

  async sendBondMessage(params: {
    bondId: string;
    senderAccountId: string;
    messageId: string;
    body: string;
    locale: Locale;
  }): Promise<
    | { status: 'SENT_TO_SERVER'; message: BondMessageRecord }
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
    const bond = this.bondsById.get(params.bondId);
    if (!bond || bond.status !== 'ACTIVE' || this.unbondedTombstones.has(bond.bondId)) {
      throw new DomainError(404, 'BOND_NOT_ACTIVE', 'Laço não está ativo.');
    }
    if (bond.accountAId !== params.senderAccountId && bond.accountBId !== params.senderAccountId) {
      throw new DomainError(403, 'NOT_BOND_MEMBER', 'Sem permissão para este Laço.');
    }

    const peerId = bond.accountAId === params.senderAccountId ? bond.accountBId : bond.accountAId;
    const blocked = await this.storage.isBlockedEitherWay(params.senderAccountId, peerId);
    if (blocked) {
      bond.status = 'BLOCKED_TERMINATED';
      bond.endedAtMs = nowMs;
      this.unbondedTombstones.add(bond.bondId);
      throw new DomainError(409, 'BOND_UNAVAILABLE', 'Laço indisponível.');
    }

    const mod = await this.moderation.moderateNote({
      text: params.body,
      locale: params.locale,
      maxGraphemes: this.config.noteMaxGraphemes,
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
      return { status: 'SENT_TO_SERVER', message: { ...existing } };
    }

    const msg: BondMessageRecord = {
      messageId: params.messageId,
      bondId: bond.bondId,
      senderAccountId: params.senderAccountId,
      body: mod.normalizedText,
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
      metadata: { messageId: params.messageId },
    });

    return { status: 'SENT_TO_SERVER', message: { ...msg } };
  }

  async muteBond(params: { bondId: string; accountId: string; muted: boolean }): Promise<BondRecord> {
    const bond = this.bondsById.get(params.bondId);
    if (!bond || bond.status !== 'ACTIVE') {
      throw new DomainError(404, 'BOND_NOT_ACTIVE', 'Laço não está ativo.');
    }
    if (bond.accountAId !== params.accountId && bond.accountBId !== params.accountId) {
      throw new DomainError(403, 'NOT_BOND_MEMBER', 'Sem permissão para este Laço.');
    }
    const set = new Set(bond.mutedByAccountIds);
    if (params.muted) set.add(params.accountId);
    else set.delete(params.accountId);
    bond.mutedByAccountIds = [...set];
    return { ...bond };
  }

  async unbond(params: { bondId: string; accountId: string }): Promise<{ unbonded: true }> {
    const nowMs = this.clock.nowMs();
    const bond = this.bondsById.get(params.bondId);
    if (!bond) {
      throw new DomainError(404, 'BOND_NOT_FOUND', 'Laço não encontrado.');
    }
    if (bond.accountAId !== params.accountId && bond.accountBId !== params.accountId) {
      throw new DomainError(403, 'NOT_BOND_MEMBER', 'Sem permissão para desfazer este Laço.');
    }
    bond.status = 'UNBONDED';
    bond.endedAtMs = nowMs;
    this.unbondedTombstones.add(bond.bondId);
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

  terminateBondsForBlockedPair(accountId1: string, accountId2: string, nowMs: number): void {
    const pairKey = makePairKey(accountId1, accountId2);
    const bondId = this.bondIdByPairKey.get(pairKey);
    if (!bondId) return;
    const bond = this.bondsById.get(bondId);
    if (bond && bond.status === 'ACTIVE') {
      bond.status = 'BLOCKED_TERMINATED';
      bond.endedAtMs = nowMs;
      this.unbondedTombstones.add(bond.bondId);
    }
  }

  hasActiveBond(accountId1: string, accountId2: string): boolean {
    const pairKey = makePairKey(accountId1, accountId2);
    const bondId = this.bondIdByPairKey.get(pairKey);
    if (!bondId || this.unbondedTombstones.has(bondId)) return false;
    const bond = this.bondsById.get(bondId);
    return bond?.status === 'ACTIVE';
  }

  getBond(bondId: string): BondRecord | null {
    const found = this.bondsById.get(bondId);
    return found ? { ...found, mutedByAccountIds: [...found.mutedByAccountIds] } : null;
  }

  getBondMessages(bondId: string): BondMessageRecord[] {
    return (this.messagesByBondId.get(bondId) ?? []).map((m) => ({ ...m }));
  }

  getUnbondedTombstones(): ReadonlySet<string> {
    return this.unbondedTombstones;
  }
}
