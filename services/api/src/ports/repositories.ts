import type {
  AccountRecord,
  BondInviteRecord,
  CircleSessionRecord,
  DeliveryReceiptRecord,
  EphemeralPresenceEntry,
  PairContactState,
  SendAuthorizationRecord,
} from '../domain/types.ts';

export interface ClockPort {
  nowMs(): number;
}

export class SystemClock implements ClockPort {
  nowMs(): number {
    return Date.now();
  }
}

export class ManualClock implements ClockPort {
  private currentMs: number;

  constructor(initialMs: number) {
    this.currentMs = initialMs;
  }

  nowMs(): number {
    return this.currentMs;
  }

  advanceMs(deltaMs: number): void {
    this.currentMs += deltaMs;
  }
}

/**
 * Fonte de verdade persistente (PostgreSQL em produção / InMemory em execução local sem Docker).
 * Regra (§5): Bloqueios residem aqui e NUNCA dependem de cache para existir.
 */
export interface StoragePort {
  readonly adapterName: string;
  readonly isSimulated: boolean;

  getAccount(accountId: string): Promise<AccountRecord | null>;
  saveAccount(account: AccountRecord): Promise<void>;

  createSession(session: CircleSessionRecord): Promise<void>;
  getSession(sessionId: string): Promise<CircleSessionRecord | null>;
  updateSessionStatus(sessionId: string, status: CircleSessionRecord['status'], endedAtMs: number | null): Promise<void>;

  isBlockedEitherWay(accountId1: string, accountId2: string): Promise<boolean>;
  addBlock(blockerAccountId: string, blockedAccountId: string, nowMs: number): Promise<void>;

  getPairContactState(pairKey: string): Promise<PairContactState | null>;
  upsertPairContactState(state: PairContactState): Promise<void>;

  createSendAuthorization(record: SendAuthorizationRecord): Promise<void>;
  getSendAuthorizationById(authorizationId: string): Promise<SendAuthorizationRecord | null>;
  getSendAuthorizationByMessageId(messageId: string): Promise<SendAuthorizationRecord | null>;
  consumeSendAuthorization(authorizationId: string, consumedAtMs: number): Promise<boolean>;
  revokeAuthorizationsForSession(sessionId: string): Promise<number>;

  saveDeliveryReceipt(receipt: DeliveryReceiptRecord): Promise<void>;
  getDeliveryReceiptByMessageId(messageId: string): Promise<DeliveryReceiptRecord | null>;

  invalidatePendingBondInvitesForSession(sessionId: string): Promise<number>;
  addPendingBondInvite(invite: BondInviteRecord): Promise<void>;
  getBondInvitesForSession(sessionId: string): Promise<BondInviteRecord[]>;
}

/**
 * Armazenamento efêmero de presença com TTL curto (Redis em produção / InMemory em execução local).
 */
export interface PresenceStorePort {
  readonly adapterName: string;
  readonly isSimulated: boolean;

  upsertPresence(entry: EphemeralPresenceEntry): Promise<void>;
  getPresenceBySessionId(sessionId: string, nowMs: number): Promise<EphemeralPresenceEntry | null>;
  findActiveByCellAndTokens(
    approximateCellId: string,
    bleTokens: readonly string[],
    nowMs: number,
  ): Promise<EphemeralPresenceEntry[]>;
  removePresence(sessionId: string): Promise<void>;
}
