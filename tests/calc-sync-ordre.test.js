import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serverMicros, isStaleServerRow } from '../js/calc.js';

test('serverMicros : fraction raccourcie par Postgres, à la microseconde', () => {
  assert.equal(serverMicros('2026-12-11T18:30:35.1776+00:00') + 10, serverMicros('2026-12-11T18:30:35.17761+00:00'));
  assert.equal(serverMicros('2026-12-11T18:30:35+00:00'), Date.parse('2026-12-11T18:30:35Z') * 1000);
  assert.equal(serverMicros('2026-12-11T19:30:35.000001+01:00'), Date.parse('2026-12-11T18:30:35Z') * 1000 + 1);
  assert.equal(serverMicros(null), null);
  assert.equal(serverMicros('nimporte'), null);
});

test('isStaleServerRow : seule une ligne strictement plus ancienne est écartée', () => {
  const v1 = { updated_at: '2026-12-11T18:30:35.177608+00:00' };
  const v2 = { updated_at: '2026-12-11T18:30:35.318683+00:00' };
  assert.equal(isStaleServerRow(v1, v2), true);   // écho en retard de la 1re version
  assert.equal(isStaleServerRow(v2, v1), false);  // version plus récente : appliquée
  assert.equal(isStaleServerRow(v2, v2), false);  // même version : la règle existante s'applique
  // même milliseconde, microsecondes différentes (l'ordre des chaînes se tromperait ici)
  assert.equal(isStaleServerRow({ updated_at: '2026-12-11T18:30:35.1779+00:00' }, { updated_at: '2026-12-11T18:30:35.17761+00:00' }), false);
  assert.equal(isStaleServerRow({ updated_at: '2026-12-11T18:30:35.17761+00:00' }, { updated_at: '2026-12-11T18:30:35.1779+00:00' }), true);
  // pas d'horodatage local (création locale jamais confirmée) : appliquée
  assert.equal(isStaleServerRow(v1, {}), false);
  assert.equal(isStaleServerRow(v1, undefined), false);
});
