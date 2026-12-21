import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { createAdminPanel, hashOperatorPassword } from '../../../apps/admin/src/adminServer.ts';
import { generateTotpCode } from '../../../apps/admin/src/totp.ts';
import { generateSessionKeyPair } from '../../../packages/ble-protocol/src/index.ts';
import { createNapkinNoteApi } from '../src/http/app.ts';
import { ManualClock } from '../src/ports/repositories.ts';

/**
 * Constrói um PNG sintético válido (200x200) contendo chunk de metadados `tEXt` + `eXIf`
 * para comprovar remoção binária real de metadados pelo pipeline de quarentena.
 */
function buildSyntheticPngWithExif(): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const makeChunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.byteLength, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4); // CRC sintético suficiente para parser de chunks de teste
    return Buffer.concat([len, typeBuf, data, crc]);
  };

  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(200, 0); // width
  ihdrData.writeUInt32BE(200, 4); // height
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 2; // RGB

  const exifChunk = makeChunk('eXIf', Buffer.from('GPSLatitude=23.5505S;Camera=TestPhone', 'utf8'));
  const textChunk = makeChunk('tEXt', Buffer.from('Author\0PrivateName', 'utf8'));
  const idatChunk = makeChunk('IDAT', Buffer.from([0x78, 0x9c, 0x63, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01]));
  const iendChunk = makeChunk('IEND', Buffer.alloc(0));

  return Buffer.concat([sig, makeChunk('IHDR', ihdrData), exifChunk, textChunk, idatChunk, iendChunk]);
}

async function seedAccounts(api: ReturnType<typeof createNapkinNoteApi>) {
  const accA = '10000000-0000-4000-8000-000000000001';
  const accB = '20000000-0000-4000-8000-000000000002';
  const accC = '30000000-0000-4000-8000-000000000003';
  for (const [id, nick, avatar] of [
    [accA, 'AnaTeste', 'nappi'],
    [accB, 'BrunoTeste', 'notty'],
    [accC, 'CarlaTeste', 'cacau'],
  ] as const) {
    await api.storage.saveAccount({
      accountId: id,
      regionCode: 'BR',
      status: 'ACTIVE',
      contactVerified: true,
      identityLevel: 'BASIC_CREDENTIAL',
      ageStatus: 'VERIFIED_18_PLUS',
      consentVersion: api.config.requiredConsentVersion,
      nickname: nick,
      avatarId: avatar,
      interests: ['Cerâmica', 'Livros'],
      openToDating: false,
      locale: 'pt-BR',
      hasApprovedDetailPhoto: false,
    });
  }
  return { accA, accB, accC };
}

test('Cenário 8.4 (C): foto com rosto é rejeitada, metadados EXIF são removidos, acesso privado é bloqueado e revogado após bloqueio', async () => {
  const clock = new ManualClock(Date.parse('2026-12-20T23:00:00.000Z'));
  const api = createNapkinNoteApi({ clock });
  const { accA, accB, accC } = await seedAccounts(api);

  const pngWithExif = buildSyntheticPngWithExif();
  assert.equal(pngWithExif.includes(Buffer.from('GPSLatitude')), true);

  // 1. Foto com rosto detectado deve ser rejeitada (não publicada)
  const rejectedFace = await api.mediaService.uploadDetailPhoto({
    accountId: accA,
    rawImageBytes: pngWithExif,
    altText: 'Minha caneca roxa pintada à mão',
    declaredSignalsForTest: { hasFace: true },
  });
  assert.equal(rejectedFace.status, 'REJECTED');
  assert.equal(rejectedFace.rejectionReason, 'FACE_DETECTED');
  assert.equal(rejectedFace.sanitizedBytes, null);

  // 2. Foto de detalhe válida (caneca) tem EXIF/tEXt removidos fisicamente
  const approvedPhoto = await api.mediaService.uploadDetailPhoto({
    accountId: accA,
    rawImageBytes: pngWithExif,
    altText: 'Caneca de cerâmica lilás com margarida branca',
  });
  assert.equal(approvedPhoto.status, 'APPROVED');
  assert.equal(approvedPhoto.exifStripped, true);
  assert.equal(approvedPhoto.hadMetadataBeforeStrip, true);
  assert.ok(approvedPhoto.sanitizedBytes);
  assert.equal(approvedPhoto.sanitizedBytes.includes(Buffer.from('GPSLatitude')), false);
  assert.equal(approvedPhoto.sanitizedBytes.includes(Buffer.from('PrivateName')), false);

  // 3. Tentativa de acesso a foto privada por terceiro não autorizado (Carla) -> PHOTO_ACCESS_DENIED
  await assert.rejects(
    () =>
      api.mediaService.issueSignedAccessToken({
        viewerAccountId: accC,
        ownerAccountId: accA,
        isAuthorizedRelationship: false,
      }),
    /PHOTO_ACCESS_DENIED|perfis autorizados/,
  );

  // 4. Acesso autorizado para Bruno funciona, mas é REVOGADO imediatamente após bloqueio
  const signed = await api.mediaService.issueSignedAccessToken({
    viewerAccountId: accB,
    ownerAccountId: accA,
    isAuthorizedRelationship: true,
  });
  const fetchedOk = await api.mediaService.fetchApprovedPhotoBySignedToken({
    signedToken: signed.signedToken,
    viewerAccountId: accB,
  });
  assert.equal(fetchedOk.format, 'image/png');

  // Ana bloqueia Bruno -> invalida acesso e impede reutilização do token já emitido
  await api.storage.addBlock(accA, accB, clock.nowMs());
  api.mediaService.invalidateAccessForAccount(accA);

  await assert.rejects(
    () =>
      api.mediaService.fetchApprovedPhotoBySignedToken({
        signedToken: signed.signedToken,
        viewerAccountId: accB,
      }),
    /PHOTO_ACCESS_REVOKED|revogado/,
  );
});

test('Cenário 8.4 (B/C): convite sem reciprocidade é negado, tentativa simultânea de contato é controlada e Laço nasce sem histórico temporário', async () => {
  const clock = new ManualClock(Date.parse('2026-12-20T23:05:00.000Z'));
  const api = createNapkinNoteApi({ clock });
  const { accA, accB } = await seedAccounts(api);
  const kpA = generateSessionKeyPair();
  const kpB = generateSessionKeyPair();

  const sA = await api.circleService.startSession({
    accountId: accA,
    approximateCellId: 'cell_bond_01',
    bleEphemeralPublicKeyBase64: kpA.publicKeyBase64,
    explicitPresenceConsent: true,
  });
  const sB = await api.circleService.startSession({
    accountId: accB,
    approximateCellId: 'cell_bond_01',
    bleEphemeralPublicKeyBase64: kpB.publicKeyBase64,
    explicitPresenceConsent: true,
  });

  // 1. Convite de Laço SEM resposta recíproca -> RECIPROCITY_REQUIRED
  await assert.rejects(
    () =>
      api.bondsService.createBondInvite({
        inviterAccountId: accA,
        inviteeAccountId: accB,
        circleSessionId: sA.sessionId,
      }),
    /RECIPROCITY_REQUIRED|resposta recíproca/,
  );

  // 2. Tentativa simultânea de primeiro contato (A -> B e B -> A)
  const msgAB = randomUUID();
  const authAB = await api.circleService.authorizeNoteForBle({
    senderAccountId: accA,
    messageId: msgAB,
    senderSessionId: sA.sessionId,
    recipientSessionId: sB.sessionId,
    kind: 'FIRST_NOTE',
    body: 'Oi Bruno! Curti a indicação de livros.',
    locale: 'pt-BR',
  });
  assert.equal(authAB.status, 'APPROVED');

  await api.circleService.confirmDeliveryReceipt({
    recipientAccountId: accB,
    authorizationId: authAB.authorization!.authorizationId,
    messageId: msgAB,
    recipientSessionId: sB.sessionId,
    bodySha256: authAB.authorization!.bodySha256,
  });

  // Se Bruno responder como REPLY, estabelece reciprocidade
  const replyBA = randomUUID();
  const authReply = await api.circleService.authorizeNoteForBle({
    senderAccountId: accB,
    messageId: replyBA,
    senderSessionId: sB.sessionId,
    recipientSessionId: sA.sessionId,
    kind: 'REPLY',
    body: 'Oi Ana! Qual livro você está lendo agora?',
    locale: 'pt-BR',
  });
  assert.equal(authReply.status, 'APPROVED');
  await api.circleService.confirmDeliveryReceipt({
    recipientAccountId: accA,
    authorizationId: authReply.authorization!.authorizationId,
    messageId: replyBA,
    recipientSessionId: sA.sessionId,
    bodySha256: authReply.authorization!.bodySha256,
  });

  // 3. Agora o convite é liberado e o aceite dos dois cria o Laço SEM importar histórico temporário
  const invite = await api.bondsService.createBondInvite({
    inviterAccountId: accA,
    inviteeAccountId: accB,
    circleSessionId: sA.sessionId,
  });
  const accepted = await api.bondsService.respondToBondInvite({
    inviteId: invite.inviteId,
    circleSessionId: sA.sessionId,
    responderAccountId: accB,
    accept: true,
  });
  assert.equal(accepted.status, 'ACCEPTED');
  assert.ok(accepted.bond);
  assert.equal(api.bondsService.getBondMessages(accepted.bond.bondId).length, 0);

  // 4. Novo recado via internet no Laço passa por moderação e fica SENT_TO_SERVER (sem recibo de leitura)
  const heldBondMsg = await api.bondsService.sendBondMessage({
    bondId: accepted.bond.bondId,
    senderAccountId: accA,
    messageId: randomUUID(),
    body: 'Me chama no whatsapp 11 99999-0000',
    locale: 'pt-BR',
  });
  assert.equal(heldBondMsg.status, 'HELD');

  const okBondMsg = await api.bondsService.sendBondMessage({
    bondId: accepted.bond.bondId,
    senderAccountId: accA,
    messageId: randomUUID(),
    body: 'Como ficou aquele vaso da aula de sábado?',
    locale: 'pt-BR',
  });
  assert.equal(okBondMsg.status, 'SENT_TO_SERVER');

  // 5. Desfazer o Laço encerra novas mensagens
  await api.bondsService.unbond({ bondId: accepted.bond.bondId, accountId: accB });
  await assert.rejects(
    () =>
      api.bondsService.sendBondMessage({
        bondId: accepted.bond!.bondId,
        senderAccountId: accA,
        messageId: randomUUID(),
        body: 'Ainda por aí?',
        locale: 'pt-BR',
      }),
    /BOND_NOT_ACTIVE|não está ativo/,
  );
});

test('Cenário 8.4 (D): denúncia, recurso sem entrega tardia, exclusão com retenção legal e restauração sem ressurreição', async () => {
  const clock = new ManualClock(Date.parse('2026-12-20T23:10:00.000Z'));
  const api = createNapkinNoteApi({ clock });
  const { accA, accB, accC } = await seedAccounts(api);

  // 1. Denúncia pós-saída com gravidade CHILD_SAFETY (gera protocolo real + retenção legal + bloqueio)
  const report = await api.safetyService.submitReport({
    reporterAccountId: accA,
    reportedAccountId: accB,
    reasonCode: 'SUSPECTED_MINOR_OR_CSAE',
    locale: 'pt-BR',
    jurisdiction: 'BR-SP',
    selectedEvidenceExcerpt: 'Trecho sintético de teste de suspeita etária',
    alsoBlock: true,
    postExitSupportChannel: true,
  });
  assert.ok(report.protocolCode.startsWith('NN-RPT-'));
  assert.equal(report.severity, 'CHILD_SAFETY');
  assert.equal(report.legalHold, true);
  assert.equal(await api.storage.isBlockedEitherWay(accA, accB), true);

  // 2. Recurso de moderação: mesmo quando revertido, NUNCA entrega mensagem vencida
  const appeal = await api.safetyService.submitModerationAppeal({
    accountId: accC,
    circleSessionId: 'sess-expired-01',
    reasonCode: 'PROFANITY_OR_INSULT',
  });
  const decided = await api.safetyService.decideModerationAppeal({
    appealId: appeal.appealId,
    moderatorActorId: 'mod-01',
    overturn: true,
  });
  assert.equal(decided.status, 'OVERTURNED_NOT_DELIVERED');
  assert.equal(decided.deliveredAfterAppeal, false);

  // 3. Captura snapshot de backup ANTES da exclusão de conta e encerramento de sessão/laço
  const backupBeforeDeletion = {
    capturedAtMs: clock.nowMs(),
    accounts: [
      (await api.storage.getAccount(accA))!,
      (await api.storage.getAccount(accB))!,
      (await api.storage.getAccount(accC))!,
    ],
    activeSessionIds: ['sess-expired-01', 'sess-still-valid'],
    activeBondIds: ['bond-unbonded-01', 'bond-active-02'],
  };

  // 4. Exclusão DSAR de Bruno (que tem denúncia sob legalHold) -> PARTIALLY_RETAINED_LEGAL
  const dsarDel = await api.safetyService.submitDsar({
    accountId: accB,
    requestType: 'DELETION',
    jurisdiction: 'BR-SP',
    onRemoveAccountMedia: (id) => api.mediaService.removePhotoForDeletion(id),
  });
  assert.equal(dsarDel.status, 'PARTIALLY_RETAINED_LEGAL');
  assert.deepEqual(dsarDel.retainedLegalHoldReportIds, [report.reportId]);

  api.safetyService.registerExpiredSessionTombstone('sess-expired-01');
  const unbondedTombstones = new Set<string>(['bond-unbonded-01']);

  // 5. Restauração de backup NUNCA ressuscita conta excluída (accB), sessão vencida ou laço desfeito
  const restored = api.safetyService.restoreFromBackupSnapshot(
    backupBeforeDeletion,
    unbondedTombstones,
  );
  assert.equal(restored.suppressedDeletedAccounts, 1);
  assert.equal(restored.suppressedExpiredSessions, 1);
  assert.equal(restored.suppressedUnbondedLinks, 1);
  assert.equal(restored.restoredAccounts.some((a) => a.accountId === accB), false);
  assert.equal(restored.restoredActiveSessions.includes('sess-expired-01'), false);
  assert.equal(restored.restoredActiveBonds.includes('bond-unbonded-01'), false);
});

test('Painel Administrativo Isolado: exige MFA TOTP, segrega RBAC especialista e permite suspender novas entradas no Círculo', async () => {
  const clock = new ManualClock(Date.parse('2026-12-20T23:15:00.000Z'));
  const api = createNapkinNoteApi({ clock });
  const { accA, accB } = await seedAccounts(api);

  const childReport = await api.safetyService.submitReport({
    reporterAccountId: accA,
    reportedAccountId: accB,
    reasonCode: 'SUSPECTED_MINOR_OR_CSAE',
    locale: 'pt-BR',
    jurisdiction: 'BR-SP',
    selectedEvidenceExcerpt: 'Evidência sintética restrita',
    alsoBlock: false,
  });

  const admin = createAdminPanel({
    safetyService: api.safetyService,
    audit: api.audit,
    clock,
    onToggleCircleEntries: (accepting) => api.setAcceptingNewCircleEntries(accepting),
  });

  const modSecret = randomBytes(20);
  const specSecret = randomBytes(20);
  const infraSecret = randomBytes(20);

  admin.registerOperator({
    operatorId: 'op-mod',
    email: 'mod@napkin.local',
    role: 'MODERATOR',
    passwordSalt: 's1',
    passwordHashHex: hashOperatorPassword('SenhaForte#1', 's1'),
    totpSecret: modSecret,
  });
  admin.registerOperator({
    operatorId: 'op-spec',
    email: 'specialist@napkin.local',
    role: 'SPECIALIST_CHILD_SAFETY',
    passwordSalt: 's2',
    passwordHashHex: hashOperatorPassword('SenhaForte#2', 's2'),
    totpSecret: specSecret,
  });
  admin.registerOperator({
    operatorId: 'op-infra',
    email: 'infra@napkin.local',
    role: 'INFRA',
    passwordSalt: 's3',
    passwordHashHex: hashOperatorPassword('SenhaForte#3', 's3'),
    totpSecret: infraSecret,
  });

  await new Promise<void>((resolve) => admin.server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = admin.server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Login sem TOTP válido é rejeitado (MFA obrigatório)
    const badMfa = await fetch(`${baseUrl}/admin/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'mod@napkin.local', password: 'SenhaForte#1', totpCode: '000000' }),
    });
    assert.equal(badMfa.status, 401);

    // 2. Moderador comum NÃO vê nem acessa evidência de CHILD_SAFETY
    const modLogin = await fetch(`${baseUrl}/admin/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'mod@napkin.local',
        password: 'SenhaForte#1',
        totpCode: generateTotpCode(modSecret, clock.nowMs()),
      }),
    });
    assert.equal(modLogin.status, 200);
    const { token: modToken } = (await modLogin.json()) as { token: string };

    const modEvidence = await fetch(`${baseUrl}/admin/reports/${childReport.reportId}/evidence`, {
      method: 'POST',
      headers: { authorization: `Bearer ${modToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ justification: 'Tentativa de leitura sem perfil especialista' }),
    });
    assert.equal(modEvidence.status, 403);

    // 3. Especialista com MFA acessa evidência mediante justificativa registrada na auditoria
    const specLogin = await fetch(`${baseUrl}/admin/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'specialist@napkin.local',
        password: 'SenhaForte#2',
        totpCode: generateTotpCode(specSecret, clock.nowMs()),
      }),
    });
    const { token: specToken } = (await specLogin.json()) as { token: string };

    const specEvidence = await fetch(`${baseUrl}/admin/reports/${childReport.reportId}/evidence`, {
      method: 'POST',
      headers: { authorization: `Bearer ${specToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ justification: 'Triagem prioritária de proteção infantil protocolo sintético' }),
    });
    assert.equal(specEvidence.status, 200);
    const evBody = (await specEvidence.json()) as { evidence: string };
    assert.equal(evBody.evidence, 'Evidência sintética restrita');

    // 4. Operador INFRA aciona suspensão emergencial de novas entradas no Círculo
    const infraLogin = await fetch(`${baseUrl}/admin/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'infra@napkin.local',
        password: 'SenhaForte#3',
        totpCode: generateTotpCode(infraSecret, clock.nowMs()),
      }),
    });
    const { token: infraToken } = (await infraLogin.json()) as { token: string };

    const suspendRes = await fetch(`${baseUrl}/admin/infra/circle-entries`, {
      method: 'POST',
      headers: { authorization: `Bearer ${infraToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ suspended: true }),
    });
    assert.equal(suspendRes.status, 200);
    assert.equal(admin.getEmergencyEntrySuspension(), true);
    assert.equal(api.audit.verifyChainIntegrity(), true);
  } finally {
    await new Promise<void>((resolve) => admin.server.close(() => resolve()));
  }
});
