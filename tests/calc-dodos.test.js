// Clea & Nous — les dodos (v39) : node --test.
// sleepPeriods est la base de tous les calculs de sommeil : chaque sommeil découpé par ses réveils,
// puis les périodes qui se chevauchent fusionnées. Une période = un dodo.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  HOUR, MINUTE, DAY, parisWallToMs, parisDay, dayBounds, sleepPeriods, sleepNow, sleepLast24h, sleepOnDay, sleepStats,
  sleptBetween, nightMsBetween, dodoKind, dayLines, describeDodo, daySummary, summary24h, ringData, weekReport, buildExport,
  nightOf, endSleepPlan,
} from '../js/calc.js';

const iso = (ms) => new Date(ms).toISOString();
let seq = 0;
const ev = (type, startMs, endMs, data = {}, extra = {}) => ({
  id: `d${++seq}`, type, started_at: iso(startMs), ended_at: endMs == null ? null : iso(endMs), data, deleted_at: null, ...extra,
});
const at = (d, h, mi = 0, mo = 12) => parisWallToMs(2026, mo, d, h, mi);
const dodo = (startMs, endMs, extra) => ev('sommeil', startMs, endMs, {}, extra);
const reveil = (s, startMs, endMs, data = {}) => ev('reveil', startMs, endMs, { cible: s.id, ...data });
const NIGHT = { start: '20:00', end: '07:00' };
const spans = (events, now) => sleepPeriods(events, now).map((p) => [p.startMs, p.endMs]);
const sp = (x) => x.replace(/\u00a0/g, ' ');

describe('le cas réel : 23 h notées en une fois, avec 13 réveils', () => {
  // De 11:00 à 10:00 le lendemain ; un réveil de 20 min toutes les 100 min.
  const start = at(9, 11);
  const s = dodo(start, start + 23 * HOUR);
  const wakings = Array.from({ length: 13 }, (_, i) => {
    const w = start + (i + 1) * 100 * MINUTE;
    return reveil(s, w, w + 20 * MINUTE);
  });
  const events = [s, ...wakings];
  const now = at(10, 11);

  test('14 dodos, aucun de 23 h', () => {
    const periods = sleepPeriods(events, now);
    assert.equal(periods.length, 14);
    assert.equal(periods[0].endMs - periods[0].startMs, 100 * MINUTE);
    assert.ok(periods.slice(1, -1).every((p) => p.endMs - p.startMs === 80 * MINUTE));
    assert.ok(periods.every((p) => p.sleepIds.join() === s.id));
  });

  test("durée affichée : le dernier dodo seulement, et l'éveil depuis sa fin", () => {
    const { current, last } = sleepNow(events, now);
    assert.equal(current, null);
    assert.equal(last.endMs, at(10, 10));
    assert.equal(last.endMs - last.startMs, 23 * HOUR - 13 * 100 * MINUTE - 20 * MINUTE); // 1 h
    assert.equal(summary24h(events, now).sommeilMs, 23 * HOUR - 13 * 20 * MINUTE);
  });

  test('encore en cours : le dodo en cours part du dernier rendormissement', () => {
    const open = [{ ...s, ended_at: null }, ...wakings];
    const { current } = sleepNow(open, at(10, 10));
    assert.equal(at(10, 10) - current.startMs, HOUR);
  });

  test('Journée : une ligne par dodo ; commentaire et échanges sous la première seulement', () => {
    const both = [9, 10].flatMap((d) => dayLines(events, dayBounds({ y: 2026, mo: 12, d }), now));
    assert.equal(both.length, 14);
    assert.ok(both.every((l) => l.event.id === s.id), 'chaque ligne ouvre le sommeil d\'origine');
    assert.deepEqual(both.filter((l) => l.dodo.first).map((l) => l.startMs), [start]);
  });
});

describe('sommeils qui se chevauchent', () => {
  const now = at(12, 12);

  test("le temps commun n'est compté qu'une fois, partout", () => {
    const a = dodo(at(10, 13), at(10, 15));
    const b = dodo(at(10, 14), at(10, 16));
    const dedans = dodo(at(10, 13, 30), at(10, 13, 45));
    const events = [b, dedans, a];
    assert.deepEqual(spans(events, now), [[at(10, 13), at(10, 16)]]);
    assert.deepEqual(sleepPeriods(events, now)[0].sleepIds, [a.id, dedans.id, b.id]);
    const day = { y: 2026, mo: 12, d: 10 };
    const report = weekReport(events, { endMs: now, nightStart: NIGHT.start, nightEnd: NIGHT.end });
    for (const ms of [
      daySummary(events, day, now).sommeilMs, sleepOnDay(events, 2026, 12, 10, now),
      sleepStats(events, now, NIGHT.start, NIGHT.end).rows.find((r) => r.day.d === 10).totalMs,
      report.days.find((d) => d.day.d === 10).dormiMs,
      ringData(events, dayBounds(day), now).sleeps.reduce((x, p) => x + p.endMs - p.startMs, 0),
    ]) assert.equal(ms, 3 * HOUR);
    assert.equal(sleepLast24h(events, at(10, 20)).dormiMs, 3 * HOUR);
  });

  test("le réveil de l'un pendant l'autre : elle dormait", () => {
    const a = dodo(at(10, 13), at(10, 16));
    const events = [a, reveil(a, at(10, 14), at(10, 15)), dodo(at(10, 13, 50), at(10, 14, 30))];
    assert.deepEqual(spans(events, now), [[at(10, 13), at(10, 14, 30)], [at(10, 15), at(10, 16)]]);
  });

  test('bout à bout : deux dodos, un réveil entre les deux', () => {
    assert.equal(sleepPeriods([dodo(at(10, 13), at(10, 14)), dodo(at(10, 14), at(10, 15))], now).length, 2);
  });

  test("un jour ne dépasse jamais sa durée réelle : 23, 24 et 25 h", () => {
    for (const [y, mo, d, hours] of [[2026, 3, 29, 23], [2026, 12, 10, 24], [2026, 10, 25, 25]]) {
      const noon = (n) => parisWallToMs(y, mo, d + n, 12, 0);
      const events = [
        dodo(noon(-1), noon(1)), dodo(noon(-1) + HOUR, noon(0)), dodo(noon(0) - 3 * HOUR, noon(1) - HOUR), dodo(noon(0), noon(0) + 2 * HOUR),
      ];
      const later = noon(3);
      const { start, end } = dayBounds({ y, mo, d });
      assert.equal(end - start, hours * HOUR);
      assert.equal(sleepOnDay(events, y, mo, d, later), hours * HOUR);
      const row = sleepStats(events, later, NIGHT.start, NIGHT.end).rows.find((r) => r.day.d === d);
      assert.equal(row.totalMs, hours * HOUR);
      assert.equal(row.nuitMs + row.siesteMs, row.totalMs);
      const sleeps = ringData(events, { start, end }, later).sleeps;
      assert.deepEqual(sleeps.map((p) => [p.from, p.to]), [[0, 1]]);
    }
  });

  test('Journée : une seule ligne, mais chaque sommeil reste accessible', () => {
    const a = dodo(at(10, 13), at(10, 15));
    const b = dodo(at(10, 14), at(10, 16));
    const lines = dayLines([a, b], dayBounds({ y: 2026, mo: 12, d: 10 }), now);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].event.id, a.id);
    assert.deepEqual(lines[0].dodo.also.map((s) => s.id), [b.id]);
    // b a une ligne à lui plus tard : il n'est pas répété ici.
    const w = reveil(b, at(10, 15, 10), at(10, 15, 30));
    const two = dayLines([a, b, w], dayBounds({ y: 2026, mo: 12, d: 10 }), now);
    assert.deepEqual(two.map((l) => [l.event.id, l.dodo.first, l.dodo.also.length]), [[b.id, true, 0], [a.id, true, 0]]);
  });

  test("un sommeil de zéro minute garde sa ligne, pour qu'on puisse le corriger", () => {
    const z = dodo(at(10, 13), at(10, 13));
    const [line] = dayLines([z], dayBounds({ y: 2026, mo: 12, d: 10 }), now);
    assert.equal(line.event.id, z.id);
    assert.equal(sleepPeriods([z], now).length, 0);
  });
});

describe('minuit, changement d\'heure, 20:00 et 07:00', () => {
  test('dodo à cheval sur minuit : au prorata dans chaque jour, une seule ligne le jour du coucher', () => {
    const s = dodo(at(9, 23), at(10, 2));
    const now = at(10, 12);
    assert.equal(sleepOnDay([s], 2026, 12, 9, now), HOUR);
    assert.equal(sleepOnDay([s], 2026, 12, 10, now), 2 * HOUR);
    assert.equal(dayLines([s], dayBounds({ y: 2026, mo: 12, d: 9 }), now).length, 1);
    assert.equal(dayLines([s], dayBounds({ y: 2026, mo: 12, d: 10 }), now).length, 0);
  });

  test('totaux : dans la plage nuit = nuit, le reste = sieste', () => {
    const events = [dodo(at(9, 19, 40), at(9, 21)), dodo(at(10, 6), at(10, 8))]; // à cheval sur 20:00, puis sur 07:00
    const rows = sleepStats(events, at(10, 12), NIGHT.start, NIGHT.end).rows;
    const by = Object.fromEntries(rows.map((r) => [r.day.d, [r.siesteMs / MINUTE, r.nuitMs / MINUTE]]));
    assert.deepEqual([by[9], by[10]], [[20, 60], [60, 60]]);
  });

  test("libellé : là où se trouve la plus grande partie ; à égalité, l'heure du coucher", () => {
    const kind = (a, b) => dodoKind({ startMs: a, endMs: b }, NIGHT);
    assert.equal(kind(at(9, 19, 40), at(9, 21)), 'nuit');
    assert.equal(kind(at(9, 18), at(9, 20, 30)), 'sieste');
    assert.equal(kind(at(10, 6, 30), at(10, 9)), 'sieste');
    assert.equal(kind(at(10, 5), at(10, 8)), 'nuit');
    assert.equal(kind(at(9, 19), at(9, 21)), 'sieste');  // moitié-moitié, couchée à 19:00
    assert.equal(kind(at(10, 6), at(10, 8)), 'nuit');    // moitié-moitié, couchée à 06:00
    assert.equal(kind(at(9, 21), at(9, 21)), 'nuit');    // vient de s'endormir
    assert.equal(kind(at(9, 14), at(9, 14)), 'sieste');
  });

  test('un dodo de plus de 24 h traverse deux nuits', () => {
    assert.equal(nightMsBetween(at(9, 12), at(11, 12), NIGHT), 22 * HOUR);
    assert.equal(nightMsBetween(at(9, 12), at(9, 19), NIGHT), 0);
    assert.equal(nightMsBetween(at(9, 12), at(11, 12), { start: '20:00', end: '20:00' }), 0, 'pas de plage nuit');
    assert.equal(nightMsBetween(at(9, 23), at(10, 7), { start: '00:30', end: '06:00' }), 5.5 * HOUR);
  });

  test("nuits du changement d'heure : 10 h au printemps, 12 h à l'automne", () => {
    assert.equal(nightMsBetween(at(28, 12, 0, 3), at(29, 12, 0, 3), NIGHT), 10 * HOUR);
    assert.equal(nightMsBetween(at(24, 12, 0, 10), at(25, 12, 0, 10), NIGHT), 12 * HOUR);
  });

  test("l'ancien choix à la main (kind, kind_manuel) n'est plus lu, mais il est exporté tel quel", () => {
    const s = ev('sommeil', at(9, 21), at(10, 5), { kind: 'sieste', kind_manuel: true });
    const p = sleepPeriods([s], at(10, 12))[0];
    assert.equal(describeDodo(p, NIGHT).title, 'Nuit');
    assert.equal(sleepStats([s], at(10, 12), NIGHT.start, NIGHT.end).siestes, 0);
    const r = reveil(s, at(10, 1), at(10, 2));
    const out = buildExport({ household: null, events: [s, r], nowMs: at(10, 12) }).saisies;
    assert.equal(out.length, 2, 'le sommeil et son réveil, séparés comme en base');
    assert.deepEqual(out.find((x) => x.type === 'sommeil').data, { kind: 'sieste', kind_manuel: true });
  });

  test('plage nuit du foyer, ou celle par défaut', () => {
    assert.deepEqual(nightOf({ night_start: '19:30:00', night_end: '06:30:00' }), { start: '19:30:00', end: '06:30:00' });
    assert.deepEqual(nightOf(null), NIGHT);
  });
});

describe('24 h glissantes (page Sommeil)', () => {
  const now = at(10, 12);

  test('dormi, plus long dodo, liste du plus récent au plus ancien', () => {
    const events = [dodo(at(9, 14), at(9, 15)), dodo(at(9, 21), at(10, 3)), dodo(at(10, 11), null), dodo(at(8, 14), at(8, 15))];
    const r = sleepLast24h(events, now);
    assert.equal(r.dormiMs, 8 * HOUR);
    assert.equal(r.plusLong.startMs, at(9, 21));
    assert.deepEqual(r.dodos.map((p) => [p.startMs, p.ongoing]), [[at(10, 11), true], [at(9, 21), false], [at(9, 14), false]]);
  });

  test('dodo commencé avant la fenêtre : ses vraies heures, mais seule sa partie récente compte', () => {
    const r = sleepLast24h([dodo(at(9, 4), at(9, 14))], now); // 10 h, dont 2 h dans la fenêtre
    assert.equal(r.dormiMs, 2 * HOUR);
    assert.equal(r.plusLong.inMs, 2 * HOUR, 'jamais plus que le total');
    assert.deepEqual([r.dodos[0].ms, r.dodos[0].inMs], [10 * HOUR, 2 * HOUR]);
  });

  test('rien de noté ; elle dort depuis plus de 24 h', () => {
    assert.deepEqual(sleepLast24h([], now), { dormiMs: 0, plusLong: null, dodos: [] });
    assert.equal(sleepLast24h([dodo(at(8, 4), null)], now).dormiMs, DAY);
  });
});

describe('passage de la v38 à la v39', () => {
  const now = at(10, 12);

  test('ancien sommeil ouvert, réveil ouvert : clos à ce réveil, puis le nouveau dodo', () => {
    const s = dodo(at(10, 9), null);
    const passe = reveil(s, at(10, 10), at(10, 10, 15));
    const w = reveil(s, at(10, 11), null);
    const before = sleepNow([s, passe, w], now);
    assert.equal(before.current, null);
    assert.equal(before.sleep.id, s.id);
    const plan = endSleepPlan(before.sleep, [s, passe, w], now);
    assert.deepEqual(plan, { endedMs: at(10, 11), removeWakingId: w.id });
    // Après : l'ancien sommeil clos, le réveil retiré, le nouveau dodo ouvert.
    const after = [{ ...s, ended_at: iso(plan.endedMs) }, passe, { ...w, deleted_at: iso(now) }, dodo(now, null)];
    assert.equal(sleepNow(after, now).current.startMs, now);
    assert.deepEqual(spans(after, now).slice(0, 2), spans([s, passe, w], now), 'rien ne change dans ce qui précède');
  });

  test('ancien sommeil ouvert sans réveil ouvert : elle dort depuis son dernier rendormissement', () => {
    const s = dodo(at(10, 9), null);
    const { current, sleep } = sleepNow([s, reveil(s, at(10, 10), at(10, 10, 30))], now);
    assert.equal(current.startMs, at(10, 10, 30));
    assert.equal(sleep.id, s.id);
  });

  test("à la seconde du coucher, ou si l'autre téléphone avance un peu : elle dort", () => {
    assert.equal(sleepNow([dodo(now, null)], now).current.endMs, now);
    assert.ok(sleepNow([dodo(now + 3000, null)], now).current);
  });

  test('un réveil commenté garde son commentaire, sous le dodo qui le précède', () => {
    const s = dodo(at(10, 7), at(10, 11));
    const w = reveil(s, at(10, 8), at(10, 8, 30), { commentaire: 'gros chagrin' });
    const lines = dayLines([s, w], dayBounds(parisDay(now)), now);
    assert.deepEqual(lines.map((l) => [l.startMs, l.dodo.notes.map((n) => n.id)]), [[at(10, 8, 30), []], [at(10, 7), [w.id]]]);
    assert.deepEqual(lines.map((l) => sp(describeDodo(l.dodo, NIGHT).detail)), ['2 h 30, réveil à 11:00', '1 h, réveil à 08:00']);
  });
});

test('sleptBetween : au prorata, bornes comprises', () => {
  const p = sleepPeriods([dodo(at(10, 1), at(10, 3))], at(10, 12));
  assert.equal(sleptBetween(p, at(10, 2), at(10, 12)), HOUR);
  assert.equal(sleptBetween(p, at(10, 3), at(10, 12)), 0);
});
