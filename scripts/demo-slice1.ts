import { randomUUID } from 'node:crypto';
import {
  encryptNoteForBle,
  generateSessionKeyPair,
  SimulatedBleAirAdapter,
} from '../packages/ble-protocol/src/index.ts';
import { createNapkinNoteApi } from '../services/api/src/http/app.ts';

async function main(): Promise<void> {
  console.log('=== Napkin Note | Demonstração Executável da Fatia 1 ===');
  console.log('Modo: adaptadores locais simulados (memory + SimulatedBleAirAdapter), claramente separados dos reais.\n');

  const api = createNapkinNoteApi();
  const bleAir = new SimulatedBleAirAdapter();

  // 1. Cadastra duas contas sintéticas elegíveis (18+ verificadas, consentimento vigente)
  const accountA = '11111111-1111-4111-8111-111111111111';
  const accountB = '22222222-2222-4222-8222-222222222222';
  await api.storage.saveAccount({
    accountId: accountA,
    regionCode: 'BR',
    status: 'ACTIVE',
    contactVerified: true,
    identityLevel: 'BASIC_CREDENTIAL',
    ageStatus: 'VERIFIED_18_PLUS',
    consentVersion: api.config.requiredConsentVersion,
    nickname: 'MarinaTeste',
    avatarId: 'nappi',
    interests: ['Cerâmica', 'Café'],
    openToDating: false,
    locale: 'pt-BR',
    hasApprovedDetailPhoto: false,
  });
  await api.storage.saveAccount({
    accountId: accountB,
    regionCode: 'BR',
    status: 'ACTIVE',
    contactVerified: true,
    identityLevel: 'BASIC_CREDENTIAL',
    ageStatus: 'VERIFIED_18_PLUS',
    consentVersion: api.config.requiredConsentVersion,
    nickname: 'LucasTeste',
    avatarId: 'notty',
    interests: ['Livros', 'Cerâmica'],
    openToDating: false,
    locale: 'pt-BR',
    hasApprovedDetailPhoto: false,
  });

  // 2. Entrada consentida no Círculo com célula aproximada (calculada no aparelho) + chaves efêmeras X25519
  const keyPairA = generateSessionKeyPair();
  const keyPairB = generateSessionKeyPair();
  const cellId = 'br_sp_cell_8f2a';

  const sessionA = await api.circleService.startSession({
    accountId: accountA,
    approximateCellId: cellId,
    bleEphemeralPublicKeyBase64: keyPairA.publicKeyBase64,
    explicitPresenceConsent: true,
  });
  const sessionB = await api.circleService.startSession({
    accountId: accountB,
    approximateCellId: cellId,
    bleEphemeralPublicKeyBase64: keyPairB.publicKeyBase64,
    explicitPresenceConsent: true,
  });

  console.log(`[1] Sessões iniciadas com aceite explícito (presença começou desligada).`);
  console.log(`    Conta A sessionId=${sessionA.sessionId} | token BLE opaco=${sessionA.rotatingBleToken.slice(0, 12)}...`);
  console.log(`    Conta B sessionId=${sessionB.sessionId} | token BLE opaco=${sessionB.rotatingBleToken.slice(0, 12)}...`);

  // 3. Anúncio BLE somente com token opaco + registro de receptor B
  const inboxB: Array<{ messageId: string; text: string }> = [];
  bleAir.registerPeer({
    sessionId: sessionB.sessionId,
    blePrivateKeyPem: keyPairB.privateKeyPem,
    serverSigningPublicKeyPem: api.signingKeys.publicKeyPem,
    isLocallyBlocked: () => false,
    onValidatedNoteReceived: async (ctx) => {
      await api.circleService.confirmDeliveryReceipt({
        recipientAccountId: accountB,
        authorizationId: ctx.envelope.authorization.authorizationId,
        messageId: ctx.envelope.authorization.messageId,
        recipientSessionId: sessionB.sessionId,
        bodySha256: ctx.bodySha256,
      });
      inboxB.push({
        messageId: ctx.envelope.authorization.messageId,
        text: ctx.plaintextUtf8,
      });
      return { receiptAccepted: true };
    },
  });
  bleAir.startAdvertising(sessionA.sessionId, sessionA.rotatingBleToken);
  bleAir.startAdvertising(sessionB.sessionId, sessionB.rotatingBleToken);

  // 4. Descoberta BLE + resolução neutra na API
  const tokensSeenByA = bleAir.scanObservedTokens(sessionA.sessionId);
  const nearbyA = await api.circleService.discoverNearby({
    accountId: accountA,
    sessionId: sessionA.sessionId,
    observedBleTokens: tokensSeenByA,
  });
  console.log(`\n[2] Descoberta neutra para Conta A: ${nearbyA.peers.length} pessoa(s) elegível(is) — "${nearbyA.orderingNote}"`);

  // 5. Tentativa de texto inadequado é retida na moderação com sugestão gentil
  const heldAttempt = await api.circleService.authorizeNoteForBle({
    senderAccountId: accountA,
    messageId: randomUUID(),
    senderSessionId: sessionA.sessionId,
    recipientSessionId: sessionB.sessionId,
    kind: 'FIRST_NOTE',
    body: 'Você é ridículo, me chama no whatsapp 11 99999-8888!',
    locale: 'pt-BR',
  });
  console.log(`\n[3] Teste de moderação (texto inadequado): status=${heldAttempt.status} | motivo=${heldAttempt.moderationFeedback?.reasonCode}`);
  console.log(`    Sugestão privada: "${heldAttempt.moderationFeedback?.gentleSuggestion}"`);

  // 6. Envio de recado gentil aprovado -> cifrado X25519+AES-256-GCM -> fragmentado em BLE (MTU 23) -> entregue e confirmado
  const friendlyText = 'Também estou aprendendo cerâmica! Qual peça você mais gostou de moldar até hoje?';
  const messageId = randomUUID();
  const approved = await api.circleService.authorizeNoteForBle({
    senderAccountId: accountA,
    messageId,
    senderSessionId: sessionA.sessionId,
    recipientSessionId: sessionB.sessionId,
    kind: 'FIRST_NOTE',
    body: friendlyText,
    locale: 'pt-BR',
  });

  if (approved.status !== 'APPROVED' || !approved.authorization) {
    throw new Error('Falha inesperada: recado gentil deveria ter sido aprovado.');
  }

  const envelope = encryptNoteForBle({
    plaintextUtf8: friendlyText,
    authorization: approved.authorization,
    senderBlePrivateKeyPem: keyPairA.privateKeyPem,
    senderBlePublicKeyBase64: keyPairA.publicKeyBase64,
    recipientBlePublicKeyBase64: approved.authorization.recipientBlePublicKeyBase64,
  });

  const bleSend = await bleAir.sendEnvelopeOverBle({
    senderSessionId: sessionA.sessionId,
    targetBleToken: sessionB.rotatingBleToken,
    envelope,
  });

  console.log(`\n[4] Envio real pelo canal BLE instrumentado (MTU mínimo 23 -> ATT payload 20B):`);
  console.log(`    Estado: ${bleSend.state} | Frames: ${bleSend.metrics.framesSent} | Bytes envelope: ${bleSend.metrics.envelopeBytes} | Fallback nuvem: ${bleSend.metrics.deliveredViaCloudFallback}`);
  console.log(`    Caixa local de Conta B recebeu: "${inboxB[0]?.text}"`);

  // 7. Verifica que a trilha de auditoria está íntegra e NÃO contém o corpo do recado
  const auditJson = JSON.stringify(api.audit.list());
  const leaked = auditJson.includes('cerâmica') || auditJson.includes('moldar');
  console.log(`\n[5] Auditoria tamper-evident íntegra=${api.audit.verifyChainIntegrity()} | Corpo do recado em logs=${leaked}`);
  if (leaked || !api.audit.verifyChainIntegrity()) {
    throw new Error('Violação crítica de privacidade ou integridade na auditoria.');
  }

  console.log('\n=== Demonstração concluída com sucesso ===');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
