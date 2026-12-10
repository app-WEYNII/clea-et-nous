// Clea & Nous — tests des statistiques sur 7 jours (node --test).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  HOUR, MINUTE, parisWallToMs, lastDays, dailyAverage, firstEventMs, mealStats, sleepStats,
  diaperStats, whoDidWhat, nightEndingOn,
} from '../js/calc.js';

const iso = (ms) => new Date(ms).toISOString();
let seq = 0;
const ev = (type, startMs, extra = {}) => ({
  id: `s${++seq}`, type, started_at: iso(startMs), ended_at: null, data: {}, deleted_at: null, ...extra,
});
const at = (d, h, mi = 0, mo = 12) => parisWallToMs(2026, mo, d, h, mi);
const NOW = at(10, 15, 0); // jeudi 10 décembre 2026, 15:00 (Paris)
const tetee = (startMs, gMin, dMin) => ev('tetee', startMs, {
  ended_at: iso(startMs + (gMin + dMin) * MINUTE),
  data: { segments: [
    { sein: 'G', start: iso(startMs), end: iso(startMs + gMin * MINUTE) },
    { sein: 'D', start: iso(startMs + gMin * MINUTE), end: iso(startMs + (gMin + dMin) * MINUTE) },
  ] },
});
const sommeil = (startMs, endMs, kind, extra = {}) =>
  ev('sommeil', startMs, { ended_at: endMs == null ? null : iso(endMs), data: { kind, kind_manuel: false }, ...extra });

describe('jours et moyennes', () => {
  test('lastDays : 7 jours calendaires, du plus ancien à aujourd\'hui', () => {
    const days = lastDays(NOW);
    assert.equal(days.length, 7);
    assert.deepEqual(days[0], { y: 2026, mo: 12, d: 4 });
    assert.deepEqual(days[6], { y: 2026, mo: 12, d: 10 });
    assert.deepEqual(lastDays(at(2, 1, 0, 3)).map((d) => `${d.mo}/${d.d}`), ['2/24', '2/25', '2/26', '2/27', '2/28', '3/1', '3/2']);
  });

  test('dailyAverage : jours complets seulement, à partir de la première saisie', () => {
    const rows = lastDays(NOW).map((day, i) => ({ day, n: [0, 0, 0, 6, 8, 10, 2][i] }));
    // Première saisie le 7 : on moyenne les 7, 8 et 9 (le 10, en cours, est exclu).
    assert.equal(dailyAverage(rows, 'n', at(7, 9)), 8);
    // Première saisie aujourd'hui : aucun jour complet → la valeur du jour.
    assert.equal(dailyAverage(rows, 'n', at(10, 9)), 2);
    assert.equal(dailyAverage(rows, 'n', null), null);
  });

  test('firstEventMs ignore les saisies supprimées', () => {
    assert.equal(firstEventMs([ev('couche', at(3, 8), { deleted_at: iso(NOW) }), ev('couche', at(5, 8))]), at(5, 8));
    assert.equal(firstEventMs([]), null);
  });
});

describe('repas', () => {
  const events = [
    tetee(at(9, 6), 10, 5),
    ev('biberon', at(9, 9), { data: { ml: 90, lait: 'infantile' } }),
    tetee(at(9, 12), 6, 12),
    ev('biberon', at(10, 6), { data: { ml: 60, lait: 'maternel' } }),
    tetee(at(10, 9), 8, 0),
    ev('biberon', at(2, 9), { data: { ml: 500 } }),                            // hors des 7 jours
    ev('biberon', at(10, 10), { data: { ml: 999 }, deleted_at: iso(NOW) }),   // supprimé
  ];
  const s = mealStats(events, NOW);

  test('repas et ml de biberon par jour', () => {
    assert.deepEqual(s.rows.map((r) => r.repas), [0, 0, 0, 0, 0, 3, 2]);
    assert.deepEqual(s.rows.map((r) => r.biberonMl), [0, 0, 0, 0, 0, 90, 60]);
  });

  test('intervalle moyen entre repas, durée moyenne et répartition des tétées', () => {
    // 06:00 → 09:00 → 12:00 → (le 10) 06:00 → 09:00 : 3 h, 3 h, 18 h, 3 h
    assert.equal(s.intervalMoyenMs, (3 + 3 + 18 + 3) / 4 * HOUR);
    assert.equal(s.tetees, 3);
    assert.equal(s.teteeMoyenneMs, (15 + 18 + 8) / 3 * MINUTE);
    assert.deepEqual(s.seins, { G: 24 * MINUTE, D: 17 * MINUTE });
  });

  test('rien de noté : pas de moyenne', () => {
    const empty = mealStats([], NOW);
    assert.equal(empty.intervalMoyenMs, null);
    assert.equal(empty.teteeMoyenneMs, null);
  });
});

describe('sommeil', () => {
  test('total par jour, au prorata autour de minuit, réparti en sieste et nuit', () => {
    const events = [
      sommeil(at(8, 21), at(9, 3), 'nuit'),     // 3 h le 8, 3 h le 9
      sommeil(at(9, 14), at(9, 15, 30), 'sieste'),
      sommeil(at(10, 13), null, 'sieste'),     // en cours : jusqu'à maintenant (15:00)
    ];
    const s = sleepStats(events, NOW, '20:00', '07:00');
    const by = Object.fromEntries(s.rows.map((r) => [r.day.d, r]));
    assert.equal(by[8].nuitMs, 3 * HOUR);
    assert.equal(by[9].nuitMs, 3 * HOUR);
    assert.equal(by[9].siesteMs, 1.5 * HOUR);
    assert.equal(by[9].totalMs, 4.5 * HOUR);
    assert.equal(by[10].siesteMs, 2 * HOUR);
    assert.deepEqual(s.plusLongue, { ms: 6 * HOUR, startMs: at(8, 21), ongoing: false });
    assert.equal(s.siestes, 2);
    assert.equal(s.siesteMoyenneMs, 1.5 * HOUR); // la sieste en cours n'est pas moyennée
  });

  test('réveils nocturnes par nuit (nuit du 9 au 10 rangée au 10)', () => {
    const events = [
      sommeil(at(8, 20), at(8, 23), 'nuit'),
      sommeil(at(8, 23, 30), at(9, 2), 'nuit'),
      sommeil(at(9, 2, 30), at(9, 6), 'nuit'),   // 3 réveils dans la nuit du 8 au 9
      sommeil(at(9, 20), at(10, 4), 'nuit'),     // 1 réveil dans la nuit du 9 au 10
      sommeil(at(10, 4, 30), at(10, 7, 30), 'nuit'), // réveil après 07:00 : hors plage
    ];
    const s = sleepStats(events, NOW, '20:00', '07:00');
    const by = Object.fromEntries(s.nights.map((n) => [n.day.d, n.reveils]));
    assert.equal(by[9], 3);
    assert.equal(by[10], 1);
    assert.equal(s.reveilsMoyen, 2); // nuits terminées depuis la première saisie : 3 et 1
  });

  test('nuit en cours, puis nuit terminée sans réveil', () => {
    const evening = at(10, 21);
    const s = sleepStats([sommeil(at(10, 20, 30), null, 'nuit')], at(10, 6), '20:00', '07:00');
    assert.equal(s.nights.at(-1).current, true);
    const s2 = sleepStats([], evening, '20:00', '07:00');
    assert.equal(s2.nights.at(-1).reveils, 0); // nuit du 9 au 10 : terminée, aucun réveil
  });

  test('nightEndingOn : plage qui ne passe pas minuit, et changement d\'heure', () => {
    const day = { y: 2026, mo: 12, d: 10 };
    assert.deepEqual(nightEndingOn(day, '00:30', '06:00'), { start: at(10, 0, 30), end: at(10, 6) });
    // Passage à l'heure d'hiver la nuit du 24 au 25 octobre 2026 : la nuit dure 12 h.
    const n = nightEndingOn({ y: 2026, mo: 10, d: 25 }, '20:00', '07:00');
    assert.equal(n.end - n.start, 12 * HOUR);
  });

  test('changement d\'heure : le 25 octobre compte 25 h', () => {
    const now = at(26, 12, 0, 10);
    const s = sleepStats([sommeil(at(24, 22, 0, 10), at(26, 0, 0, 10), 'nuit')], now, '20:00', '07:00');
    const by = Object.fromEntries(s.rows.map((r) => [r.day.d, r.totalMs]));
    assert.equal(by[24], 2 * HOUR);
    assert.equal(by[25], 25 * HOUR);
  });
});

describe('couches et auteurs', () => {
  const P = 'parent-1';
  const G = 'garde-1';
  const events = [
    ev('couche', at(9, 8), { data: { pipi: true, caca: true }, created_by: P }),
    ev('couche', at(9, 11), { data: { pipi: true, caca: false }, created_by: G }),
    ev('couche', at(10, 8), { data: { pipi: false, caca: true }, created_by: G }),
    ev('biberon', at(10, 9), { data: { ml: 60 }, created_by: G }),
    sommeil(at(10, 10), at(10, 11), 'sieste', { created_by: P }),
    ev('couche', at(10, 12), { data: { pipi: true } }),               // en attente d'envoi
    ev('tetee', at(10, 13), { created_by: P }),                        // pas compté
    ev('couche', at(1, 8), { data: { pipi: true }, created_by: G }),   // hors des 7 jours
  ];

  test('pipis et cacas par jour', () => {
    const s = diaperStats(events, NOW);
    assert.deepEqual(s.rows.slice(-2).map((r) => [r.pipis, r.cacas]), [[2, 1], [1, 1]]);
  });

  test('qui a fait quoi : couches, biberons, couchers par personne', () => {
    assert.deepEqual(whoDidWhat(events, NOW, P), [
      { userId: G, couches: 2, biberons: 1, couchers: 0, total: 3 },
      { userId: P, couches: 2, biberons: 0, couchers: 1, total: 3 },
    ].sort((a, b) => b.total - a.total || a.userId.localeCompare(b.userId)));
    assert.deepEqual(whoDidWhat([], NOW, P), []);
  });
});
