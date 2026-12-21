/**
 * Constantes GATT oficiais da Napkin Note (compartilhadas entre TS, Swift e Kotlin).
 */
export const NAPKIN_BLE_SERVICE_UUID = '7E3F0001-9A2B-4C8E-8D51-4E61706B696E';
export const NAPKIN_BLE_TX_CHAR_UUID = '7E3F0002-9A2B-4C8E-8D51-4E61706B696E';
export const NAPKIN_BLE_RX_ACK_CHAR_UUID = '7E3F0003-9A2B-4C8E-8D51-4E61706B696E';

export const FRAME_PROTOCOL_VERSION = 0x01;
export const FRAME_FLAG_DATA = 0x01;
export const FRAME_HEADER_BYTES = 8;
export const MIN_ATT_PAYLOAD_BYTES = 20; // BLE 4.2 MTU mínimo = 23 -> ATT payload = 20
export const MAX_ENVELOPE_BYTES = 4096; // Limite anti-DoS de memória via BLE

export interface ParsedBleFrame {
  version: number;
  flags: number;
  transferId: number;
  seqIndex: number;
  totalFrames: number;
  chunk: Uint8Array;
}

/**
 * Fragmenta um payload binário em frames GATT compatíveis com o ATT payload negociado (mín. 20 bytes).
 */
export function fragmentPayload(
  transferId: number,
  payload: Uint8Array,
  attPayloadBytes = MIN_ATT_PAYLOAD_BYTES,
): Uint8Array[] {
  if (payload.byteLength === 0 || payload.byteLength > MAX_ENVELOPE_BYTES) {
    throw new Error(`Invalid payload length: ${payload.byteLength}`);
  }
  const effectiveAtt = Math.max(MIN_ATT_PAYLOAD_BYTES, attPayloadBytes);
  const maxChunkBytes = effectiveAtt - FRAME_HEADER_BYTES;
  const totalFrames = Math.ceil(payload.byteLength / maxChunkBytes);

  if (totalFrames > 0xffff) {
    throw new Error('Payload requires too many BLE frames.');
  }

  const frames: Uint8Array[] = [];
  for (let seq = 0; seq < totalFrames; seq += 1) {
    const start = seq * maxChunkBytes;
    const end = Math.min(payload.byteLength, start + maxChunkBytes);
    const chunk = payload.subarray(start, end);

    const frame = new Uint8Array(FRAME_HEADER_BYTES + chunk.byteLength);
    const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
    view.setUint8(0, FRAME_PROTOCOL_VERSION);
    view.setUint8(1, FRAME_FLAG_DATA);
    view.setUint16(2, transferId & 0xffff, false);
    view.setUint16(4, seq, false);
    view.setUint16(6, totalFrames, false);
    frame.set(chunk, FRAME_HEADER_BYTES);
    frames.push(frame);
  }
  return frames;
}

export function parseBleFrame(frame: Uint8Array): ParsedBleFrame {
  if (frame.byteLength <= FRAME_HEADER_BYTES) {
    throw new Error('Truncated BLE frame.');
  }
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  const version = view.getUint8(0);
  const flags = view.getUint8(1);
  const transferId = view.getUint16(2, false);
  const seqIndex = view.getUint16(4, false);
  const totalFrames = view.getUint16(6, false);

  if (version !== FRAME_PROTOCOL_VERSION) {
    throw new Error(`Unsupported BLE frame version: ${version}`);
  }
  if (totalFrames === 0 || seqIndex >= totalFrames) {
    throw new Error('Malformed BLE frame sequence.');
  }
  return {
    version,
    flags,
    transferId,
    seqIndex,
    totalFrames,
    chunk: frame.subarray(FRAME_HEADER_BYTES),
  };
}

interface TransferBuffer {
  totalFrames: number;
  chunks: Map<number, Uint8Array>;
  totalBytes: number;
  createdAtMs: number;
}

export class FrameReassembler {
  private readonly transfers = new Map<number, TransferBuffer>();
  private readonly transferTimeoutMs: number;

  constructor(transferTimeoutMs = 15_000) {
    this.transferTimeoutMs = transferTimeoutMs;
  }

  pushFrame(frameBytes: Uint8Array, nowMs: number): Uint8Array | null {
    this.pruneExpired(nowMs);
    const parsed = parseBleFrame(frameBytes);

    let buf = this.transfers.get(parsed.transferId);
    if (!buf) {
      buf = {
        totalFrames: parsed.totalFrames,
        chunks: new Map<number, Uint8Array>(),
        totalBytes: 0,
        createdAtMs: nowMs,
      };
      this.transfers.set(parsed.transferId, buf);
    }

    if (buf.totalFrames !== parsed.totalFrames) {
      this.transfers.delete(parsed.transferId);
      throw new Error('Inconsistent totalFrames for BLE transfer.');
    }

    if (!buf.chunks.has(parsed.seqIndex)) {
      buf.totalBytes += parsed.chunk.byteLength;
      if (buf.totalBytes > MAX_ENVELOPE_BYTES) {
        this.transfers.delete(parsed.transferId);
        throw new Error('BLE transfer exceeded maximum allowed size.');
      }
      buf.chunks.set(parsed.seqIndex, parsed.chunk);
    }

    if (buf.chunks.size < buf.totalFrames) {
      return null;
    }

    const assembled = new Uint8Array(buf.totalBytes);
    let offset = 0;
    for (let i = 0; i < buf.totalFrames; i += 1) {
      const part = buf.chunks.get(i);
      if (!part) {
        throw new Error(`Missing frame ${i} during reassembly.`);
      }
      assembled.set(part, offset);
      offset += part.byteLength;
    }
    this.transfers.delete(parsed.transferId);
    return assembled;
  }

  private pruneExpired(nowMs: number): void {
    for (const [id, buf] of this.transfers.entries()) {
      if (nowMs - buf.createdAtMs > this.transferTimeoutMs) {
        this.transfers.delete(id);
      }
    }
  }
}
