import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createNapkinNoteApi } from '../src/http/app.ts';

async function startRuntime(stateFilePath: string) {
  const runtime = createNapkinNoteApi({ stateFilePath, isProduction: false });
  await new Promise<void>((resolve) => runtime.server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = runtime.server.address() as AddressInfo;
  return { runtime, baseUrl: `http://127.0.0.1:${port}` };
}

test('Persistência durável em disco preserva contas, Laços, recados de Laço e bloqueios entre reinícios sem salvar sessões efêmeras do Círculo', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'napkin-oci-state-'));
  const stateFilePath = join(dir, 'napkin-state.json');

  try {
    let bondId = '';

    // 1. Primeira instância da API (antes do reinício)
    const first = await startRuntime(stateFilePath);
    try {
      // Healthcheck /healthz reporta storage durável
      const healthRes = await fetch(`${first.baseUrl}/healthz`);
      assert.equal(healthRes.status, 200);
      const healthJson = (await healthRes.json()) as {
        status: string;
        adapters: { storage: string };
      };
      assert.equal(healthJson.status, 'ok');
      assert.equal(healthJson.adapters.storage, 'file_durable_storage');

      // Criar 2 contas via bootstrap de teste
      const bootA = await fetch(`${first.baseUrl}/v1/dev/bootstrap-account`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ accountId: 'oci-user-ana', nickname: 'Ana', avatarId: 'nappi' }),
      });
      assert.equal(bootA.status, 200);

      const bootB = await fetch(`${first.baseUrl}/v1/dev/bootstrap-account`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ accountId: 'oci-user-bruno', nickname: 'Bruno', avatarId: 'notty' }),
      });
      assert.equal(bootB.status, 200);

      // Iniciar sessão efêmera do Círculo (NÃO deve ser persistida em disco)
      const sessionRes = await fetch(`${first.baseUrl}/v1/circle/sessions`, {
        method: 'POST',
        headers: {
          authorization: 'Bearer dev:oci-user-ana',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          approximateCellId: 'cell-br-sp',
          bleEphemeralPublicKeyBase64: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
          explicitPresenceConsent: true,
        }),
      });
      assert.equal(sessionRes.status, 201);

      // Gerar código efêmero de convite de Laço, resgatar e aceitar mutuamente para criar um Laço Casual
      const codeRes = await fetch(`${first.baseUrl}/v1/bonds/invite-codes`, {
        method: 'POST',
        headers: { authorization: 'Bearer dev:oci-user-ana' },
      });
      assert.equal(codeRes.status, 201);
      const { code } = (await codeRes.json()) as { code: string };
      assert.equal(code.length, 6);

      const redeemRes = await fetch(`${first.baseUrl}/v1/bonds/invite-codes/redeem`, {
        method: 'POST',
        headers: {
          authorization: 'Bearer dev:oci-user-bruno',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ code }),
      });
      assert.equal(redeemRes.status, 201);
      const redeemBody = (await redeemRes.json()) as { inviteId: string };
      assert.ok(redeemBody.inviteId);

      const acceptRes = await fetch(`${first.baseUrl}/v1/bonds/invites/${redeemBody.inviteId}/respond`, {
        method: 'POST',
        headers: {
          authorization: 'Bearer dev:oci-user-ana',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ accept: true }),
      });
      assert.equal(acceptRes.status, 200);
      const acceptBody = (await acceptRes.json()) as { bond: { bondId: string } };
      bondId = acceptBody.bond.bondId;

      // Enviar recadinho no Laço
      const msgRes = await fetch(`${first.baseUrl}/v1/bonds/${bondId}/messages`, {
        method: 'POST',
        headers: {
          authorization: 'Bearer dev:oci-user-ana',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          body: 'Que bom ter esse espacinho tranquilo para conversar!',
          category: 'FRIENDSHIP',
          locale: 'pt-BR',
        }),
      });
      assert.equal(msgRes.status, 201);

      // Registrar bloqueio contra um terceiro
      await first.runtime.storage.addBlock('oci-user-ana', 'oci-user-spam', Date.now());
      first.runtime.flushState();
    } finally {
      // Encerrar 1ª instância simulando reinício do container na Oracle Cloud
      first.runtime.server.closeAllConnections();
      await new Promise<void>((resolve) => first.runtime.server.close(() => resolve()));
    }

    // Verificar que o arquivo em disco NÃO contém sessões do Círculo nem token BLE
    const rawDisk = readFileSync(stateFilePath, 'utf8');
    assert.equal(rawDisk.includes('approximateCellId'), false);
    assert.equal(rawDisk.includes('bleEphemeralPublicKeyBase64'), false);

    // 2. Subir 2ª instância apontando para o mesmo stateFilePath
    const second = await startRuntime(stateFilePath);
    try {
      // Conta e bloqueio preservados
      const ana = await second.runtime.storage.getAccount('oci-user-ana');
      assert.equal(ana?.nickname, 'Ana');
      assert.equal(await second.runtime.storage.isBlockedEitherWay('oci-user-ana', 'oci-user-spam'), true);

      // Laço e recadinho de Laço preservados via HTTP real
      const listRes = await fetch(`${second.baseUrl}/v1/bonds`, {
        headers: { authorization: 'Bearer dev:oci-user-bruno' },
      });
      assert.equal(listRes.status, 200);
      const listBody = (await listRes.json()) as { bonds: Array<{ bond: { bondId: string } }> };
      assert.equal(listBody.bonds.length, 1);
      assert.equal(listBody.bonds[0]?.bond.bondId, bondId);

      const msgsRes = await fetch(`${second.baseUrl}/v1/bonds/${bondId}/messages`, {
        headers: { authorization: 'Bearer dev:oci-user-bruno' },
      });
      assert.equal(msgsRes.status, 200);
      const msgsBody = (await msgsRes.json()) as { messages: Array<{ body: string }> };
      assert.equal(msgsBody.messages.length, 1);
      assert.equal(msgsBody.messages[0]?.body, 'Que bom ter esse espacinho tranquilo para conversar!');
    } finally {
      second.runtime.server.closeAllConnections();
      await new Promise<void>((resolve) => second.runtime.server.close(() => resolve()));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
