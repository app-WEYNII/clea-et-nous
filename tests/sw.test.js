// Clea & Nous — le service worker précache TOUTE l'app (sinon le hors-ligne casse en silence).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { VERSION } from '../js/version.js';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

function walk(dir) {
  const abs = new URL(`${dir}/`, root);
  return readdirSync(abs, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? walk(`${dir}/${d.name}`) : [`${dir}/${d.name}`]);
}

const precache = [...read('sw.js').match(/const PRECACHE = \[([\s\S]*?)\];/)[1].matchAll(/'\.\/([^']*)'/g)]
  .map((m) => m[1]).filter(Boolean);

test('la version affichée dans les Réglages est celle du service worker', () => {
  assert.equal(read('sw.js').match(/const CACHE = '([^']+)'/)[1], `clea-et-nous-v${VERSION}`);
});

test('chaque fichier précaché existe', () => {
  for (const p of precache) assert.ok(existsSync(new URL(p, root)), `manquant : ${p}`);
});

test('tous les fichiers de l\'app sont précachés', () => {
  const app = ['index.html', 'style.css', 'manifest.json', 'config.js',
    ...walk('js'), ...walk('icons'),
    ...walk('vendor').filter((f) => !f.endsWith('.txt'))];
  const missing = app.filter((f) => !precache.includes(f.split(join('/')).join('/')));
  assert.deepEqual(missing, []);
});
