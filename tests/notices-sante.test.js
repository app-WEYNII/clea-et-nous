// Clea & Nous — « jamais de retour silencieux » sur les saisies santé (V2, bloc A).
// Chaîne complète : clés modifiées (touchedKeys) → clés perdues d'après la ligne que le
// trigger renvoie (neutralizedKeys) → texte de l'avis (neutralizedDetail).
// Les lignes « serveur » reproduisent ce que fait private.events_before_write (vérifié en
// base par verif_rls.sql, tests 61 à 76).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { touchedKeys, neutralizedKeys } from '../js/sync.js';
import { neutralizedDetail } from '../js/calc.js';

const MAMAN = 'u-maman';
const MAMIE = 'u-mamie';
const REM = '11111111-1111-4111-8111-111111111111';
const REM2 = '22222222-2222-4222-8222-222222222222';
const T0 = '2026-12-10T08:02:00.000Z';

const ev = (over) => ({
  id: 'e1', household_id: 'hh', baby_id: 'b', type: 'medicament', started_at: T0, ended_at: null,
  deleted_at: null, created_by: MAMAN, data: {}, ...over,
});
/** Ce que l'app afficherait : null si rien n'a été perdu. */
function avis({ before, sent, server, role, userId, by = 'Maman' }) {
  const keys = neutralizedKeys(sent, server, touchedKeys(before, sent));
  if (!keys.length) return null;
  const allowed = role === 'parent' || server.created_by === userId;
  return { keys, detail: neutralizedDetail({ keys, allowed, by, type: server.type }) };
}

describe('Saisies santé neutralisées par le trigger', () => {
  test("parent : changer le rappel visé d'un « Pas aujourd'hui » → champ figé, pas une question de droits", () => {
    const before = ev({ type: 'rappel_saute', data: { reminder_id: REM } });
    const sent = { ...before, data: { reminder_id: REM2 } };
    const server = before; // le trigger remet reminder_id
    const a = avis({ before, sent, server, role: 'parent', userId: MAMAN });
    assert.deepEqual(a.keys, ['data.reminder_id']);
    assert.equal(a.detail, "Le rappel visé par « Pas aujourd'hui » ne change pas après coup.");
  });

  test("garde, auteure : changer le rappel visé de SON « Pas aujourd'hui » → champ figé", () => {
    const before = ev({ type: 'rappel_saute', created_by: MAMIE, data: { reminder_id: REM } });
    const sent = { ...before, data: { reminder_id: REM2 } };
    const a = avis({ before, sent, server: before, role: 'garde', userId: MAMIE, by: 'Papi & Mamie' });
    assert.deepEqual(a.keys, ['data.reminder_id']);
    assert.match(a.detail, /rappel visé/);
  });

  test("parent : transformer une couche en « Pas aujourd'hui » → le type est figé", () => {
    const before = ev({ type: 'couche', data: { pipi: true, caca: false } });
    const sent = { ...before, type: 'rappel_saute', data: { reminder_id: REM } };
    const server = { ...sent, type: 'couche' }; // type remis, data acceptée
    const a = avis({ before, sent, server, role: 'parent', userId: MAMAN });
    assert.deepEqual(a.keys, ['type']);
    assert.equal(a.detail, "Le type d'une saisie ne change pas après coup.");
  });

  test("garde : annuler le « Pas aujourd'hui » d'un parent → règle des droits, sans phrase sur le sommeil", () => {
    const before = ev({ type: 'rappel_saute', data: { reminder_id: REM } });
    const sent = { ...before, deleted_at: '2026-12-10T09:00:00.000Z' };
    const a = avis({ before, sent, server: before, role: 'garde', userId: MAMIE });
    assert.deepEqual(a.keys, ['deleted_at']);
    assert.equal(a.detail, 'Saisie de Maman : seuls les parents ou Maman peuvent la changer.');
  });

  test("garde : changer la dose d'un médicament d'un parent → règle des droits", () => {
    const before = ev({ data: { nom: 'Vitamine D', dose: '1 goutte', reminder_id: REM } });
    const sent = { ...before, data: { ...before.data, dose: '2 gouttes' } };
    const a = avis({ before, sent, server: before, role: 'garde', userId: MAMIE });
    assert.deepEqual(a.keys, ['data.dose']);
    assert.match(a.detail, /^Saisie de Maman : seuls les parents ou Maman/);
  });

  test("garde : changer l'heure et la valeur d'une température d'un parent → les deux clés perdues", () => {
    const before = ev({ type: 'temperature', data: { celsius: 38.2 } });
    const sent = { ...before, started_at: '2026-12-10T07:30:00.000Z', data: { celsius: 37.9 } };
    const a = avis({ before, sent, server: before, role: 'garde', userId: MAMIE });
    assert.deepEqual(a.keys.sort(), ['data.celsius', 'started_at']);
  });

  test("garde : commenter le médicament d'un parent → accepté, aucun avis", () => {
    const before = ev({ data: { nom: 'Vitamine D', dose: '1 goutte' } });
    const sent = { ...before, data: { ...before.data, commentaire: 'Bien pris' } };
    assert.equal(avis({ before, sent, server: sent, role: 'garde', userId: MAMIE }), null);
  });

  test('garde : corriger SA température → accepté, aucun avis', () => {
    const before = ev({ type: 'temperature', created_by: MAMIE, data: { celsius: 38.2 } });
    const sent = { ...before, data: { celsius: 37.9 } };
    assert.equal(avis({ before, sent, server: sent, role: 'garde', userId: MAMIE }), null);
  });

  test("parent : retirer le rappel d'un médicament (reminder_id null) → accepté, aucun avis", () => {
    const before = ev({ data: { nom: 'Vitamine D', dose: '1 goutte', reminder_id: REM } });
    const sent = { ...before, data: { ...before.data, reminder_id: null } };
    assert.equal(avis({ before, sent, server: sent, role: 'parent', userId: MAMAN }), null);
  });
});

describe('neutralizedDetail', () => {
  test("cas imprévu (droit de modifier, champ non figé) : on le dit quand même", () => {
    assert.equal(neutralizedDetail({ keys: ['data.nom'], allowed: true, by: 'Maman', type: 'medicament' }),
      'Le serveur a gardé la version précédente de cette saisie.');
  });
  test("sommeil d'un autre : la phrase sur le pilotage reste (bloc 0)", () => {
    assert.match(neutralizedDetail({ keys: ['started_at'], allowed: false, by: 'Maman', type: 'sommeil' }),
      /arrêtable par tous tant qu'il est en cours, et 15 min après/);
  });
  test("auteur inconnu : « d'un autre membre »", () => {
    assert.equal(neutralizedDetail({ keys: ['data.dose'], allowed: false, by: undefined, type: 'medicament' }),
      "Saisie d'un autre membre : seuls les parents peuvent la changer.");
  });
  test('saisie visée et message cité figés (réveil, réponse)', () => {
    assert.match(neutralizedDetail({ keys: ['data.cible'], allowed: true, type: 'reveil' }), /saisie visée/);
    assert.match(neutralizedDetail({ keys: ['data.reponse_a'], allowed: true, type: 'reponse' }), /message cité/);
  });
});
