import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign,
  timingSafeEqual,
  verify,
} from 'node:crypto';

export interface SigningKeyPair {
  keyId: string;
  publicKeyPem: string;
  privateKeyPem: string;
}

export interface EphemeralBleKeyPair {
  publicKeyBase64: string; // SPKI DER base64 (X25519)
  privateKeyPem: string; // PKCS8 PEM (X25519)
}

export interface SendAuthorizationClaims {
  authorizationId: string;
  messageId: string;
  senderSessionId: string;
  recipientSessionId: string;
  noteKind: 'FIRST_NOTE' | 'REPLY';
  bodySha256: string;
  issuedAt: string;
  expiresAt: string;
  keyId: string;
}

export interface SignedSendAuthorization extends SendAuthorizationClaims {
  signatureBase64: string;
}

export interface BleEncryptedEnvelope {
  version: 1;
  authorization: SignedSendAuthorization;
  senderBlePublicKeyBase64: string;
  nonceBase64: string;
  authTagBase64: string;
  ciphertextBase64: string;
}

export type VerificationFailureCode =
  | 'UNSUPPORTED_VERSION'
  | 'AUTHORIZATION_EXPIRED'
  | 'WRONG_RECIPIENT'
  | 'INVALID_SERVER_SIGNATURE'
  | 'DECRYPTION_FAILED'
  | 'BODY_HASH_MISMATCH';

export type BleDecryptResult =
  | { ok: true; plaintextUtf8: string; bodySha256: string }
  | { ok: false; code: VerificationFailureCode; detail: string };

/**
 * Gera par Ed25519 padronizado (OpenSSL/Node crypto) para assinatura de autorizações de uso único.
 */
export function generateSigningKeyPair(keyId = 'ed25519-dev-1'): SigningKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    keyId,
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

/**
 * Gera par efêmero X25519 para acordo de chave ECDH por sessão BLE.
 */
export function generateSessionKeyPair(): EphemeralBleKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  return {
    publicKeyBase64: spkiDer.toString('base64'),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

export function sha256Hex(normalizedUtf8: string): string {
  return createHash('sha256').update(normalizedUtf8, 'utf8').digest('hex');
}

/**
 * Serialização canônica determinística das claims da autorização para assinatura Ed25519 e AAD.
 */
export function canonicalizeAuthorizationClaims(claims: SendAuthorizationClaims): Buffer {
  const ordered = {
    authorizationId: claims.authorizationId,
    bodySha256: claims.bodySha256,
    expiresAt: claims.expiresAt,
    issuedAt: claims.issuedAt,
    keyId: claims.keyId,
    messageId: claims.messageId,
    noteKind: claims.noteKind,
    recipientSessionId: claims.recipientSessionId,
    senderSessionId: claims.senderSessionId,
  };
  return Buffer.from(JSON.stringify(ordered), 'utf8');
}

export function signAuthorization(
  claims: SendAuthorizationClaims,
  serverPrivateKeyPem: string,
): SignedSendAuthorization {
  const payload = canonicalizeAuthorizationClaims(claims);
  const signature = sign(null, payload, createPrivateKey(serverPrivateKeyPem));
  return {
    ...claims,
    signatureBase64: signature.toString('base64'),
  };
}

export function verifyAuthorizationSignature(
  authorization: SignedSendAuthorization,
  serverPublicKeyPem: string,
): boolean {
  try {
    const payload = canonicalizeAuthorizationClaims(authorization);
    const signature = Buffer.from(authorization.signatureBase64, 'base64');
    return verify(null, payload, createPublicKey(serverPublicKeyPem), signature);
  } catch {
    return false;
  }
}

function deriveAes256Key(params: {
  ownPrivateKeyPem: string;
  peerPublicKeyBase64: string;
  authorization: SendAuthorizationClaims;
}): Buffer {
  const ownPrivate = createPrivateKey(params.ownPrivateKeyPem);
  const peerPublic = createPublicKey({
    key: Buffer.from(params.peerPublicKeyBase64, 'base64'),
    format: 'der',
    type: 'spki',
  });
  const sharedSecret = diffieHellman({ privateKey: ownPrivate, publicKey: peerPublic });
  const salt = Buffer.from(params.authorization.authorizationId, 'utf8');
  const info = Buffer.from(
    `napkin-note-ble-v1|${params.authorization.senderSessionId}|${params.authorization.recipientSessionId}`,
    'utf8',
  );
  const derived = hkdfSync('sha256', sharedSecret, salt, info, 32);
  return Buffer.from(derived);
}

function buildAad(authorization: SignedSendAuthorization): Buffer {
  return Buffer.concat([
    canonicalizeAuthorizationClaims(authorization),
    Buffer.from('|', 'utf8'),
    Buffer.from(authorization.signatureBase64, 'base64'),
  ]);
}

/**
 * Cifra o texto aprovado usando X25519 + HKDF-SHA256 + AES-256-GCM vinculando a autorização Ed25519 no AAD.
 */
export function encryptNoteForBle(params: {
  plaintextUtf8: string;
  authorization: SignedSendAuthorization;
  senderBlePrivateKeyPem: string;
  senderBlePublicKeyBase64: string;
  recipientBlePublicKeyBase64: string;
}): BleEncryptedEnvelope {
  const aesKey = deriveAes256Key({
    ownPrivateKeyPem: params.senderBlePrivateKeyPem,
    peerPublicKeyBase64: params.recipientBlePublicKeyBase64,
    authorization: params.authorization,
  });
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', aesKey, nonce);
  cipher.setAAD(buildAad(params.authorization));
  const ciphertext = Buffer.concat([
    cipher.update(params.plaintextUtf8, 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return {
    version: 1,
    authorization: params.authorization,
    senderBlePublicKeyBase64: params.senderBlePublicKeyBase64,
    nonceBase64: nonce.toString('base64'),
    authTagBase64: authTag.toString('base64'),
    ciphertextBase64: ciphertext.toString('base64'),
  };
}

/**
 * Revalida completamente o envelope BLE no aparelho receptor antes de exibir ao usuário.
 */
export function decryptAndVerifyBleNote(params: {
  envelope: BleEncryptedEnvelope;
  recipientBlePrivateKeyPem: string;
  expectedRecipientSessionId: string;
  serverSigningPublicKeyPem: string;
  nowMs: number;
}): BleDecryptResult {
  const { envelope } = params;
  if (envelope.version !== 1) {
    return { ok: false, code: 'UNSUPPORTED_VERSION', detail: 'Versão de envelope não suportada.' };
  }

  const auth = envelope.authorization;
  if (auth.recipientSessionId !== params.expectedRecipientSessionId) {
    return {
      ok: false,
      code: 'WRONG_RECIPIENT',
      detail: 'Autorização vinculada a outro destinatário.',
    };
  }

  const expiresAtMs = Date.parse(auth.expiresAt);
  if (!Number.isFinite(expiresAtMs) || params.nowMs > expiresAtMs) {
    return { ok: false, code: 'AUTHORIZATION_EXPIRED', detail: 'Autorização de envio expirada.' };
  }

  if (!verifyAuthorizationSignature(auth, params.serverSigningPublicKeyPem)) {
    return {
      ok: false,
      code: 'INVALID_SERVER_SIGNATURE',
      detail: 'Assinatura Ed25519 do servidor inválida ou ausente.',
    };
  }

  let plaintextUtf8: string;
  try {
    const aesKey = deriveAes256Key({
      ownPrivateKeyPem: params.recipientBlePrivateKeyPem,
      peerPublicKeyBase64: envelope.senderBlePublicKeyBase64,
      authorization: auth,
    });
    const decipher = createDecipheriv(
      'aes-256-gcm',
      aesKey,
      Buffer.from(envelope.nonceBase64, 'base64'),
    );
    decipher.setAAD(buildAad(auth));
    decipher.setAuthTag(Buffer.from(envelope.authTagBase64, 'base64'));
    const plainBuf = Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertextBase64, 'base64')),
      decipher.final(),
    ]);
    plaintextUtf8 = plainBuf.toString('utf8');
  } catch {
    return {
      ok: false,
      code: 'DECRYPTION_FAILED',
      detail: 'Falha na autenticação/decifragem AES-256-GCM.',
    };
  }

  const computedHash = sha256Hex(plaintextUtf8);
  const expectedBuf = Buffer.from(auth.bodySha256, 'hex');
  const computedBuf = Buffer.from(computedHash, 'hex');
  if (expectedBuf.length !== computedBuf.length || !timingSafeEqual(expectedBuf, computedBuf)) {
    return {
      ok: false,
      code: 'BODY_HASH_MISMATCH',
      detail: 'Conteúdo recebido diverge do texto aprovado pela moderação.',
    };
  }

  return { ok: true, plaintextUtf8, bodySha256: computedHash };
}
