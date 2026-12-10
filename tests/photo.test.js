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
