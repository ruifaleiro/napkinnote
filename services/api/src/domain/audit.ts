import { createHash } from 'node:crypto';

/**
 * Campos estritamente proibidos em qualquer log ou trilha de auditoria.
 * Regra do Prompt Mestre (§5): "Não grave corpo de recados temporários em logs, filas genéricas ou histórico permanente."
 * Regra (§2 e §3): Nunca gravar preferência devocional, coordenadas GPS, MAC BLE ou RSSI.
 */
const FORBIDDEN_LOG_KEYS = new Set([
  'body',
  'text',
  'plaintext',
  'message',
  'note',
  'notebody',
  'latitude',
  'longitude',
  'lat',
  'lng',
  'coords',
  'macaddress',
  'rssi',
  'devotional',
  'faith',
  'religion',
  'password',
  'privatekey',
  'secret',
  'token',
]);

export interface AuditEvent {
  seq: number;
  occurredAt: string;
  actorType: 'USER' | 'ADMIN' | 'SYSTEM';
  actorId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  metadata: Record<string, string | number | boolean | null>;
  prevHash: string;
  entryHash: string;
}

export function sanitizeMetadata(
  input: Record<string, unknown>,
): Record<string, string | number | boolean | null> {
  const clean: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(input)) {
    const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (FORBIDDEN_LOG_KEYS.has(normalized)) {
      throw new Error(`PRIVACY_VIOLATION: Forbidden key "${key}" cannot be written to audit/logs.`);
    }
    if (
      value === null ||
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      clean[key] = value;
    } else {
      clean[key] = '[REDACTED_COMPLEX_VALUE]';
    }
  }
  return clean;
}

export class TamperEvidentAuditLog {
  private readonly events: AuditEvent[] = [];

  append(params: {
    occurredAtMs: number;
    actorType: 'USER' | 'ADMIN' | 'SYSTEM';
    actorId: string;
    action: string;
    resourceType: string;
    resourceId: string;
    metadata?: Record<string, unknown>;
  }): AuditEvent {
    const sanitized = sanitizeMetadata(params.metadata ?? {});
    const prevHash = this.events.length > 0 ? this.events[this.events.length - 1]!.entryHash : 'GENESIS';
    const seq = this.events.length + 1;
    const occurredAt = new Date(params.occurredAtMs).toISOString();

    const payload = JSON.stringify({
      seq,
      occurredAt,
      actorType: params.actorType,
      actorId: params.actorId,
      action: params.action,
      resourceType: params.resourceType,
      resourceId: params.resourceId,
      metadata: sanitized,
      prevHash,
    });
    const entryHash = createHash('sha256').update(payload).digest('hex');

    const event: AuditEvent = {
      seq,
      occurredAt,
      actorType: params.actorType,
      actorId: params.actorId,
      action: params.action,
      resourceType: params.resourceType,
      resourceId: params.resourceId,
      metadata: sanitized,
      prevHash,
      entryHash,
    };
    this.events.push(event);
    return event;
  }

  list(): readonly AuditEvent[] {
    return this.events;
  }

  verifyChainIntegrity(): boolean {
    let expectedPrev = 'GENESIS';
    for (const ev of this.events) {
      if (ev.prevHash !== expectedPrev) return false;
      const payload = JSON.stringify({
        seq: ev.seq,
        occurredAt: ev.occurredAt,
        actorType: ev.actorType,
        actorId: ev.actorId,
        action: ev.action,
        resourceType: ev.resourceType,
        resourceId: ev.resourceId,
        metadata: ev.metadata,
        prevHash: ev.prevHash,
      });
      const computed = createHash('sha256').update(payload).digest('hex');
      if (computed !== ev.entryHash) return false;
      expectedPrev = ev.entryHash;
    }
    return true;
  }
}
