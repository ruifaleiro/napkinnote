import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type {
  AccountRecord,
  BondInviteRecord,
  PairContactState,
} from '../../domain/types.ts';
import type {
  AccountCareProgress,
  BondMessageRecord,
  BondRecord,
  EphemeralInviteCodeRecord,
} from '../../modules/bonds/bondsService.ts';

export interface StorageSnapshotV1 {
  accounts: AccountRecord[];
  blocks: string[]; // "blocker:blocked"
  pairStates: PairContactState[];
  bondInvites: BondInviteRecord[];
}

export interface BondsSnapshotV1 {
  bonds: BondRecord[];
  messagesByBondId: Record<string, BondMessageRecord[]>;
  reactionsByMessageId: Record<string, string[]>;
  activeRomanceBondByAccount: Record<string, string>;
  careProgressByAccount: Record<string, AccountCareProgress>;
  unbondedTombstones: string[];
  inviteRecords: BondInviteRecord[];
  ephemeralInviteCodes: EphemeralInviteCodeRecord[];
}

export interface DurableStateSnapshotV1 {
  schemaVersion: 1;
  savedAtIso: string;
  storage: StorageSnapshotV1;
  bonds: BondsSnapshotV1;
}

/**
 * Persistência durável em disco para beta fechado / single-node (ex.: Oracle Cloud Always Free).
 * Regras de privacidade preservadas:
 * - Escrita atômica (arquivo temporário + rename) com permissão restrita (0600).
 * - NUNCA persiste sessões efêmeras do Círculo, tokens BLE, coordenadas ou corpo de recado do Círculo.
 * - Preserva contas, bloqueios bidirecionais (fonte de verdade), estados de primeiro contato,
 *   Laços (Casual/Amizade/Romance), recadinhos de Laço, plantinha/pontos e convites entre reinícios.
 */
export class DurableStateStore {
  readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  load(): DurableStateSnapshotV1 | null {
    if (!existsSync(this.filePath)) {
      return null;
    }
    const raw = readFileSync(this.filePath, 'utf8');
    if (!raw.trim()) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<DurableStateSnapshotV1>;
    if (parsed.schemaVersion !== 1 || !parsed.storage || !parsed.bonds) {
      throw new Error(`Formato de snapshot inválido em ${this.filePath}`);
    }
    return parsed as DurableStateSnapshotV1;
  }

  save(snapshot: Omit<DurableStateSnapshotV1, 'schemaVersion' | 'savedAtIso'>): void {
    const dir = dirname(this.filePath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    const payload: DurableStateSnapshotV1 = {
      schemaVersion: 1,
      savedAtIso: new Date().toISOString(),
      storage: snapshot.storage,
      bonds: snapshot.bonds,
    };
    const tmpPath = `${this.filePath}.${process.pid}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
    renameSync(tmpPath, this.filePath);
  }
}
