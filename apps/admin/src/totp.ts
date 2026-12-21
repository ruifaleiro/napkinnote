import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Implementação padrão RFC 6238 (TOTP HMAC-SHA1, passo de 30s, 6 dígitos)
 * para MFA obrigatório no painel administrativo separado (§6).
 */
export function generateTotpCode(secret: Buffer, nowMs: number, stepSeconds = 30): string {
  const counter = BigInt(Math.floor(nowMs / 1000 / stepSeconds));
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(counter, 0);

  const digest = createHmac('sha1', secret).update(counterBuf).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff);

  return String(binary % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(
  secret: Buffer,
  candidateCode: string,
  nowMs: number,
  windowSteps = 1,
): boolean {
  if (!/^\d{6}$/.test(candidateCode)) return false;
  const candidateBuf = Buffer.from(candidateCode, 'utf8');

  for (let delta = -windowSteps; delta <= windowSteps; delta += 1) {
    const expected = generateTotpCode(secret, nowMs + delta * 30_000);
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (timingSafeEqual(candidateBuf, expectedBuf)) {
      return true;
    }
  }
  return false;
}
