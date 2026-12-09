// Clea & Nous — tests des fonctions de calcul (node --test).
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('calc.js se charge comme module ES sans DOM ni réseau', async () => {
  const calc = await import('../js/calc.js');
  assert.equal(typeof calc, 'object');
});
