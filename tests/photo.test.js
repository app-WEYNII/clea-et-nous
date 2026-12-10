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

import { weightError, lengthError, parseCm, LIMITS } from '../js/calc.js';

test('limites : poids de naissance 0,300–7,000 kg, pesées 0,300–30,000 kg, taille de naissance 35–65 cm, mesures 30–130 cm, périmètre crânien 25–60 cm', () => {
  assert.deepEqual(LIMITS, {
    poidsNaissance: { min: 300, max: 7000 }, poidsPesee: { min: 300, max: 30000 },
    tailleNaissance: { min: 35, max: 65 }, taille: { min: 30, max: 130 }, perimetre: { min: 25, max: 60 },
  });
  // naissance
  for (const g of [300, 3250, 7000, null]) assert.equal(weightError(g, 'naissance'), null, `${g} accepté`);
  for (const g of [299, 7001, 12000, NaN]) assert.equal(weightError(g, 'naissance'), 'Poids de naissance : entre 0,300 et 7,000 kg (par exemple 3,250).');
  // pesées : un enfant de 12 kg est accepté, pas un poids de naissance de 12 kg
  for (const g of [300, 12000, 30000]) assert.equal(weightError(g, 'pesee'), null, `${g} accepté`);
  for (const g of [299, 30001, NaN]) assert.equal(weightError(g, 'pesee'), 'Poids : entre 0,300 et 30,000 kg (par exemple 3,250).');
  // taille
  assert.equal(parseCm('49,5'), 49.5);
  assert.equal(parseCm('49.5 cm'), 49.5);
  assert.equal(parseCm(''), null);
  assert.ok(Number.isNaN(parseCm('4,9,5')));
  // mesures de croissance
  for (const cm of [30, 49.5, 130, null]) assert.equal(lengthError(cm), null, `${cm} accepté`);
  for (const cm of [29.9, 130.5, 20, NaN]) assert.equal(lengthError(cm, 'mesure'), 'Taille : entre 30 et 130 cm.');
  // naissance : plus serrée (80 cm est une mesure possible, pas une taille de naissance)
  for (const cm of [35, 49.5, 65, null]) assert.equal(lengthError(cm, 'naissance'), null, `${cm} accepté`);
  for (const cm of [34.9, 65.5, 80, NaN]) assert.equal(lengthError(cm, 'naissance'), 'Taille de naissance : entre 35 et 65 cm.');
  assert.equal(lengthError(80, 'mesure'), null);
});
