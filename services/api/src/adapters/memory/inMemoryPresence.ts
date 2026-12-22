import type { EphemeralPresenceEntry } from '../../domain/types.ts';
import type { PresenceStorePort } from '../../ports/repositories.ts';

/**
 * Adaptador de presença EM MEMÓRIA (simulado) com expiração por TTL rigorosa.
 * Em homologação/produção é substituído por RedisPresenceAdapter (TTL nativo).
 */
export class InMemoryPresenceAdapter implements PresenceStorePort {
  readonly adapterName = 'memory_presence_simulated';
  readonly isSimulated = true;

  private readonly entries = new Map<string, EphemeralPresenceEntry>();
  private readonly staleToleranceMs: number;

  constructor(staleToleranceMs: number) {
    this.staleToleranceMs = staleToleranceMs;
  }

  private isAlive(entry: EphemeralPresenceEntry, nowMs: number): boolean {
    if (!entry.foreground) return false;
    if (nowMs > entry.sessionExpiresAtMs) return false;
    if (nowMs > entry.heartbeatExpiresAtMs + this.staleToleranceMs) return false;
    return true;
  }

  async upsertPresence(entry: EphemeralPresenceEntry): Promise<void> {
    this.entries.set(entry.sessionId, { ...entry });
  }

  async getPresenceBySessionId(
    sessionId: string,
    nowMs: number,
  ): Promise<EphemeralPresenceEntry | null> {
    const found = this.entries.get(sessionId);
    if (!found) return null;
    if (!this.isAlive(found, nowMs)) {
      this.entries.delete(sessionId);
      return null;
    }
    return { ...found };
  }

  async findActiveByCellAndTokens(
    approximateCellId: string,
    bleTokens: readonly string[],
    nowMs: number,
  ): Promise<EphemeralPresenceEntry[]> {
    const normalizedTokens = bleTokens
      .map((t) => t.trim().toLowerCase())
      .filter((t) => t.length >= 16);
    const matches: EphemeralPresenceEntry[] = [];
    for (const [sessionId, entry] of this.entries.entries()) {
      if (!this.isAlive(entry, nowMs)) {
        this.entries.delete(sessionId);
        continue;
      }
      if (entry.approximateCellId !== approximateCellId) continue;
      const cur = entry.rotatingBleToken.toLowerCase();
      const prev = entry.previousBleToken?.toLowerCase() ?? null;
      const matched = normalizedTokens.some(
        (obs) =>
          cur === obs ||
          cur.startsWith(obs) ||
          obs.startsWith(cur) ||
          (prev !== null && (prev === obs || prev.startsWith(obs) || obs.startsWith(prev))),
      );
      if (matched) {
        matches.push({ ...entry });
      }
    }
    return matches;
  }

  async removePresence(sessionId: string): Promise<void> {
    this.entries.delete(sessionId);
  }
}
