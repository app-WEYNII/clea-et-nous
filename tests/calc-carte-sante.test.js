// Clea & Nous — bloc D2, v34 : carte Santé de l'accueil (température ou poids, médicament du jour, prochain RDV).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, parisWallToMs, healthCard, healthCardText, rdvCell } from '../js/calc.js';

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
const text = (events, reminders = [], now = NOW, baby = { id: 'b1' }) => healthCardText(healthCard(events, reminders, now, baby), now, nameOf);

describe('carte Santé : température, sinon poids', () => {
  test('dernière des 24 h, avec l\'heure ; fièvre en alerte', () => {
    const t = text([ev('temperature', at(10, 8), { celsius: 37.2 }), ev('temperature', at(10, 12, 41), { celsius: 38.4 })]).temp;
    assert.equal(sp(t.v), '38,4 °C');
    assert.equal(t.s, 'à 12:41');
    assert.equal(t.alert, true);
  });
  test('24 h pile : encore la température ; une minute de plus : le dernier poids', () => {
    const pesee = ev('croissance', at(8, 10), { poids_g: 3420 });
    const juste = text([pesee, ev('temperature', NOW - DAY, { celsius: 37 })]);
    assert.equal(sp(juste.temp.v), '37,0 °C');
    assert.equal(juste.poids, null);
    const t = text([pesee, ev('temperature', NOW - DAY - 60_000, { celsius: 37 }), ev('temperature', at(10, 9), { celsius: 37 }, { deleted_at: iso(NOW) })]);
    assert.equal(t.temp, null);
    assert.deepEqual({ ...t.poids, v: sp(t.poids.v) }, { k: 'Poids', v: '3,420 kg', s: 'voir la courbe' });
  });
  test('poids : le plus récent, celui de la fiche de naissance sinon ; ni supprimé, ni futur, ni taille seule', () => {
    const baby = { id: 'b1', birth_at: iso(at(1, 8)), birth_weight_g: 3250 };
    const g = (events) => sp(text(events, [], NOW, baby).poids.v);
    assert.equal(g([]), '3,250 kg');
    assert.equal(g([ev('croissance', at(9, 10), { poids_g: 3500 }), ev('croissance', at(5, 10), { poids_g: 3300 }), ev('croissance', at(10, 10), { taille_cm: 51 })]), '3,500 kg');
    assert.equal(g([ev('croissance', at(9, 10), { poids_g: 3500 }, { deleted_at: iso(NOW) }), ev('croissance', at(11, 10), { poids_g: 3600 })]), '3,250 kg');
  });
  test('ni température ni poids : « — »', () => {
    assert.deepEqual(text([]).poids, { k: 'Poids', v: '—', s: 'pas encore noté' });
  });
});

describe('carte Santé : médicament', () => {
  test('un rappel donné : « Donnée ✓ », heure et auteur', () => {
    const m = text([ev('medicament', at(10, 9, 2), { nom: 'Vitamine D', reminder_id: VITD.id }, { created_by: 'mamie' })], [VITD]).med;
    assert.deepEqual(m, { k: 'Vitamine D', v: 'Donnée ✓', s: '09:02 · Mamie', ok: true });
  });
  test('un rappel pas encore donné : « À donner », et l\'heure du prochain créneau du jour', () => {
    assert.deepEqual(text([], [VITD], at(10, 7)).med, { k: 'Vitamine D', v: 'À donner', s: 'rappel à 09:00', due: false });
    assert.deepEqual(text([], [VITD]).med, { k: 'Vitamine D', v: 'À donner', s: 'rappel à 17:00', due: true }); // 9, 11, 13, 15, 17… : 15:00 pile est passé
    assert.deepEqual(text([], [VITD], at(10, 21, 30)).med, { k: 'Vitamine D', v: 'À donner', s: 'pas encore notée', due: true }); // plus de créneau aujourd'hui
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
    assert.deepEqual(text([given], [FER, VITD]).med, { k: 'Rappels', v: '1/2 faits', s: 'Fer à donner', ok: false, due: false });
    assert.equal(text([given], [FER, VITD], at(10, 18, 30)).med.due, true); // 18 h passées : le fer est dû
    const skip = ev('rappel_saute', at(10, 14), { reminder_id: FER.id });
    assert.deepEqual(text([given, skip], [FER, VITD]).med, { k: 'Rappels', v: '2/2 faits', s: 'tout est fait', ok: true, due: false });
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
    assert.deepEqual(r, { k: 'Prochain RDV', v: '30 déc.', s: 'à 17:15' });
  });
  test('aucun RDV : « — »', () => {
    assert.deepEqual(text([]).rdv, { k: 'Prochain RDV', v: '—', s: 'aucun prévu' });
  });
  test('rdvCell : le jour et l\'heure, court pour tenir dans une case', () => {
    const c = (ms) => { const x = rdvCell(ms, NOW); return [sp(x.v), sp(x.s)]; };
    assert.deepEqual(c(at(10, 18, 30)), ['18:30', "aujourd'hui"]);
    assert.deepEqual(c(at(11, 0, 15)), ['00:15', 'demain']);
    assert.deepEqual(c(at(14, 10, 30)), ['lun. 10:30', 'dans 4 jours']);
    assert.deepEqual(c(at(16, 10, 30)), ['mer. 10:30', 'dans 6 jours']);
    assert.deepEqual(c(at(17, 10, 30)), ['17 déc.', 'à 10:30']); // même jour de la semaine : la date
  });
});
