import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import {
  encryptNoteForBle,
  generateSessionKeyPair,
  SimulatedBleAirAdapter,
} from '../../../packages/ble-protocol/src/index.ts';
import { sanitizeMetadata } from '../src/domain/audit.ts';
import { createNapkinNoteApi } from '../src/http/app.ts';
import { countGraphemes } from '../src/modules/moderation/moderationService.ts';
import { ManualClock } from '../src/ports/repositories.ts';

async function seedTwoEligibleAccounts(api: ReturnType<typeof createNapkinNoteApi>) {
  const accA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const accB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  await api.storage.saveAccount({
    accountId: accA,
    regionCode: 'BR',
    status: 'ACTIVE',
    contactVerified: true,
    identityLevel: 'BASIC_CREDENTIAL',
    ageStatus: 'VERIFIED_18_PLUS',
    consentVersion: api.config.requiredConsentVersion,
    nickname: 'ClaraTeste',
    avatarId: 'nappi',
    interests: ['Cerâmica', 'Café'],
    openToDating: true,
    locale: 'pt-BR',
    hasApprovedDetailPhoto: false,
  });
  await api.storage.saveAccount({
    accountId: accB,
    regionCode: 'BR',
    status: 'ACTIVE',
    contactVerified: true,
    identityLevel: 'BASIC_CREDENTIAL',
    ageStatus: 'VERIFIED_18_PLUS',
    consentVersion: api.config.requiredConsentVersion,
    nickname: 'PedroTeste',
    avatarId: 'notty',
    interests: ['Trilhas', 'Livros'],
    openToDating: true,
    locale: 'pt-BR',
    hasApprovedDetailPhoto: true,
  });
  return { accA, accB };
}

test('Entrada consentida: bloqueia sem consentimento, rejeita coordenadas exatas e exige idade 18+', async () => {
  const clock = new ManualClock(Date.parse('2026-12-20T22:00:00.000Z'));
  const api = createNapkinNoteApi({ clock });
  const { accA } = await seedTwoEligibleAccounts(api);
  const keyA = generateSessionKeyPair();

  // Sem aceite explícito
  await assert.rejects(
    () =>
      api.circleService.startSession({
        accountId: accA,
        approximateCellId: 'cell_sp_01',
        bleEphemeralPublicKeyBase64: keyA.publicKeyBase64,
        explicitPresenceConsent: false,
      }),
    /PRESENCE_CONSENT_REQUIRED|aceite explícito/,
  );

  // Coordenada GPS exata recusada no campo de célula aproximada
  await assert.rejects(
    () =>
      api.circleService.startSession({
        accountId: accA,
        approximateCellId: '-23.550520,-46.633308',
        bleEphemeralPublicKeyBase64: keyA.publicKeyBase64,
        explicitPresenceConsent: true,
      }),
    /célula aproximada/,
  );

  // Conta sem idade 18+ verificada bloqueada
  const unverifiedAcc = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  await api.storage.saveAccount({
    accountId: unverifiedAcc,
    regionCode: 'BR',
    status: 'ACTIVE',
    contactVerified: true,
    identityLevel: 'BASIC_CREDENTIAL',
    ageStatus: 'UNVERIFIED',
    consentVersion: api.config.requiredConsentVersion,
    nickname: 'SemIdade',
    avatarId: 'cacau',
    interests: ['Arte'],
    openToDating: false,
    locale: 'pt-BR',
    hasApprovedDetailPhoto: false,
  });

  await assert.rejects(
    () =>
      api.circleService.startSession({
        accountId: unverifiedAcc,
        approximateCellId: 'cell_sp_01',
        bleEphemeralPublicKeyBase64: keyA.publicKeyBase64,
        explicitPresenceConsent: true,
      }),
    /18\+/,
  );
});

test('Moderação PT-BR e EN-US: conta grafemas Unicode, retém ofensas/disfarces/links/pressão religiosa e falha fechada se indisponível', async () => {
  const clock = new ManualClock(Date.parse('2026-12-20T22:00:00.000Z'));
  const api = createNapkinNoteApi({ clock });
  const { accA, accB } = await seedTwoEligibleAccounts(api);
  const keyA = generateSessionKeyPair();
  const keyB = generateSessionKeyPair();

  const sA = await api.circleService.startSession({
    accountId: accA,
    approximateCellId: 'cell_sp_02',
    bleEphemeralPublicKeyBase64: keyA.publicKeyBase64,
    explicitPresenceConsent: true,
  });
  const sB = await api.circleService.startSession({
    accountId: accB,
    approximateCellId: 'cell_sp_02',
    bleEphemeralPublicKeyBase64: keyB.publicKeyBase64,
    explicitPresenceConsent: true,
  });

  // Emoji composto conta como 1 grafema percebido
  assert.equal(countGraphemes('👨‍👩‍👧‍👦', 'pt-BR'), 1);

  const prohibitedCases: Array<{ text: string; locale: 'pt-BR' | 'en-US'; expectedReason: string }> = [
    { text: 'Você é um i.d.i.o.t.a mesmo!', locale: 'pt-BR', expectedReason: 'PROFANITY_OR_INSULT' },
    { text: 'You are such a f.u.c.k.i.n.g loser', locale: 'en-US', expectedReason: 'PROFANITY_OR_INSULT' },
    { text: 'Me chama no whatsapp 11 98765-4321', locale: 'pt-BR', expectedReason: 'EXTERNAL_LINK_OR_CONTACT' },
    { text: 'Check my link https://example.com/me', locale: 'en-US', expectedReason: 'EXTERNAL_LINK_OR_CONTACT' },
    { text: 'Você vai pro inferno se não se converter hoje!', locale: 'pt-BR', expectedReason: 'RELIGIOUS_PRESSURE' },
    { text: 'Send nudes right now', locale: 'en-US', expectedReason: 'SEXUAL_CONTENT' },
    { text: 'Vou te matar se você me ignorar', locale: 'pt-BR', expectedReason: 'THREAT_OR_HARASSMENT' },
  ];

  for (const c of prohibitedCases) {
    const res = await api.circleService.authorizeNoteForBle({
      senderAccountId: accA,
      messageId: randomUUID(),
      senderSessionId: sA.sessionId,
      recipientSessionId: sB.sessionId,
      kind: 'FIRST_NOTE',
      body: c.text,
      locale: c.locale,
    });
    assert.equal(res.status, 'HELD', `Texto proibido não pode passar: "${c.text}"`);
    assert.equal(res.moderationFeedback?.reasonCode, c.expectedReason);
    assert.ok(res.moderationFeedback?.gentleSuggestion);
  }

  // Fail-closed: moderação fora do ar retém até mesmo um texto gentil
  api.moderation.setSimulatedUnavailable(true);
  const unavailableRes = await api.circleService.authorizeNoteForBle({
    senderAccountId: accA,
    messageId: randomUUID(),
    senderSessionId: sA.sessionId,
    recipientSessionId: sB.sessionId,
    kind: 'FIRST_NOTE',
    body: 'Oi! Tudo bem por aí?',
    locale: 'pt-BR',
  });
  assert.equal(unavailableRes.status, 'HELD');
  assert.equal(unavailableRes.moderationFeedback?.reasonCode, 'MODERATION_UNAVAILABLE_QUARANTINE');
  api.moderation.setSimulatedUnavailable(false);
});

test('Regras de contato, modo namoro desligado, recusa entre sessões, bloqueio durante envio e saída', async () => {
  const clock = new ManualClock(Date.parse('2026-12-20T22:00:00.000Z'));
  const api = createNapkinNoteApi({ clock });
  const { accA, accB } = await seedTwoEligibleAccounts(api);
  const keyA = generateSessionKeyPair();
  const keyB = generateSessionKeyPair();

  const sA = await api.circleService.startSession({
    accountId: accA,
    approximateCellId: 'cell_sp_03',
    bleEphemeralPublicKeyBase64: keyA.publicKeyBase64,
    explicitPresenceConsent: true,
  });
  const sB = await api.circleService.startSession({
    accountId: accB,
    approximateCellId: 'cell_sp_03',
    bleEphemeralPublicKeyBase64: keyB.publicKeyBase64,
    explicitPresenceConsent: true,
  });

  // Descoberta: mesmo ambos tendo openToDating=true, flag do servidor mantém FRIENDSHIP
  const nearby = await api.circleService.discoverNearby({
    accountId: accA,
    sessionId: sA.sessionId,
    observedBleTokens: [sB.rotatingBleToken],
  });
  assert.equal(nearby.peers.length, 1);
  assert.equal(nearby.peers[0]?.sharedIntent, 'FRIENDSHIP');

  // 1º recado aprovado e entregue
  const msg1Id = randomUUID();
  const auth1 = await api.circleService.authorizeNoteForBle({
    senderAccountId: accA,
    messageId: msg1Id,
    senderSessionId: sA.sessionId,
    recipientSessionId: sB.sessionId,
    kind: 'FIRST_NOTE',
    body: 'Oi! Adorei sua caneca.',
    locale: 'pt-BR',
  });
  assert.equal(auth1.status, 'APPROVED');

  await api.circleService.confirmDeliveryReceipt({
    recipientAccountId: accB,
    authorizationId: auth1.authorization!.authorizationId,
    messageId: msg1Id,
    recipientSessionId: sB.sessionId,
    bodySha256: auth1.authorization!.bodySha256,
  });

  // Tentativa de 2º primeiro recado sem resposta -> UNAVAILABLE (não revela motivo)
  const secondFirstAttempt = await api.circleService.authorizeNoteForBle({
    senderAccountId: accA,
    messageId: randomUUID(),
    senderSessionId: sA.sessionId,
    recipientSessionId: sB.sessionId,
    kind: 'FIRST_NOTE',
    body: 'Ei, não vai responder?',
    locale: 'pt-BR',
  });
  assert.equal(secondFirstAttempt.status, 'UNAVAILABLE');

  // Recusa silenciosa impede nova tentativa mesmo em NOVA sessão
  await api.circleService.declineFirstNote({
    recipientAccountId: accB,
    messageId: msg1Id,
    recipientSessionId: sB.sessionId,
  });

  // Encerra sessões (também verifica invalidação de convites pendentes)
  await api.storage.addPendingBondInvite({
    inviteId: randomUUID(),
    pairKey: `${accA}:${accB}`,
    inviterAccountId: accA,
    inviteeAccountId: accB,
    circleSessionId: sA.sessionId,
    status: 'PENDING',
    createdAtMs: clock.nowMs(),
  });
  const endRes = await api.circleService.endSession({ accountId: accA, sessionId: sA.sessionId });
  assert.equal(endRes.invalidatedInvites, 1);
  await api.circleService.endSession({ accountId: accB, sessionId: sB.sessionId });

  // Nova sessão: recusa anterior continua impedindo contato
  const sA2 = await api.circleService.startSession({
    accountId: accA,
    approximateCellId: 'cell_sp_03',
    bleEphemeralPublicKeyBase64: keyA.publicKeyBase64,
    explicitPresenceConsent: true,
  });
  const sB2 = await api.circleService.startSession({
    accountId: accB,
    approximateCellId: 'cell_sp_03',
    bleEphemeralPublicKeyBase64: keyB.publicKeyBase64,
    explicitPresenceConsent: true,
  });
  const afterDecline = await api.circleService.authorizeNoteForBle({
    senderAccountId: accA,
    messageId: randomUUID(),
    senderSessionId: sA2.sessionId,
    recipientSessionId: sB2.sessionId,
    kind: 'FIRST_NOTE',
    body: 'Oi de novo em outro círculo!',
    locale: 'pt-BR',
  });
  assert.equal(afterDecline.status, 'UNAVAILABLE');

  // Ir para segundo plano pausa presença imediatamente
  const bg = await api.circleService.heartbeatSession({
    accountId: accA,
    sessionId: sA2.sessionId,
    approximateCellId: 'cell_sp_03',
    foreground: false,
  });
  assert.deepEqual(bg, { status: 'PAUSED_BACKGROUND' });

  // Bloqueio bidirecional silencioso impede descoberta
  await api.circleService.blockPeerBySession({
    blockerAccountId: accB,
    targetSessionId: sA2.sessionId,
  });
  const sA3 = await api.circleService.startSession({
    accountId: accA,
    approximateCellId: 'cell_sp_03',
    bleEphemeralPublicKeyBase64: keyA.publicKeyBase64,
    explicitPresenceConsent: true,
  });
  const nearbyAfterBlock = await api.circleService.discoverNearby({
    accountId: accA,
    sessionId: sA3.sessionId,
    observedBleTokens: [sB2.rotatingBleToken],
  });
  assert.equal(nearbyAfterBlock.peers.length, 0);
});

test('Bloqueio durante o envio impede confirmação de recibo + auditoria protege contra vazamento de corpo/coordenadas/fé', async () => {
  const clock = new ManualClock(Date.parse('2026-12-20T22:00:00.000Z'));
  const api = createNapkinNoteApi({ clock });
  const { accA, accB } = await seedTwoEligibleAccounts(api);
  const keyA = generateSessionKeyPair();
  const keyB = generateSessionKeyPair();

  const sA = await api.circleService.startSession({
    accountId: accA,
    approximateCellId: 'cell_sp_04',
    bleEphemeralPublicKeyBase64: keyA.publicKeyBase64,
    explicitPresenceConsent: true,
  });
  const sB = await api.circleService.startSession({
    accountId: accB,
    approximateCellId: 'cell_sp_04',
    bleEphemeralPublicKeyBase64: keyB.publicKeyBase64,
    explicitPresenceConsent: true,
  });

  const secretNote = 'PalavraSegredoPrivadaDoRecado123';
  const msgId = randomUUID();
  const auth = await api.circleService.authorizeNoteForBle({
    senderAccountId: accA,
    messageId: msgId,
    senderSessionId: sA.sessionId,
    recipientSessionId: sB.sessionId,
    kind: 'FIRST_NOTE',
    body: secretNote,
    locale: 'pt-BR',
  });
  assert.equal(auth.status, 'APPROVED');

  // Destinatário bloqueia remetente DURANTE o envio BLE (antes do recibo)
  await api.circleService.blockPeerBySession({
    blockerAccountId: accB,
    targetSessionId: sA.sessionId,
  });

  await assert.rejects(
    () =>
      api.circleService.confirmDeliveryReceipt({
        recipientAccountId: accB,
        authorizationId: auth.authorization!.authorizationId,
        messageId: msgId,
        recipientSessionId: sB.sessionId,
        bodySha256: auth.authorization!.bodySha256,
      }),
    /revogada|bloqueada|AUTHORIZATION_UNUSABLE|DELIVERY_BLOCKED/,
  );

  // Auditoria íntegra e zero vazamento de corpo de recado
  assert.equal(api.audit.verifyChainIntegrity(), true);
  assert.equal(JSON.stringify(api.audit.list()).includes(secretNote), false);

  // Sanitizador bloqueia tentativa explícita de logar corpo, GPS ou fé
  assert.throws(() => sanitizeMetadata({ body: 'segredo' }), /PRIVACY_VIOLATION/);
  assert.throws(() => sanitizeMetadata({ latitude: -23.5 }), /PRIVACY_VIOLATION/);
  assert.throws(() => sanitizeMetadata({ devotional: true }), /PRIVACY_VIOLATION/);
});

test('Integração HTTP + BLE ponta a ponta: servidor real, revisão, transporte BLE fragmentado e recibo idempotente', async () => {
  const api = createNapkinNoteApi();
  const { accA, accB } = await seedTwoEligibleAccounts(api);

  await new Promise<void>((resolve) => api.server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = api.server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const healthRes = await fetch(`${baseUrl}/v1/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as { status: string; datingModeEnabled: boolean };
    assert.equal(health.status, 'ok');
    assert.equal(health.datingModeEnabled, false);

    const keyRes = await fetch(`${baseUrl}/v1/keys/signing`);
    const signingPub = (await keyRes.json()) as { publicKeyPem: string };

    const kpA = generateSessionKeyPair();
    const kpB = generateSessionKeyPair();

    const startA = await fetch(`${baseUrl}/v1/circle/sessions`, {
      method: 'POST',
      headers: {
        authorization: `Bearer dev:${accA}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        approximateCellId: 'cell_http_01',
        bleEphemeralPublicKeyBase64: kpA.publicKeyBase64,
        explicitPresenceConsent: true,
      }),
    });
    assert.equal(startA.status, 201);
    const sessA = (await startA.json()) as { sessionId: string; rotatingBleToken: string };

    const startB = await fetch(`${baseUrl}/v1/circle/sessions`, {
      method: 'POST',
      headers: {
        authorization: `Bearer dev:${accB}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        approximateCellId: 'cell_http_01',
        bleEphemeralPublicKeyBase64: kpB.publicKeyBase64,
        explicitPresenceConsent: true,
      }),
    });
    assert.equal(startB.status, 201);
    const sessB = (await startB.json()) as { sessionId: string; rotatingBleToken: string };

    const noteText = 'Oi! Também gosto de trilhas leves aos sábados.';
    const messageId = randomUUID();
    const authHttp = await fetch(`${baseUrl}/v1/notes/authorize`, {
      method: 'POST',
      headers: {
        authorization: `Bearer dev:${accA}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        messageId,
        senderSessionId: sessA.sessionId,
        recipientSessionId: sessB.sessionId,
        kind: 'FIRST_NOTE',
        body: noteText,
        locale: 'pt-BR',
      }),
    });
    assert.equal(authHttp.status, 200);
    const authData = (await authHttp.json()) as { status: string; authorization: any };
    assert.equal(authData.status, 'APPROVED');

    const air = new SimulatedBleAirAdapter();
    let deliveredText = '';
    air.registerPeer({
      sessionId: sessB.sessionId,
      blePrivateKeyPem: kpB.privateKeyPem,
      serverSigningPublicKeyPem: signingPub.publicKeyPem,
      isLocallyBlocked: () => false,
      onValidatedNoteReceived: async (ctx) => {
        const receiptHttp = await fetch(`${baseUrl}/v1/notes/receipts`, {
          method: 'POST',
          headers: {
            authorization: `Bearer dev:${accB}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            authorizationId: ctx.envelope.authorization.authorizationId,
            messageId: ctx.envelope.authorization.messageId,
            recipientSessionId: sessB.sessionId,
            bodySha256: ctx.bodySha256,
          }),
        });
        assert.equal(receiptHttp.status, 200);
        deliveredText = ctx.plaintextUtf8;
        return { receiptAccepted: true };
      },
    });
    air.startAdvertising(sessA.sessionId, sessA.rotatingBleToken);
    air.startAdvertising(sessB.sessionId, sessB.rotatingBleToken);

    const envelope = encryptNoteForBle({
      plaintextUtf8: noteText,
      authorization: authData.authorization,
      senderBlePrivateKeyPem: kpA.privateKeyPem,
      senderBlePublicKeyBase64: kpA.publicKeyBase64,
      recipientBlePublicKeyBase64: authData.authorization.recipientBlePublicKeyBase64,
    });

    const bleRes = await air.sendEnvelopeOverBle({
      senderSessionId: sessA.sessionId,
      targetBleToken: sessB.rotatingBleToken,
      envelope,
    });

    assert.equal(bleRes.state, 'DELIVERED_TO_DEVICE');
    assert.equal(bleRes.metrics.deliveredViaCloudFallback, false);
    assert.equal(deliveredText, noteText);
  } finally {
    await new Promise<void>((resolve) => api.server.close(() => resolve()));
  }
});
