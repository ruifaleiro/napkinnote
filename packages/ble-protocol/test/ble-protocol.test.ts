import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  decryptAndVerifyBleNote,
  encryptNoteForBle,
  fragmentPayload,
  FrameReassembler,
  generateSessionKeyPair,
  generateSigningKeyPair,
  MIN_ATT_PAYLOAD_BYTES,
  sha256Hex,
  signAuthorization,
  SimulatedBleAirAdapter,
} from '../src/index.ts';

test('BLE crypto + framing: cifra X25519+AES-256-GCM, fragmenta em MTU 23 (20B ATT) e remonta fora de ordem', () => {
  const serverKeys = generateSigningKeyPair('ed25519-test-1');
  const senderKeys = generateSessionKeyPair();
  const recipientKeys = generateSessionKeyPair();
  const nowMs = Date.parse('2026-12-20T22:00:00.000Z');
  const plaintext = 'Adorei sua caneca artesanal! Que argila você usou para pintar a margarida?';

  const auth = signAuthorization(
    {
      authorizationId: randomUUID(),
      messageId: randomUUID(),
      senderSessionId: 'sess-a',
      recipientSessionId: 'sess-b',
      noteKind: 'FIRST_NOTE',
      bodySha256: sha256Hex(plaintext),
      issuedAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + 60_000).toISOString(),
      keyId: serverKeys.keyId,
    },
    serverKeys.privateKeyPem,
  );

  const envelope = encryptNoteForBle({
    plaintextUtf8: plaintext,
    authorization: auth,
    senderBlePrivateKeyPem: senderKeys.privateKeyPem,
    senderBlePublicKeyBase64: senderKeys.publicKeyBase64,
    recipientBlePublicKeyBase64: recipientKeys.publicKeyBase64,
  });

  const raw = Buffer.from(JSON.stringify(envelope), 'utf8');
  const frames = fragmentPayload(42, raw, MIN_ATT_PAYLOAD_BYTES);
  assert.ok(frames.length > 20, 'Envelope cifrado deve exigir múltiplos frames no MTU mínimo de 23B');
  for (const frame of frames) {
    assert.ok(frame.byteLength <= MIN_ATT_PAYLOAD_BYTES);
  }

  // Entrega fora de ordem + frame duplicado para validar robustez do FrameReassembler
  const reassembler = new FrameReassembler();
  const shuffled = [...frames].reverse();
  shuffled.splice(3, 0, frames[0]!);

  let assembled: Uint8Array | null = null;
  for (const f of shuffled) {
    const out = reassembler.pushFrame(f, nowMs);
    if (out) assembled = out;
  }
  assert.ok(assembled, 'Reassembler deve montar o payload completo');

  const decoded = JSON.parse(Buffer.from(assembled).toString('utf8'));
  const verified = decryptAndVerifyBleNote({
    envelope: decoded,
    recipientBlePrivateKeyPem: recipientKeys.privateKeyPem,
    expectedRecipientSessionId: 'sess-b',
    serverSigningPublicKeyPem: serverKeys.publicKeyPem,
    nowMs: nowMs + 1000,
  });

  assert.equal(verified.ok, true);
  if (verified.ok) {
    assert.equal(verified.plaintextUtf8, plaintext);
  }
});

test('BLE security: rejeita texto alterado, entrega cruzada, assinatura forjada e autorização expirada', () => {
  const serverKeys = generateSigningKeyPair('ed25519-test-1');
  const rogueServerKeys = generateSigningKeyPair('ed25519-rogue');
  const senderKeys = generateSessionKeyPair();
  const recipientKeys = generateSessionKeyPair();
  const wrongPeerKeys = generateSessionKeyPair();
  const nowMs = Date.parse('2026-12-20T22:00:00.000Z');
  const approvedText = 'Oi! Gostei do livro que você comentou.';

  const auth = signAuthorization(
    {
      authorizationId: randomUUID(),
      messageId: randomUUID(),
      senderSessionId: 'sess-a',
      recipientSessionId: 'sess-b',
      noteKind: 'FIRST_NOTE',
      bodySha256: sha256Hex(approvedText),
      issuedAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + 60_000).toISOString(),
      keyId: serverKeys.keyId,
    },
    serverKeys.privateKeyPem,
  );

  // 1. Remetente tenta cifrar texto alterado após aprovação -> BODY_HASH_MISMATCH
  const tamperedEnvelope = encryptNoteForBle({
    plaintextUtf8: 'Texto trocado após a revisão!',
    authorization: auth,
    senderBlePrivateKeyPem: senderKeys.privateKeyPem,
    senderBlePublicKeyBase64: senderKeys.publicKeyBase64,
    recipientBlePublicKeyBase64: recipientKeys.publicKeyBase64,
  });
  const tamperedResult = decryptAndVerifyBleNote({
    envelope: tamperedEnvelope,
    recipientBlePrivateKeyPem: recipientKeys.privateKeyPem,
    expectedRecipientSessionId: 'sess-b',
    serverSigningPublicKeyPem: serverKeys.publicKeyPem,
    nowMs: nowMs + 1000,
  });
  assert.equal(tamperedResult.ok, false);
  if (!tamperedResult.ok) assert.equal(tamperedResult.code, 'BODY_HASH_MISMATCH');

  // 2. Entrega cruzada para aparelho C -> WRONG_RECIPIENT
  const validEnvelope = encryptNoteForBle({
    plaintextUtf8: approvedText,
    authorization: auth,
    senderBlePrivateKeyPem: senderKeys.privateKeyPem,
    senderBlePublicKeyBase64: senderKeys.publicKeyBase64,
    recipientBlePublicKeyBase64: recipientKeys.publicKeyBase64,
  });
  const crossResult = decryptAndVerifyBleNote({
    envelope: validEnvelope,
    recipientBlePrivateKeyPem: wrongPeerKeys.privateKeyPem,
    expectedRecipientSessionId: 'sess-c',
    serverSigningPublicKeyPem: serverKeys.publicKeyPem,
    nowMs: nowMs + 1000,
  });
  assert.equal(crossResult.ok, false);
  if (!crossResult.ok) assert.equal(crossResult.code, 'WRONG_RECIPIENT');

  // 3. Expirado -> AUTHORIZATION_EXPIRED
  const expiredResult = decryptAndVerifyBleNote({
    envelope: validEnvelope,
    recipientBlePrivateKeyPem: recipientKeys.privateKeyPem,
    expectedRecipientSessionId: 'sess-b',
    serverSigningPublicKeyPem: serverKeys.publicKeyPem,
    nowMs: nowMs + 61_000,
  });
  assert.equal(expiredResult.ok, false);
  if (!expiredResult.ok) assert.equal(expiredResult.code, 'AUTHORIZATION_EXPIRED');

  // 4. Assinatura forjada (tentativa de contornar moderação) -> INVALID_SERVER_SIGNATURE
  const forgedAuth = signAuthorization(auth, rogueServerKeys.privateKeyPem);
  const forgedEnvelope = encryptNoteForBle({
    plaintextUtf8: approvedText,
    authorization: forgedAuth,
    senderBlePrivateKeyPem: senderKeys.privateKeyPem,
    senderBlePublicKeyBase64: senderKeys.publicKeyBase64,
    recipientBlePublicKeyBase64: recipientKeys.publicKeyBase64,
  });
  const forgedResult = decryptAndVerifyBleNote({
    envelope: forgedEnvelope,
    recipientBlePrivateKeyPem: recipientKeys.privateKeyPem,
    expectedRecipientSessionId: 'sess-b',
    serverSigningPublicKeyPem: serverKeys.publicKeyPem,
    nowMs: nowMs + 1000,
  });
  assert.equal(forgedResult.ok, false);
  if (!forgedResult.ok) assert.equal(forgedResult.code, 'INVALID_SERVER_SIGNATURE');
});

test('SimulatedBleAirAdapter: impede duplicidade, respeita bloqueio offline e trata perda de frame/ACK sem fallback em nuvem', async () => {
  const serverKeys = generateSigningKeyPair('ed25519-test-2');
  const senderKeys = generateSessionKeyPair();
  const recipientKeys = generateSessionKeyPair();
  const nowMs = Date.parse('2026-12-20T22:10:00.000Z');
  const air = new SimulatedBleAirAdapter(() => nowMs);

  let locallyBlocked = false;
  let receivedCount = 0;

  air.registerPeer({
    sessionId: 'sess-b',
    blePrivateKeyPem: recipientKeys.privateKeyPem,
    serverSigningPublicKeyPem: serverKeys.publicKeyPem,
    isLocallyBlocked: () => locallyBlocked,
    onValidatedNoteReceived: async () => {
      receivedCount += 1;
      return { receiptAccepted: true };
    },
  });
  air.startAdvertising('sess-a', 'token-a');
  air.startAdvertising('sess-b', 'token-b');

  const text = 'Que música você está aprendendo no violão?';
  const makeEnv = (msgId: string) => {
    const auth = signAuthorization(
      {
        authorizationId: randomUUID(),
        messageId: msgId,
        senderSessionId: 'sess-a',
        recipientSessionId: 'sess-b',
        noteKind: 'FIRST_NOTE',
        bodySha256: sha256Hex(text),
        issuedAt: new Date(nowMs).toISOString(),
        expiresAt: new Date(nowMs + 60_000).toISOString(),
        keyId: serverKeys.keyId,
      },
      serverKeys.privateKeyPem,
    );
    return encryptNoteForBle({
      plaintextUtf8: text,
      authorization: auth,
      senderBlePrivateKeyPem: senderKeys.privateKeyPem,
      senderBlePublicKeyBase64: senderKeys.publicKeyBase64,
      recipientBlePublicKeyBase64: recipientKeys.publicKeyBase64,
    });
  };

  // 1. Perda de frame -> UNCONFIRMED sem fallback em nuvem
  air.setFaultInjection({ dropPacketAtIndex: 2 });
  const env1 = makeEnv(randomUUID());
  const droppedRes = await air.sendEnvelopeOverBle({
    senderSessionId: 'sess-a',
    targetBleToken: 'token-b',
    envelope: env1,
  });
  assert.equal(droppedRes.state, 'UNCONFIRMED');
  assert.equal(droppedRes.failureReason, 'INCOMPLETE_BLE_FRAMES');
  assert.equal(droppedRes.metrics.deliveredViaCloudFallback, false);
  assert.equal(receivedCount, 0);

  // 2. Entrega normal + tentativa de replay do mesmo messageId -> DUPLICATE_MESSAGE
  air.clearFaultInjection();
  const okRes = await air.sendEnvelopeOverBle({
    senderSessionId: 'sess-a',
    targetBleToken: 'token-b',
    envelope: env1,
  });
  assert.equal(okRes.state, 'DELIVERED_TO_DEVICE');
  assert.equal(okRes.metrics.deliveredViaCloudFallback, false);
  assert.equal(receivedCount, 1);

  const replayRes = await air.sendEnvelopeOverBle({
    senderSessionId: 'sess-a',
    targetBleToken: 'token-b',
    envelope: env1,
  });
  assert.equal(replayRes.state, 'UNCONFIRMED');
  assert.equal(replayRes.failureReason, 'DUPLICATE_MESSAGE');
  assert.equal(receivedCount, 1);

  // 3. Perda de ACK -> remetente vê UNCONFIRMED (não assume entrega sem ACK)
  air.setFaultInjection({ dropAck: true });
  const lostAckRes = await air.sendEnvelopeOverBle({
    senderSessionId: 'sess-a',
    targetBleToken: 'token-b',
    envelope: makeEnv(randomUUID()),
  });
  assert.equal(lostAckRes.state, 'UNCONFIRMED');
  assert.equal(lostAckRes.failureReason, 'BLE_ACK_LOST');

  // 4. Bloqueio local offline no receptor descarta imediatamente
  air.clearFaultInjection();
  locallyBlocked = true;
  const blockedRes = await air.sendEnvelopeOverBle({
    senderSessionId: 'sess-a',
    targetBleToken: 'token-b',
    envelope: makeEnv(randomUUID()),
  });
  assert.equal(blockedRes.state, 'UNCONFIRMED');
  assert.equal(blockedRes.failureReason, 'RECIPIENT_BLOCKED_LOCALLY');
});
