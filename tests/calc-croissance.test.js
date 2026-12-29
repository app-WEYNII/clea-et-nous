// Clea & Nous — V2, bloc B : croissance (poids, taille, périmètre crânien).
// Séries par mesure (point de naissance de la fiche compris), écart depuis la dernière
// pesée, âge, limites de saisie ; et la preuve que la croissance n'entre dans aucun total.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  DAY, parisWallToMs, summary24h, daySummary, parisDay, mealStats, whoDidWhat, firstEventMs, describeEvent,
  growthSeries, growthGain, formatGain, ageAt, growthSummary, headError, formatCm, describeGrowth,
  weightError, lengthError, LIMITS,
} from '../js/calc.js';

const iso = (ms) => new Date(ms).toISOString();
let seq = 0;
const ev = (type, startMs, data = {}, extra = {}) => ({
  id: `e${++seq}`, baby_id: 'b1', type, started_at: iso(startMs), ended_at: null, data, deleted_at: null, created_by: 'maman', ...extra,
});
const at = (d, h, mi = 0, mo = 12) => parisWallToMs(2026, mo, d, h, mi);
const NOW = at(10, 15);
const sp = (x) => (typeof x === 'string' ? x.replace(/ /g, ' ') : x);
const BABY = { id: 'b1', birth_at: iso(at(1, 4, 30, 11)), birth_weight_g: 3250, birth_length_cm: 49.5 };
const mesure = (ms, data, extra) => ev('croissance', ms, data, extra);

describe('séries de croissance', () => {
  const a = mesure(at(20, 10, 0, 11), { poids_g: 3400, taille_cm: 51 });
  const b = mesure(at(3, 11), { poids_g: 3800 });
  const c = mesure(at(9, 9), { poids_g: 3980, perimetre_cm: 37.5 });
  const del = mesure(at(8, 9), { poids_g: 9999 }, { deleted_at: iso(NOW) });
  const futur = mesure(at(11, 9), { poids_g: 4100 });
  const autre = mesure(at(9, 10), { poids_g: 5000 }, { baby_id: 'b2' });
  const events = [c, del, a, futur, autre, b, ev('biberon', at(9, 8), { ml: 90 })];

  test('poids : naissance de la fiche, puis les pesées passées, dans l\'ordre', () => {
    const s = growthSeries(events, BABY, 'poids', NOW);
    assert.deepEqual(s.map((p) => p.value), [3250, 3400, 3800, 3980]);
    assert.equal(s[0].birth, true);
    assert.equal(s[0].event, null);
    assert.equal(s[3].event.id, c.id);
  });
  test('taille : seulement les saisies qui la renseignent ; périmètre : pas de point de naissance', () => {
    assert.deepEqual(growthSeries(events, BABY, 'taille', NOW).map((p) => p.value), [49.5, 51]);
    assert.deepEqual(growthSeries(events, BABY, 'perimetre', NOW).map((p) => p.value), [37.5]);
  });
  test('sans date de naissance : pas de point de naissance', () => {
    const s = growthSeries(events, { ...BABY, birth_at: null }, 'poids', NOW);
    assert.deepEqual(s.map((p) => p.value), [3400, 3800, 3980]);
  });
  test('gain depuis la dernière pesée, en jours de Paris', () => {
    const g = growthGain(growthSeries(events, BABY, 'poids', NOW));
    assert.equal(g.delta, 180);
    assert.equal(g.days, 6);
    assert.equal(sp(formatGain('poids', g)), '+180 g en 6 j');
    assert.equal(sp(formatGain('poids', { delta: -50, days: 2 })), '−50 g en 2 j');
    assert.equal(sp(formatGain('taille', { delta: 1.5, days: 14 })), '+1,5 cm en 14 j');
    assert.equal(sp(formatGain('poids', { delta: 20, days: 0 })), '+20 g le même jour');
    assert.equal(sp(formatGain('poids', { delta: 1900, days: 220 })), '+1 900 g en 220 j');
    assert.equal(sp(formatGain('poids', { delta: 1000, days: 60 })), '+1 000 g en 60 j');
    assert.equal(growthGain([{ ms: 1, value: 1 }]), null);
    assert.equal(formatGain('poids', null), '');
  });
  test('growthSummary : dernière valeur et écart de chaque mesure', () => {
    const [p, t, pc] = growthSummary(events, BABY, NOW);
    assert.equal(p.last.value, 3980);
    assert.equal(t.last.value, 51);
    assert.equal(t.gain.delta, 1.5);
    assert.equal(pc.gain, null);
  });
});

describe('âge et affichage', () => {
  const birth = at(1, 4, 30, 11);
  test('ageAt : naissance, jours, semaines, mois', () => {
    assert.equal(ageAt(birth, birth + 3600_000), 'naissance');
    assert.equal(sp(ageAt(birth, at(13, 9, 0, 11))), '12 j');
    assert.equal(sp(ageAt(birth, at(10, 9))), '5 sem.');
    assert.equal(sp(ageAt(birth, parisWallToMs(2027, 3, 5, 9, 0))), '4 mois');
    assert.equal(sp(ageAt(birth, parisWallToMs(2027, 2, 28, 9, 0))), '3 mois', 'le 1er du mois pas encore atteint');
    assert.equal(ageAt(null, NOW), null);
  });
  test('formatCm, describeGrowth, describeEvent', () => {
    assert.equal(sp(formatCm(49.5)), '49,5 cm');
    assert.equal(sp(formatCm(52)), '52 cm');
    assert.equal(formatCm(null), '');
    assert.equal(sp(describeGrowth({ poids_g: 3450, taille_cm: 52, perimetre_cm: 36 })), '3,450 kg, taille 52 cm, PC 36 cm');
    assert.equal(describeEvent(mesure(NOW, { poids_g: 3450 }), NOW).title, 'Pesée');
    assert.equal(describeEvent(mesure(NOW, { poids_g: 3450, taille_cm: 52 }), NOW).title, 'Mesure');
    assert.equal(describeEvent(mesure(NOW, { perimetre_cm: 36 }), NOW).title, 'Mesure');
  });
});

describe('limites de saisie', () => {
  test('périmètre crânien : 25 à 60 cm (app)', () => {
    assert.equal(headError(null), null);
    assert.equal(headError(25), null);
    assert.equal(headError(60), null);
    assert.match(headError(24.9), /entre 25 et 60 cm/);
    assert.match(headError(Number.NaN), /entre 25 et 60 cm/);
    assert.deepEqual(LIMITS.perimetre, { min: 25, max: 60 });
  });
  test('pesées et tailles : limites existantes inchangées', () => {
    assert.equal(weightError(3450), null);
    assert.match(weightError(200), /entre 0,300 et 30,000 kg/);
    assert.equal(lengthError(52), null);
    assert.match(lengthError(140), /entre 30 et 130 cm/);
  });
});

describe('la croissance n\'entre dans aucun total', () => {
  const base = [ev('biberon', at(10, 8), { ml: 90 }), ev('couche', at(10, 9), { pipi: true })];
  const avecMesures = [...base, ev('croissance', at(10, 10), { poids_g: 3980 }), ev('croissance', at(1, 5, 0, 11), { poids_g: 3250 })];
  test('résumé 24 h, journée, stats, « Qui a fait quoi » identiques', () => {
    assert.deepEqual(summary24h(avecMesures, NOW), summary24h(base, NOW));
    assert.deepEqual(daySummary(avecMesures, parisDay(NOW), NOW), daySummary(base, parisDay(NOW), NOW));
    assert.deepEqual(mealStats(avecMesures, NOW), mealStats(base, NOW));
    assert.deepEqual(whoDidWhat(avecMesures, NOW), whoDidWhat(base, NOW));
  });
  test('une mesure antidatée (naissance) ne fait pas démarrer les moyennes', () => {
    assert.equal(firstEventMs(avecMesures, NOW), at(10, 8));
    assert.equal(firstEventMs([ev('croissance', at(1, 5, 0, 11), { poids_g: 3250 })], NOW), null);
  });
});
