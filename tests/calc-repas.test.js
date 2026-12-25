// Clea & Nous — dernier repas (compté depuis sa fin), balance gauche / droite, courbe des repas.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  HOUR, MINUTE, parisWallToMs, mealEndMs, lastMeal, nextBreast, feedingLevel, teteeSetEnd, mealStats, breastBalance,
  describeMeals, describeEvent, mealCurve,
} from '../js/calc.js';

const iso = (ms) => new Date(ms).toISOString();
let seq = 0;
const ev = (type, startMs, extra = {}) => ({
  id: `m${++seq}`, type, started_at: iso(startMs), ended_at: null, data: {}, deleted_at: null, ...extra,
});
const at = (d, h, mi = 0) => parisWallToMs(2026, 12, d, h, mi);
const NOW = at(24, 15);
const plain = (s) => s.replace(/\s/g, ' ');
const tetee = (startMs, gMin, dMin, extra = {}) => ev('tetee', startMs, {
  ended_at: iso(startMs + (gMin + dMin) * MINUTE),
  data: { segments: [
    ...(gMin ? [{ sein: 'G', start: iso(startMs), end: iso(startMs + gMin * MINUTE) }] : []),
    ...(dMin ? [{ sein: 'D', start: iso(startMs + gMin * MINUTE), end: iso(startMs + (gMin + dMin) * MINUTE) }] : []),
  ] },
  ...extra,
});
const biberon = (ms, extra = {}) => ev('biberon', ms, { data: { ml: 60 }, ...extra });

describe('dernier repas : compté depuis la fin', () => {
  test('fin d\'un repas : ended_at pour une tétée, started_at pour un biberon', () => {
    assert.equal(mealEndMs(tetee(at(24, 10), 20, 10)), at(24, 10, 30));
    assert.equal(mealEndMs(biberon(at(24, 11))), at(24, 11));
    assert.equal(mealEndMs(ev('tetee', at(24, 12))), null, 'tétée en cours : pas encore de fin');
    assert.equal(mealEndMs(ev('couche', at(24, 12))), null);
    assert.equal(mealEndMs(null), null);
  });

  test('biberon noté pendant une tétée : la tétée, finie après, reste le dernier repas', () => {
    const t = tetee(at(24, 10), 20, 20);          // 10:00 → 10:40
    const b = biberon(at(24, 10, 15));
    for (const events of [[t, b], [b, t]]) {
      assert.deepEqual(lastMeal(events), { event: t, endMs: at(24, 10, 40) });
    }
    // Un biberon donné après la fin prend la place.
    const after = biberon(at(24, 10, 45));
    assert.equal(lastMeal([t, b, after]).event, after);
  });

  test('à fins égales, le repas commencé en dernier', () => {
    const t = tetee(at(24, 10), 30, 0);
    const b = biberon(at(24, 10, 30));
    assert.equal(lastMeal([t, b]).event, b);
    assert.equal(lastMeal([b, t]).event, b);
  });

  test('supprimés, tétée en cours et autres types ignorés ; aucun repas : null', () => {
    const b = biberon(at(24, 9));
    const events = [b, biberon(at(24, 11), { deleted_at: iso(NOW) }), ev('tetee', at(24, 14)), ev('tirage', at(24, 13))];
    assert.equal(lastMeal(events).event, b);
    assert.equal(lastMeal([ev('couche', at(24, 9))]), null);
    assert.equal(lastMeal([]), null);
  });

  test('heure de fin corrigée : le temps écoulé et l\'alerte suivent', () => {
    const t = tetee(at(24, 11, 30), 30, 30);      // 11:30 → 12:30, il est 15:00
    assert.equal(feedingLevel(NOW - lastMeal([t]).endMs, 3), 'warn');   // 2 h 30 (3 h 30 depuis le début)
    const fixed = { ...t, ...teteeSetEnd(t, at(24, 11, 50)) };
    assert.equal(lastMeal([fixed]).endMs, at(24, 11, 50));
    assert.equal(feedingLevel(NOW - lastMeal([fixed]).endMs, 3), 'alert'); // 3 h 10
  });

  test('« Prochain sein » ne change pas : dernière tétée, biberon ou non', () => {
    const t = tetee(at(24, 10), 10, 10);          // finit à droite
    assert.equal(nextBreast([t, biberon(at(24, 12))]), 'G');
  });
});

describe('balance gauche / droite', () => {
  const pct = (g) => breastBalance({ G: g, D: 100 - g });

  test('seuils : équilibré de 45 à 55 % compris', () => {
    assert.equal(pct(50).verdict, 'Équilibré');
    assert.equal(pct(45).verdict, 'Équilibré');
    assert.equal(pct(55).verdict, 'Équilibré');
    assert.equal(plain(pct(56).verdict), 'Le gauche prédomine (56 %)');
    assert.equal(plain(pct(44).verdict), 'Le droit prédomine (56 %)');
    assert.equal(plain(pct(62).verdict), 'Le gauche prédomine (62 %)');
  });

  test('le verdict suit le pourcentage affiché (arrondi), et la somme fait 100', () => {
    assert.deepEqual(breastBalance({ G: 554, D: 446 }), { pctG: 55, pctD: 45, verdict: 'Équilibré' });
    assert.deepEqual(breastBalance({ G: 446, D: 554 }), { pctG: 45, pctD: 55, verdict: 'Équilibré' });
    assert.equal(breastBalance({ G: 556, D: 444 }).pctG, 56);
    const b = breastBalance({ G: 505, D: 495 });
    assert.equal(b.pctG + b.pctD, 100);
  });

  test('un seul sein, puis aucune tétée', () => {
    assert.equal(plain(breastBalance({ G: 0, D: 5 * MINUTE }).verdict), 'Le droit prédomine (100 %)');
    assert.equal(breastBalance({ G: 0, D: 0 }), null);
    assert.equal(breastBalance(mealStats([biberon(at(24, 9))], NOW).seins), null);
  });

  test('temps et nombre de tétées par sein sur 7 jours', () => {
    const s = mealStats([
      tetee(at(23, 8), 10, 5), tetee(at(23, 12), 12, 0), tetee(at(24, 8), 0, 9),
      tetee(at(10, 8), 60, 0),                                  // hors des 7 jours
      tetee(at(24, 9), 30, 0, { deleted_at: iso(NOW) }),        // supprimée
    ], NOW);
    assert.deepEqual(s.seins, { G: 22 * MINUTE, D: 14 * MINUTE });
    assert.deepEqual(s.teteesParSein, { G: 2, D: 2 });          // celle des deux côtés compte pour chacun
    assert.equal(s.tetees, 3);
  });
});

describe('courbe « Repas par jour »', () => {
  const values = (events) => mealCurve(mealStats(events, NOW)).points.map((p) => p.value);

  test('jours d\'avant la première saisie : aucune valeur ; jour vide ensuite : vrai zéro', () => {
    const events = [ev('couche', at(20, 9)), biberon(at(21, 9)), biberon(at(21, 12)), biberon(at(23, 9)), biberon(at(24, 9))];
    // 18 et 19 : avant l'app. 20 : une couche notée, aucun repas. 22 : rien de noté.
    assert.deepEqual(values(events), [null, null, 0, 2, 0, 1, 1]);
    const c = mealCurve(mealStats(events, NOW));
    assert.equal(c.average, (0 + 2 + 0 + 1) / 4, 'jours complets connus seulement');
    assert.deepEqual(c.points.map((p) => p.ongoing), [false, false, false, false, false, false, true]);
  });

  test('première saisie aujourd\'hui : un seul point, pas de moyenne ; rien du tout : aucun point', () => {
    const c = mealCurve(mealStats([biberon(at(24, 9))], NOW));
    assert.deepEqual(c.points.map((p) => p.value), [null, null, null, null, null, null, 1]);
    assert.equal(c.average, null);
    assert.deepEqual(values([]), Array(7).fill(null));
  });

  test('intervalle moyen : toujours de début à début', () => {
    const s = mealStats([tetee(at(24, 6), 30, 0), biberon(at(24, 9))], NOW);
    assert.equal(s.intervalMoyenMs, 3 * HOUR);
  });

  test('détail au tap : repas, tétées et biberons', () => {
    assert.equal(plain(describeMeals({ repas: 9, tetees: 7, biberons: 2 })), '9 repas (7 tétées, 2 biberons)');
    assert.equal(plain(describeMeals({ repas: 1, tetees: 0, biberons: 1 })), '1 repas (1 biberon)');
    assert.equal(plain(describeMeals({})), '0 repas');
  });
});

test('caca glaireux dans la journée', () => {
  const e = ev('couche', at(24, 9), { data: { pipi: false, caca: true, couleur: 'vert', consistance: 'glaireuse' } });
  assert.equal(describeEvent(e, NOW).detail, 'caca, vert, glaireuse');
});
