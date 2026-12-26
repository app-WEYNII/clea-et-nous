// Clea & Nous — anneau de la journée et âge de l'en-tête.
// Âge : fins de mois, années bissextiles, changement d'heure. Anneau : minuit, jours de 23 h et
// de 25 h, sommeil à cheval sur deux jours, réveils déduits, nuit du foyer ; et la même période
// pour l'anneau et pour ses compteurs.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  HOUR, MINUTE, DAY, parisWallToMs, parisDay, dayBounds, nightBounds, daySummary, periodSummary, summary24h, sleepOnDay,
  ageParts, babyAge, ringTicks, ringData, ringName,
} from '../js/calc.js';

const iso = (ms) => new Date(ms).toISOString();
const sp = (x) => (typeof x === 'string' ? x.replace(/\u00a0/g, ' ') : x);
const at = (d, h, mi = 0, mo = 12, y = 2026) => parisWallToMs(y, mo, d, h, mi);
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg || ''} ${a} ≠ ${b}`);
let seq = 0;
const ev = (type, startMs, data = {}, endMs = null, extra = {}) => ({
  id: `a${++seq}`, type, started_at: iso(startMs), ended_at: endMs == null ? null : iso(endMs), data, deleted_at: null, ...extra,
});

describe("âge de l'en-tête (babyAge)", () => {
  const born = at(7, 4, 30, 9); // 7 septembre 2026, 04:30
  const cases = [
    [at(7, 23, 59, 9), 'premier jour'],
    [at(8, 0, 5, 9), '1 jour'],               // le lendemain, 20 h après
    [at(25, 12, 0, 9), '18 jours'],
    [at(6, 23, 0, 10), '29 jours'],           // la veille d'un mois
    [at(7, 0, 1, 10), '1 mois'],              // jamais « et 0 jour »
    [at(8, 9, 0, 10), '1 mois et 1 jour'],
    [at(26, 22, 0, 12), '3 mois et 19 jours'],
    [at(6, 12, 0, 9, 2027), '11 mois et 30 jours'], // le plus long à afficher
    [at(7, 12, 0, 9, 2027), '1 an'],
    [at(20, 12, 0, 9, 2027), '1 an'],         // après 1 an, plus de jours
    [at(7, 12, 0, 11, 2027), '1 an et 2 mois'],
    [at(7, 12, 0, 9, 2028), '2 ans'],
    [at(1, 12, 0, 1, 2029), '2 ans et 3 mois'],
  ];
  for (const [ms, want] of cases) test(want, () => assert.equal(sp(babyAge(born, ms)), want));

  test('sans date de naissance, ou avant elle : rien', () => {
    assert.equal(babyAge(null, at(1, 12)), null);
    assert.equal(babyAge(NaN, at(1, 12)), null);
    assert.equal(babyAge(born, at(6, 23, 59, 9)), null);
  });

  test("née un 31 : le mois est complet le 1er suivant quand le 31 n'existe pas", () => {
    const b = at(31, 10, 0, 1, 2027);
    const age = (d, mo) => sp(babyAge(b, at(d, 12, 0, mo, 2027)));
    assert.equal(age(28, 2), '28 jours');
    assert.equal(age(1, 3), '1 mois');
    assert.equal(age(30, 3), '1 mois et 29 jours');
    assert.equal(age(31, 3), '2 mois');
    assert.equal(age(30, 4), '2 mois et 30 jours');
    assert.equal(age(1, 5), '3 mois');
    assert.equal(sp(babyAge(b, at(31, 12, 0, 1, 2028))), '1 an');
  });

  test('née un 29 février : 1 an le 1er mars', () => {
    const b = at(29, 10, 0, 2, 2028);
    assert.equal(sp(babyAge(b, at(28, 12, 0, 2, 2029))), '11 mois et 30 jours');
    assert.equal(sp(babyAge(b, at(1, 12, 0, 3, 2029))), '1 an');
  });

  test("l'âge avance d'un jour chaque jour, sans saut ni retour en arrière (toutes les naissances d'une année)", () => {
    for (let n = 0; n < 366; n++) {
      const b = at(1, 12, 0, 1, 2027) + n * DAY;
      let prev = ageParts(b, b);
      for (let k = 1; k <= 400; k++) {
        const a = ageParts(b, b + k * DAY + 2 * HOUR);
        assert.equal(a.days, k);
        const next = a.months === prev.months ? a.rest === prev.rest + 1 : a.months === prev.months + 1 && a.rest === 0;
        assert.ok(next, `née ${iso(b)}, jour ${k} : ${JSON.stringify([prev, a])}`);
        prev = a;
      }
    }
  });

  test("changement d'heure : jours calendaires de Paris", () => {
    const b = at(27, 23, 30, 3, 2027);
    assert.equal(sp(babyAge(b, at(28, 0, 30, 3, 2027))), '1 jour');
    assert.equal(sp(babyAge(b, at(27, 0, 10, 4, 2027))), '1 mois');
  });
});

describe('repères et positions', () => {
  const labels = (t) => t.map((x) => x.label);

  test('un jour : 0h, 6h, 12h, 18h, 24h, aux quarts', () => {
    const ticks = ringTicks(dayBounds({ y: 2026, mo: 12, d: 26 }));
    assert.deepEqual(labels(ticks), ['0h', '6h', '12h', '18h', '24h']);
    ticks.forEach((t, i) => near(t.at, i / 4));
  });

  test('jour de 23 h (29 mars) et de 25 h (25 octobre) : midi à sa vraie place', () => {
    const spring = ringTicks(dayBounds({ y: 2026, mo: 3, d: 29 }));
    assert.deepEqual(labels(spring), ['0h', '6h', '12h', '18h', '24h']);
    near(spring[2].at, 11 / 23);
    const autumn = ringTicks(dayBounds({ y: 2026, mo: 10, d: 25 }));
    near(autumn[1].at, 7 / 25);
    near(autumn[2].at, 13 / 25);
    // Une saisie à midi tombe exactement sur le repère 12h.
    const r = ringData([ev('biberon', at(25, 12, 0, 10), { ml: 60 })], dayBounds({ y: 2026, mo: 10, d: 25 }), at(25, 20, 0, 10));
    near(r.meals[0].at, autumn[2].at);
  });

  test('nuit de 20h à 7h : ses deux bouts, et les heures rondes entre les deux', () => {
    const night = nightBounds(at(27, 2), '20:00', '07:00');
    const ticks = ringTicks(night);
    assert.deepEqual(labels(ticks), ['20h', '0h', '3h', '7h']); // 21h et 6h toucheraient les bouts
    near(ticks[1].at, 4 / 11);
    assert.deepEqual(labels(ringTicks(nightBounds(at(27, 2), '20:30:00', '06:45:00'))), ['20h30', '0h', '3h', '6h45']);
    assert.equal(ringTicks(nightBounds(at(26, 22), '19:00', '00:00')).at(-1).label, '24h');
  });
});

describe("contenu de l'anneau", () => {
  const D26 = { y: 2026, mo: 12, d: 26 };
  const day = dayBounds(D26);
  const NOW = at(26, 15);

  test('minuit : 00:00 est dans le jour, 24:00 dans le suivant', () => {
    const minuit = ev('couche', at(26, 0), { pipi: true });
    const veille = ev('couche', at(25, 23, 59), { pipi: true });
    const lendemain = ev('couche', at(27, 0), { pipi: true });
    const r = ringData([minuit, veille, lendemain], day, at(27, 9));
    assert.deepEqual(r.pipis.map((m) => m.event.id), [minuit.id]);
    assert.equal(r.pipis[0].at, 0);
    const next = ringData([minuit, veille, lendemain], dayBounds({ y: 2026, mo: 12, d: 27 }), at(27, 9));
    assert.deepEqual(next.pipis.map((m) => m.event.id), [lendemain.id]);
  });

  test('sommeil à cheval sur minuit : un morceau dans chaque jour, bout à bout', () => {
    const nuit = ev('sommeil', at(25, 21), { kind: 'nuit' }, at(26, 6));
    const a = ringData([nuit], dayBounds({ y: 2026, mo: 12, d: 25 }), NOW).sleeps;
    const b = ringData([nuit], day, NOW).sleeps;
    assert.equal(a.length, 1);
    near(a[0].from, 21 / 24);
    assert.equal(a[0].to, 1);
    assert.equal(b.length, 1);
    assert.equal(b[0].from, 0);
    near(b[0].to, 6 / 24);
    assert.equal(a[0].endMs, b[0].startMs);
  });

  test('réveils déduits : le sommeil est coupé, y compris par un réveil à cheval sur minuit', () => {
    const nuit = ev('sommeil', at(25, 21), { kind: 'nuit' }, at(26, 6));
    const r1 = ev('reveil', at(25, 23, 50), { cible: nuit.id }, at(26, 0, 20));
    const r2 = ev('reveil', at(26, 3), { cible: nuit.id }, at(26, 3, 30));
    const r = ringData([nuit, r1, r2], day, NOW);
    assert.deepEqual(r.sleeps.map((p) => [p.startMs, p.endMs]), [[at(26, 0, 20), at(26, 3)], [at(26, 3, 30), at(26, 6)]]);
    // La somme des arcs est exactement le temps dormi des compteurs.
    const total = r.sleeps.reduce((x, p) => x + p.endMs - p.startMs, 0);
    assert.equal(total, daySummary([nuit, r1, r2], D26, NOW).sommeilMs);
    assert.equal(total, sleepOnDay([nuit, r1, r2], 2026, 12, 26, NOW));
  });

  test("sommeil en cours : jusqu'à maintenant ; pendant un réveil ouvert, il s'arrête au réveil", () => {
    const s = ev('sommeil', at(26, 14), { kind: 'sieste' });
    const [p] = ringData([s], day, NOW).sleeps;
    assert.equal(p.endMs, NOW);
    assert.equal(p.ongoing, true);
    const open = ev('reveil', at(26, 14, 40), { cible: s.id });
    const cut = ringData([s, open], day, NOW).sleeps;
    assert.deepEqual(cut.map((x) => [x.endMs, x.ongoing]), [[at(26, 14, 40), false]]);
  });

  test("sieste pendant l'heure doublée (25 octobre) : jamais à l'envers, longueur juste", () => {
    // 02:30 (heure d'été) → 02:10 (heure d'hiver) : 40 min, alors que l'horloge recule.
    const start = Date.UTC(2026, 9, 25, 0, 30);
    const [p] = ringData([ev('sommeil', start, { kind: 'nuit' }, start + 40 * MINUTE)], dayBounds({ y: 2026, mo: 10, d: 25 }), at(25, 9, 0, 10)).sleeps;
    near(p.to - p.from, 40 / (25 * 60));
  });

  test('une tétée et une couche mixte à la même heure : une marque sur chaque piste', () => {
    const t = ev('tetee', at(26, 9), { segments: [] }, at(26, 9, 20));
    const c = ev('couche', at(26, 9), { pipi: true, caca: true });
    const seche = ev('couche', at(26, 10), { pipi: false, caca: false });
    const r = ringData([t, c, seche, ev('tirage', at(26, 11), { ml: 50 })], day, NOW);
    for (const k of ['meals', 'pipis', 'cacas']) assert.deepEqual(r[k].map((m) => m.at), [9 / 24], k);
  });

  test('maintenant : une position le jour même, rien pour un jour passé', () => {
    near(ringData([], day, NOW).now, 15 / 24);
    assert.equal(ringData([], day, at(27, 0)).now, null);
    assert.equal(ringData([], day, NOW).last, null);
  });

  test('dernière saisie : ni supprimée, ni échange, ni réveil, ni RDV à venir', () => {
    const c = ev('couche', at(26, 11, 1), { pipi: true });
    const r = ringData([
      c, ev('biberon', at(26, 9), { ml: 60 }),
      ev('couche', at(26, 12), { pipi: true }, null, { deleted_at: iso(NOW) }),
      ev('reponse', at(26, 13), { cible: c.id, texte: 'ok' }), ev('reaction', at(26, 13), { cible: c.id, emoji: '👍' }),
      ev('reveil', at(26, 13), { cible: 'x' }), ev('rdv', at(26, 18), { categorie: 'pmi' }),
    ], day, NOW);
    assert.equal(r.last.id, c.id);
    assert.equal(r.pipis.length, 1);
  });

  test('nom court au centre', () => {
    assert.equal(ringName(ev('couche', NOW)), 'Couche');
    assert.equal(ringName(ev('sommeil', NOW, { kind: 'nuit' })), 'Dodo');
    assert.equal(ringName(ev('soin', NOW, { soin: 'bain' })), 'Bain');
    for (const type of ['tetee', 'biberon', 'tirage', 'temperature', 'medicament', 'rdv', 'note', 'croissance', 'souvenir', 'rappel_saute', 'soin']) {
      const n = ringName(ev(type, NOW));
      assert.ok(n && n.length <= 9, `${type} : ${n}`); // tient au centre du petit anneau
    }
  });
});

describe('anneau et compteurs : la même période', () => {
  const events = [
    ev('couche', at(25, 20, 30), { pipi: true, caca: true }),
    ev('biberon', at(25, 23), { ml: 90 }),
    ev('couche', at(26, 0, 10), { pipi: true }),
    ev('tetee', at(26, 3), { segments: [] }, at(26, 3, 20)),
    ev('biberon', at(26, 8), { ml: 60 }),
    ev('couche', at(26, 8, 30), { pipi: true, caca: true }),
    ev('sommeil', at(25, 21), { kind: 'nuit' }, at(26, 6)),
    ev('rdv', at(26, 18), { categorie: 'pmi' }),
  ];
  const same = (period, now) => {
    const r = ringData(events, period, now);
    const s = periodSummary(events, period, now);
    assert.deepEqual([r.meals.length, r.pipis.length, r.cacas.length], [s.repas, s.pipis, s.cacas]);
    assert.equal(r.sleeps.reduce((x, p) => x + p.endMs - p.startMs, 0), s.sommeilMs);
    return s;
  };

  test('le jour : depuis minuit, et non plus les 24 h glissantes', () => {
    const now = at(26, 15);
    const s = same(dayBounds(parisDay(now)), now);
    assert.deepEqual([s.repas, s.pipis, s.cacas, s.sommeilMs], [2, 2, 1, 6 * HOUR]);
    assert.equal(summary24h(events, now).repas, 3); // la feuille Couche, elle, reste sur 24 h
    assert.deepEqual(s, daySummary(events, parisDay(now), now));
  });

  test('cette nuit : du début à la fin de la nuit', () => {
    const now = at(26, 6, 30);
    const night = nightBounds(now, '20:00', '07:00');
    assert.equal(night.current, true);
    const s = same(night, now);
    assert.deepEqual([s.repas, s.pipis, s.cacas, s.sommeilMs], [2, 2, 1, 9 * HOUR]);
  });

  test("minuit pile : la journée repart de zéro, sauf le sommeil en cours", () => {
    const now = at(27, 0, 30);
    const s = periodSummary([...events, ev('sommeil', at(26, 22), { kind: 'nuit' })], dayBounds(parisDay(now)), now);
    assert.deepEqual([s.repas, s.pipis, s.cacas, s.sommeilMs], [0, 0, 0, 30 * MINUTE]);
  });
});
