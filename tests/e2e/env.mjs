// Lecture de .env.test (comptes de TEST) sans dépendance externe.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ENV_PATH = fileURLToPath(new URL('../../.env.test', import.meta.url));

export function loadEnv() {
  let text;
  try {
    text = readFileSync(ENV_PATH, 'utf8');
  } catch {
    throw new Error('.env.test introuvable : voir supabase/test_fixture.sql');
  }
  const env = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2];
  }
  for (const k of ['E2E_PARENT_EMAIL', 'E2E_GARDE_EMAIL', 'E2E_PASSWORD']) {
    if (!env[k]) throw new Error(`${k} manquant dans .env.test`);
  }
  return env;
}
