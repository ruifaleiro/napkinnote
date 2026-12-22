import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const errors: string[] = [];

const requiredFiles = [
  'DECISOES.md',
  'STATUS.md',
  'README.md',
  'assets/brand/Napkin_Note_06.svg',
  'assets/brand/Nappi.svg',
  'assets/brand/Notty.svg',
  'assets/brand/Cacau.svg',
  'assets/brand/Mel.svg',
  'apps/mobile/assets/brand/Cacau.svg',
  'apps/mobile/assets/brand/Mel.svg',
  'assets/notifications/ic_notification_nappi_official.png',
  'apps/mobile/android/app/src/main/res/raw/napkin_fifi.mp3',
  'apps/mobile/android/app/src/main/res/drawable-xxxhdpi/ic_stat_napkin.png',
  'apps/mobile/ios/Runner/Resources/napkin_fifi.caf',
  'apps/mobile/lib/main.dart',
  'apps/mobile/lib/app.dart',
  'packages/design-tokens/tokens.json',
  'packages/shared-contracts/openapi/napkin-note-v1.yaml',
  'db/migrations/0001_initial_schema.sql',
  'db/migrations/0002_bonds_lifecycle_and_garden.sql',
  'docs/product/MODELO_LACOS_E_GAMIFICACAO.md',
  'config/business-rules.json',
  'docs/architecture/MOTOR_DE_REGRAS.md',
  'compliance/matriz.csv',
  'compliance/PRONTIDAO_BRASIL.md',
  'compliance/PRONTIDAO_EUA.md',
  'infra/terraform/modules/regional-stack/main.tf',
  'infra/terraform/environments/prod/main.tf',
];

for (const rel of requiredFiles) {
  if (!existsSync(join(ROOT, rel))) {
    errors.push(`Arquivo obrigatório ausente: ${rel}`);
  }
}

// Verifica integridade dos design tokens oficiais
const tokensPath = join(ROOT, 'packages/design-tokens/tokens.json');
if (existsSync(tokensPath)) {
  const tokens = JSON.parse(readFileSync(tokensPath, 'utf8')) as {
    color: Record<string, string>;
    layout: Record<string, number>;
  };
  if (tokens.color.action !== '#623589') errors.push('Cor de ação diverge de #623589');
  if (tokens.color.text !== '#38253F') errors.push('Cor de texto diverge de #38253F');
  if (tokens.color.background !== '#FFFAF4') errors.push('Cor de fundo diverge de #FFFAF4');
  if ((tokens.layout.minTouchTarget ?? 0) < 48) errors.push('Alvo de toque mínimo inferior a 48');
}

// Verifica rotas críticas no OpenAPI
const openapiPath = join(ROOT, 'packages/shared-contracts/openapi/napkin-note-v1.yaml');
if (existsSync(openapiPath)) {
  const spec = readFileSync(openapiPath, 'utf8');
  for (const requiredPath of [
    '/v1/health:',
    '/v1/keys/signing:',
    '/v1/circle/sessions:',
    '/v1/circle/nearby:',
    '/v1/notes/authorize:',
    '/v1/notes/receipts:',
    '/v1/notes/decline:',
    '/v1/safety/blocks:',
  ]) {
    if (!spec.includes(requiredPath)) {
      errors.push(`OpenAPI sem rota obrigatória: ${requiredPath}`);
    }
  }
}

// Verifica tabelas essenciais e garantias de privacidade na migration SQL
const sqlPath = join(ROOT, 'db/migrations/0001_initial_schema.sql');
if (existsSync(sqlPath)) {
  const sql = readFileSync(sqlPath, 'utf8');
  for (const table of [
    'CREATE TABLE accounts',
    'CREATE TABLE profiles',
    'CREATE TABLE detail_media',
    'CREATE TABLE consents',
    'CREATE TABLE circle_sessions',
    'CREATE TABLE send_authorizations',
    'CREATE TABLE delivery_receipts',
    'CREATE TABLE bonds',
    'CREATE TABLE blocks',
    'CREATE TABLE safety_reports',
    'CREATE TABLE moderation_appeals',
    'CREATE TABLE data_subject_requests',
    'CREATE TABLE audit_events',
  ]) {
    if (!sql.includes(table)) {
      errors.push(`Migration SQL sem tabela obrigatória: ${table}`);
    }
  }
}

if (errors.length > 0) {
  console.error('CONTRACT CHECK FAILED:\n- ' + errors.join('\n- '));
  process.exit(1);
}

console.log('CONTRACT CHECK PASSED: OpenAPI, SQL, Design Tokens e ativos oficiais validados.');
