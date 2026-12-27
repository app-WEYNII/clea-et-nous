// Clea & Nous — le service worker précache TOUTE l'app (sinon le hors-ligne casse en silence).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

function walk(dir) {
  const abs = new URL(`${dir}/`, root);
  return readdirSync(abs, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? walk(`${dir}/${d.name}`) : [`${dir}/${d.name}`]);
}

const precache = [...read('sw.js').match(/const PRECACHE = \[([\s\S]*?)\];/)[1].matchAll(/'\.\/([^']*)'/g)]
  .map((m) => m[1]).filter(Boolean);

// Provisoire (étape 1 des vidéos) : bibliothèque de la page d'essai essai-video.html, volontairement
// hors précache. À retirer à l'étape 2, quand l'app s'en servira, hors ligne compris.
const ESSAI = ['vendor/mediabunny.js'];

test('chaque fichier précaché existe', () => {
  for (const p of precache) assert.ok(existsSync(new URL(p, root)), `manquant : ${p}`);
});

test('tous les fichiers de l\'app sont précachés', () => {
  const app = ['index.html', 'style.css', 'manifest.json', 'config.js',
    ...walk('js'), ...walk('icons'),
    ...walk('vendor').filter((f) => !f.endsWith('.txt'))];
  const missing = app.filter((f) => !ESSAI.includes(f) && !precache.includes(f.split(join('/')).join('/')));
  assert.deepEqual(missing, []);
});
