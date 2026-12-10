// Clea & Nous — « Sommeil en cours : elle est réveillée ? » après une saisie pendant un sommeil.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { MINUTE, HOUR, parisWallToMs, suggestsAwake, wakingPrompt, pendingWakingPrompt } from '../js/calc.js';

const iso = (ms) => new Date(ms).toISOString();
const T = parisWallToMs(2026, 12, 10, 2, 0); // 02:00, Paris
const NOW = T + 2 * HOUR; // 04:00
const sleep = (over = {}) => ({ id: 's1', type: 'sommeil', started_at: iso(T), ended_at: null, deleted_at: null, data: { kind: 'nuit' }, ...over });
const waking = (start, end, over = {}) => ({
  id: `w${start}`, type: 'reveil', started_at: iso(start), ended_at: end == null ? null : iso(end), deleted_at: null, data: { cible: 's1' }, ...over,
});
const entry = (type, at, data = {}, over = {}) => ({ id: `e-${type}`, type, started_at: iso(at), deleted_at: null, data, ...over });

describe('suggestsAwake : tétée, biberon, couche, bain', () => {
  test('oui', () => {
    for (const e of [entry('tetee', T), entry('biberon', T), entry('couche', T), entry('soin', T, { soin: 'bain' })]) {
      assert.equal(suggestsAwake(e), true, e.type);
    }
  });
  test('non : tire-lait, note, température, médicament, RDV, ongles, cordon', () => {
    for (const e of [entry('tirage', T), entry('note', T), entry('temperature', T), entry('medicament', T),
      entry('rdv', T), entry('soin', T, { soin: 'ongles' }), entry('soin', T, { soin: 'cordon' })]) {
      assert.equal(suggestsAwake(e), false, `${e.type} ${e.data.soin || ''}`);
    }
  });
});

describe('wakingPrompt', () => {
  const at = T + HOUR; // 03:00
  test('sommeil en cours, aucun réveil : on demande', () => {
    assert.equal(wakingPrompt([sleep()], at, NOW)?.id, 's1');
  });
  test('aucun sommeil en cours, ou sommeil terminé / supprimé : rien', () => {
    assert.equal(wakingPrompt([], at, NOW), null);
    assert.equal(wakingPrompt([sleep({ ended_at: iso(T + 30 * MINUTE) })], at, NOW), null);
    assert.equal(wakingPrompt([sleep({ deleted_at: iso(NOW) })], at, NOW), null);
  });
  test('réveil déjà ouvert : rien à demander', () => {
    assert.equal(wakingPrompt([sleep(), waking(T + 2 * HOUR - 5 * MINUTE, null)], at, NOW), null);
  });
  test("saisie antidatée d'avant l'endormissement : rien", () => {
    assert.equal(wakingPrompt([sleep()], T - MINUTE, NOW), null);
  });
  test('heure dans le futur : rien', () => {
    assert.equal(wakingPrompt([sleep()], NOW + MINUTE, NOW), null);
  });
  test('saisie pendant un réveil noté et refermé : rien (elle était déjà notée réveillée)', () => {
    assert.equal(wakingPrompt([sleep(), waking(at - 10 * MINUTE, at + 10 * MINUTE)], at, NOW), null);
  });
  test('réveil noté APRÈS la saisie : déjà répondu', () => {
    assert.equal(wakingPrompt([sleep(), waking(at + 10 * MINUTE, at + 20 * MINUTE)], at, NOW), null);
  });
  test('réveil refermé AVANT la saisie : on demande', () => {
    assert.equal(wakingPrompt([sleep(), waking(T + 10 * MINUTE, T + 20 * MINUTE)], at, NOW)?.id, 's1');
  });
  test('réveil retiré (suppression douce) : ignoré', () => {
    assert.equal(wakingPrompt([sleep(), waking(at - 5 * MINUTE, null, { deleted_at: iso(NOW) })], at, NOW)?.id, 's1');
  });
  test('sommeil à cheval sur minuit : saisie après minuit', () => {
    const s = sleep({ started_at: iso(parisWallToMs(2026, 12, 9, 22, 30)) });
    assert.equal(wakingPrompt([s], parisWallToMs(2026, 12, 10, 0, 40), NOW)?.id, 's1');
  });
  test('sleepId : ne regarde que ce sommeil', () => {
    assert.equal(wakingPrompt([sleep()], at, NOW, 'autre'), null);
    assert.equal(wakingPrompt([sleep()], at, NOW, 's1')?.id, 's1');
  });
});

describe('pendingWakingPrompt : la question restée dans le bandeau', () => {
  const at = T + HOUR;
  const prompt = { sleepId: 's1', eventId: 'e-couche' };
  test("toujours d'actualité : renvoie le sommeil et l'heure de la saisie", () => {
    const r = pendingWakingPrompt([sleep(), entry('couche', at)], prompt, NOW);
    assert.equal(r.sleep.id, 's1');
    assert.equal(r.atMs, at);
  });
  test("suit l'heure modifiée de la saisie", () => {
    const r = pendingWakingPrompt([sleep(), entry('couche', at - 20 * MINUTE)], prompt, NOW);
    assert.equal(r.atMs, at - 20 * MINUTE);
  });
  test('disparaît : saisie annulée, sommeil terminé, réveil noté ailleurs', () => {
    assert.equal(pendingWakingPrompt([sleep(), entry('couche', at, {}, { deleted_at: iso(NOW) })], prompt, NOW), null);
    assert.equal(pendingWakingPrompt([sleep({ ended_at: iso(NOW) }), entry('couche', at)], prompt, NOW), null);
    assert.equal(pendingWakingPrompt([sleep(), entry('couche', at), waking(at + 5 * MINUTE, null)], prompt, NOW), null);
  });
  test('saisie absente ou question vide : rien', () => {
    assert.equal(pendingWakingPrompt([sleep()], prompt, NOW), null);
    assert.equal(pendingWakingPrompt([sleep(), entry('couche', at)], null, NOW), null);
  });
});
