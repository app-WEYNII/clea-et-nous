// Clea & Nous — tests des réveils pendant un sommeil (V2, bloc 0) : node --test.
// Un réveil (type « reveil ») ne clôt pas le sommeil : durée totale ≠ temps dormi.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  HOUR, MINUTE, parisWallToMs, sleepState, sleepWakings, openWaking, endSleepPlan, wakingError,
  summary24h, sleepOnDay, sleepStats, nightWakings, eventsOnDay, lastEvent, ongoing, describeEvent,
  whoDidWhat, isEntry, awakeMs,
} from '../js/calc.js';

const iso = (ms) => new Date(ms).toISOString();
let seq = 0;
const ev = (type, startMs, extra = {}) => ({
  id: `r${++seq}`, type, started_at: iso(startMs), ended_at: null, data: {}, deleted_at: null, ...extra,
});
const at = (d, h, mi = 0, mo = 12) => parisWallToMs(2026, mo, d, h, mi);
const NOW = at(10, 15, 0); // jeudi 10 décembre 2026, 15:00 (Paris)
const sommeil = (startMs, endMs, kind = 'sieste', extra = {}) =>
  ev('sommeil', startMs, { ended_at: endMs == null ? null : iso(endMs), data: { kind, kind_manuel: false }, ...extra });
const reveil = (s, startMs, endMs, extra = {}) =>
  ev('reveil', startMs, { ended_at: endMs == null ? null : iso(endMs), data: { cible: s.id }, ...extra });

describe('état d\'un sommeil', () => {
  test('durée totale, temps dormi, nombre de réveils', () => {
    const s = sommeil(at(10, 13, 0), at(10, 15, 0));
    const events = [s, reveil(s, at(10, 13, 40), at(10, 13, 50)), reveil(s, at(10, 14, 20), at(10, 14, 25))];
    const st = sleepState(s, events, NOW);
    assert.equal(st.totalMs, 2 * HOUR);
    assert.equal(st.awakeMs, 15 * MINUTE);
    assert.equal(st.sleptMs, 105 * MINUTE);
    assert.equal(st.wakings, 2);
    assert.equal(st.open, null);
  });

  test('sans réveil : dormi = durée totale', () => {
    const s = sommeil(at(10, 13, 0), at(10, 14, 0));
    const st = sleepState(s, [s], NOW);
    assert.equal(st.sleptMs, HOUR);
    assert.equal(st.wakings, 0);
  });

  test('réveil ouvert pendant un sommeil en cours : compte jusqu\'à maintenant', () => {
    const s = sommeil(at(10, 14, 0), null);
    const w = reveil(s, at(10, 14, 50), null);
    const st = sleepState(s, [s, w], NOW);
    assert.equal(st.totalMs, HOUR);
    assert.equal(st.awakeMs, 10 * MINUTE);
    assert.equal(st.sleptMs, 50 * MINUTE);
    assert.equal(st.open.id, w.id);
    assert.equal(st.openSinceMs, at(10, 14, 50));
    assert.equal(openWaking([s, w], s, NOW).id, w.id);
    // Le sommeil continue : elle ne compte pas comme « éveillée ».
    assert.equal(ongoing([s, w], 'sommeil').id, s.id);
    assert.equal(awakeMs([s, w], NOW), null);
  });

  test('réveils supprimés, d\'un autre sommeil ou hors bornes', () => {
    const s = sommeil(at(10, 13, 0), at(10, 14, 0));
    const autre = sommeil(at(10, 10, 0), at(10, 11, 0));
    const events = [
      s, autre,
      reveil(s, at(10, 13, 10), at(10, 13, 20), { deleted_at: iso(NOW) }),  // retiré
      reveil(autre, at(10, 10, 30), at(10, 10, 40)),                       // autre sommeil
      reveil(s, at(10, 12, 50), at(10, 13, 5)),                            // commence avant : borné à 13:00
      reveil(s, at(10, 13, 55), at(10, 14, 30)),                           // finit après : borné à 14:00
    ];
    const st = sleepState(s, events, NOW);
    assert.equal(st.wakings, 2);
    assert.equal(st.awakeMs, 10 * MINUTE);
    assert.equal(st.sleptMs, 50 * MINUTE);
    assert.deepEqual(sleepWakings(events, s, NOW).map((w) => [w.start, w.end]),
      [[at(10, 13, 0), at(10, 13, 5)], [at(10, 13, 55), at(10, 14, 0)]]);
  });

  test('réveils qui se chevauchent : comptés une seule fois dans le temps éveillé', () => {
    const s = sommeil(at(10, 13, 0), at(10, 14, 0));
    const events = [s, reveil(s, at(10, 13, 10), at(10, 13, 30)), reveil(s, at(10, 13, 20), at(10, 13, 40))];
    const st = sleepState(s, events, NOW);
    assert.equal(st.awakeMs, 30 * MINUTE);
    assert.equal(st.sleptMs, 30 * MINUTE);
    assert.equal(st.wakings, 2);
  });
});

describe('terminer un sommeil', () => {
  test('sans réveil ouvert : à maintenant', () => {
    const s = sommeil(at(10, 13, 0), null);
    assert.deepEqual(endSleepPlan(s, [s], NOW), { endedMs: NOW, removeWakingId: null });
  });

  test('pendant un réveil : à l\'heure du réveil, et ce réveil est retiré', () => {
    const s = sommeil(at(10, 13, 0), null);
    const w = reveil(s, at(10, 14, 40), null);
    assert.deepEqual(endSleepPlan(s, [s, w], NOW), { endedMs: at(10, 14, 40), removeWakingId: w.id });
  });
});

describe('saisie d\'un réveil à la main', () => {
  const s = sommeil(at(10, 13, 0), at(10, 14, 0));
  test('heures valides', () => {
    assert.equal(wakingError(s, at(10, 13, 10), at(10, 13, 20), NOW), null);
  });
  test('erreurs', () => {
    assert.match(wakingError(s, at(10, 12, 50), at(10, 13, 20), NOW), /suivre l'endormissement/);
    assert.match(wakingError(s, at(10, 14, 10), at(10, 14, 20), NOW), /précéder la fin/);
    assert.match(wakingError(s, at(10, 13, 30), at(10, 13, 20), NOW), /se rendort après/);
    assert.match(wakingError(s, at(10, 13, 30), at(10, 14, 20), NOW), /rendormissement doit précéder/);
    assert.match(wakingError(s, at(10, 13, 30), null, NOW), /manquante/);
    const enCours = sommeil(at(10, 14, 0), null);
    assert.equal(wakingError(enCours, at(10, 14, 30), null, NOW), null);
    assert.match(wakingError(enCours, at(10, 15, 30), null, NOW), /pas encore passée/);
  });
});

describe('totaux : temps réellement dormi', () => {
  test('24 h glissantes : réveils déduits', () => {
    const s = sommeil(at(10, 13, 0), at(10, 14, 0));
    const events = [s, reveil(s, at(10, 13, 15), at(10, 13, 35))];
    assert.equal(summary24h(events, NOW).sommeilMs, 40 * MINUTE);
  });

  test('jour calendaire : sommeil et réveil à cheval sur minuit, au prorata', () => {
    // Nuit du 8 au 9 : 22:00 → 06:00, réveillée 23:50 → 00:20.
    const s = sommeil(at(8, 22, 0), at(9, 6, 0), 'nuit');
    const events = [s, reveil(s, at(8, 23, 50), at(9, 0, 20))];
    assert.equal(sleepOnDay(events, 2026, 12, 8, NOW), 2 * HOUR - 10 * MINUTE);
    assert.equal(sleepOnDay(events, 2026, 12, 9, NOW), 6 * HOUR - 20 * MINUTE);
  });

  test('changement d\'heure (29 mars 2026, 2 h → 3 h) : 23 h de jour, réveil déduit', () => {
    // Nuit du 28 au 29 mars : 22:00 → 07:00 (8 h réelles), réveillée 01:00 → 01:30.
    const s = sommeil(parisWallToMs(2026, 3, 28, 22, 0), parisWallToMs(2026, 3, 29, 7, 0), 'nuit');
    const w = reveil(s, parisWallToMs(2026, 3, 29, 1, 0), parisWallToMs(2026, 3, 29, 1, 30));
    const now = parisWallToMs(2026, 3, 29, 12, 0);
    assert.equal(sleepOnDay([s, w], 2026, 3, 28, now), 2 * HOUR);
    assert.equal(sleepOnDay([s, w], 2026, 3, 29, now), 6 * HOUR - 30 * MINUTE);
  });

  test('stats 7 jours : dormi, durée totale, réveils notés, plus longue période d\'une traite', () => {
    const s = sommeil(at(10, 9, 0), at(10, 12, 0), 'sieste');   // 3 h, réveil 10:00 → 10:30
    const events = [s, reveil(s, at(10, 10, 0), at(10, 10, 30))];
    const st = sleepStats(events, NOW, '20:00', '07:00');
    const today = st.rows[6];
    assert.equal(today.totalMs, 150 * MINUTE);
    assert.equal(today.siesteMs, 150 * MINUTE);
    assert.equal(today.dureeMs, 3 * HOUR);
    assert.equal(today.reveils, 1);
    // Plus longue période dormie d'une traite : 10:30 → 12:00 (1 h 30), pas 3 h.
    assert.deepEqual(st.plusLongue, { ms: 90 * MINUTE, startMs: at(10, 10, 30), ongoing: false });
    assert.equal(st.siesteMoyenneMs, 150 * MINUTE);
  });

  test('plus longue période en cours : le dernier morceau d\'un sommeil en cours', () => {
    const s = sommeil(at(10, 12, 0), null);
    const events = [s, reveil(s, at(10, 12, 20), at(10, 12, 30))];
    assert.deepEqual(sleepStats(events, NOW, '20:00', '07:00').plusLongue,
      { ms: 150 * MINUTE, startMs: at(10, 12, 30), ongoing: true });
  });

  test('sommeil supprimé : ses réveils ne comptent plus', () => {
    const s = sommeil(at(10, 13, 0), at(10, 14, 0), 'sieste', { deleted_at: iso(NOW) });
    const events = [s, reveil(s, at(10, 13, 15), at(10, 13, 35))];
    assert.equal(summary24h(events, NOW).sommeilMs, 0);
    assert.equal(sleepStats(events, NOW, '20:00', '07:00').rows[6].reveils, 0);
    assert.equal(nightWakings(events, at(10, 0, 0), at(10, 23, 0)), 0);
  });
});

describe('réveils nocturnes', () => {
  test('fins de sommeil + réveils notés dans la plage nuit', () => {
    // Nuit du 9 au 10 (20:00 → 07:00) : un sommeil 20:30 → 02:00, un autre 02:30 → 08:00
    // avec deux réveils notés (04:00 et 07:30, ce dernier hors plage).
    const a = sommeil(at(9, 20, 30), at(10, 2, 0), 'nuit');
    const b = sommeil(at(10, 2, 30), at(10, 8, 0), 'nuit');
    const events = [a, b, reveil(b, at(10, 4, 0), at(10, 4, 20)), reveil(b, at(10, 7, 30), at(10, 7, 40))];
    assert.equal(nightWakings(events, at(9, 20, 0), at(10, 7, 0)), 2); // 02:00 (fin) + 04:00 (noté)
  });
});

describe('un réveil n\'est pas une saisie autonome', () => {
  const s = sommeil(at(10, 13, 0), at(10, 14, 0));
  const w = reveil(s, at(10, 14, 50), at(10, 14, 55));
  const events = [s, w];
  test('ni dans la journée, ni comme dernière saisie, ni dans « Qui a fait quoi »', () => {
    assert.deepEqual(eventsOnDay(events, { y: 2026, mo: 12, d: 10 }).map((e) => e.id), [s.id]);
    assert.equal(lastEvent(events, ['reveil', 'sommeil']).id, s.id);
    assert.equal(isEntry(w), false);
    assert.equal(isEntry(s), true);
    const who = whoDidWhat([{ ...s, created_by: 'u1' }, { ...w, created_by: 'u1' }], NOW);
    assert.deepEqual(who, [{ userId: 'u1', couches: 0, biberons: 0, couchers: 1, total: 1 }]);
  });

  test('libellé du sommeil : dormi et réveils', () => {
    const r = reveil(s, at(10, 13, 20), at(10, 13, 30));
    const d = describeEvent(s, NOW, [s, r]);
    assert.equal(d.title, 'Sieste');
    assert.equal(d.detail.replace(/\u00a0/g, ' '), '1 h, dormi 50 min, 1 réveil, réveil à 14:00');
    assert.equal(describeEvent(s, NOW).detail.replace(/\u00a0/g, ' '), '1 h, réveil à 14:00');
  });
});
