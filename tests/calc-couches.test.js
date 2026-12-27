// Clea & Nous — page Couches : couches changées, intervalle, plus longs moments, tranches, couleurs
// et consistances, courbe « Pipis et cacas par jour ». Changements d'heure compris.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { HOUR, MINUTE, DAY, parisWallToMs, dailyAverage, diaperStats, diaperCurve, describeDiapers } from '../js/calc.js';

const iso = (ms) => new Date(ms).toISOString();
let seq = 0;
const at = (d, h, mi = 0, mo = 12) => parisWallToMs(2026, mo, d, h, mi);
const couche = (ms, what, more = {}, extra = {}) => ({
  id: `c${++seq}`, type: 'couche', started_at: iso(ms), ended_at: null, deleted_at: null,
  data: { pipi: what.includes('p'), caca: what.includes('c'), ...more }, ...extra,
});
const NOW = at(24, 15);
const plain = (s) => s.replace(/\s/g, ' ');
const slots = (s) => s.tranches.map((t) => t.couches);

describe('couches changées et intervalle', () => {
  test('une couche pipi + caca compte pour un pipi, un caca, et une seule couche', () => {
    const s = diaperStats([couche(at(23, 8), 'pc'), couche(at(23, 11), 'p'), couche(at(23, 14), 'c'), couche(at(23, 17), '')], NOW);
    assert.deepEqual(s.rows.at(-2), { day: { y: 2026, mo: 12, d: 23 }, pipis: 2, cacas: 2, couches: 4 });
    assert.deepEqual([s.couches, s.cacas], [4, 2]);
    assert.equal(dailyAverage(s.rows, 'couches', s.firstMs), 4);
  });

  test('intervalle moyen : entre deux couches qui se suivent ; rien avec une seule', () => {
    assert.equal(diaperStats([couche(at(23, 8), 'p'), couche(at(23, 12), 'c'), couche(at(23, 10), 'p')], NOW).intervalMoyenMs, 2 * HOUR);
    assert.equal(diaperStats([couche(at(23, 8), 'p')], NOW).intervalMoyenMs, null);
  });

  test('ni supprimées, ni futures, ni plus vieilles que 7 jours', () => {
    const s = diaperStats([
      couche(at(17, 23, 59), 'pc'), couche(at(18, 0), 'p'), couche(at(24, 14), 'p', {}, { deleted_at: iso(NOW) }), couche(at(24, 16), 'c'),
    ], NOW);
    assert.deepEqual([s.couches, s.cacas], [1, 0]);
    assert.equal(s.rows[0].pipis, 1);
  });

  test('aucune couche : rien à montrer, et jamais un faux zéro', () => {
    const s = diaperStats([], NOW);
    assert.deepEqual([s.couches, s.cacas, s.intervalMoyenMs, s.sansPipi, s.sansCaca, s.firstMs], [0, 0, null, null, null, null]);
    assert.deepEqual([slots(s), s.couleurs, s.consistances], [[0, 0, 0, 0], {}, {}]);
  });
});

describe('plus long moment sans pipi, sans caca', () => {
  test('entre deux couches, ou en cours depuis la dernière', () => {
    const s = diaperStats([couche(at(23, 6), 'pc'), couche(at(23, 20), 'p'), couche(at(24, 5), 'p'), couche(at(24, 13), 'p')], NOW);
    assert.deepEqual(s.sansPipi, { ms: 14 * HOUR, startMs: at(23, 6), ongoing: false });
    assert.deepEqual(s.sansCaca, { ms: DAY + 9 * HOUR, startMs: at(23, 6), ongoing: true });
  });

  test("commencé avant les 7 jours et fini dedans : compté en entier ; fini avant : ignoré", () => {
    const old = [couche(at(10, 8), 'pc'), couche(at(16, 8), 'pc')];
    const s = diaperStats([...old, couche(at(18, 8), 'pc'), couche(at(24, 14), 'p'), couche(at(19, 8), 'p')], NOW);
    assert.deepEqual(s.sansCaca, { ms: 6 * DAY + 7 * HOUR, startMs: at(18, 8), ongoing: true });
    const t = diaperStats([...old, couche(at(18, 8), 'c'), couche(at(19, 8), 'c'), couche(at(20, 8), 'c'), couche(at(21, 8), 'c'), couche(at(22, 8), 'c'), couche(at(23, 8), 'c'), couche(at(24, 8), 'c')], NOW);
    assert.deepEqual(t.sansCaca, { ms: 2 * DAY, startMs: at(16, 8), ongoing: false });
  });

  test('jamais de caca noté : rien, même avec des pipis', () => {
    const s = diaperStats([couche(at(23, 8), 'p')], NOW);
    assert.equal(s.sansCaca, null);
    assert.equal(s.sansPipi.ongoing, true);
  });
});

describe('répartitions', () => {
  test('par tranche : 6 h pile, midi et 18 h ouvrent la suivante', () => {
    const s = diaperStats([[0, 0], [5, 59], [6, 0], [11, 59], [12, 0], [17, 59], [18, 0], [23, 59], [23, 58]].map(([h, mi]) => couche(at(23, h, mi), 'p')), NOW);
    assert.deepEqual(s.tranches.map((t) => [t.de, t.a]), [[0, 6], [6, 12], [12, 18], [18, 24]]);
    assert.deepEqual(slots(s), [2, 2, 2, 3]);
  });

  test('couleurs et consistances : les cacas seulement, et seulement si c\'est noté', () => {
    const s = diaperStats([
      couche(at(23, 8), 'c', { couleur: 'jaune', consistance: 'molle' }), couche(at(23, 9), 'pc', { couleur: 'jaune' }),
      couche(at(23, 10), 'c', { couleur: 'vert', consistance: 'liquide' }), couche(at(23, 11), 'c'),
      couche(at(23, 12), 'p', { couleur: 'noir', consistance: 'dure' }), // caca décoché après coup
    ], NOW);
    assert.equal(s.cacas, 4);
    assert.deepEqual([s.couleurs, s.consistances], [{ jaune: 2, vert: 1 }, { molle: 1, liquide: 1 }]);
  });
});

describe('courbe « Pipis et cacas par jour »', () => {
  test("avant la première saisie : aucune valeur ; ensuite, un vrai zéro ; aujourd'hui en cours", () => {
    const c = diaperCurve(diaperStats([couche(at(21, 9), 'pc'), couche(at(21, 12), 'p'), couche(at(23, 9), 'pc'), couche(at(24, 9), 'c')], NOW));
    assert.deepEqual(c.points.map((p) => p.pipis), [null, null, null, 2, 0, 1, 0]);
    assert.deepEqual(c.points.map((p) => p.cacas), [null, null, null, 1, 0, 1, 1]);
    assert.deepEqual(c.points.map((p) => p.ongoing), [false, false, false, false, false, false, true]);
    assert.deepEqual(c.averages, { pipis: 1, cacas: 2 / 3 }, 'jours complets seulement');
  });

  test("première saisie aujourd'hui : un point, pas de moyenne", () => {
    const c = diaperCurve(diaperStats([couche(at(24, 9), 'pc')], NOW));
    assert.deepEqual(c.points.map((p) => p.pipis), [null, null, null, null, null, null, 1]);
    assert.deepEqual(c.averages, { pipis: null, cacas: null });
  });

  test('détail au tap', () => {
    assert.equal(plain(describeDiapers({ pipis: 6, cacas: 4, couches: 7 })), '6 pipis, 4 cacas, 7 couches');
    assert.equal(plain(describeDiapers({ pipis: 1, cacas: 0, couches: 1 })), '1 pipi, 0 caca, 1 couche');
  });
});

describe("changement d'heure", () => {
  test('25 octobre (25 h) : le jour va de minuit à minuit, les deux 2 h 30 dans la tranche 0-6 h', () => {
    const [un, deux] = [Date.UTC(2026, 9, 25, 0, 30), Date.UTC(2026, 9, 25, 1, 30)];
    const s = diaperStats([
      couche(at(24, 23, 59, 10), 'p'), couche(at(25, 0, 0, 10), 'pc'), couche(un, 'p'), couche(deux, 'p'),
      couche(at(25, 6, 0, 10), 'p'), couche(at(25, 23, 59, 10), 'c'), couche(at(26, 0, 0, 10), 'p'),
    ], at(26, 12, 0, 10));
    const [, , , , sam, dim, lun] = s.rows;
    assert.deepEqual([sam, dim, lun].map((r) => [r.day.d, r.pipis, r.cacas, r.couches]), [[24, 1, 0, 1], [25, 4, 2, 5], [26, 1, 0, 1]]);
    assert.deepEqual(slots(s), [4, 1, 0, 2]);
    // Temps écoulé, et non l'écart à l'horloge : de 6 h à minuit, 18 h ; de 0 h à 23 h 59, 24 h 59.
    assert.deepEqual(s.sansPipi, { ms: 18 * HOUR, startMs: at(25, 6, 0, 10), ongoing: false });
    assert.equal(s.sansCaca.ms, 24 * HOUR + 59 * MINUTE);
  });

  test('29 mars (23 h) : de 1 h 30 à 3 h 30, une heure', () => {
    const s = diaperStats([couche(at(29, 1, 30, 3), 'p'), couche(at(29, 3, 30, 3), 'pc'), couche(at(28, 23, 30, 3), 'p')], at(29, 4, 0, 3));
    assert.deepEqual(s.rows.slice(-2).map((r) => r.couches), [1, 2]);
    assert.equal(s.intervalMoyenMs, 90 * MINUTE);
    assert.deepEqual(slots(s), [2, 0, 0, 1]);
  });
});
