// Clea & Nous — recadrage de la photo (fonction pure).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { squareCrop } from '../js/calc.js';

test('squareCrop : carré centré, réduit à 512 px, jamais agrandi', () => {
  assert.deepEqual(squareCrop(4032, 3024), { sx: 504, sy: 0, side: 3024, out: 512 });   // paysage (iPhone)
  assert.deepEqual(squareCrop(1080, 1920), { sx: 0, sy: 420, side: 1080, out: 512 });  // portrait
  assert.deepEqual(squareCrop(300, 200), { sx: 50, sy: 0, side: 200, out: 200 });     // petite image
  assert.deepEqual(squareCrop(600, 600, 384), { sx: 0, sy: 0, side: 600, out: 384 });
});

import { formatKg, kgInput, parseKg } from '../js/calc.js';

test('poids : kilos à la virgule française, grammes en base', () => {
  assert.equal(formatKg(3250), '3,250 kg');
  assert.equal(formatKg(980), '0,980 kg');
  assert.equal(formatKg(null), '');
  assert.equal(kgInput(3250), '3,250');
  assert.equal(kgInput(undefined), '');
  assert.equal(parseKg('3,250'), 3250);
  assert.equal(parseKg('3,25'), 3250);
  assert.equal(parseKg('3.2'), 3200);
  assert.equal(parseKg(' 3,250 kg '), 3250);
  assert.equal(parseKg('3'), 3000);
  assert.equal(parseKg('3250'), 3250, 'un nombre ≥ 100 est déjà en grammes');
  assert.equal(parseKg(''), null);
  assert.ok(Number.isNaN(parseKg('3,2,5')));
  assert.ok(Number.isNaN(parseKg('trois')));
  for (const g of [300, 2995, 3250, 7000]) assert.equal(parseKg(kgInput(g)), g, `aller-retour ${g}`);
});
