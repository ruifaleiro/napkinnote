import type {
  AccountRecord,
  BondInviteRecord,
  CircleSessionRecord,
  DeliveryReceiptRecord,
  PairContactState,
  SendAuthorizationRecord,
} from '../../domain/types.ts';
import type { StoragePort } from '../../ports/repositories.ts';

/**
 * Adaptador de armazenamento EM MEMÓRIA claramente identificado como simulado.
 * Usado para testes automatizados e execução local sem depender de Docker/PostgreSQL.
 */
export class InMemoryStorageAdapter implements StoragePort {
  readonly adapterName = 'memory_storage_simulated';
  readonly isSimulated = true;

  private readonly accounts = new Map<string, AccountRecord>();
  private readonly sessions = new Map<string, CircleSessionRecord>();
  private readonly blocks = new Set<string>(); // "blocker:blocked"
  private readonly pairStates = new Map<string, PairContactState>();
  private readonly authorizationsById = new Map<string, SendAuthorizationRecord>();
  private readonly authorizationsByMessageId = new Map<string, SendAuthorizationRecord>();
  private readonly receiptsByMessageId = new Map<string, DeliveryReceiptRecord>();
  private readonly bondInvites = new Map<string, BondInviteRecord>();

  async getAccount(accountId: string): Promise<AccountRecord | null> {
    return this.accounts.get(accountId) ?? null;
  }

  async saveAccount(account: AccountRecord): Promise<void> {
    this.accounts.set(account.accountId, { ...account, interests: [...account.interests] });
  }

  async createSession(session: CircleSessionRecord): Promise<void> {
    this.sessions.set(session.sessionId, { ...session });
  }

  async getSession(sessionId: string): Promise<CircleSessionRecord | null> {
    const found = this.sessions.get(sessionId);
    return found ? { ...found } : null;
  }

  async updateSessionStatus(
    sessionId: string,
    status: CircleSessionRecord['status'],
    endedAtMs: number | null,
  ): Promise<void> {
    const existing = this.sessions.get(sessionId);
    if (!existing) return;
    existing.status = status;
    existing.endedAtMs = endedAtMs;
  }

  async isBlockedEitherWay(accountId1: string, accountId2: string): Promise<boolean> {
    return (
      this.blocks.has(`${accountId1}:${accountId2}`) ||
      this.blocks.has(`${accountId2}:${accountId1}`)
    );
  }

  async addBlock(blockerAccountId: string, blockedAccountId: string): Promise<void> {
    this.blocks.add(`${blockerAccountId}:${blockedAccountId}`);
  }

  async getPairContactState(pairKey: string): Promise<PairContactState | null> {
    const found = this.pairStates.get(pairKey);
    return found ? { ...found } : null;
  }

  async upsertPairContactState(state: PairContactState): Promise<void> {
    this.pairStates.set(state.pairKey, { ...state });
  }

  async createSendAuthorization(record: SendAuthorizationRecord): Promise<void> {
    const copy = { ...record };
    this.authorizationsById.set(copy.authorizationId, copy);
    this.authorizationsByMessageId.set(copy.messageId, copy);
  }

  async getSendAuthorizationById(authorizationId: string): Promise<SendAuthorizationRecord | null> {
    const found = this.authorizationsById.get(authorizationId);
    return found ? { ...found } : null;
  }

  async getSendAuthorizationByMessageId(messageId: string): Promise<SendAuthorizationRecord | null> {
    const found = this.authorizationsByMessageId.get(messageId);
    return found ? { ...found } : null;
  }

  async consumeSendAuthorization(authorizationId: string, consumedAtMs: number): Promise<boolean> {
    const found = this.authorizationsById.get(authorizationId);
    if (!found || found.status !== 'ISSUED') {
      return false;
    }
    found.status = 'CONSUMED';
    found.consumedAtMs = consumedAtMs;
    return true;
  }

  async revokeAuthorizationsForSession(sessionId: string): Promise<number> {
    let revoked = 0;
    for (const auth of this.authorizationsById.values()) {
      if (
        auth.status === 'ISSUED' &&
        (auth.senderSessionId === sessionId || auth.recipientSessionId === sessionId)
      ) {
        auth.status = 'REVOKED';
        revoked += 1;
      }
    }
    return revoked;
  }

  async saveDeliveryReceipt(receipt: DeliveryReceiptRecord): Promise<void> {
    this.receiptsByMessageId.set(receipt.messageId, { ...receipt });
  }

  async getDeliveryReceiptByMessageId(messageId: string): Promise<DeliveryReceiptRecord | null> {
    const found = this.receiptsByMessageId.get(messageId);
    return found ? { ...found } : null;
  }

  async addPendingBondInvite(invite: BondInviteRecord): Promise<void> {
    this.bondInvites.set(invite.inviteId, { ...invite });
  }

  async getBondInvitesForSession(sessionId: string): Promise<BondInviteRecord[]> {
    const result: BondInviteRecord[] = [];
    for (const inv of this.bondInvites.values()) {
      if (inv.circleSessionId === sessionId) {
        result.push({ ...inv });
      }
    }
    return result;
  }

  async invalidatePendingBondInvitesForSession(sessionId: string): Promise<number> {
    let count = 0;
    for (const inv of this.bondInvites.values()) {
      if (inv.circleSessionId === sessionId && inv.status === 'PENDING') {
        inv.status = 'INVALIDATED';
        count += 1;
      }
    }
    return count;
  }
}
