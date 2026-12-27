// Clea & Nous — qui l'a fait (data.fait_par), distinct de celui qui l'a noté (created_by).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parisWallToMs, doneBy, withDoer, orderedMembers, whoDidWhat, buildExport } from '../js/calc.js';

const PAPA = 'u-papa'; const MAMAN = 'u-maman'; const MAMIE = 'u-mamie'; const PARTI = 'u-parti';
const MEMBERS = [
  { user_id: MAMIE, role: 'garde', display_name: 'Papi & Mamie' },
  { user_id: PAPA, role: 'parent', display_name: 'Papa' },
  { user_id: MAMAN, role: 'parent', display_name: 'Maman' },
];
const NOW = parisWallToMs(2026, 12, 24, 15, 0);
let seq = 0;
const ev = (type, data = {}, created_by = PAPA, extra = {}) => ({
  id: `f${++seq}`, baby_id: 'b1', type, started_at: new Date(NOW - ++seq * 6e4).toISOString(), ended_at: null, deleted_at: null, data, created_by, ...extra,
});

describe('doneBy', () => {
  test('attribuée à un autre membre', () => assert.equal(doneBy(ev('couche', { fait_par: MAMAN }), MEMBERS), MAMAN));
  test("ancienne saisie, sans la clé : l'auteur", () => assert.equal(doneBy(ev('couche', { pipi: true }), MEMBERS), PAPA));
  test("membre inconnu (parti du foyer), valeur vide ou illisible : l'auteur", () => {
    for (const v of [PARTI, '', null, 42, {}]) assert.equal(doneBy(ev('couche', { fait_par: v }), MEMBERS), PAPA, JSON.stringify(v));
    assert.equal(doneBy(ev('couche', { fait_par: MAMAN }), []), PAPA, 'membres pas encore chargés');
  });
  test("en attente d'envoi (sans created_by) : moi, sauf si attribuée", () => {
    assert.equal(doneBy(ev('couche', {}, undefined, { created_by: undefined }), MEMBERS, MAMIE), MAMIE);
    assert.equal(doneBy({ ...ev('couche', { fait_par: MAMAN }), created_by: undefined }, MEMBERS, MAMIE), MAMAN);
  });
});

describe('withDoer', () => {
  test("n'écrit la clé que si ce n'est pas l'auteur de la saisie", () => {
    assert.deepEqual(withDoer({ pipi: true }, MAMAN, PAPA), { pipi: true, fait_par: MAMAN });
    assert.deepEqual(withDoer({ pipi: true }, PAPA, PAPA), { pipi: true });
    assert.deepEqual(withDoer({ pipi: true }, null, PAPA), { pipi: true });
  });
  test("rendre la saisie à son auteur retire la clé ; l'original n'est pas touché", () => {
    const data = { ml: 90, fait_par: MAMAN };
    assert.deepEqual(withDoer(data, PAPA, PAPA), { ml: 90 });
    assert.deepEqual(data, { ml: 90, fait_par: MAMAN });
  });
});

test('orderedMembers : parents puis gardes, par nom, quel que soit l\'ordre reçu', () => {
  const names = (list) => orderedMembers(list).map((m) => m.display_name);
  assert.deepEqual(names(MEMBERS), ['Maman', 'Papa', 'Papi & Mamie']);
  assert.deepEqual(names([...MEMBERS].reverse()), ['Maman', 'Papa', 'Papi & Mamie']);
  assert.deepEqual(orderedMembers(null), []);
});

test('« Qui a fait quoi » compte celui qui l\'a fait', () => {
  const events = [
    ev('couche'), ev('couche', { fait_par: MAMAN }), ev('couche', { fait_par: PARTI }), ev('biberon', { ml: 60, fait_par: MAMIE }),
    ev('sommeil', { kind: 'nuit', fait_par: MAMAN }, MAMIE),
  ];
  const got = Object.fromEntries(whoDidWhat(events, NOW, PAPA, MEMBERS).map((r) => [r.userId, [r.couches, r.biberons, r.couchers, r.total]]));
  assert.deepEqual(got, { [PAPA]: [2, 0, 0, 2], [MAMAN]: [1, 0, 1, 2], [MAMIE]: [0, 1, 0, 1] });
});

test('export JSON : le nom de celui qui l\'a fait, « notée par » si c\'est un autre, aucun identifiant', () => {
  const events = [ev('couche', { pipi: true, fait_par: MAMAN }), ev('couche', { pipi: true }), ev('biberon', { ml: 60, fait_par: PARTI })];
  const out = buildExport({ household: { name: 'Famille' }, members: MEMBERS, babies: [], reminders: [], events, nowMs: NOW });
  const by = Object.fromEntries(out.saisies.map((s) => [s.id, s]));
  assert.deepEqual([by[events[0].id].par, by[events[0].id].notee_par], ['Maman', 'Papa']);
  assert.equal(by[events[1].id].par, 'Papa');
  assert.equal('notee_par' in by[events[1].id], false);
  assert.equal(by[events[2].id].par, 'Papa', 'membre inconnu : l\'auteur');
  assert.doesNotMatch(JSON.stringify(out), /fait_par|u-papa|u-maman|u-parti/);
  assert.equal(events[0].data.fait_par, MAMAN, "la saisie d'origine n'est pas modifiée");
});
