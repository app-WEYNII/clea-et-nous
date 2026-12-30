// Clea & Nous — tests des calculs de l'historique (phase 5).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  HOUR, MINUTE, parisWallToMs, parisDay, shiftDay, dayBounds, dayLabel, dayLines, daySummary,
  describeEvent, wallTimeOnDay, manualTetee,
} from '../js/calc.js';

const iso = (ms) => new Date(ms).toISOString();
let seq = 0;
const ev = (type, startMs, extra = {}) => ({
  id: `h${++seq}`, type, started_at: iso(startMs), ended_at: null, data: {}, deleted_at: null, ...extra,
});
const sp = (s) => s.replace(/ /g, ' '); // espaces insécables → espaces
const NOW = parisWallToMs(2026, 12, 9, 15, 0);
const at = (d, h, mi = 0) => parisWallToMs(2026, 12, d, h, mi);

describe('jours calendaires', () => {
  test('jour de Paris, y compris juste après minuit (UTC encore la veille)', () => {
    assert.deepEqual(parisDay(at(10, 0, 30)), { y: 2026, mo: 12, d: 10 });
    assert.deepEqual(shiftDay({ y: 2026, mo: 12, d: 31 }, 1), { y: 2027, mo: 1, d: 1 });
  });

  test('bornes : 23 h et 25 h les jours de changement d\'heure', () => {
    const spring = dayBounds({ y: 2026, mo: 3, d: 29 });
    assert.equal(spring.end - spring.start, 23 * HOUR);
    const autumn = dayBounds({ y: 2026, mo: 10, d: 25 });
    assert.equal(autumn.end - autumn.start, 25 * HOUR);
  });

  test('libellés', () => {
    assert.equal(dayLabel(parisDay(NOW), NOW), "Aujourd'hui");
    assert.equal(dayLabel(shiftDay(parisDay(NOW), -1), NOW), 'Hier');
    assert.equal(dayLabel({ y: 2026, mo: 12, d: 7 }, NOW), 'lundi 7 décembre');
  });
});

describe('historique', () => {
  const events = [
    ev('couche', at(9, 0, 10), { data: { pipi: true, caca: false } }),
    ev('biberon', at(9, 14, 0), { data: { ml: 90, lait: 'maternel' } }),
    ev('couche', at(9, 23, 59), { data: { pipi: true, caca: true, couleur: 'jaune' } }),
    ev('couche', at(8, 23, 59), { data: { pipi: true, caca: false } }),
    ev('couche', at(9, 12, 0), { data: { pipi: true }, deleted_at: iso(NOW) }),
    ev('sommeil', at(8, 22, 0), { ended_at: iso(at(9, 6, 0)), data: { kind: 'nuit' } }),
    ev('tetee', at(9, 10, 0), manualTetee(at(9, 10, 0), 'G', 12, 6)),
  ];

  test('saisies du jour, plus récente d\'abord, supprimées exclues', () => {
    const day = dayLines(events, dayBounds({ y: 2026, mo: 12, d: 9 }), at(10, 0, 0));
    assert.deepEqual(day.map((l) => l.event.type), ['couche', 'biberon', 'tetee', 'couche']);
  });

  test('résumé du jour : le sommeil de la nuit compte au prorata', () => {
    const s = daySummary(events, { y: 2026, mo: 12, d: 9 }, NOW);
    assert.equal(s.repas, 2);
    assert.equal(s.biberonMl, 90);
    assert.equal(s.pipis, 2);
    assert.equal(s.cacas, 1);
    assert.equal(s.sommeilMs, 6 * HOUR);
  });

  test('descriptions', () => {
    const [c, b, t] = dayLines(events, dayBounds({ y: 2026, mo: 12, d: 9 }), at(10, 0, 0)).map((l) => l.event);
    assert.deepEqual(describeEvent(c, NOW), { title: 'Couche', detail: 'pipi + caca, jaune' });
    assert.deepEqual(describeEvent(b, NOW), { title: 'Biberon', detail: '90 ml, lait maternel' });
    assert.equal(sp(describeEvent(t, NOW).detail), '18 min, gauche 12 min, droit 6 min');
    assert.equal(describeEvent(events[5], NOW).title, 'Dodo');
    assert.equal(sp(describeEvent(events[5], NOW).detail), '8 h, réveil à 06:00');
    assert.equal(describeEvent(ev('sommeil', NOW, { data: { kind: 'sieste' } }), NOW).detail, 'dort encore');
    assert.deepEqual(
      describeEvent(ev('note', NOW, { data: { texte: '  Premier sourire  ', premiere_fois: false } }), NOW),
      { title: 'Note', detail: 'Premier sourire' });
    assert.deepEqual(describeEvent(ev('note', NOW, { data: {} }), NOW), { title: 'Note', detail: '' });
  });

  test('les notes ne comptent dans aucun total', () => {
    const day = { y: 2026, mo: 12, d: 9 };
    const avec = [...events, ev('note', at(9, 10, 0), { data: { texte: 'x' } })];
    assert.deepEqual(daySummary(avec, day, NOW), daySummary(events, day, NOW));
  });

  test('heure saisie sur un jour donné ; fin après minuit = lendemain', () => {
    const day = { y: 2026, mo: 12, d: 9 };
    assert.equal(wallTimeOnDay(day, '22:30'), at(9, 22, 30));
    assert.equal(wallTimeOnDay(day, '06:15', at(9, 22, 30)), at(10, 6, 15));
    assert.equal(wallTimeOnDay(day, '23:00', at(9, 22, 30)), at(9, 23, 0));
    assert.equal(wallTimeOnDay(day, '25:00'), null);
    void MINUTE;
  });
});
