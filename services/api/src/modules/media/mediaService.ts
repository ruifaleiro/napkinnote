import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { TamperEvidentAuditLog } from '../../domain/audit.ts';
import { DomainError } from '../../domain/types.ts';
import type { ClockPort, StoragePort } from '../../ports/repositories.ts';

export type MediaStatus = 'QUARANTINED' | 'APPROVED' | 'REJECTED' | 'REMOVED';
export type MediaRejectionReason =
  | 'UNSUPPORTED_FORMAT'
  | 'FILE_TOO_LARGE'
  | 'INVALID_DIMENSIONS'
  | 'FACE_DETECTED'
  | 'DOCUMENT_OR_ID_DETECTED'
  | 'CONTACT_OR_TEXT_DETECTED'
  | 'NUDITY_OR_INTIMATE_CONTENT';

export interface MediaInspectionSignals {
  hasFace: boolean;
  hasDocument: boolean;
  hasVisibleContactText: boolean;
  hasNudity: boolean;
}

/**
 * Porta substituível para inspeção de imagem (sem reconhecimento de identidade / sem base biométrica).
 */
export interface MediaSafetyInspectorPort {
  readonly adapterName: string;
  readonly isSimulated: boolean;
  inspectSanitizedImage(params: {
    sanitizedBytes: Buffer;
    altText: string;
    declaredSignalsForTest?: Partial<MediaInspectionSignals>;
  }): Promise<MediaInspectionSignals>;
}

/**
 * Inspetor determinístico/simulado para ambiente local e testes automatizados (§4).
 * Nunca cria vetores faciais nem base biométrica.
 */
export class LocalDeterministicMediaInspector implements MediaSafetyInspectorPort {
  readonly adapterName = 'local_media_inspector_simulated';
  readonly isSimulated = true;

  async inspectSanitizedImage(params: {
    sanitizedBytes: Buffer;
    altText: string;
    declaredSignalsForTest?: Partial<MediaInspectionSignals>;
  }): Promise<MediaInspectionSignals> {
    const lowerAlt = params.altText.toLowerCase();
    return {
      hasFace: params.declaredSignalsForTest?.hasFace ?? /\b(selfie|meu rosto|my face)\b/.test(lowerAlt),
      hasDocument:
        params.declaredSignalsForTest?.hasDocument ?? /\b(cpf|rg|cnh|passport|placa)\b/.test(lowerAlt),
      hasVisibleContactText:
        params.declaredSignalsForTest?.hasVisibleContactText ??
        /(https?:\/\/|@\w+|\bwhatsapp\b|\b\d{4,5}-\d{4}\b)/i.test(lowerAlt),
      hasNudity: params.declaredSignalsForTest?.hasNudity ?? false,
    };
  }
}

export interface DetailPhotoRecord {
  mediaId: string;
  accountId: string;
  status: MediaStatus;
  format: 'image/jpeg' | 'image/png';
  width: number;
  height: number;
  exifStripped: boolean;
  hadMetadataBeforeStrip: boolean;
  altText: string;
  rejectionReason: MediaRejectionReason | null;
  accessEpoch: number;
  sanitizedBytes: Buffer | null;
  createdAtMs: number;
}

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Valida magic bytes reais (PNG/JPEG), extrai dimensões e REMOVE fisicamente
 * metadados EXIF/APP1/COM (JPEG) ou chunks textuais/eXIf (PNG).
 */
export function validateAndStripImageMetadata(raw: Buffer): {
  format: 'image/jpeg' | 'image/png';
  width: number;
  height: number;
  sanitizedBytes: Buffer;
  hadMetadataBeforeStrip: boolean;
} {
  if (raw.byteLength < 24 || raw.byteLength > MAX_PHOTO_BYTES) {
    throw new DomainError(400, 'FILE_TOO_LARGE', 'Imagem fora dos limites permitidos de tamanho.');
  }

  // PNG: signature (8 bytes) + chunks [4B len][4B type][data][4B crc]
  if (raw.subarray(0, 8).equals(PNG_SIGNATURE)) {
    let offset = 8;
    let width = 0;
    let height = 0;
    let hadMetadata = false;
    const keptChunks: Buffer[] = [PNG_SIGNATURE];

    while (offset + 12 <= raw.byteLength) {
      const length = raw.readUInt32BE(offset);
      const type = raw.subarray(offset + 4, offset + 8).toString('ascii');
      const totalChunkLen = 12 + length;
      if (offset + totalChunkLen > raw.byteLength) break;
      const chunkSlice = raw.subarray(offset, offset + totalChunkLen);

      if (type === 'IHDR' && length >= 8) {
        width = raw.readUInt32BE(offset + 8);
        height = raw.readUInt32BE(offset + 12);
      }

      // Remove chunks de metadados/EXIF/texto/miniaturas
      if (type === 'eXIf' || type === 'tEXt' || type === 'zTXt' || type === 'iTXt' || type === 'tIME') {
        hadMetadata = true;
      } else {
        keptChunks.push(chunkSlice);
      }
      offset += totalChunkLen;
      if (type === 'IEND') break;
    }

    if (width < 100 || height < 100 || width > 4096 || height > 4096) {
      throw new DomainError(400, 'INVALID_DIMENSIONS', 'Dimensões da imagem fora do intervalo 100–4096px.');
    }

    return {
      format: 'image/png',
      width,
      height,
      sanitizedBytes: Buffer.concat(keptChunks),
      hadMetadataBeforeStrip: hadMetadata,
    };
  }

  // JPEG: SOI (FF D8) + segmentos
  if (raw[0] === 0xff && raw[1] === 0xd8) {
    let offset = 2;
    let width = 0;
    let height = 0;
    let hadMetadata = false;
    const out: Buffer[] = [Buffer.from([0xff, 0xd8])];

    while (offset + 4 <= raw.byteLength) {
      if (raw[offset] !== 0xff) break;
      const marker = raw[offset + 1]!;
      if (marker === 0xd9) {
        out.push(Buffer.from([0xff, 0xd9]));
        break;
      }
      if (marker === 0xda) {
        // Start of Scan até o fim (dados de imagem)
        out.push(raw.subarray(offset));
        break;
      }
      const segLen = raw.readUInt16BE(offset + 2);
      if (segLen < 2 || offset + 2 + segLen > raw.byteLength) break;
      const segment = raw.subarray(offset, offset + 2 + segLen);

      // SOF0 / SOF2 contêm altura e largura
      if ((marker === 0xc0 || marker === 0xc2) && segLen >= 7) {
        height = raw.readUInt16BE(offset + 5);
        width = raw.readUInt16BE(offset + 7);
      }

      // Remove APP1 (EXIF/XMP/miniaturas), APP2..APP15 e COM (0xFE)
      if ((marker >= 0xe1 && marker <= 0xef) || marker === 0xfe) {
        hadMetadata = true;
      } else {
        out.push(segment);
      }
      offset += 2 + segLen;
    }

    if (width < 100 || height < 100 || width > 4096 || height > 4096) {
      throw new DomainError(400, 'INVALID_DIMENSIONS', 'Dimensões da imagem fora do intervalo 100–4096px.');
    }

    return {
      format: 'image/jpeg',
      width,
      height,
      sanitizedBytes: Buffer.concat(out),
      hadMetadataBeforeStrip: hadMetadata,
    };
  }

  throw new DomainError(400, 'UNSUPPORTED_FORMAT', 'Apenas imagens PNG ou JPEG válidas são aceitas.');
}

export class DetailMediaService {
  private readonly storage: StoragePort;
  private readonly inspector: MediaSafetyInspectorPort;
  private readonly clock: ClockPort;
  private readonly audit: TamperEvidentAuditLog;
  private readonly urlSigningSecret: Buffer;
  private readonly mediaByAccount = new Map<string, DetailPhotoRecord>();

  constructor(deps: {
    storage: StoragePort;
    inspector: MediaSafetyInspectorPort;
    clock: ClockPort;
    audit: TamperEvidentAuditLog;
  }) {
    this.storage = deps.storage;
    this.inspector = deps.inspector;
    this.clock = deps.clock;
    this.audit = deps.audit;
    this.urlSigningSecret = randomBytes(32);
  }

  async uploadDetailPhoto(params: {
    accountId: string;
    rawImageBytes: Buffer;
    altText: string;
    declaredSignalsForTest?: Partial<MediaInspectionSignals>;
  }): Promise<DetailPhotoRecord> {
    const nowMs = this.clock.nowMs();
    const cleanAlt = params.altText.trim();
    if (cleanAlt.length < 5 || cleanAlt.length > 160) {
      throw new DomainError(400, 'INVALID_ALT_TEXT', 'Informe uma descrição acessível entre 5 e 160 caracteres.');
    }

    // 1. Quarentena inicial + validação de formato/dimensões + remoção real de EXIF/metadados
    const stripped = validateAndStripImageMetadata(params.rawImageBytes);

    // 2. Inspeção de segurança (sem reconhecimento de identidade / sem base biométrica)
    const signals = await this.inspector.inspectSanitizedImage({
      sanitizedBytes: stripped.sanitizedBytes,
      altText: cleanAlt,
      ...(params.declaredSignalsForTest ? { declaredSignalsForTest: params.declaredSignalsForTest } : {}),
    });

    let rejectionReason: MediaRejectionReason | null = null;
    if (signals.hasNudity) rejectionReason = 'NUDITY_OR_INTIMATE_CONTENT';
    else if (signals.hasFace) rejectionReason = 'FACE_DETECTED';
    else if (signals.hasDocument) rejectionReason = 'DOCUMENT_OR_ID_DETECTED';
    else if (signals.hasVisibleContactText) rejectionReason = 'CONTACT_OR_TEXT_DETECTED';

    const previous = this.mediaByAccount.get(params.accountId);
    const nextEpoch = (previous?.accessEpoch ?? 0) + 1;

    const record: DetailPhotoRecord = {
      mediaId: randomUUID(),
      accountId: params.accountId,
      status: rejectionReason ? 'REJECTED' : 'APPROVED',
      format: stripped.format,
      width: stripped.width,
      height: stripped.height,
      exifStripped: true,
      hadMetadataBeforeStrip: stripped.hadMetadataBeforeStrip,
      altText: cleanAlt,
      rejectionReason,
      accessEpoch: nextEpoch,
      // Só armazena na área aprovada se passar; rejeitadas não ficam publicáveis
      sanitizedBytes: rejectionReason ? null : stripped.sanitizedBytes,
      createdAtMs: nowMs,
    };

    this.mediaByAccount.set(params.accountId, record);

    const account = await this.storage.getAccount(params.accountId);
    if (account) {
      await this.storage.saveAccount({
        ...account,
        hasApprovedDetailPhoto: record.status === 'APPROVED',
      });
    }

    this.audit.append({
      occurredAtMs: nowMs,
      actorType: 'USER',
      actorId: params.accountId,
      action: record.status === 'APPROVED' ? 'DETAIL_PHOTO_APPROVED' : 'DETAIL_PHOTO_REJECTED',
      resourceType: 'detail_media',
      resourceId: record.mediaId,
      metadata: {
        format: record.format,
        exifStripped: record.exifStripped,
        hadMetadataBeforeStrip: record.hadMetadataBeforeStrip,
        rejectionReason,
      },
    });

    return { ...record };
  }

  /**
   * Emite acesso temporário assinado somente se o visualizador estiver autorizado
   * (mesmo Círculo ativo ou Laço ativo) e não houver bloqueio bidirecional (§2, §4, §8.4).
   */
  async issueSignedAccessToken(params: {
    viewerAccountId: string;
    ownerAccountId: string;
    isAuthorizedRelationship: boolean;
    ttlMs?: number;
  }): Promise<{ signedToken: string; expiresAt: string; mediaId: string }> {
    const nowMs = this.clock.nowMs();
    if (!params.isAuthorizedRelationship && params.viewerAccountId !== params.ownerAccountId) {
      throw new DomainError(403, 'PHOTO_ACCESS_DENIED', 'A foto de detalhe só é visível em perfis autorizados.');
    }

    const blocked = await this.storage.isBlockedEitherWay(
      params.viewerAccountId,
      params.ownerAccountId,
    );
    if (blocked) {
      throw new DomainError(403, 'PHOTO_ACCESS_DENIED', 'Acesso indisponível.');
    }

    const media = this.mediaByAccount.get(params.ownerAccountId);
    if (!media || media.status !== 'APPROVED' || !media.sanitizedBytes) {
      throw new DomainError(404, 'APPROVED_PHOTO_NOT_FOUND', 'Nenhuma foto aprovada disponível.');
    }

    const expiresAtMs = nowMs + (params.ttlMs ?? 120_000);
    const payload = `${media.mediaId}|${params.ownerAccountId}|${params.viewerAccountId}|${media.accessEpoch}|${expiresAtMs}`;
    const sig = createHmac('sha256', this.urlSigningSecret).update(payload).digest('base64url');
    const signedToken = Buffer.from(`${payload}|${sig}`, 'utf8').toString('base64url');

    return {
      signedToken,
      expiresAt: new Date(expiresAtMs).toISOString(),
      mediaId: media.mediaId,
    };
  }

  async fetchApprovedPhotoBySignedToken(params: {
    signedToken: string;
    viewerAccountId: string;
  }): Promise<{ bytes: Buffer; format: 'image/jpeg' | 'image/png'; altText: string }> {
    const nowMs = this.clock.nowMs();
    let decoded: string;
    try {
      decoded = Buffer.from(params.signedToken, 'base64url').toString('utf8');
    } catch {
      throw new DomainError(403, 'INVALID_MEDIA_TOKEN', 'Token de mídia inválido.');
    }

    const parts = decoded.split('|');
    if (parts.length !== 6) {
      throw new DomainError(403, 'INVALID_MEDIA_TOKEN', 'Token de mídia malformado.');
    }
    const [mediaId, ownerAccountId, tokenViewerId, epochStr, expiresStr, sig] = parts as [
      string,
      string,
      string,
      string,
      string,
      string,
    ];

    if (tokenViewerId !== params.viewerAccountId) {
      throw new DomainError(403, 'MEDIA_TOKEN_WRONG_VIEWER', 'Token não pertence a este usuário.');
    }

    const expectedPayload = `${mediaId}|${ownerAccountId}|${tokenViewerId}|${epochStr}|${expiresStr}`;
    const expectedSig = createHmac('sha256', this.urlSigningSecret)
      .update(expectedPayload)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new DomainError(403, 'INVALID_MEDIA_SIGNATURE', 'Assinatura de mídia inválida.');
    }

    if (nowMs > Number(expiresStr)) {
      throw new DomainError(403, 'MEDIA_TOKEN_EXPIRED', 'Acesso temporário expirado.');
    }

    // Revalida bloqueio e epoch no momento do download (invalidação pós-bloqueio!)
    const blocked = await this.storage.isBlockedEitherWay(params.viewerAccountId, ownerAccountId);
    if (blocked) {
      throw new DomainError(403, 'PHOTO_ACCESS_REVOKED', 'Acesso revogado.');
    }

    const media = this.mediaByAccount.get(ownerAccountId);
    if (
      !media ||
      media.mediaId !== mediaId ||
      media.status !== 'APPROVED' ||
      media.accessEpoch !== Number(epochStr) ||
      !media.sanitizedBytes
    ) {
      throw new DomainError(403, 'PHOTO_ACCESS_REVOKED', 'Acesso revogado ou mídia indisponível.');
    }

    return {
      bytes: media.sanitizedBytes,
      format: media.format,
      altText: media.altText,
    };
  }

  /**
   * Invalida imediatamente cache/tokens de foto após bloqueio ou remoção de conta (§4).
   */
  invalidateAccessForAccount(accountId: string): void {
    const media = this.mediaByAccount.get(accountId);
    if (media) {
      media.accessEpoch += 1;
    }
  }

  removePhotoForDeletion(accountId: string): void {
    const media = this.mediaByAccount.get(accountId);
    if (media) {
      media.status = 'REMOVED';
      media.sanitizedBytes = null;
      media.accessEpoch += 1;
    }
  }
}
