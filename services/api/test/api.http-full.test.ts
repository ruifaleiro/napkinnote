import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { generateSessionKeyPair } from '../../../packages/ble-protocol/src/crypto.ts';
import { createNapkinNoteApi } from '../src/http/app.ts';
import { DEFAULT_APP_CONFIG, type AccountRecord } from '../src/domain/types.ts';
import { ManualClock } from '../src/ports/repositories.ts';

function makeAccount(id: string, nickname: string): AccountRecord {
  return {
    accountId: id,
    regionCode: 'BR',
    status: 'ACTIVE',
    contactVerified: true,
    identityLevel: 'VERIFIED_EXTERNAL',
    ageStatus: 'VERIFIED_18_PLUS',
    consentVersion: DEFAULT_APP_CONFIG.requiredConsentVersion,
    nickname,
    avatarId: 'nappi',
    interests: ['café', 'leitura'],
    openToDating: false,
    locale: 'pt-BR',
    hasApprovedDetailPhoto: false,
  };
}

async function httpJson(
  baseUrl: string,
  method: string,
  path: string,
  token?: string,
  body?: unknown,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, json };
}

test('API HTTP completa (Etapas 3/4): perfil, regras, laços, categorias + IA, reações, denúncias, recursos e DSAR', async () => {
  const clock = new ManualClock(Date.UTC(2026, 11, 22, 18, 0, 0));
  const api = createNapkinNoteApi({ clock });

  await api.storage.saveAccount(makeAccount('acc-ana', 'Ana'));
  await api.storage.saveAccount(makeAccount('acc-bruno', 'Bruno'));

  await new Promise<void>((resolve) => api.server.listen(0, '127.0.0.1', resolve));
  const addr = api.server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Perfil + moderação de apelido + leitura de regras plugáveis
    const profileRes = await httpJson(baseUrl, 'GET', '/v1/profile', 'dev:acc-ana');
    assert.equal(profileRes.status, 200);
    assert.equal(profileRes.json.nickname, 'Ana');

    const badNickRes = await httpJson(baseUrl, 'PUT', '/v1/profile', 'dev:acc-ana', {
      nickname: 'whatsapp 11999998888',
    });
    assert.equal(badNickRes.status, 400);
    assert.equal(badNickRes.json.code, 'NICKNAME_MODERATED');

    const goodNickRes = await httpJson(baseUrl, 'PUT', '/v1/profile', 'dev:acc-ana', {
      nickname: 'Ana Clara',
      avatarId: 'notty',
      interests: ['café', 'música'],
    });
    assert.equal(goodNickRes.status, 200);
    assert.equal(goodNickRes.json.nickname, 'Ana Clara');

    const rulesRes = await httpJson(baseUrl, 'GET', '/v1/rules', 'dev:acc-ana');
    assert.equal(rulesRes.status, 200);
    assert.ok(Array.isArray(rulesRes.json.activeRules));

    // 2. Sessões no Círculo + troca recíproca com categoria FRIENDSHIP -> convite de Laço
    const keyAna = generateSessionKeyPair();
    const keyBruno = generateSessionKeyPair();

    const sAna = await httpJson(baseUrl, 'POST', '/v1/circle/sessions', 'dev:acc-ana', {
      approximateCellId: 'cell-br-sp-centro',
      bleEphemeralPublicKeyBase64: keyAna.publicKeyBase64,
      explicitPresenceConsent: true,
    });
    const sBruno = await httpJson(baseUrl, 'POST', '/v1/circle/sessions', 'dev:acc-bruno', {
      approximateCellId: 'cell-br-sp-centro',
      bleEphemeralPublicKeyBase64: keyBruno.publicKeyBase64,
      explicitPresenceConsent: true,
    });
    assert.equal(sAna.status, 201);
    assert.equal(sBruno.status, 201);

    const anaSessionId = String(sAna.json.sessionId);
    const brunoSessionId = String(sBruno.json.sessionId);
    const brunoTokenPrefix16 = String(sBruno.json.rotatingBleToken).slice(0, 16);

    // Valida descoberta cross-OS Android <-> iPhone usando prefixo opaco de 16 hex
    const nearbyRes = await httpJson(baseUrl, 'POST', '/v1/circle/nearby', 'dev:acc-ana', {
      sessionId: anaSessionId,
      observedBleTokens: [brunoTokenPrefix16],
    });
    assert.equal(nearbyRes.status, 200);
    const nearbyPeers = nearbyRes.json.peers as Array<Record<string, unknown>>;
    assert.equal(nearbyPeers.length, 1);
    assert.equal(nearbyPeers[0]!.sessionId, brunoSessionId);
    assert.equal(nearbyPeers[0]!.observedBleToken, brunoTokenPrefix16);

    const msg1Id = randomUUID();
    const msg1Body = 'Oi Bruno! Esse livro de poesia que você está lendo é bom?';
    const auth1 = await httpJson(baseUrl, 'POST', '/v1/notes/authorize', 'dev:acc-ana', {
      messageId: msg1Id,
      senderSessionId: anaSessionId,
      recipientSessionId: brunoSessionId,
      kind: 'FIRST_NOTE',
      category: 'FRIENDSHIP',
      body: msg1Body,
      locale: 'pt-BR',
    });
    assert.equal(auth1.status, 200);
    assert.equal(auth1.json.status, 'APPROVED');
    const auth1Obj = auth1.json.authorization as Record<string, unknown>;

    const receipt1 = await httpJson(baseUrl, 'POST', '/v1/notes/receipts', 'dev:acc-bruno', {
      authorizationId: auth1Obj.authorizationId,
      messageId: msg1Id,
      recipientSessionId: brunoSessionId,
      bodySha256: createHash('sha256').update(msg1Body, 'utf8').digest('hex'),
    });
    assert.equal(receipt1.status, 200);

    const msg2Id = randomUUID();
    const msg2Body = 'Sim! É muito bonito, depois te indico o autor.';
    const auth2 = await httpJson(baseUrl, 'POST', '/v1/notes/authorize', 'dev:acc-bruno', {
      messageId: msg2Id,
      senderSessionId: brunoSessionId,
      recipientSessionId: anaSessionId,
      kind: 'REPLY',
      category: 'FRIENDSHIP',
      body: msg2Body,
      locale: 'pt-BR',
    });
    assert.equal(auth2.status, 200);
    assert.equal(auth2.json.status, 'APPROVED');
    const auth2Obj = auth2.json.authorization as Record<string, unknown>;

    const receipt2 = await httpJson(baseUrl, 'POST', '/v1/notes/receipts', 'dev:acc-ana', {
      authorizationId: auth2Obj.authorizationId,
      messageId: msg2Id,
      recipientSessionId: anaSessionId,
      bodySha256: createHash('sha256').update(msg2Body, 'utf8').digest('hex'),
    });
    assert.equal(receipt2.status, 200);

    // 3. Convite e criação de Laço Casual + envio de recadinho no Laço + checagem semântica + reação positiva
    const inviteRes = await httpJson(baseUrl, 'POST', '/v1/bonds/invites', 'dev:acc-ana', {
      inviteeAccountId: 'acc-bruno',
      circleSessionId: anaSessionId,
    });
    assert.equal(inviteRes.status, 201);
    const inviteId = String(inviteRes.json.inviteId);

    const acceptRes = await httpJson(
      baseUrl,
      'POST',
      `/v1/bonds/invites/${inviteId}/respond`,
      'dev:acc-bruno',
      { circleSessionId: anaSessionId, accept: true },
    );
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.json.status, 'ACCEPTED');
    const bondId = String((acceptRes.json.bond as Record<string, unknown>).bondId);

    const listBondsRes = await httpJson(baseUrl, 'GET', '/v1/bonds', 'dev:acc-ana');
    assert.equal(listBondsRes.status, 200);
    assert.equal((listBondsRes.json.bonds as unknown[]).length, 1);

    // Mensagem marcada como FRIENDSHIP com texto romântico deve ficar retida pela checagem semântica da IA
    const mismatchRes = await httpJson(baseUrl, 'POST', `/v1/bonds/${bondId}/messages`, 'dev:acc-ana', {
      messageId: randomUUID(),
      category: 'FRIENDSHIP',
      body: 'Estou apaixonada por você, quero te beijar meu amor!',
      locale: 'pt-BR',
    });
    assert.equal(mismatchRes.status, 200);
    assert.equal(mismatchRes.json.status, 'HELD');

    // Mensagem gentil de amizade deve ser aceita e regar a plantinha
    const bondMsgId = randomUUID();
    const sentBondMsg = await httpJson(baseUrl, 'POST', `/v1/bonds/${bondId}/messages`, 'dev:acc-ana', {
      messageId: bondMsgId,
      category: 'FRIENDSHIP',
      body: 'Obrigado pela conversa gentil de hoje, foi ótimo trocar ideias sobre livros!',
      locale: 'pt-BR',
    });
    assert.equal(sentBondMsg.status, 201);
    assert.equal(sentBondMsg.json.status, 'SENT_TO_SERVER');

    const msgsRes = await httpJson(baseUrl, 'GET', `/v1/bonds/${bondId}/messages`, 'dev:acc-bruno');
    assert.equal(msgsRes.status, 200);
    assert.equal((msgsRes.json.messages as unknown[]).length, 1);

    const reactRes = await httpJson(baseUrl, 'POST', `/v1/bonds/${bondId}/reactions`, 'dev:acc-bruno', {
      messageId: bondMsgId,
      reactionCode: 'GRATEFUL',
    });
    assert.equal(reactRes.status, 200);
    assert.ok(Number((reactRes.json.garden as Record<string, unknown>).cultivationPoints) > 0);

    // Silenciar e desfazer laço
    const muteRes = await httpJson(baseUrl, 'POST', `/v1/bonds/${bondId}/mute`, 'dev:acc-ana', {
      muted: true,
    });
    assert.equal(muteRes.status, 200);

    const unbondRes = await httpJson(baseUrl, 'DELETE', `/v1/bonds/${bondId}`, 'dev:acc-ana');
    assert.equal(unbondRes.status, 200);
    assert.equal(unbondRes.json.unbonded, true);

    // 4. Recurso de moderação (NN-APL-*) + Denúncia real (NN-RPT-*) + DSAR Export & Exclusão com retenção legal
    const appealRes = await httpJson(baseUrl, 'POST', '/v1/moderation/appeals', 'dev:acc-ana', {
      circleSessionId: anaSessionId,
      reasonCode: 'CATEGORY_CONTENT_MISMATCH',
    });
    assert.equal(appealRes.status, 201);
    assert.match(String(appealRes.json.protocolCode), /^NN-APL-/);

    const appealGetRes = await httpJson(
      baseUrl,
      'GET',
      `/v1/moderation/appeals/${String(appealRes.json.appealId)}`,
      'dev:acc-ana',
    );
    assert.equal(appealGetRes.status, 200);
    assert.equal(appealGetRes.json.deliveredAfterAppeal, false);

    const reportRes = await httpJson(baseUrl, 'POST', '/v1/safety/reports', 'dev:acc-ana', {
      reportedAccountId: 'acc-bruno',
      reasonCode: 'IMMINENT_THREAT',
      locale: 'pt-BR',
      selectedEvidenceExcerpt: 'Trecho grave de teste',
      alsoBlock: true,
      postExitSupportChannel: true,
    });
    assert.equal(reportRes.status, 201);
    assert.match(String(reportRes.json.protocolCode), /^NN-RPT-/);
    assert.equal(reportRes.json.legalHold, true);
    assert.equal(reportRes.json.evidenceCiphertextBase64, undefined);

    const exportRes = await httpJson(baseUrl, 'POST', '/v1/privacy/export', 'dev:acc-ana', {
      jurisdiction: 'BR',
    });
    assert.equal(exportRes.status, 200);
    assert.equal(exportRes.json.status, 'COMPLETED');
    assert.ok(exportRes.json.exportBundle);

    const deleteRes = await httpJson(baseUrl, 'POST', '/v1/privacy/delete-account', 'dev:acc-ana', {
      jurisdiction: 'BR',
    });
    assert.equal(deleteRes.status, 200);
    assert.equal(deleteRes.json.status, 'PARTIALLY_RETAINED_LEGAL');
  } finally {
    await new Promise<void>((resolve, reject) =>
      api.server.close((err) => (err ? reject(err) : resolve())),
    );
  }
});
