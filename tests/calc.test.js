// Clea & Nous — tests des fonctions de calcul (node --test).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  HOUR, MINUTE, toMs, lastEvent, summary24h, elapsedParts, formatElapsed, relativeLabel,
  feedingLevel, parisWallToMs, formatWhen, atClockTime, isNightTime, describeCouche,
  describeSein, plural, formatDuration,
} from '../js/calc.js';

const NBSP = ' ';
const iso = (ms) => new Date(ms).toISOString();
let seq = 0;
const ev = (type, startMs, extra = {}) => ({
  id: `e${++seq}`, type, started_at: iso(startMs), ended_at: null, data: {}, deleted_at: null, ...extra,
});

// Paris, hiver (UTC+1) et été (UTC+2)
const WINTER_NOON = parisWallToMs(2026, 12, 9, 12, 0);   // 11:00Z
const SUMMER_NOON = parisWallToMs(2026, 7, 14, 12, 0);   // 10:00Z

describe('horodatages', () => {
  test('toMs accepte les microsecondes de Postgres', () => {
    assert.equal(toMs('2026-12-09T18:00:00.123456+00:00'), Date.UTC(2026, 11, 9, 18, 0, 0, 123));
  });
  test('parisWallToMs : hiver UTC+1, été UTC+2', () => {
    assert.equal(iso(WINTER_NOON), '2026-12-09T11:00:00.000Z');
    assert.equal(iso(SUMMER_NOON), '2026-07-14T10:00:00.000Z');
  });
});

describe('lastEvent', () => {
  test('le plus récent du type, supprimés exclus', () => {
    const a = ev('biberon', WINTER_NOON - 3 * HOUR);
    const b = ev('biberon', WINTER_NOON - 1 * HOUR, { deleted_at: iso(WINTER_NOON) });
    const c = ev('biberon', WINTER_NOON - 2 * HOUR);
    const d = ev('couche', WINTER_NOON - 10 * MINUTE);
    assert.equal(lastEvent([a, b, c, d], 'biberon').id, c.id);
  });
  test('plusieurs types (dernier repas = tétée ou biberon)', () => {
    const t = ev('tetee', WINTER_NOON - 30 * MINUTE);
    const b = ev('biberon', WINTER_NOON - 2 * HOUR);
    assert.equal(lastEvent([b, t], ['tetee', 'biberon']).id, t.id);
  });
  test('rien : null', () => {
    assert.equal(lastEvent([], 'couche'), null);
  });
});

describe('summary24h (24 h glissantes)', () => {
  const now = WINTER_NOON;

  test('compte repas, ml, pipis et cacas dans la fenêtre seulement', () => {
    const events = [
      ev('biberon', now - 1 * HOUR, { data: { ml: 90, lait: 'infantile' } }),
      ev('biberon', now - 5 * HOUR, { data: { ml: 120, lait: 'maternel' } }),
      ev('biberon', now - 25 * HOUR, { data: { ml: 150 } }),              // hors fenêtre
      ev('tetee', now - 3 * HOUR, { ended_at: iso(now - 3 * HOUR + 20 * MINUTE) }),
      ev('couche', now - 2 * HOUR, { data: { pipi: true, caca: true } }),
      ev('couche', now - 4 * HOUR, { data: { pipi: true, caca: false } }),
      ev('couche', now - 6 * HOUR, { data: { pipi: false, caca: true }, deleted_at: iso(now) }), // supprimée
      ev('tirage', now - 7 * HOUR, { data: { ml: 80, sein: '2' } }),
    ];
    const s = summary24h(events, now);
    assert.equal(s.repas, 3);
    assert.equal(s.tetees, 1);
    assert.equal(s.biberons, 2);
    assert.equal(s.biberonMl, 210);
    assert.equal(s.pipis, 2);
    assert.equal(s.cacas, 1);
    assert.equal(s.tirages, 1);
    assert.equal(s.tirageMl, 80);
  });

  test('bornes : exactement 24 h avant est exclu, maintenant est inclus', () => {
    const s = summary24h([
      ev('couche', now - 24 * HOUR, { data: { pipi: true } }),
      ev('couche', now, { data: { pipi: true } }),
    ], now);
    assert.equal(s.pipis, 1);
  });

  test('sommeil : seule la partie dans la fenêtre compte, en cours jusqu\'à maintenant', () => {
    const s = summary24h([
      // commencé 26 h avant, fini 22 h avant : 2 h dans la fenêtre
      ev('sommeil', now - 26 * HOUR, { ended_at: iso(now - 22 * HOUR) }),
      // en cours depuis 45 min
      ev('sommeil', now - 45 * MINUTE),
    ], now);
    assert.equal(s.sommeilMs, 2 * HOUR + 45 * MINUTE);
  });

  test('fenêtre traversant le passage à l\'heure d\'hiver : 24 h réelles', () => {
    // 25/10/2026 à 3 h, Paris recule à 2 h : la journée murale fait 25 h.
    const nowDst = parisWallToMs(2026, 10, 25, 12, 0);
    const s = summary24h([
      // 24 h 30 avant (réelles) : hors fenêtre, même si c'est « hier 12:30 » à l'horloge
      ev('couche', nowDst - 24.5 * HOUR, { data: { pipi: true } }),
      ev('couche', nowDst - 23.5 * HOUR, { data: { pipi: true } }),
    ], nowDst);
    assert.equal(s.pipis, 1);
  });
});

describe('durées écoulées', () => {
  test('découpage pour les gros chiffres', () => {
    assert.deepEqual(elapsedParts(30 * 1000), []);
    assert.deepEqual(elapsedParts(12 * MINUTE + 40 * 1000), [{ n: '12', u: 'min' }]);
    assert.deepEqual(elapsedParts(2 * HOUR + 5 * MINUTE), [{ n: '2', u: 'h' }, { n: '05', u: '' }]);
    assert.deepEqual(elapsedParts(3 * HOUR), [{ n: '3', u: 'h' }]);
    assert.deepEqual(elapsedParts(27 * HOUR), [{ n: '1', u: 'j' }, { n: '3', u: 'h' }]);
  });
  test('texte avec espaces insécables', () => {
    assert.equal(formatElapsed(2 * HOUR + 10 * MINUTE), `2${NBSP}h${NBSP}10`);
    assert.equal(formatElapsed(40 * MINUTE), `40${NBSP}min`);
    assert.equal(relativeLabel(20 * 1000), "à l'instant");
    assert.equal(relativeLabel(HOUR), `il y a 1${NBSP}h`);
  });
  test('durée négative (horloge du téléphone en retard) : traitée comme 0', () => {
    assert.equal(relativeLabel(-5 * MINUTE), "à l'instant");
  });
  test('niveau d\'alerte repas : calme, ambre 30 min avant le seuil, rouge au seuil', () => {
    assert.equal(feedingLevel(2 * HOUR, 3), 'calm');
    assert.equal(feedingLevel(2.5 * HOUR, 3), 'warn');
    assert.equal(feedingLevel(3 * HOUR, 3), 'alert');
    assert.equal(feedingLevel(10 * HOUR, 0), 'calm');
  });
});

describe('heure de Paris', () => {
  test('formatWhen : aujourd\'hui, hier, plus ancien', () => {
    const now = parisWallToMs(2026, 12, 9, 8, 0);
    assert.equal(formatWhen(parisWallToMs(2026, 12, 9, 6, 5), now), 'à 06:05');
    assert.equal(formatWhen(parisWallToMs(2026, 12, 8, 23, 40), now), 'hier à 23:40');
    assert.equal(formatWhen(parisWallToMs(2026, 12, 6, 23, 40), now), 'le 06/12 à 23:40');
  });

  test('atClockTime : aujourd\'hui si l\'heure est passée, sinon hier', () => {
    const now = parisWallToMs(2026, 12, 9, 3, 10);
    assert.equal(iso(atClockTime(now, '02:45')), iso(parisWallToMs(2026, 12, 9, 2, 45)));
    assert.equal(iso(atClockTime(now, '23:50')), iso(parisWallToMs(2026, 12, 8, 23, 50)));
    assert.equal(atClockTime(now, '25:00'), null);
  });

  test('atClockTime le jour du passage à l\'heure d\'été (29/03/2026)', () => {
    const now = parisWallToMs(2026, 3, 29, 9, 0);       // 07:00Z (UTC+2)
    assert.equal(iso(atClockTime(now, '08:30')), '2026-03-29T06:30:00.000Z');
    assert.equal(iso(atClockTime(now, '01:30')), '2026-03-29T00:30:00.000Z'); // encore UTC+1
  });

  test('plage nuit qui passe minuit (20:00 → 07:00)', () => {
    const at = (h, mi) => parisWallToMs(2026, 12, 9, h, mi);
    assert.equal(isNightTime(at(3, 0), '20:00:00', '07:00:00'), true);
    assert.equal(isNightTime(at(6, 59), '20:00', '07:00'), true);
    assert.equal(isNightTime(at(7, 0), '20:00', '07:00'), false);
    assert.equal(isNightTime(at(19, 59), '20:00', '07:00'), false);
    assert.equal(isNightTime(at(20, 0), '20:00', '07:00'), true);
  });

  test('plage nuit sans passage de minuit, et en heure d\'été', () => {
    const at = (h) => parisWallToMs(2026, 7, 14, h, 0);
    assert.equal(isNightTime(at(1), '00:30', '06:00'), true);
    assert.equal(isNightTime(at(12), '00:30', '06:00'), false);
  });
});

describe('libellés', () => {
  test('couches', () => {
    assert.equal(describeCouche({ pipi: true, caca: true }), 'pipi + caca');
    assert.equal(describeCouche({ pipi: true, caca: false }), 'pipi');
    assert.equal(describeCouche({ caca: true }), 'caca');
  });
  test('seins et pluriels', () => {
    assert.equal(describeSein('2'), '2 seins');
    assert.equal(describeSein('G'), 'sein gauche');
    assert.equal(plural(0, 'caca'), `0${NBSP}caca`);
    assert.equal(plural(1, 'repas', 'repas'), `1${NBSP}repas`);
    assert.equal(plural(3, 'pipi'), `3${NBSP}pipis`);
  });
  test('durée de sommeil', () => {
    assert.equal(formatDuration(7 * HOUR + 40 * MINUTE), `7${NBSP}h${NBSP}40`);
    assert.equal(formatDuration(45 * MINUTE), `45${NBSP}min`);
  });
});
