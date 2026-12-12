// Clea & Nous — bloc D3 : calendrier (grille du mois, repères, détail d'un jour).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  DAY, parisWallToMs, monthGrid, monthLabel, longDayLabel, shiftMonth, compareMonth, calendarRange,
  calendarMarks, calendarDay, dayKey, parseDayKey, daysUntilLabel,
} from '../js/calc.js';

const iso = (ms) => new Date(ms).toISOString();
let seq = 0;
const ev = (type, startMs, data = {}, extra = {}) => ({
  id: `e${++seq}`, type, baby_id: 'b1', started_at: iso(startMs), ended_at: null, data, deleted_at: null, created_by: 'maman', ...extra,
});
const at = (d, h, mi = 0, mo = 12, y = 2026) => parisWallToMs(y, mo, d, h, mi);
const NOW = at(11, 15); // vendredi 11 décembre 2026, 15:00 (Paris)
const VITD = { id: 'r-vitd', baby_id: 'b1', label: 'Vitamine D', dose: '1 goutte', time_of_day: '09:00:00', active: true };
const sp = (x) => String(x).replace(/ /g, ' ');

describe('grille du mois', () => {
  test('décembre 2026 : commence un mardi, 5 semaines', () => {
    const g = monthGrid({ y: 2026, mo: 12 });
    assert.equal(g.length, 35);
    assert.equal(g[0], null);
    assert.deepEqual(g[1], { y: 2026, mo: 12, d: 1 });
    assert.deepEqual(g[31], { y: 2026, mo: 12, d: 31 });
    assert.equal(g[34], null);
  });
  test('février 2027 (lundi 1er, 28 jours) : 4 semaines pile ; mars 2026 (dimanche 1er) : 6 semaines', () => {
    assert.equal(monthGrid({ y: 2027, mo: 2 }).length, 28);
    const mars = monthGrid({ y: 2026, mo: 3 });
    assert.equal(mars.filter((c) => c === null).slice(0, 6).length, 6);
    assert.deepEqual(mars[6], { y: 2026, mo: 3, d: 1 });
    assert.equal(mars.length, 42);
  });
  test('libellés, mois voisins, clés', () => {
    assert.equal(monthLabel({ y: 2026, mo: 12 }), 'décembre 2026');
    assert.equal(longDayLabel({ y: 2026, mo: 12, d: 14 }), 'lundi 14 décembre');
    assert.deepEqual(shiftMonth({ y: 2026, mo: 12 }, 1), { y: 2027, mo: 1 });
    assert.deepEqual(shiftMonth({ y: 2026, mo: 1 }, -1), { y: 2025, mo: 12 });
    assert.ok(compareMonth({ y: 2027, mo: 1 }, { y: 2026, mo: 12 }) > 0);
    assert.equal(dayKey({ y: 2026, mo: 3, d: 9 }), '2026-03-09');
    assert.deepEqual(parseDayKey('2026-03-09'), { y: 2026, mo: 3, d: 9 });
    assert.equal(parseDayKey('09/03/2026'), null);
  });
  test('mois parcourables : depuis la naissance, jusqu\'à un an après', () => {
    assert.deepEqual(calendarRange(iso(at(2, 4, 0, 11)), NOW), { min: { y: 2026, mo: 11 }, max: { y: 2027, mo: 12 } });
    assert.deepEqual(calendarRange(null, NOW).min, { y: 2025, mo: 12 });
  });
});

describe('repères', () => {
  test('RDV passés et futurs, fièvre et pesées passées ; ni rappels, ni soins, ni supprimés', () => {
    const m = calendarMarks([
      ev('rdv', at(9, 10), { categorie: 'pediatre' }),
      ev('rdv', at(30, 17, 15), { categorie: 'vaccin' }),
      ev('rdv', at(30, 9), { categorie: 'pmi' }),
      ev('temperature', at(5, 8), { celsius: 38.2 }),
      ev('temperature', at(6, 8), { celsius: 37.2 }),
      ev('croissance', at(3, 12), { poids_g: 3400 }),
      ev('soin', at(6, 18), { soin: 'bain' }),
      ev('medicament', at(7, 9), { nom: 'Vitamine D' }),
      ev('rdv', at(20, 9), { categorie: 'pmi' }, { deleted_at: iso(NOW) }),
      ev('rdv', at(2, 9, 0, 1, 2027), { categorie: 'pmi' }), // autre mois
    ], { y: 2026, mo: 12 }, NOW);
    assert.deepEqual(Object.fromEntries(m), {
      '2026-12-09': { rdv: 1, fievre: false, pesee: false, souvenir: false },
      '2026-12-30': { rdv: 2, fievre: false, pesee: false, souvenir: false },
      '2026-12-05': { rdv: 0, fievre: true, pesee: false, souvenir: false },
      '2026-12-03': { rdv: 0, fievre: false, pesee: true, souvenir: false },
    });
  });
  test('jour de Paris : un RDV à 00:30 le 1er reste le 1er (pas le 30 du mois d\'avant en UTC)', () => {
    const m = calendarMarks([ev('rdv', at(1, 0, 30), { categorie: 'pmi' })], { y: 2026, mo: 12 }, NOW);
    assert.deepEqual([...m.keys()], ['2026-12-01']);
  });
  test('changement d\'heure : le 29 mars 2026 garde ses repères', () => {
    const m = calendarMarks([ev('rdv', at(29, 23, 30, 3), { categorie: 'pmi' })], { y: 2026, mo: 3 }, NOW);
    assert.deepEqual([...m.keys()], ['2026-03-29']);
  });
});

describe('détail d\'un jour', () => {
  test('jour à venir : RDV par heure et rappels « à venir »', () => {
    const a = ev('rdv', at(14, 15), { categorie: 'pediatre' });
    const b = ev('rdv', at(14, 10, 30), { categorie: 'pmi' });
    const d = calendarDay([a, b], [VITD], { y: 2026, mo: 12, d: 14 }, NOW, 'b1');
    assert.deepEqual(d.rdvs.map((e) => e.id), [b.id, a.id]);
    assert.equal(d.reminders.length, 1);
    assert.equal(d.reminders[0].state, 'a-venir');
    assert.equal(d.reminders[0].dueMs, at(14, 9));
    assert.deepEqual(d.items, []);
  });
  test('aujourd\'hui : rappel avec son état, sa prise n\'est pas répétée dans les items', () => {
    const take = ev('medicament', at(11, 9, 2), { nom: 'Vitamine D', reminder_id: VITD.id });
    const doli = ev('medicament', at(11, 10), { nom: 'Doliprane' });
    const bain = ev('soin', at(11, 11), { soin: 'bain' });
    const later = ev('temperature', at(11, 18), { celsius: 37 }); // pas encore passée
    const d = calendarDay([take, doli, bain, later], [VITD], { y: 2026, mo: 12, d: 11 }, NOW, 'b1');
    assert.equal(d.reminders[0].state, 'donne');
    assert.deepEqual(d.items.map((e) => e.id), [doli.id, bain.id]);
  });
  test('jour passé : pas de rappels, mais les prises, « Pas aujourd\'hui », températures, mesures et soins', () => {
    const items = [
      ev('medicament', at(5, 9), { nom: 'Vitamine D', reminder_id: VITD.id }),
      ev('rappel_saute', at(5, 10), { reminder_id: 'r-fer' }),
      ev('temperature', at(5, 8), { celsius: 38.2 }),
      ev('croissance', at(5, 12), { poids_g: 3400 }),
      ev('soin', at(5, 18), { soin: 'bain' }),
      ev('biberon', at(5, 13), { ml: 60 }), // pas dans le calendrier
    ];
    const d = calendarDay(items, [VITD], { y: 2026, mo: 12, d: 5 }, NOW, 'b1');
    assert.deepEqual(d.reminders, []);
    assert.deepEqual(d.items.map((e) => e.type), ['temperature', 'medicament', 'rappel_saute', 'croissance', 'soin']);
  });
  test('daysUntilLabel', () => {
    assert.equal(daysUntilLabel(at(11, 20), NOW), "aujourd'hui");
    assert.equal(daysUntilLabel(at(12, 8), NOW), 'demain');
    assert.equal(sp(daysUntilLabel(at(30, 8), NOW)), 'dans 19 jours');
    assert.equal(daysUntilLabel(at(10, 8), NOW), 'hier');
    assert.ok(daysUntilLabel(NOW + 40 * DAY, NOW).startsWith('dans'));
  });
});
