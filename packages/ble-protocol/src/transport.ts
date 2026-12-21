import { randomInt } from 'node:crypto';
import {
  decryptAndVerifyBleNote,
  type BleEncryptedEnvelope,
  type VerificationFailureCode,
} from './crypto.ts';
import { fragmentPayload, FrameReassembler, MIN_ATT_PAYLOAD_BYTES } from './framing.ts';

export type NoteDeliveryState =
  | 'DRAFT'
  | 'REVIEWING'
  | 'HELD'
  | 'SENDING_BLE'
  | 'DELIVERED_TO_DEVICE'
  | 'UNCONFIRMED'
  | 'EXPIRED';

export interface BleTransmissionMetrics {
  adapterKind: 'simulated_air_bus' | 'native_corebluetooth' | 'native_android_ble';
  negotiatedAttPayloadBytes: number;
  envelopeBytes: number;
  framesSent: number;
  framesDropped: number;
  durationMs: number;
  deliveredViaCloudFallback: false; // Invariante arquitetural: SEMPRE false
}

export interface BleReceiveContext {
  envelope: BleEncryptedEnvelope;
  plaintextUtf8: string;
  bodySha256: string;
  metrics: BleTransmissionMetrics;
}

export interface BleAckPayload {
  accepted: boolean;
  messageId: string;
  authorizationId: string;
  recipientSessionId: string;
  rejectionReason?: VerificationFailureCode | 'DUPLICATE_MESSAGE' | 'RECIPIENT_BLOCKED_LOCALLY' | 'RECEIPT_REJECTED_BY_SERVER';
}

export interface BleSendResult {
  state: 'DELIVERED_TO_DEVICE' | 'UNCONFIRMED';
  ack?: BleAckPayload;
  metrics: BleTransmissionMetrics;
  failureReason?: string;
}

/**
 * Interface (Port) que separa estritamente adaptadores BLE reais (Swift/Kotlin)
 * do adaptador simulado instrumentado usado em testes locais.
 */
export interface BleTransportPort {
  readonly adapterKind: BleTransmissionMetrics['adapterKind'];
  readonly isSimulated: boolean;

  startAdvertising(sessionId: string, rotatingBleToken: string): void;
  stopAdvertising(sessionId: string): void;
  scanObservedTokens(observerSessionId: string): string[];
  sendEnvelopeOverBle(params: {
    senderSessionId: string;
    targetBleToken: string;
    envelope: BleEncryptedEnvelope;
  }): Promise<BleSendResult>;
}

export interface SimulatedFaultInjection {
  dropPacketAtIndex?: number;
  corruptByteAtFrameIndex?: number;
  dropAck?: boolean;
  attPayloadBytes?: number;
}

export interface SimulatedPeerRuntime {
  sessionId: string;
  blePrivateKeyPem: string;
  serverSigningPublicKeyPem: string;
  isLocallyBlocked: (senderSessionId: string) => boolean;
  onValidatedNoteReceived: (ctx: BleReceiveContext) => Promise<{ receiptAccepted: boolean }>;
}

/**
 * Barramento BLE simulado e instrumentado para testes automatizados e demonstração local.
 * - NUNCA atribui resultados como sendo de hardware físico real.
 * - Implementa fragmentação GATT real, remontagem, detecção de replay/duplicidade e verificação criptográfica.
 * - Suporta injeção de falhas (perda de frame, corrupção de bit, queda de ACK, MTU 23 bytes).
 */
export class SimulatedBleAirAdapter implements BleTransportPort {
  readonly adapterKind = 'simulated_air_bus' as const;
  readonly isSimulated = true;

  private readonly advertisers = new Map<string, string>(); // sessionId -> rotatingBleToken
  private readonly peers = new Map<string, SimulatedPeerRuntime>(); // sessionId -> runtime
  private readonly seenMessageIdsByPeer = new Map<string, Set<string>>();
  private faultInjection: SimulatedFaultInjection = {};
  private readonly getNowMs: () => number;

  constructor(getNowMs: () => number = () => Date.now()) {
    this.getNowMs = getNowMs;
  }

  setFaultInjection(faults: SimulatedFaultInjection): void {
    this.faultInjection = { ...faults };
  }

  clearFaultInjection(): void {
    this.faultInjection = {};
  }

  registerPeer(peer: SimulatedPeerRuntime): void {
    this.peers.set(peer.sessionId, peer);
    if (!this.seenMessageIdsByPeer.has(peer.sessionId)) {
      this.seenMessageIdsByPeer.set(peer.sessionId, new Set<string>());
    }
  }

  unregisterPeer(sessionId: string): void {
    this.advertisers.delete(sessionId);
    this.peers.delete(sessionId);
  }

  startAdvertising(sessionId: string, rotatingBleToken: string): void {
    this.advertisers.set(sessionId, rotatingBleToken);
  }

  stopAdvertising(sessionId: string): void {
    this.advertisers.delete(sessionId);
  }

  scanObservedTokens(observerSessionId: string): string[] {
    // Se o observador não está ativo em primeiro plano anunciando/escaneando, não descobre ninguém
    if (!this.advertisers.has(observerSessionId)) {
      return [];
    }
    const tokens: string[] = [];
    for (const [sessionId, token] of this.advertisers.entries()) {
      if (sessionId !== observerSessionId) {
        tokens.push(token);
      }
    }
    return tokens;
  }

  async sendEnvelopeOverBle(params: {
    senderSessionId: string;
    targetBleToken: string;
    envelope: BleEncryptedEnvelope;
  }): Promise<BleSendResult> {
    const startedMs = performance.now();
    const attPayloadBytes = this.faultInjection.attPayloadBytes ?? MIN_ATT_PAYLOAD_BYTES;
    const rawBytes = Buffer.from(JSON.stringify(params.envelope), 'utf8');
    const transferId = randomInt(1, 0xffff);
    const frames = fragmentPayload(transferId, rawBytes, attPayloadBytes);

    let targetSessionId: string | null = null;
    for (const [sessionId, token] of this.advertisers.entries()) {
      if (token === params.targetBleToken) {
        targetSessionId = sessionId;
        break;
      }
    }

    if (!targetSessionId || !this.advertisers.has(params.senderSessionId)) {
      return {
        state: 'UNCONFIRMED',
        failureReason: 'PEER_NOT_REACHABLE_OVER_BLE',
        metrics: {
          adapterKind: this.adapterKind,
          negotiatedAttPayloadBytes: attPayloadBytes,
          envelopeBytes: rawBytes.byteLength,
          framesSent: 0,
          framesDropped: frames.length,
          durationMs: Math.round(performance.now() - startedMs),
          deliveredViaCloudFallback: false,
        },
      };
    }

    const targetPeer = this.peers.get(targetSessionId);
    if (!targetPeer) {
      return {
        state: 'UNCONFIRMED',
        failureReason: 'TARGET_PEER_RUNTIME_MISSING',
        metrics: {
          adapterKind: this.adapterKind,
          negotiatedAttPayloadBytes: attPayloadBytes,
          envelopeBytes: rawBytes.byteLength,
          framesSent: 0,
          framesDropped: frames.length,
          durationMs: Math.round(performance.now() - startedMs),
          deliveredViaCloudFallback: false,
        },
      };
    }

    const reassembler = new FrameReassembler();
    let framesDropped = 0;
    let assembled: Uint8Array | null = null;

    for (let i = 0; i < frames.length; i += 1) {
      if (this.faultInjection.dropPacketAtIndex === i) {
        framesDropped += 1;
        continue;
      }
      const frame = new Uint8Array(frames[i]!);
      if (this.faultInjection.corruptByteAtFrameIndex === i && frame.length > 8) {
        frame[frame.length - 1] = frame[frame.length - 1]! ^ 0xff;
      }
      assembled = reassembler.pushFrame(frame, this.getNowMs());
    }

    const metrics: BleTransmissionMetrics = {
      adapterKind: this.adapterKind,
      negotiatedAttPayloadBytes: attPayloadBytes,
      envelopeBytes: rawBytes.byteLength,
      framesSent: frames.length,
      framesDropped,
      durationMs: Math.round(performance.now() - startedMs),
      deliveredViaCloudFallback: false,
    };

    if (!assembled) {
      return {
        state: 'UNCONFIRMED',
        failureReason: 'INCOMPLETE_BLE_FRAMES',
        metrics,
      };
    }

    let decodedEnvelope: BleEncryptedEnvelope;
    try {
      decodedEnvelope = JSON.parse(Buffer.from(assembled).toString('utf8')) as BleEncryptedEnvelope;
    } catch {
      return {
        state: 'UNCONFIRMED',
        failureReason: 'CORRUPTED_BLE_PAYLOAD',
        metrics,
      };
    }

    // 1. Bloqueio local imediato no receptor (mesmo sem internet)
    if (targetPeer.isLocallyBlocked(decodedEnvelope.authorization.senderSessionId)) {
      return {
        state: 'UNCONFIRMED',
        ack: {
          accepted: false,
          messageId: decodedEnvelope.authorization.messageId,
          authorizationId: decodedEnvelope.authorization.authorizationId,
          recipientSessionId: targetPeer.sessionId,
          rejectionReason: 'RECIPIENT_BLOCKED_LOCALLY',
        },
        failureReason: 'RECIPIENT_BLOCKED_LOCALLY',
        metrics,
      };
    }

    // 2. Deduplicação local por messageId idempotente (evita duplicidade/replay)
    const seenSet = this.seenMessageIdsByPeer.get(targetPeer.sessionId)!;
    if (seenSet.has(decodedEnvelope.authorization.messageId)) {
      return {
        state: 'UNCONFIRMED',
        ack: {
          accepted: false,
          messageId: decodedEnvelope.authorization.messageId,
          authorizationId: decodedEnvelope.authorization.authorizationId,
          recipientSessionId: targetPeer.sessionId,
          rejectionReason: 'DUPLICATE_MESSAGE',
        },
        failureReason: 'DUPLICATE_MESSAGE',
        metrics,
      };
    }

    // 3. Revalidação criptográfica completa no receptor
    const verified = decryptAndVerifyBleNote({
      envelope: decodedEnvelope,
      recipientBlePrivateKeyPem: targetPeer.blePrivateKeyPem,
      expectedRecipientSessionId: targetPeer.sessionId,
      serverSigningPublicKeyPem: targetPeer.serverSigningPublicKeyPem,
      nowMs: this.getNowMs(),
    });

    if (!verified.ok) {
      return {
        state: 'UNCONFIRMED',
        ack: {
          accepted: false,
          messageId: decodedEnvelope.authorization.messageId,
          authorizationId: decodedEnvelope.authorization.authorizationId,
          recipientSessionId: targetPeer.sessionId,
          rejectionReason: verified.code,
        },
        failureReason: verified.code,
        metrics,
      };
    }

    // 4. Confirmação de recibo e consumo de uso único
    const receiptOutcome = await targetPeer.onValidatedNoteReceived({
      envelope: decodedEnvelope,
      plaintextUtf8: verified.plaintextUtf8,
      bodySha256: verified.bodySha256,
      metrics,
    });

    if (!receiptOutcome.receiptAccepted) {
      return {
        state: 'UNCONFIRMED',
        ack: {
          accepted: false,
          messageId: decodedEnvelope.authorization.messageId,
          authorizationId: decodedEnvelope.authorization.authorizationId,
          recipientSessionId: targetPeer.sessionId,
          rejectionReason: 'RECEIPT_REJECTED_BY_SERVER',
        },
        failureReason: 'RECEIPT_REJECTED_BY_SERVER',
        metrics,
      };
    }

    seenSet.add(decodedEnvelope.authorization.messageId);

    if (this.faultInjection.dropAck) {
      return {
        state: 'UNCONFIRMED',
        failureReason: 'BLE_ACK_LOST',
        metrics,
      };
    }

    return {
      state: 'DELIVERED_TO_DEVICE',
      ack: {
        accepted: true,
        messageId: decodedEnvelope.authorization.messageId,
        authorizationId: decodedEnvelope.authorization.authorizationId,
        recipientSessionId: targetPeer.sessionId,
      },
      metrics,
    };
  }
}
