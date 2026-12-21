/**
 * Adaptador real Redis (PresenceStorePort) — presença efêmera com TTL curto.
 * Status atual: ESQUELETO DE INTEGRAÇÃO (implementado sem teste de Redis ativo; requer Redis + pacote `ioredis`).
 * Regra arquitetural (§5): Redis NUNCA é fonte de verdade para bloqueios; apenas presença efêmera e rate limit.
 */

export const REDIS_PRESENCE_KEYS = {
  sessionKey: (sessionId: string) => `nn:presence:session:${sessionId}`,
  cellTokenKey: (approximateCellId: string, rotatingBleToken: string) =>
    `nn:presence:cell:${approximateCellId}:tok:${rotatingBleToken}`,
} as const;
