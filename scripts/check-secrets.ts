import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const IGNORE_DIRS = new Set(['.git', 'node_modules', '.dart_tool', 'build', 'dist']);

const SECRET_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: 'Private Key PEM', regex: /-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/ },
  { name: 'AWS Access Key', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'Generic Live Secret Key', regex: /\bsk_live_[0-9a-zA-Z]{16,}\b/ },
  { name: 'GitHub PAT', regex: /\bghp_[0-9a-zA-Z]{36}\b/ },
];

function walk(dir: string, files: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (IGNORE_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      walk(full, files);
    } else if (st.isFile() && st.size < 2_000_000) {
      files.push(full);
    }
  }
  return files;
}

const findings: string[] = [];
for (const file of walk(ROOT)) {
  const rel = relative(ROOT, file).replace(/\\/g, '/');
  if (rel === 'scripts/check-secrets.ts') continue;
  const content = readFileSync(file, 'utf8');
  for (const pat of SECRET_PATTERNS) {
    if (pat.regex.test(content)) {
      findings.push(`${rel}: matched ${pat.name}`);
    }
  }
}

if (findings.length > 0) {
  console.error('SECRET CHECK FAILED:\n' + findings.join('\n'));
  process.exit(1);
}

console.log('SECRET CHECK PASSED: nenhum segredo encontrado nos arquivos versionados.');
