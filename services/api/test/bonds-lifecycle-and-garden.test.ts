import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { generateSessionKeyPair } from '../../../packages/ble-protocol/src/index.ts';
import { createNapkinNoteApi } from '../src/http/app.ts';
import { ManualClock } from '../src/ports/repositories.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

async function createEligibleAccount(
  api: ReturnType<typeof createNapkinNoteApi>,
  accountId: string,
  nickname: string,
) {
  await api.storage.saveAccount({
    accountId,
    regionCode: 'BR',
    status: 'ACTIVE',
    contactVerified: true,
    identityLevel: 'BASIC_CREDENTIAL',
    ageStatus: 'VERIFIED_18_PLUS',
    consentVersion: api.config.requiredConsentVersion,
    nickname,
    avatarId: 'nappi',
    interests: ['Cerâmica', 'Café'],
    openToDating: true,
    locale: 'pt-BR',
    hasApprovedDetailPhoto: false,
  });
}

async function formCasualBondViaCircle(
  api: ReturnType<typeof createNapkinNoteApi>,
  acc1: string,
  acc2: string,
) {
  const k1 = generateSessionKeyPair();
  const k2 = generateSessionKeyPair();
  const s1 = await api.circleService.startSession({
    accountId: acc1,
    approximateCellId: 'cell_garden_01',
    bleEphemeralPublicKeyBase64: k1.publicKeyBase64,
    explicitPresenceConsent: true,
  });
  const s2 = await api.circleService.startSession({
    accountId: acc2,
    approximateCellId: 'cell_garden_01',
    bleEphemeralPublicKeyBase64: k2.publicKeyBase64,
    explicitPresenceConsent: true,
  });

  const m1 = randomUUID();
  const a1 = await api.circleService.authorizeNoteForBle({
    senderAccountId: acc1,
    messageId: m1,
    senderSessionId: s1.sessionId,
    recipientSessionId: s2.sessionId,
    kind: 'FIRST_NOTE',
    body: 'Oi! Adorei sua caneca pintada à mão.',
    locale: 'pt-BR',
  });
  assert.equal(a1.status, 'APPROVED');
  await api.circleService.confirmDeliveryReceipt({
    recipientAccountId: acc2,
    authorizationId: a1.authorization!.authorizationId,
    messageId: m1,
    recipientSessionId: s2.sessionId,
    bodySha256: a1.authorization!.bodySha256,
  });

  const m2 = randomUUID();
  const a2 = await api.circleService.authorizeNoteForBle({
    senderAccountId: acc2,
    messageId: m2,
    senderSessionId: s2.sessionId,
    recipientSessionId: s1.sessionId,
    kind: 'REPLY',
    body: 'Obrigado! Você também gosta de cerâmica?',
    locale: 'pt-BR',
  });
  assert.equal(a2.status, 'APPROVED');
  await api.circleService.confirmDeliveryReceipt({
    recipientAccountId: acc1,
    authorizationId: a2.authorization!.authorizationId,
    messageId: m2,
    recipientSessionId: s1.sessionId,
    bodySha256: a2.authorization!.bodySha256,
  });

  const inv = await api.bondsService.createBondInvite({
    inviterAccountId: acc1,
    inviteeAccountId: acc2,
    circleSessionId: s1.sessionId,
  });
  const res = await api.bondsService.respondToBondInvite({
    inviteId: inv.inviteId,
    circleSessionId: s1.sessionId,
    responderAccountId: acc2,
    accept: true,
  });
  assert.equal(res.status, 'ACCEPTED');
  return { bond: res.bond!, s1, s2 };
}

test('ADR-007: Laço Casual (7d->7d->15d x3), limite de 3 flertes, sinalização 1/2/3 apenas em flerte mútuo e Laço de Romance exclusivo 1:1', async () => {
  const clock = new ManualClock(Date.parse('2026-12-20T12:00:00.000Z'));
  // Habilita modo Romance especificamente para testar toda a máquina de estados de Romance
  const api = createNapkinNoteApi({ clock, config: { datingModeEnabled: true } });

  const alice = '10000000-0000-4000-8000-000000000011';
  const bruno = '10000000-0000-4000-8000-000000000012';
  const caio = '10000000-0000-4000-8000-000000000013';
  const dani = '10000000-0000-4000-8000-000000000014';
  const edu = '10000000-0000-4000-8000-000000000015';

  for (const [id, nick] of [
    [alice, 'Alice'],
    [bruno, 'Bruno'],
    [caio, 'Caio'],
    [dani, 'Dani'],
    [edu, 'Edu'],
  ] as const) {
    await createEligibleAccount(api, id, nick);
  }

  // Alice forma 4 Laços Casuais de 7 dias (múltiplos permitidos)
  const ab = await formCasualBondViaCircle(api, alice, bruno);
  const ac = await formCasualBondViaCircle(api, alice, caio);
  const ad = await formCasualBondViaCircle(api, alice, dani);
  const ae = await formCasualBondViaCircle(api, alice, edu);

  assert.equal(ab.bond.bondType, 'CASUAL');
  assert.equal(ab.bond.lifecycleStep, 'CASUAL_INITIAL_7D');

  // Alice pode flertar com até 3 contatos (Bruno, Caio, Dani); o 4º (Edu) é bloqueado!
  await api.bondsService.setCasualFlirtIntent({ bondId: ab.bond.bondId, accountId: alice, flirting: true });
  await api.bondsService.setCasualFlirtIntent({ bondId: ac.bond.bondId, accountId: alice, flirting: true });
  await api.bondsService.setCasualFlirtIntent({ bondId: ad.bond.bondId, accountId: alice, flirting: true });

  await assert.rejects(
    () => api.bondsService.setCasualFlirtIntent({ bondId: ae.bond.bondId, accountId: alice, flirting: true }),
    /MAX_FLIRT_CANDIDATES_REACHED|limite máximo de 3/,
  );

  // Antes de Bruno também flertar com Alice, sinalização de candidatos NÃO aparece (só entre quem flerta mutuamente!)
  const brunoViewBeforeMutual = api.bondsService.getBondViewForUser(ab.bond.bondId, bruno);
  assert.equal(brunoViewBeforeMutual.isMutualFlirt, false);
  assert.equal(brunoViewBeforeMutual.peerRomanceCandidateCount, null);

  // Quando Bruno também ativa flerte no Laço Casual com Alice, vê exatamente que Alice tem 3 candidatos (sem conteúdo/nomes!)
  const brunoViewMutual = await api.bondsService.setCasualFlirtIntent({
    bondId: ab.bond.bondId,
    accountId: bruno,
    flirting: true,
  });
  assert.equal(brunoViewMutual.isMutualFlirt, true);
  assert.equal(brunoViewMutual.peerRomanceCandidateCount, 3);

  // Edu (que não flerta mutuamente com Alice) NÃO vê a contagem de candidatos de Alice
  const eduView = api.bondsService.getBondViewForUser(ae.bond.bondId, edu);
  assert.equal(eduView.peerRomanceCandidateCount, null);

  // Tentar evoluir para Romance antes das 3 renovações de 15 dias -> bloqueado
  await assert.rejects(
    () =>
      api.bondsService.evolveCasualBond({
        bondId: ab.bond.bondId,
        targetType: 'ROMANCE',
        confirmedByAccountIds: [alice, bruno],
      }),
    /ROMANCE_REQUIRES_THREE_15D_RENEWALS|3 renovações de 15 dias/,
  );

  // Percorre exatamente o ciclo: 7d -> +7d -> +15d (#1) -> +15d (#2) -> +15d (#3)
  clock.advanceMs(6 * DAY_MS);
  const r1 = await api.bondsService.renewBond({ bondId: ab.bond.bondId, confirmedByAccountIds: [alice, bruno] });
  assert.equal(r1.bond.lifecycleStep, 'CASUAL_RENEWAL_7D');

  clock.advanceMs(6 * DAY_MS);
  const r2 = await api.bondsService.renewBond({ bondId: ab.bond.bondId, confirmedByAccountIds: [alice, bruno] });
  assert.equal(r2.bond.lifecycleStep, 'CASUAL_RENEWAL_15D_1');

  clock.advanceMs(14 * DAY_MS);
  const r3 = await api.bondsService.renewBond({ bondId: ab.bond.bondId, confirmedByAccountIds: [alice, bruno] });
  assert.equal(r3.bond.lifecycleStep, 'CASUAL_RENEWAL_15D_2');

  clock.advanceMs(14 * DAY_MS);
  const r4 = await api.bondsService.renewBond({ bondId: ab.bond.bondId, confirmedByAccountIds: [alice, bruno] });
  assert.equal(r4.bond.lifecycleStep, 'CASUAL_RENEWAL_15D_3');
  assert.equal(r4.bond.casual15dRenewals, 3);

  // Não pode renovar 4ª vez como Casual; precisa decidir evoluir para Amizade ou Romance
  await assert.rejects(
    () => api.bondsService.renewBond({ bondId: ab.bond.bondId, confirmedByAccountIds: [alice, bruno] }),
    { code: 'CASUAL_EVOLUTION_DECISION_REQUIRED' },
  );

  // Alice e Bruno firmam Laço de Romance exclusivo (1:1)
  const romance = await api.bondsService.evolveCasualBond({
    bondId: ab.bond.bondId,
    targetType: 'ROMANCE',
    romanceStage: 'DATING',
    confirmedByAccountIds: [alice, bruno],
    locale: 'pt-BR',
  });
  assert.equal(romance.bond.bondType, 'ROMANCE');
  assert.equal(romance.bond.romanceStage, 'DATING');
  assert.equal(romance.bond.lifecycleStep, 'ROMANCE_30D');
  assert.equal(romance.cancelledOtherFlirtsCount, 2); // Cancelou flertes de Alice com Caio e Dani!
  assert.ok(romance.celebrationSuggestions.length >= 2);
  assert.equal(api.bondsService.countActiveFlirtCandidates(alice), 0);

  // Terceiro (Caio) tenta enviar mensagem romântica no Laço Casual para Alice -> BLOQUEADO!
  // Renova ac rapidamente para manter ativo após avanço do relógio
  const newSessionAlice = await api.circleService.startSession({
    accountId: alice,
    approximateCellId: 'cell_garden_02',
    bleEphemeralPublicKeyBase64: generateSessionKeyPair().publicKeyBase64,
    explicitPresenceConsent: true,
  });
  const newSessionCaio = await api.circleService.startSession({
    accountId: caio,
    approximateCellId: 'cell_garden_02',
    bleEphemeralPublicKeyBase64: generateSessionKeyPair().publicKeyBase64,
    explicitPresenceConsent: true,
  });

  // Terceiro (Caio) tenta enviar recado romântico no CÍRCULO para Alice -> BLOQUEADO por exclusividade do Romance!
  const circleRomanticAttempt = await api.circleService.authorizeNoteForBle({
    senderAccountId: caio,
    messageId: randomUUID(),
    senderSessionId: newSessionCaio.sessionId,
    recipientSessionId: newSessionAlice.sessionId,
    kind: 'FIRST_NOTE',
    body: 'Alice, estou apaixonado por você, quero namorar você!',
    locale: 'pt-BR',
  });
  assert.equal(circleRomanticAttempt.status, 'HELD');
  assert.equal(circleRomanticAttempt.moderationFeedback?.reasonCode, 'RECIPIENT_IN_EXCLUSIVE_ROMANCE_BOND');

  // Entre Alice e Bruno (o casal), mensagem romântica É permitida normalmente!
  const coupleRomanticMsg = await api.bondsService.sendBondMessage({
    bondId: romance.bond.bondId,
    senderAccountId: alice,
    messageId: randomUUID(),
    body: 'Meu amor, obrigado por celebrar este mês comigo!',
    locale: 'pt-BR',
  });
  assert.equal(coupleRomanticMsg.status, 'SENT_TO_SERVER');

  // Renovação de 30 dias do Laço de Romance devolve sugestões de celebração + evolução para Noivado e Casamento
  clock.advanceMs(29 * DAY_MS);
  const renewedRomance = await api.bondsService.renewBond({
    bondId: romance.bond.bondId,
    confirmedByAccountIds: [alice, bruno],
    locale: 'pt-BR',
    celebrationNoteAccepted: true,
  });
  assert.equal(renewedRomance.bond.lifecycleStep, 'ROMANCE_30D');
  assert.ok(renewedRomance.celebrationSuggestions.length >= 2);

  const engaged = await api.bondsService.updateRomanceStage({
    bondId: romance.bond.bondId,
    newStage: 'ENGAGED',
    confirmedByAccountIds: [alice, bruno],
  });
  assert.equal(engaged.romanceStage, 'ENGAGED');

  const married = await api.bondsService.updateRomanceStage({
    bondId: romance.bond.bondId,
    newStage: 'MARRIED',
    confirmedByAccountIds: [alice, bruno],
  });
  assert.equal(married.romanceStage, 'MARRIED');
});

test('ADR-007: Laço de Amizade (múltiplos, 30d, sem conteúdo romântico) e Gamificação "Regar a Plantinha" (fortalece e enfraquece)', async () => {
  const clock = new ManualClock(Date.parse('2026-12-20T12:00:00.000Z'));
  const api = createNapkinNoteApi({ clock });

  const lia = '20000000-0000-4000-8000-000000000021';
  const sol = '20000000-0000-4000-8000-000000000022';
  const bia = '20000000-0000-4000-8000-000000000023';

  await createEligibleAccount(api, lia, 'Lia');
  await createEligibleAccount(api, sol, 'Sol');
  await createEligibleAccount(api, bia, 'Bia');

  const ls = await formCasualBondViaCircle(api, lia, sol);
  const lb = await formCasualBondViaCircle(api, lia, bia);

  // Avança ambos os Laços Casuais até 1ª renovação de 15 dias e evolui ambos para Laço de Amizade (múltiplos!)
  for (const pair of [
    { bondId: ls.bond.bondId, users: [lia, sol] as [string, string] },
    { bondId: lb.bond.bondId, users: [lia, bia] as [string, string] },
  ]) {
    await api.bondsService.renewBond({ bondId: pair.bondId, confirmedByAccountIds: pair.users }); // +7d
    await api.bondsService.renewBond({ bondId: pair.bondId, confirmedByAccountIds: pair.users }); // +15d #1
    const evolved = await api.bondsService.evolveCasualBond({
      bondId: pair.bondId,
      targetType: 'FRIENDSHIP',
      confirmedByAccountIds: pair.users,
    });
    assert.equal(evolved.bond.bondType, 'FRIENDSHIP');
    assert.equal(evolved.bond.lifecycleStep, 'FRIENDSHIP_30D');
  }

  // Em Laço de Amizade, conteúdo romântico é PROIBIDO!
  const romanticInFriendship = await api.bondsService.sendBondMessage({
    bondId: ls.bond.bondId,
    senderAccountId: lia,
    messageId: randomUUID(),
    body: 'Sol, estou apaixonada por você, quero namorar você!',
    locale: 'pt-BR',
  });
  assert.equal(romanticInFriendship.status, 'HELD');
  assert.equal(
    romanticInFriendship.moderationFeedback.reasonCode,
    'ROMANTIC_CONTENT_NOT_ALLOWED_IN_FRIENDSHIP',
  );

  // Regando a plantinha com recadinhos gentis + conteúdo positivo + reciprocidade + reação positiva privada
  const m1 = randomUUID();
  const s1 = await api.bondsService.sendBondMessage({
    bondId: ls.bond.bondId,
    senderAccountId: lia,
    messageId: m1,
    body: 'Obrigado pela dica da argila, Sol! Me ajudou demais.',
    locale: 'pt-BR',
  });
  assert.equal(s1.status, 'SENT_TO_SERVER');
  assert.equal(s1.message.positiveContentKind, 'GRATITUDE');
  assert.ok(s1.pointsAwarded >= 7); // 4 base + 3 gratidão

  // Sol reage positivamente em privado ("Alegrou meu dia") -> aumenta pontos da plantinha e de Lia!
  const react1 = await api.bondsService.recordPositiveReaction({
    bondId: ls.bond.bondId,
    messageId: m1,
    reactorAccountId: sol,
    reactionCode: 'WARMED_MY_HEART',
  });
  assert.equal(react1.senderCareProgress.positiveReactionsReceived, 1);
  assert.ok(react1.garden.cultivationPoints >= 24);

  // Sol responde com encorajamento (reciprocidade + conteúdo positivo!) -> sobe de SEMENTE para BROTO!
  const s2 = await api.bondsService.sendBondMessage({
    bondId: ls.bond.bondId,
    senderAccountId: sol,
    messageId: randomUUID(),
    body: 'Força na próxima peça, Lia! Estou torcendo por você!',
    locale: 'pt-BR',
  });
  assert.equal(s2.status, 'SENT_TO_SERVER');
  assert.equal(s2.garden.plantStage, 'BROTO');

  // Teto anti-spam diário (3 regas pontuáveis/dia por laço): 4ª mensagem no mesmo dia (respeitando cadência) dá 0 pontos extras
  clock.advanceMs(4 * 60 * 1000);
  await api.bondsService.sendBondMessage({
    bondId: ls.bond.bondId,
    senderAccountId: lia,
    messageId: randomUUID(),
    body: 'Como foi seu dia hoje?',
    locale: 'pt-BR',
  });
  clock.advanceMs(4 * 60 * 1000);
  const spamCheck = await api.bondsService.sendBondMessage({
    bondId: ls.bond.bondId,
    senderAccountId: sol,
    messageId: randomUUID(),
    body: 'Tudo ótimo por aqui!',
    locale: 'pt-BR',
  });
  assert.equal(spamCheck.status, 'SENT_TO_SERVER');
  assert.equal(spamCheck.pointsAwarded, 0);

  // Enfraquecimento por inatividade: 12 dias sem recadinhos reduz vitalidade e sinaliza needsWatering=true
  clock.advanceMs(12 * DAY_MS);
  const weakenedView = api.bondsService.getBondViewForUser(ls.bond.bondId, lia);
  assert.ok(weakenedView.bond.garden.vitalityScore < 40);
  assert.equal(weakenedView.bond.garden.needsWatering, true);

  // Voltar a trocar recadinhos recupera vitalidade da plantinha!
  const recovered = await api.bondsService.sendBondMessage({
    bondId: ls.bond.bondId,
    senderAccountId: lia,
    messageId: randomUUID(),
    body: 'Lembrei de você hoje! Espero que esteja bem.',
    locale: 'pt-BR',
  });
  assert.equal(recovered.status, 'SENT_TO_SERVER');
  assert.ok(recovered.garden.vitalityScore > weakenedView.bond.garden.vitalityScore);
});
