import { createNapkinNoteApi } from './http/app.ts';

const host = process.env.API_HOST ?? '127.0.0.1';
const port = Number(process.env.API_PORT ?? '3000');
const region = process.env.APP_REGION ?? 'BR-SP';
const isProduction = process.env.NODE_ENV === 'production';
const stateFilePath = process.env.NAPKIN_STATE_FILE?.trim() || undefined;
const seedDevAccounts = !isProduction && process.env.SEED_DEV_ACCOUNTS !== 'false';

const runtime = createNapkinNoteApi({
  config: {
    region,
    datingModeEnabled: process.env.DATING_MODE_ENABLED === 'true',
  },
  isProduction,
  ...(stateFilePath ? { stateFilePath } : {}),
});

// Contas sintéticas de teste carregadas APENAS fora de produção e quando SEED_DEV_ACCOUNTS != 'false'
if (seedDevAccounts) {
  const existingA = await runtime.storage.getAccount('00000000-0000-4000-8000-000000000001');
  if (!existingA) {
    await runtime.storage.saveAccount({
      accountId: '00000000-0000-4000-8000-000000000001',
      regionCode: 'BR',
      status: 'ACTIVE',
      contactVerified: true,
      identityLevel: 'BASIC_CREDENTIAL',
      ageStatus: 'VERIFIED_18_PLUS',
      consentVersion: runtime.config.requiredConsentVersion,
      nickname: 'ContaTesteA',
      avatarId: 'nappi',
      interests: ['Cerâmica', 'Café'],
      openToDating: false,
      locale: 'pt-BR',
      hasApprovedDetailPhoto: false,
    });
  }
  const existingB = await runtime.storage.getAccount('00000000-0000-4000-8000-000000000002');
  if (!existingB) {
    await runtime.storage.saveAccount({
      accountId: '00000000-0000-4000-8000-000000000002',
      regionCode: 'BR',
      status: 'ACTIVE',
      contactVerified: true,
      identityLevel: 'BASIC_CREDENTIAL',
      ageStatus: 'VERIFIED_18_PLUS',
      consentVersion: runtime.config.requiredConsentVersion,
      nickname: 'ContaTesteB',
      avatarId: 'notty',
      interests: ['Livros', 'Música'],
      openToDating: false,
      locale: 'pt-BR',
      hasApprovedDetailPhoto: false,
    });
  }
}

const shutdown = (signal: string) => {
  try {
    runtime.flushState();
  } finally {
    console.log(JSON.stringify({ event: 'napkin_note_api_shutdown', signal }));
    runtime.server.close(() => process.exit(0));
  }
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

runtime.server.listen(port, host, () => {
  console.log(
    JSON.stringify({
      event: 'napkin_note_api_started',
      url: `http://${host}:${port}`,
      region,
      storageAdapter: runtime.storage.adapterName,
      presenceAdapter: runtime.presence.adapterName,
      durableStateEnabled: Boolean(stateFilePath),
      datingModeEnabled: runtime.config.datingModeEnabled,
    }),
  );
});
