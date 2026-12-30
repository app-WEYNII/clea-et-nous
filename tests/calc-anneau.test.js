// Clea & Nous — anneau de la journée et âge de l'en-tête.
// Âge : à l'heure de naissance près, fins de mois, années bissextiles, changement d'heure.
// Anneau : minuit, jours de 23 h et de 25 h, sommeil à cheval sur deux jours, réveils déduits,
// toujours de 0 h à 24 h, le soir et la nuit compris ; la même période pour l'anneau et pour ses
// compteurs ; graduations ; lecture au doigt (position, accroche à un repère, ce qui se passe à une
// heure donnée).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  HOUR, MINUTE, DAY, parisWallToMs, parisDay, dayBounds, daySummary, periodSummary, summary24h, sleepOnDay,
  ageParts, ageLong, ageAt, babyAge, ringTicks, ringHours, ringData, ringName, ringAt, ringRead, RING_SWEEP,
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
    [at(8, 4, 29, 9), 'premier jour'],        // le lendemain, une minute avant l'heure de naissance
    [at(8, 4, 30, 9), '1 jour'],
    [at(25, 12, 0, 9), '18 jours'],
    [at(6, 23, 0, 10), '29 jours'],           // la veille d'un mois
    [at(7, 4, 29, 10), '29 jours'],           // le jour même, une minute avant
    [at(7, 4, 30, 10), '1 mois'],             // jamais « et 0 jour »
    [at(8, 9, 0, 10), '1 mois et 1 jour'],
    [at(26, 22, 0, 12), '3 mois et 19 jours'],
    [at(6, 12, 0, 9, 2027), '11 mois et 30 jours'], // le plus long à afficher
    [at(7, 12, 0, 9, 2027), '1 an'],
    [at(20, 12, 0, 9, 2027), '1 an'],         // après 1 an, plus de jours
    [at(7, 12, 0, 11, 2027), '1 an et 2 mois'],
    [at(7, 12, 0, 9, 2028), '2 ans'],
    [at(1, 12, 0, 1, 2029), '2 ans et 3 mois'],
  ];
  for (const [ms, want] of cases) test(`${iso(ms)} : ${want}`, () => assert.equal(sp(babyAge(born, ms)), want));

  test("née le lundi 21 décembre à 21h30 : le 27, 5 jours jusqu'à 21h30, puis 6 jours", () => {
    const b = at(21, 21, 30);
    const age = (...when) => sp(babyAge(b, at(...when)));
    assert.equal(age(27, 9), '5 jours');
    assert.equal(age(27, 21, 29), '5 jours');
    assert.equal(babyAge(b, at(27, 21, 30) - 1), babyAge(b, at(27, 9))); // à la milliseconde
    assert.equal(age(27, 21, 30), '6 jours');
    assert.equal(age(22, 21, 29), 'premier jour');
    assert.equal(age(22, 21, 30), '1 jour');
    // Le mois et l'an, à la même heure.
    assert.equal(age(21, 21, 29, 1, 2027), '30 jours');
    assert.equal(age(21, 21, 30, 1, 2027), '1 mois');
    assert.equal(age(21, 21, 29, 12, 2027), '11 mois et 29 jours');
    assert.equal(age(21, 21, 30, 12, 2027), '1 an');
  });

  test("l'en-tête seulement : le journal et les courbes restent à la date", () => {
    const b = at(21, 21, 30);
    const midi = at(27, 12);
    assert.equal(sp(babyAge(b, midi)), '5 jours');
    assert.equal(sp(ageLong(b, midi)), '6 jours');
    assert.equal(sp(ageAt(b, midi)), '6 j');
    assert.equal(sp(ageLong(b, at(21, 12, 0, 2, 2027))), '2 mois'); // midi, avant l'heure de naissance
    assert.equal(ageLong(b, b), 'Jour de sa naissance');
  });

  test('sans date de naissance, ou avant elle : rien', () => {
    assert.equal(babyAge(null, at(1, 12)), null);
    assert.equal(babyAge(NaN, at(1, 12)), null);
    assert.equal(babyAge(born, at(6, 23, 59, 9)), null);
    assert.equal(babyAge(born, at(7, 4, 29, 9)), null); // le jour même, avant la naissance
    assert.equal(babyAge(born, born), 'premier jour');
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
    // Toujours à l'heure de naissance (10:00), y compris le 1er du mois qui remplace le 31.
    assert.equal(sp(babyAge(b, at(1, 9, 59, 3, 2027))), '28 jours');
    assert.equal(sp(babyAge(b, at(1, 10, 0, 3, 2027))), '1 mois');
    assert.equal(sp(babyAge(b, at(31, 9, 59, 3, 2027))), '1 mois et 29 jours');
    assert.equal(sp(babyAge(b, at(31, 12, 0, 1, 2028))), '1 an');
  });

  test('née un 29 février : 1 an le 1er mars', () => {
    const b = at(29, 10, 0, 2, 2028);
    assert.equal(sp(babyAge(b, at(28, 12, 0, 2, 2029))), '11 mois et 30 jours');
    assert.equal(sp(babyAge(b, at(1, 9, 59, 3, 2029))), '11 mois et 30 jours');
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

  test("changement d'heure : l'heure de naissance se lit à l'horloge de Paris", () => {
    // Née l'hiver à 21:30 : l'été aussi, le jour est complet à 21:30 à l'horloge.
    const b = at(21, 21, 30, 3, 2027);
    assert.equal(sp(babyAge(b, at(28, 21, 29, 3, 2027))), '6 jours'); // jour de 23 h
    assert.equal(sp(babyAge(b, at(28, 21, 30, 3, 2027))), '7 jours');
    const oct = at(20, 21, 30, 10, 2027);
    assert.equal(sp(babyAge(oct, at(31, 21, 29, 10, 2027))), '10 jours'); // jour de 25 h
    assert.equal(sp(babyAge(oct, at(31, 21, 30, 10, 2027))), '11 jours');
  });

  test("née à 2h30 : l'heure sautée en mars, l'heure doublée en octobre", () => {
    // 28 mars 2027 : 2h30 n'existe pas. Le jour est complet 24 h après, à 3h30.
    const mars = at(27, 2, 30, 3, 2027);
    assert.equal(sp(babyAge(mars, at(28, 1, 59, 3, 2027))), 'premier jour');
    assert.equal(sp(babyAge(mars, at(28, 3, 30, 3, 2027))), '1 jour');
    // 31 octobre 2027 : 2h30 existe deux fois. L'âge change une seule fois, sans revenir en arrière.
    const oct = at(30, 2, 30, 10, 2027);
    const ages = [];
    for (let ms = at(31, 1, 0, 10, 2027); ms <= at(31, 4, 0, 10, 2027); ms += MINUTE) {
      const a = sp(babyAge(oct, ms));
      if (ages.at(-1) !== a) ages.push(a);
    }
    assert.deepEqual(ages, ['premier jour', '1 jour']);
    // Née pendant l'heure doublée elle-même : jamais « rien » après la naissance.
    const double = Date.UTC(2027, 9, 31, 0, 30); // le premier des deux 2h30
    for (let k = 0; k < 180; k++) assert.equal(babyAge(double, double + k * MINUTE), 'premier jour');
  });

  test("à la minute, sur un an : l'âge ne fait qu'avancer, une fois par jour, à l'heure de naissance", () => {
    for (const b of [at(31, 21, 30, 1, 2027), at(29, 0, 0, 2, 2028), at(15, 23, 59, 6, 2027), at(24, 2, 30, 10, 2027)]) {
      const p = [parisDay(b), b];
      for (let k = 1; k <= 400; k++) {
        const day = parisDay(p[1] + k * DAY);
        const h = new Date(b).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).split(':').map(Number);
        const turn = parisWallToMs(day.y, day.mo, day.d, h[0], h[1]);
        if (sp(babyAge(b, turn)).includes('an')) continue; // après 1 an, plus de jours
        assert.notEqual(babyAge(b, turn - 1), babyAge(b, turn), `${iso(b)} ${iso(turn)}`);
        assert.equal(babyAge(b, turn), babyAge(b, turn + 23 * HOUR - 1), `${iso(b)} ${iso(turn)}`);
      }
    }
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
});

describe('graduations', () => {
  const day = (y, mo, d) => ringHours(dayBounds({ y, mo, d }));

  test('un jour : chaque heure, bouts compris ; plus marquées toutes les 3 h', () => {
    const hs = day(2026, 12, 26);
    assert.equal(hs.length, 25);
    hs.forEach((x, i) => { near(x.at, i / 24); assert.equal(x.strong, i % 3 === 0, `${i} h`); });
  });

  test('jours de 23 h et de 25 h : une graduation par heure écoulée, 12h au même endroit que son repère', () => {
    const spring = day(2026, 3, 29);
    assert.equal(spring.length, 24);
    const autumn = day(2026, 10, 25);
    assert.equal(autumn.length, 26);
    for (const [hs, d] of [[spring, { y: 2026, mo: 3, d: 29 }], [autumn, { y: 2026, mo: 10, d: 25 }]]) {
      const ticks = ringTicks(dayBounds(d));
      for (const t of ticks) assert.ok(hs.some((x) => x.strong && Math.abs(x.at - t.at) < 1e-9), t.label);
      assert.equal(hs.filter((x) => x.strong).length, 9);
    }
  });
});

describe('le doigt sur l\'anneau (ringAt)', () => {
  const polar = (deg, r = 60) => [r * Math.sin((deg * Math.PI) / 180), -r * Math.cos((deg * Math.PI) / 180)];

  test('en haut 12h, à gauche le matin, à droite le soir', () => {
    near(ringAt(...polar(0)), 0.5);
    near(ringAt(...polar(-RING_SWEEP / 2)), 0);
    near(ringAt(...polar(RING_SWEEP / 2)), 1);
    near(ringAt(...polar(-67.5)), 0.25); // 6h
    near(ringAt(...polar(67.5, 20)), 0.75); // 18h, même près du centre
    near(ringAt(...polar(67.5, 400)), 0.75); // et loin dehors
  });

  test("dans l'ouverture : le bout le plus proche, ou celui d'où l'on vient", () => {
    assert.equal(ringAt(...polar(150)), 1);
    assert.equal(ringAt(...polar(-150)), 0);
    assert.equal(ringAt(...polar(-150), 0.97), 1); // on déborde de 24h : pas de saut à 0h
    assert.equal(ringAt(...polar(150), 0.02), 0);
  });

  test('tout près du centre, la position ne bouge pas', () => {
    assert.equal(ringAt(3, -4, 0.8), 0.8);
    assert.equal(ringAt(0, 30, 0.8), 1);
    near(ringAt(0, -5), 0.5); // premier contact : il faut bien une position
  });
});

describe('lecture (ringRead)', () => {
  const day = dayBounds({ y: 2026, mo: 12, d: 26 });
  const NOW = at(26, 15);
  const seg = (sein, a, b) => ({ sein, start: iso(a), end: b == null ? null : iso(b) });
  const tetee = ev('tetee', at(26, 14, 5), { segments: [seg('G', at(26, 14, 5), at(26, 14, 17)), seg('D', at(26, 14, 17), at(26, 14, 27))] }, at(26, 14, 27));
  const couche = ev('couche', at(26, 9), { pipi: true, caca: true, couleur: 'jaune', consistance: 'molle' });
  const nuit = ev('sommeil', at(25, 21), { kind: 'nuit' }, at(26, 6));
  const reveil = ev('reveil', at(26, 3), { cible: nuit.id }, at(26, 3, 30));
  const sieste = ev('sommeil', at(26, 10), { kind: 'sieste' }, at(26, 11, 30));
  const biberon = ev('biberon', at(26, 12, 2), { ml: 90, lait: 'maternel' });
  const all = [tetee, couche, nuit, reveil, sieste, biberon];
  const SNAP = 15 / 1440; // 15 min
  const read = (events, h, mi = 0, now = NOW, period = day) => {
    const r = ringRead(ringData(events, period, now), (at(26, h, mi) - period.start) / (period.end - period.start), events, now, SNAP);
    return { ...r, name: sp(r.name), sub: sp(r.sub), lines: r.lines.map((l) => sp([l.when, l.title, l.detail].filter(Boolean).join(' · '))) };
  };
  const centre = (r) => [r.clock, r.name, r.sub].filter(Boolean).join(' · ');

  test("près d'un repère : son heure, son nom, sa durée ou sa quantité", () => {
    const r = read(all, 13, 55);
    assert.equal(centre(r), '14:05 · Tétée · 22 min');
    near(r.at, (14 * 60 + 5) / 1440); // le curseur s'accroche
    assert.deepEqual(r.ids, [tetee.id]);
    assert.deepEqual(r.lines, ['14:05 → 14:27 · Tétée · 22 min, gauche 12 min, droit 10 min']);
    assert.equal(centre(read(all, 12, 10)), '12:02 · Biberon · 90 ml');
    assert.deepEqual(read(all, 12, 10).lines, ['12:02 · Biberon · 90 ml, lait maternel']);
    assert.equal(centre(read(all, 9, 5)), '09:00 · Couche · pipi + caca');
    assert.deepEqual(read(all, 9, 5).lines, ['09:00 · Couche · pipi + caca, jaune, molle']);
  });

  test("loin d'un repère : l'heure de 5 en 5, et ce qui s'y passe", () => {
    const s = read(all, 10, 41);
    assert.equal(centre(s), '10:40 · Dodo');
    assert.deepEqual([s.ids, s.lines], [[], ['10:00 → 11:30 · Sieste · 1 h 30']]);
    near(s.at, (10 * 60 + 40) / 1440); // le curseur est à l'heure écrite
    assert.equal(centre(read(all, 7)), '07:00 · Rien · de noté');
    assert.deepEqual(read(all, 7).lines, ['07:00 · Rien de noté']);
    assert.equal(centre(read(all, 14, 24)), '14:25 · Tétée · 22 min'); // pendant la tétée, hors accroche
    assert.equal(centre(read(all, 14, 40)), '14:40 · Rien · de noté');
  });

  test('une nuit commencée la veille, coupée par un réveil : deux dodos, leurs vraies heures', () => {
    assert.deepEqual(read(all, 0).lines, ['21:00 → 03:00 · Nuit · 6 h']);
    assert.deepEqual(read(all, 5).lines, ['03:30 → 06:00 · Nuit · 2 h 30']);
    assert.equal(centre(read(all, 0)), '00:00 · Dodo');
    const r = read(all, 3, 10);
    assert.equal(centre(r), '03:10 · Réveillée');
    assert.deepEqual(r.lines, ['03:00 → 03:30 · Réveil · 30 min']);
    assert.equal(centre(read(all, 3, 30)), '03:30 · Dodo'); // rendormie à 3h30 pile
    assert.equal(centre(read(all, 6)), '06:00 · Rien · de noté');
  });

  test('en cours, et à venir : jamais une heure future comme si elle avait eu lieu', () => {
    const now = at(26, 15, 2);
    const s = ev('sommeil', at(26, 14, 40), { kind: 'sieste' });
    const r = read([s], 15, 2, now);
    assert.equal(centre(r), '15:00 · Dodo');
    assert.deepEqual(r.lines, ['14:40 → en cours · Sieste · dort encore']);
    assert.equal(centre(read([s], 15, 4, now)), '15:05 · À venir');
    assert.equal(centre(read([s], 20, 0, now)), '20:00 · À venir');
    const t = ev('tetee', at(26, 14, 30), { segments: [seg('G', at(26, 14, 30))] });
    assert.equal(centre(read([t], 14, 30, now)), '14:30 · Tétée · en cours');
    assert.deepEqual(read([t], 14, 30, now).lines, ['14:30 → en cours · Tétée · en cours, sein gauche']);
    assert.equal(centre(read([t], 15, 2, now)), '15:00 · Tétée · en cours');
  });

  test('deux saisies à la même minute se lisent ensemble ; une couche mixte une seule fois', () => {
    const c = ev('couche', at(26, 14, 5) + 20_000, { pipi: true, caca: true });
    const r = read([tetee, c], 14, 5);
    assert.equal(centre(r), '14:05 · Tétée · + Couche');
    assert.deepEqual(r.ids, [tetee.id, c.id]);
    assert.equal(r.lines.length, 2);
    const b = ev('biberon', at(26, 14, 5), { ml: 30, lait: 'maternel' });
    assert.equal(read([tetee, c, b], 14, 5).sub, '+ 2 autres');
  });

  test('deux repères proches : le plus près du doigt, chacun de son côté', () => {
    const c = ev('couche', at(26, 14, 13), { pipi: true });
    assert.equal(centre(read([tetee, c], 14, 8)), '14:05 · Tétée · 22 min');
    assert.equal(centre(read([tetee, c], 14, 10)), '14:13 · Couche · pipi');
  });

  test("les bouts : 00:00, et 23:59 plutôt que 00:00 ; jours de 23 h et de 25 h à la bonne heure", () => {
    const end = (period, now) => ringRead(ringData([], period, now), 1, [], now).clock;
    assert.equal(end(day, at(27, 9)), '23:59');
    assert.equal(ringRead(ringData([], day, NOW), 0, [], NOW).clock, '00:00');
    for (const d of [{ y: 2026, mo: 3, d: 29 }, { y: 2026, mo: 10, d: 25 }]) {
      const p = dayBounds(d);
      const ring = ringData([], p, p.end + HOUR);
      const midi = ring.ticks.find((t) => t.label === '12h');
      assert.equal(ringRead(ring, midi.at, [], p.end + HOUR).clock, '12:00');
      assert.equal(ringRead(ring, 1, [], p.end + HOUR).clock, '23:59');
    }
  });

  test('un nom court à toute heure : il tient au centre du petit anneau', () => {
    const ring = ringData(all, day, NOW);
    for (let k = 0; k <= 288; k++) {
      const r = ringRead(ring, k / 288, all, NOW, SNAP);
      assert.ok(r.name && r.name.length <= 9 && r.sub.length <= 11, JSON.stringify(r));
      assert.ok(r.lines.length && r.lines.every((l) => l.when && l.title));
      assert.ok(r.at >= 0 && r.at <= 1);
    }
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
    assert.equal(r.last.event.id, c.id);
    assert.equal(r.pipis.length, 1);
  });

  test("dernière ligne : le dernier dodo d'un ancien sommeil avec réveil, à son heure", () => {
    const s = ev('sommeil', at(26, 9), {}, at(26, 12));
    const r = ringData([s, ev('couche', at(26, 10), { pipi: true }), ev('reveil', at(26, 10, 30), { cible: s.id }, at(26, 11))], day, NOW);
    assert.deepEqual([r.last.event.id, r.last.startMs], [s.id, at(26, 11)]);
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

  test('19 h 59, 20 h 01, 23 h 59 : le même jour depuis minuit, sans rupture au début de la nuit', () => {
    const soir = [...events, ev('sommeil', at(26, 19, 30), { kind: 'nuit' }), ev('couche', at(26, 20), { pipi: true })];
    const bounds = dayBounds({ y: 2026, mo: 12, d: 26 });
    const seen = [[19, 59], [20, 1], [23, 59]].map(([h, mi]) => {
      const now = at(26, h, mi);
      const period = dayBounds(parisDay(now));
      assert.deepEqual(period, bounds, `${h}:${mi}`);
      assert.deepEqual(ringTicks(period).map((t) => t.label), ['0h', '6h', '12h', '18h', '24h']);
      const s = same(period, now);
      near(ringData(soir, period, now).now, (h * 60 + mi) / 1440);
      assert.equal(ringData(soir, period, now).last.event.type, h === 19 ? 'sommeil' : 'couche');
      return [s.repas, s.pipis, s.cacas, periodSummary(soir, period, now).sommeilMs];
    });
    const dodo = (min) => 6 * HOUR + min * MINUTE; // la fin de la nuit d'avant, plus le coucher de 19:30
    assert.deepEqual(seen, [[2, 2, 1, dodo(29)], [2, 2, 1, dodo(31)], [2, 2, 1, dodo(269)]]);
  });

  test('0 h 01 : un nouveau jour, avec la seule minute dormie depuis minuit', () => {
    const now = at(27, 0, 1);
    const soir = [...events, ev('sommeil', at(26, 19, 30), { kind: 'nuit' })];
    const period = dayBounds(parisDay(now));
    assert.deepEqual(period, dayBounds({ y: 2026, mo: 12, d: 27 }));
    const s = periodSummary(soir, period, now);
    assert.deepEqual([s.repas, s.pipis, s.cacas, s.sommeilMs], [0, 0, 0, MINUTE]);
    const r = ringData(soir, period, now);
    near(r.now, 1 / 1440);
    assert.deepEqual(r.sleeps.map((p) => [p.from, p.ongoing]), [[0, true]]);
    assert.equal(r.last, null, 'le coucher de la veille reste dans la veille');
  });

  test("minuit pile : la journée repart de zéro, sauf le sommeil en cours", () => {
    const now = at(27, 0, 30);
    const s = periodSummary([...events, ev('sommeil', at(26, 22), { kind: 'nuit' })], dayBounds(parisDay(now)), now);
    assert.deepEqual([s.repas, s.pipis, s.cacas, s.sommeilMs], [0, 0, 0, 30 * MINUTE]);
  });
});
