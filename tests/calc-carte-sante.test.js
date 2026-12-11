// Clea & Nous — bloc D2 : carte Santé de l'accueil (température, médicament du jour, prochain RDV).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, parisWallToMs, healthCard, healthCardText, formatRdvShort } from '../js/calc.js';

const iso = (ms) => new Date(ms).toISOString();
let seq = 0;
const ev = (type, startMs, data = {}, extra = {}) => ({
  id: `e${++seq}`, type, baby_id: 'b1', started_at: iso(startMs), ended_at: null, data, deleted_at: null, created_by: 'maman', ...extra,
});
const at = (d, h, mi = 0, mo = 12) => parisWallToMs(2026, mo, d, h, mi);
const NOW = at(10, 15, 0); // jeudi 10 décembre 2026, 15:00 (Paris)
const VITD = { id: 'r-vitd', baby_id: 'b1', label: 'Vitamine D', dose: '1 goutte', time_of_day: '09:00:00', active: true };
const FER = { id: 'r-fer', baby_id: 'b1', label: 'Fer', dose: '', time_of_day: '18:00:00', active: true };
const sp = (x) => String(x).replace(/ /g, ' ');
const nameOf = (e) => ({ maman: 'Maman', mamie: 'Mamie' }[e?.created_by] || '');
const text = (events, reminders = [], now = NOW) => healthCardText(healthCard(events, reminders, now, 'b1'), now, nameOf);

describe('carte Santé : température', () => {
  test('dernière des 24 h, avec l\'heure ; fièvre en alerte', () => {
    const t = text([ev('temperature', at(10, 8), { celsius: 37.2 }), ev('temperature', at(10, 12, 41), { celsius: 38.4 })]).temp;
    assert.equal(sp(t.v), '38,4 °C');
    assert.equal(t.s, 'à 12:41');
    assert.equal(t.alert, true);
  });
  test('plus de 24 h ou supprimée : « — »', () => {
    const t = text([ev('temperature', NOW - DAY - 60_000, { celsius: 37 }), ev('temperature', at(10, 9), { celsius: 37 }, { deleted_at: iso(NOW) })]).temp;
    assert.deepEqual(t, { k: 'Température', v: '—', s: 'rien en 24 h' });
  });
});

describe('carte Santé : médicament', () => {
  test('un rappel donné : « Donnée ✓ », heure et auteur', () => {
    const m = text([ev('medicament', at(10, 9, 2), { nom: 'Vitamine D', reminder_id: VITD.id }, { created_by: 'mamie' })], [VITD]).med;
    assert.deepEqual(m, { k: 'Vitamine D', v: 'Donnée ✓', s: '09:02 · Mamie', ok: true });
  });
  test('un rappel pas encore donné (avant ou après l\'heure) : « À donner »', () => {
    assert.deepEqual(text([], [VITD]).med, { k: 'Vitamine D', v: 'À donner', s: 'rappel à 09:00' });
    assert.deepEqual(text([], [VITD], at(10, 7)).med, { k: 'Vitamine D', v: 'À donner', s: 'rappel à 09:00' });
  });
  test('prise d\'hier : ne compte pas pour aujourd\'hui', () => {
    const m = text([ev('medicament', at(9, 9), { nom: 'Vitamine D', reminder_id: VITD.id })], [VITD]).med;
    assert.equal(m.v, 'À donner');
  });
  test('« Pas aujourd\'hui » : par qui', () => {
    const m = text([ev('rappel_saute', at(10, 10), { reminder_id: VITD.id }, { created_by: 'mamie' })], [VITD]).med;
    assert.deepEqual(m, { k: 'Vitamine D', v: "Pas aujourd'hui", s: 'par Mamie' });
  });
  test('deux prises le même jour : prioritaire, en alerte', () => {
    const m = text([
      ev('medicament', at(10, 9), { nom: 'Vitamine D', reminder_id: VITD.id }),
      ev('medicament', at(10, 11), { nom: 'vitamine d' }),
    ], [VITD, FER]).med;
    assert.deepEqual(m, { k: 'Vitamine D', v: '2 prises', s: "aujourd'hui", alert: true });
  });
  test('plusieurs rappels : faits / total et le premier qui reste', () => {
    const given = ev('medicament', at(10, 9), { nom: 'Vitamine D', reminder_id: VITD.id });
    assert.deepEqual(text([given], [FER, VITD]).med, { k: 'Rappels', v: '1/2 faits', s: 'Fer à donner', ok: false });
    const skip = ev('rappel_saute', at(10, 14), { reminder_id: FER.id });
    assert.deepEqual(text([given, skip], [FER, VITD]).med, { k: 'Rappels', v: '2/2 faits', s: 'tout est fait', ok: true });
  });
  test('sans rappel : la dernière prise des 24 h, sinon « — »', () => {
    assert.deepEqual(text([ev('medicament', at(10, 10, 5), { nom: 'Doliprane' })]).med, { k: 'Médicament', v: 'Doliprane', s: '10:05 · Maman' });
    assert.deepEqual(text([ev('medicament', NOW - 2 * DAY, { nom: 'Doliprane' })]).med, { k: 'Médicament', v: '—', s: 'rien en 24 h' });
  });
  test('rappel inactif ou d\'un autre bébé : ignoré', () => {
    assert.equal(text([], [{ ...VITD, active: false }, { ...FER, baby_id: 'b2' }]).med.v, '—');
  });
});

describe('carte Santé : prochain RDV', () => {
  test('le plus proche, même dans 3 semaines', () => {
    const r = text([
      ev('rdv', at(30, 17, 15), { categorie: 'pediatre' }),
      ev('rdv', at(9, 10), { categorie: 'pmi' }), // passé
    ]).rdv;
    assert.deepEqual(r, { k: 'Prochain RDV', v: 'Pédiatre', s: '30 déc. 17:15' });
  });
  test('catégories en titre ; aucun RDV : « — »', () => {
    assert.equal(text([ev('rdv', at(11, 10), { categorie: 'autre' })]).rdv.v, 'RDV');
    assert.equal(text([ev('rdv', at(11, 10), { categorie: 'vaccin' })]).rdv.v, 'Vaccin');
    assert.deepEqual(text([]).rdv, { k: 'Prochain RDV', v: '—', s: 'aucun prévu' });
  });
  test('formatRdvShort : court pour tenir dans une case', () => {
    assert.equal(formatRdvShort(at(10, 18, 30), NOW), 'auj. 18:30');
    assert.equal(formatRdvShort(at(11, 10, 30), NOW), 'demain 10:30');
    assert.equal(formatRdvShort(at(14, 10, 30), NOW), 'lun. 10:30');
    assert.equal(formatRdvShort(at(17, 10, 30), NOW), '17 déc. 10:30');
    assert.equal(formatRdvShort(at(5, 9, 0, 1) + 365 * DAY, NOW).endsWith('09:00'), true);
  });
});
