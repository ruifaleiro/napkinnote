import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { generateSessionKeyPair } from '../../../packages/ble-protocol/src/index.ts';
import { createNapkinNoteApi } from '../src/http/app.ts';
import { ManualClock } from '../src/ports/repositories.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

async function createAccount(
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
    interests: ['Café', 'Livros'],
    openToDating: true,
    locale: 'pt-BR',
    hasApprovedDetailPhoto: false,
  });
}

async function formCasualBond(
  api: ReturnType<typeof createNapkinNoteApi>,
  acc1: string,
  acc2: string,
) {
  const s1 = await api.circleService.startSession({
    accountId: acc1,
    approximateCellId: 'cell_rules_01',
    bleEphemeralPublicKeyBase64: generateSessionKeyPair().publicKeyBase64,
    explicitPresenceConsent: true,
  });
  const s2 = await api.circleService.startSession({
    accountId: acc2,
    approximateCellId: 'cell_rules_01',
    bleEphemeralPublicKeyBase64: generateSessionKeyPair().publicKeyBase64,
    explicitPresenceConsent: true,
  });

  const m1 = randomUUID();
  const a1 = await api.circleService.authorizeNoteForBle({
    senderAccountId: acc1,
    messageId: m1,
    senderSessionId: s1.sessionId,
    recipientSessionId: s2.sessionId,
    kind: 'FIRST_NOTE',
    category: 'FRIENDSHIP',
    body: 'Oi! Tudo bem? Adorei sua indicação de livro.',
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
    category: 'FRIENDSHIP',
    body: 'Tudo ótimo! Que livro você está lendo agora?',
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
  return res.bond!;
}

test('ADR-008: 4 tipos de recadinho (Amizade, Familiar, Flerte, Romance) + checagem semântica pela IA + barrinhas de progressão', async () => {
  const clock = new ManualClock(Date.parse('2026-12-21T00:00:00.000Z'));
  const api = createNapkinNoteApi({ clock, config: { datingModeEnabled: true } });

  const clara = '30000000-0000-4000-8000-000000000001';
  const pedro = '30000000-0000-4000-8000-000000000002';
  const lucas = '30000000-0000-4000-8000-000000000003';
  const sofia = '30000000-0000-4000-8000-000000000004';

  await createAccount(api, clara, 'Clara');
  await createAccount(api, pedro, 'Pedro');
  await createAccount(api, lucas, 'Lucas');
  await createAccount(api, sofia, 'Sofia');

  const bondCP = await formCasualBond(api, clara, pedro);
  const bondCS = await formCasualBond(api, clara, sofia);

  // 1. Ativa flerte mútuo entre Clara e Pedro -> barrinha de flerte aparece para Clara (self), para Pedro e para Lucas (pretendente)!
  await api.bondsService.setCasualFlirtIntent({ bondId: bondCP.bondId, accountId: clara, flirting: true });
  await api.bondsService.setCasualFlirtIntent({ bondId: bondCP.bondId, accountId: pedro, flirting: true });

  const selfProgress = api.bondsService.getFlirtProgressForViewer({
    targetAccountId: clara,
    viewerAccountId: clara,
    bondId: bondCP.bondId,
  });
  assert.equal(selfProgress.isFlirtingActive, true);
  assert.ok(selfProgress.flirtProgressBar);
  assert.equal(selfProgress.flirtProgressBar.kind, 'FLIRT');
  assert.equal(selfProgress.flirtProgressBar.visibleTo, 'SELF_AND_FLIRT_PARTNER_OR_PROSPECT');

  const prospectProgress = api.bondsService.getFlirtProgressForViewer({
    targetAccountId: clara,
    viewerAccountId: lucas,
  });
  assert.equal(prospectProgress.isFlirtingActive, true);
  assert.ok(prospectProgress.flirtProgressBar);
  assert.equal(prospectProgress.activeCandidateSlotsUsed, 1);
  assert.equal(prospectProgress.canViewerFlirtWithTarget, true);

  // 2. Checagem semântica pela IA: marcar tipo FAMILY ou FRIENDSHIP mas escrever flerte/romance -> BLOQUEADO!
  const disguisedFlirt = await api.bondsService.sendBondMessage({
    bondId: bondCP.bondId,
    senderAccountId: clara,
    messageId: randomUUID(),
    category: 'FAMILY',
    body: 'Seu sorriso me encantou, estou flertando com você!',
    locale: 'pt-BR',
  });
  assert.equal(disguisedFlirt.status, 'HELD');
  assert.equal(disguisedFlirt.moderationFeedback.reasonCode, 'CATEGORY_CONTENT_MISMATCH');

  // Marcar FLIRT com texto gentil de flerte -> APROVADO!
  const validFlirt = await api.bondsService.sendBondMessage({
    bondId: bondCP.bondId,
    senderAccountId: clara,
    messageId: randomUUID(),
    category: 'FLIRT',
    body: 'Seu sorriso me encantou hoje, obrigado pela companhia!',
    locale: 'pt-BR',
  });
  assert.equal(validFlirt.status, 'SENT_TO_SERVER');
  assert.equal(validFlirt.message.category, 'FLIRT');

  // Marcar FLIRT mas enviar texto formal de Romance -> CATEGORY_CONTENT_MISMATCH
  const romanceDisguisedAsFlirt = await api.bondsService.sendBondMessage({
    bondId: bondCP.bondId,
    senderAccountId: pedro,
    messageId: randomUUID(),
    category: 'FLIRT',
    body: 'Meu amor, casa comigo logo!',
    locale: 'pt-BR',
  });
  assert.equal(romanceDisguisedAsFlirt.status, 'HELD');
  assert.equal(romanceDisguisedAsFlirt.moderationFeedback.reasonCode, 'CATEGORY_CONTENT_MISMATCH');

  // 3. Evolui Clara + Sofia para Laço de Amizade -> aceita FAMILY e FRIENDSHIP, bloqueia FLIRT/ROMANCE e exibe barrinha de Amizade!
  await api.bondsService.renewBond({ bondId: bondCS.bondId, confirmedByAccountIds: [clara, sofia] });
  await api.bondsService.renewBond({ bondId: bondCS.bondId, confirmedByAccountIds: [clara, sofia] });
  await api.bondsService.evolveCasualBond({
    bondId: bondCS.bondId,
    targetType: 'FRIENDSHIP',
    confirmedByAccountIds: [clara, sofia],
  });

  const familyNoteInFriendship = await api.bondsService.sendBondMessage({
    bondId: bondCS.bondId,
    senderAccountId: clara,
    messageId: randomUUID(),
    category: 'FAMILY',
    body: 'Bom dia! Como está sua família nesta semana?',
    locale: 'pt-BR',
  });
  assert.equal(familyNoteInFriendship.status, 'SENT_TO_SERVER');
  assert.equal(familyNoteInFriendship.message.category, 'FAMILY');

  await assert.rejects(
    () =>
      api.bondsService.sendBondMessage({
        bondId: bondCS.bondId,
        senderAccountId: clara,
        messageId: randomUUID(),
        category: 'FLIRT',
        body: 'Oi Sofia!',
        locale: 'pt-BR',
      }),
    { code: 'NOTE_CATEGORY_NOT_ALLOWED_IN_BOND' },
  );

  const friendshipView = api.bondsService.getBondViewForUser(bondCS.bondId, clara);
  assert.ok(friendshipView.friendshipProgressBar);
  assert.equal(friendshipView.friendshipProgressBar.kind, 'FRIENDSHIP');
  assert.equal(friendshipView.flirtProgressBar, null);
  assert.equal(friendshipView.romanceProgressBar, null);

  // 4. Evolui Clara + Pedro para Laço de Romance -> aceita categoria ROMANCE e exibe barrinha de Romance!
  for (let i = 0; i < 4; i += 1) {
    clock.advanceMs(5 * DAY_MS);
    await api.bondsService.renewBond({ bondId: bondCP.bondId, confirmedByAccountIds: [clara, pedro] });
  }
  await api.bondsService.evolveCasualBond({
    bondId: bondCP.bondId,
    targetType: 'ROMANCE',
    romanceStage: 'DATING',
    confirmedByAccountIds: [clara, pedro],
  });

  const romanceNote = await api.bondsService.sendBondMessage({
    bondId: bondCP.bondId,
    senderAccountId: pedro,
    messageId: randomUUID(),
    category: 'ROMANCE',
    body: 'Meu amor, obrigado por cada momento deste mês!',
    locale: 'pt-BR',
  });
  assert.equal(romanceNote.status, 'SENT_TO_SERVER');
  assert.equal(romanceNote.message.category, 'ROMANCE');

  const romanceView = api.bondsService.getBondViewForUser(bondCP.bondId, pedro);
  assert.ok(romanceView.romanceProgressBar);
  assert.equal(romanceView.romanceProgressBar.kind, 'ROMANCE');
  assert.equal(romanceView.flirtProgressBar, null);
  assert.ok(romanceView.romanceProgressBar.percent > 0);
});

test('ADR-008: Motor Plugável de Regras permite adicionar, alterar, desativar, retirar e fazer rollback protegendo invariantes de segurança', async () => {
  const clock = new ManualClock(Date.parse('2026-12-21T01:00:00.000Z'));
  const api = createNapkinNoteApi({ clock, config: { datingModeEnabled: true } });

  const u1 = '40000000-0000-4000-8000-000000000001';
  const u2 = '40000000-0000-4000-8000-000000000002';
  const u3 = '40000000-0000-4000-8000-000000000003';
  const u4 = '40000000-0000-4000-8000-000000000004';

  await createAccount(api, u1, 'U1');
  await createAccount(api, u2, 'U2');
  await createAccount(api, u3, 'U3');
  await createAccount(api, u4, 'U4');

  const b12 = await formCasualBond(api, u1, u2);
  const b13 = await formCasualBond(api, u1, u3);
  const b14 = await formCasualBond(api, u1, u4);

  // 1. ALTERAR regra em runtime: reduz limite de flertes de 3 para 2
  api.rulesRegistry.updateConfig({ bonds: { maxFlirtCandidates: 2 } }, 'owner-1');
  await api.bondsService.setCasualFlirtIntent({ bondId: b12.bondId, accountId: u1, flirting: true });
  await api.bondsService.setCasualFlirtIntent({ bondId: b13.bondId, accountId: u1, flirting: true });
  await assert.rejects(
    () => api.bondsService.setCasualFlirtIntent({ bondId: b14.bondId, accountId: u1, flirting: true }),
    { code: 'MAX_FLIRT_CANDIDATES_REACHED' },
  );

  // 2. ROLLBACK instantâneo: volta para o limite 3 e aceita o 3º flerte!
  api.rulesRegistry.rollbackConfig('owner-1');
  await api.bondsService.setCasualFlirtIntent({ bondId: b14.bondId, accountId: u1, flirting: true });
  assert.equal(api.bondsService.countActiveFlirtCandidates(u1), 3);

  // 3. ADICIONAR nova regra de negócio customizada (exigir 60 pts de plantinha para evoluir para Amizade)
  api.rulesRegistry.registerRule(
    {
      id: 'custom-min-60-pts-friendship',
      name: 'Exigir 60 pontos para Amizade',
      scope: 'BOND_EVOLUTION',
      priority: 10,
      enabled: true,
      description: 'Regra customizada adicionada pelo proprietário.',
      evaluate: (ctx: { targetType: string; cultivationPoints: number }) => {
        if (ctx.targetType === 'FRIENDSHIP' && ctx.cultivationPoints < 60) {
          return {
            allowed: false,
            code: 'CUSTOM_MIN_GARDEN_POINTS',
            message: 'Precisam de 60 pontos na plantinha antes de evoluir.',
          };
        }
        return { allowed: true };
      },
    },
    'owner-1',
  );

  await api.bondsService.renewBond({ bondId: b12.bondId, confirmedByAccountIds: [u1, u2] });
  await api.bondsService.renewBond({ bondId: b12.bondId, confirmedByAccountIds: [u1, u2] });

  await assert.rejects(
    () =>
      api.bondsService.evolveCasualBond({
        bondId: b12.bondId,
        targetType: 'FRIENDSHIP',
        confirmedByAccountIds: [u1, u2],
      }),
    { code: 'CUSTOM_MIN_GARDEN_POINTS' },
  );

  // 4. DESATIVAR e RETIRAR a regra customizada -> evolução liberada imediatamente!
  api.rulesRegistry.setRuleEnabled('custom-min-60-pts-friendship', false, 'owner-1');
  api.rulesRegistry.removeRule('custom-min-60-pts-friendship', 'owner-1');
  const evolved = await api.bondsService.evolveCasualBond({
    bondId: b12.bondId,
    targetType: 'FRIENDSHIP',
    confirmedByAccountIds: [u1, u2],
  });
  assert.equal(evolved.bond.bondType, 'FRIENDSHIP');

  // 5. INVARIANTE DE SEGURANÇA não pode ser desativado nem removido!
  assert.throws(
    () => api.rulesRegistry.setRuleEnabled('safety-invariant-no-bypass', false, 'owner-1'),
    { code: 'SAFETY_INVARIANT_PROTECTED' },
  );
  assert.throws(
    () => api.rulesRegistry.removeRule('safety-invariant-no-bypass', 'owner-1'),
    { code: 'SAFETY_INVARIANT_PROTECTED' },
  );

  assert.equal(api.audit.verifyChainIntegrity(), true);
});
