// Clea & Nous — tests des calculs de tétée et de sommeil (phase 4).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  HOUR, MINUTE, parisWallToMs, ongoing, lastSein, nextBreast, teteeState, teteeStart,
  teteeSwitch, teteePause, teteeResume, teteeStop, manualTetee, formatChrono, sleepKind,
  awakeMs, nightBounds, nightWakings, sleepOnDay,
} from '../js/calc.js';

const iso = (ms) => new Date(ms).toISOString();
let seq = 0;
const ev = (type, startMs, extra = {}) => ({
  id: `e${++seq}`, type, started_at: iso(startMs), ended_at: null, data: {}, deleted_at: null, ...extra,
});
const sleep = (startMs, endMs, extra = {}) => ev('sommeil', startMs, { ended_at: endMs == null ? null : iso(endMs), ...extra });
const T0 = parisWallToMs(2026, 12, 9, 14, 0);

describe('tétée : chrono', () => {
  test('un sein, en cours : durée = maintenant − début', () => {
    const t = ev('tetee', T0, { data: teteeStart('G', T0) });
    const s = teteeState(t, T0 + 7 * MINUTE + 5000);
    assert.equal(s.totalMs, 7 * MINUTE + 5000);
    assert.equal(s.G, s.totalMs);
    assert.equal(s.activeSein, 'G');
    assert.equal(s.paused, false);
    assert.equal(formatChrono(s.totalMs), '7:05');
  });

  test('changer de sein : durée par sein = somme de ses segments', () => {
    let data = teteeStart('G', T0);
    data = teteeSwitch(data, T0 + 10 * MINUTE);         // G 10 min → D
    data = teteeSwitch(data, T0 + 15 * MINUTE);         // D 5 min → G
    const s = teteeState(ev('tetee', T0, { data }), T0 + 18 * MINUTE);
    assert.equal(s.G, 13 * MINUTE);
    assert.equal(s.D, 5 * MINUTE);
    assert.equal(s.activeSein, 'G');
    assert.equal(data.segments.length, 3);
  });

  test('en pause : le temps ne court plus, la reprise repart sur le même sein', () => {
    let data = teteeStart('D', T0);
    data = teteePause(data, T0 + 6 * MINUTE);
    const t = ev('tetee', T0, { data });
    const paused = teteeState(t, T0 + 30 * MINUTE);
    assert.equal(paused.paused, true);
    assert.equal(paused.activeSein, null);
    assert.equal(paused.totalMs, 6 * MINUTE, 'la pause ne compte pas');

    data = teteeResume(data, T0 + 30 * MINUTE);
    const resumed = teteeState({ ...t, data }, T0 + 34 * MINUTE);
    assert.equal(resumed.activeSein, 'D');
    assert.equal(resumed.D, 10 * MINUTE);
    assert.equal(resumed.paused, false);
    assert.deepEqual(teteeResume(data, T0 + 40 * MINUTE), data, 'reprendre sans pause ne change rien');
  });

  test('changer de sein pendant une pause reprend sur l\'autre sein', () => {
    const data = teteeSwitch(teteePause(teteeStart('G', T0), T0 + 5 * MINUTE), T0 + 20 * MINUTE);
    const s = teteeState(ev('tetee', T0, { data }), T0 + 22 * MINUTE);
    assert.equal(s.activeSein, 'D');
    assert.equal(s.G, 5 * MINUTE);
    assert.equal(s.D, 2 * MINUTE);
  });

  test('stop : segments fermés ; en pause, la fin est celle du dernier segment', () => {
    const t = ev('tetee', T0, { data: teteeSwitch(teteeStart('G', T0), T0 + 8 * MINUTE) });
    const stopped = teteeStop(t, T0 + 20 * MINUTE);
    assert.equal(stopped.ended_at, iso(T0 + 20 * MINUTE));
    assert.ok(stopped.data.segments.every((s) => s.end));
    const s = teteeState({ ...t, ...stopped }, T0 + 99 * MINUTE);
    assert.equal(s.running, false);
    assert.equal(s.totalMs, 20 * MINUTE, 'une tétée terminée ne grandit plus');

    const p = ev('tetee', T0, { data: teteePause(teteeStart('G', T0), T0 + 12 * MINUTE) });
    assert.equal(teteeStop(p, T0 + 40 * MINUTE).ended_at, iso(T0 + 12 * MINUTE));
  });

  test('tétée notée après coup', () => {
    const m = manualTetee(T0, 'D', 12, 8);
    assert.equal(m.started_at, iso(T0));
    assert.equal(m.ended_at, iso(T0 + 20 * MINUTE));
    assert.deepEqual(m.data.segments.map((s) => s.sein), ['D', 'G']);
    assert.equal(teteeState({ ...ev('tetee', T0), ...m }, T0 + HOUR).D, 12 * MINUTE);
    assert.deepEqual(manualTetee(T0, 'G', 15, 0).data.segments.map((s) => s.sein), ['G']);
  });

  test('chrono au-delà d\'une heure', () => {
    assert.equal(formatChrono(HOUR + 2 * MINUTE + 3000), '1:02:03');
    assert.equal(formatChrono(0), '0:00');
  });
});

describe('tétée : prochain sein conseillé', () => {
  test('aucune tétée : rien', () => {
    assert.equal(nextBreast([ev('biberon', T0)]), null);
  });

  test('opposé du dernier segment de la dernière tétée (terminée)', () => {
    const old = ev('tetee', T0 - 3 * HOUR, { ended_at: iso(T0 - 2 * HOUR), data: manualTetee(T0 - 3 * HOUR, 'G', 10, 0).data });
    const last = ev('tetee', T0, { ended_at: iso(T0 + 20 * MINUTE), data: manualTetee(T0, 'G', 10, 10).data });
    assert.equal(lastSein(last), 'D');
    assert.equal(nextBreast([last, old]), 'G');
  });

  test('tétée en cours (même en pause) : opposé du sein en cours', () => {
    const t = ev('tetee', T0, { data: teteePause(teteeStart('D', T0), T0 + MINUTE) });
    assert.equal(nextBreast([t]), 'G');
  });

  test('les tétées supprimées sont ignorées', () => {
    const a = ev('tetee', T0, { ended_at: iso(T0 + MINUTE), data: manualTetee(T0, 'G', 1, 0).data });
    const b = ev('tetee', T0 + HOUR, { deleted_at: iso(T0 + HOUR), data: manualTetee(T0 + HOUR, 'D', 1, 0).data });
    assert.equal(nextBreast([a, b]), 'D');
  });

  test('ongoing : seulement les events non terminés et non supprimés', () => {
    const done = ev('tetee', T0, { ended_at: iso(T0 + MINUTE) });
    const del = ev('tetee', T0 + 2 * MINUTE, { deleted_at: iso(T0) });
    const cur = ev('tetee', T0 + MINUTE);
    assert.equal(ongoing([done, del, cur], 'tetee'), cur);
    assert.equal(ongoing([done], 'tetee'), null);
  });
});

describe('sommeil', () => {
  test('sieste ou nuit selon l\'heure d\'endormissement', () => {
    assert.equal(sleepKind(parisWallToMs(2026, 12, 9, 21, 30), '20:00', '07:00'), 'nuit');
    assert.equal(sleepKind(parisWallToMs(2026, 12, 9, 3, 0), '20:00:00', '07:00:00'), 'nuit');
    assert.equal(sleepKind(parisWallToMs(2026, 12, 9, 14, 0), '20:00', '07:00'), 'sieste');
    assert.equal(sleepKind(parisWallToMs(2026, 12, 9, 7, 0), '20:00', '07:00'), 'sieste', 'la fin de plage est exclue');
  });

  test('temps d\'éveil = maintenant − fin du dernier sommeil', () => {
    const a = sleep(T0 - 5 * HOUR, T0 - 4 * HOUR);
    const b = sleep(T0 - 2 * HOUR, T0 - 45 * MINUTE);
    assert.equal(awakeMs([a, b], T0), 45 * MINUTE);
    assert.equal(awakeMs([a, b, sleep(T0 - 10 * MINUTE, null)], T0), null, 'elle dort');
    assert.equal(awakeMs([], T0), null);
  });

  test('bornes de la nuit : en cours la nuit, dernière nuit le jour', () => {
    const at3 = nightBounds(parisWallToMs(2026, 12, 10, 3, 0), '20:00', '07:00');
    assert.equal(at3.start, parisWallToMs(2026, 12, 9, 20, 0));
    assert.equal(at3.end, parisWallToMs(2026, 12, 10, 7, 0));
    assert.equal(at3.current, true);

    const at22 = nightBounds(parisWallToMs(2026, 12, 9, 22, 0), '20:00', '07:00');
    assert.equal(at22.start, parisWallToMs(2026, 12, 9, 20, 0));
    assert.equal(at22.current, true);

    const at15 = nightBounds(parisWallToMs(2026, 12, 10, 15, 0), '20:00', '07:00');
    assert.equal(at15.start, parisWallToMs(2026, 12, 9, 20, 0));
    assert.equal(at15.current, false);
  });

  test('nuit du changement d\'heure : 10 h ou 12 h réelles', () => {
    // 28→29/03/2026 : on avance d'une heure ; 24→25/10/2026 : on recule.
    const spring = nightBounds(parisWallToMs(2026, 3, 29, 9, 0), '21:00', '07:00');
    assert.equal(spring.end - spring.start, 9 * HOUR);
    const autumn = nightBounds(parisWallToMs(2026, 10, 25, 9, 0), '21:00', '07:00');
    assert.equal(autumn.end - autumn.start, 11 * HOUR);
  });

  test('réveils nocturnes : fins de sommeil strictement dans la plage', () => {
    const n = nightBounds(parisWallToMs(2026, 12, 10, 9, 0), '20:00', '07:00');
    const events = [
      sleep(parisWallToMs(2026, 12, 9, 17, 0), parisWallToMs(2026, 12, 9, 19, 30)),  // sieste finie avant la nuit
      sleep(parisWallToMs(2026, 12, 9, 20, 30), parisWallToMs(2026, 12, 10, 0, 40)), // réveil 1
      sleep(parisWallToMs(2026, 12, 10, 1, 10), parisWallToMs(2026, 12, 10, 4, 20)),  // réveil 2
      sleep(parisWallToMs(2026, 12, 10, 4, 50), parisWallToMs(2026, 12, 10, 7, 0)),   // réveil du matin : pas « strictement dans »
      sleep(parisWallToMs(2026, 12, 10, 1, 0), parisWallToMs(2026, 12, 10, 2, 0), { deleted_at: iso(T0) }),
    ];
    assert.equal(nightWakings(events, n.start, n.end), 2);
  });

  test('sommeil par jour calendaire : chevauchement de minuit réparti au prorata', () => {
    const s = sleep(parisWallToMs(2026, 12, 9, 22, 0), parisWallToMs(2026, 12, 10, 6, 30));
    assert.equal(sleepOnDay([s], 2026, 12, 9, T0 + DAYS(2)), 2 * HOUR);
    assert.equal(sleepOnDay([s], 2026, 12, 10, T0 + DAYS(2)), 6.5 * HOUR);
    assert.equal(sleepOnDay([s], 2026, 12, 11, T0 + DAYS(2)), 0);
  });

  test('sommeil par jour : changement d\'heure (journée de 23 h et de 25 h)', () => {
    // 29/03/2026 : 02:00 → 03:00. Un sommeil de 01:00 à 04:00 (heure murale) dure 2 h.
    const spring = sleep(parisWallToMs(2026, 3, 29, 1, 0), parisWallToMs(2026, 3, 29, 4, 0));
    assert.equal(sleepOnDay([spring], 2026, 3, 29, Date.UTC(2026, 4, 1)), 2 * HOUR);
    // 25/10/2026 : 03:00 → 02:00. Même plage murale = 4 h réelles.
    const autumn = sleep(parisWallToMs(2026, 10, 25, 1, 0), parisWallToMs(2026, 10, 25, 4, 0));
    assert.equal(sleepOnDay([autumn], 2026, 10, 25, Date.UTC(2026, 11, 1)), 4 * HOUR);
    // Toute la journée endormie : 23 h puis 25 h.
    const allSpring = sleep(parisWallToMs(2026, 3, 28, 12, 0), parisWallToMs(2026, 3, 30, 12, 0));
    assert.equal(sleepOnDay([allSpring], 2026, 3, 29, Date.UTC(2026, 4, 1)), 23 * HOUR);
    const allAutumn = sleep(parisWallToMs(2026, 10, 24, 12, 0), parisWallToMs(2026, 10, 26, 12, 0));
    assert.equal(sleepOnDay([allAutumn], 2026, 10, 25, Date.UTC(2026, 11, 1)), 25 * HOUR);
  });

  test('sommeil en cours : compté jusqu\'à maintenant', () => {
    const now = parisWallToMs(2026, 12, 10, 2, 0);
    const s = sleep(parisWallToMs(2026, 12, 9, 23, 0), null);
    assert.equal(sleepOnDay([s], 2026, 12, 10, now), 2 * HOUR);
    assert.equal(sleepOnDay([s], 2026, 12, 9, now), HOUR);
  });
});

function DAYS(n) { return n * 24 * HOUR; }

import { teteeSetStart, teteeSetEnd } from '../js/calc.js';

describe('tétée : modifier l\'heure', () => {
  test('début avancé de 10 min : le premier segment aussi', () => {
    const t = ev('tetee', T0, { data: teteeStart('G', T0) });
    const r = teteeSetStart(t, T0 - 10 * MINUTE);
    assert.equal(r.started_at, iso(T0 - 10 * MINUTE));
    assert.equal(teteeState({ ...t, ...r }, T0 + 5 * MINUTE).G, 15 * MINUTE);
  });

  test('fin avancée : les segments sont raccourcis, ceux d\'après disparaissent', () => {
    const t = ev('tetee', T0, manualTetee(T0, 'G', 10, 10));
    const r = teteeSetEnd(t, T0 + 15 * MINUTE);
    assert.equal(r.ended_at, iso(T0 + 15 * MINUTE));
    const st = teteeState({ ...t, ...r }, T0 + HOUR);
    assert.equal(st.G, 10 * MINUTE);
    assert.equal(st.D, 5 * MINUTE);
    const r2 = teteeSetEnd(t, T0 + 5 * MINUTE);
    assert.equal(r2.data.segments.length, 1);
    assert.equal(teteeState({ ...t, ...r2 }, T0 + HOUR).totalMs, 5 * MINUTE);
    assert.equal(teteeSetEnd(t, T0 - HOUR).ended_at, iso(T0), 'jamais avant le début');
  });
});
