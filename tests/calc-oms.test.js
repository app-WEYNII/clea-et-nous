// Clea & Nous — v35 : repères de croissance de l'OMS (filles, 0 à 2 ans) et place d'une mesure.
// Les données de l'app viennent des fichiers .xlsx par jour (outils/oms.mjs) ; ici, on les compare aux PDF
// de l'OMS, une autre publication des mêmes tables, par semaine et par mois. Leur texte (pdftotext) reste sur
// le PC, dans outils/oms-sources/, ignoré par git : sans lui, cette comparaison est sautée, et le dit.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { OMS_FILLES as T, OMS_LAST_DAY } from '../js/oms-filles.js';
import {
  DAY, parisWallToMs, OMS_LINES, GROWTH_PERIODS, growthPeriodFor, omsAt, omsPlace, growthAxis, growthChart, growthSeries,
} from '../js/calc.js';

const KINDS = ['poids', 'taille', 'perimetre'];

const source = (name) => new URL(`../outils/oms-sources/${name}.txt`, import.meta.url);

/** Lignes d'un PDF : { n, sd: [-3 … +3] } ; n : semaine ou mois. */
function pdf(name) {
  const text = readFileSync(source(name), 'utf8').replace(/\r/g, '');
  assert.match(text, /girls/i, `${name} : table des filles`);
  assert.match(text, /-3 SD -2 SD -1 SD Median 1 SD 2 SD 3 SD/, `${name} : ordre des colonnes`);
  const rows = [];
  for (const line of text.split('\n')) {
    const m = /^(?:\d+: *\d+ )?(\d+)((?: -?[\d.]+)+)$/.exec(line.trim());
    const nums = m?.[2].trim().split(' ').map(Number);
    if (nums?.length >= 10) rows.push({ n: Number(m[1]), sd: nums.slice(-7) });
  }
  return rows;
}

describe('les données de l\'app et les PDF de l\'OMS', () => {
  for (const kind of KINDS) {
    for (const [unit, toDay, expected] of [
      ['semaines', (n) => n * 7, 14],                     // naissance à 13 semaines
      ['mois', (n) => n * 30.4375, 25],                   // naissance à 24 mois
    ]) {
      const skip = existsSync(source(`${kind}-${unit}`)) ? false : 'PDF de l\'OMS absents de ce PC (node outils/oms.mjs --pdf)';
      test(`${kind}, par ${unit} : chaque ligne, −2 à +2`, { skip }, () => {
        const rows = pdf(`${kind}-${unit}`).filter((r) => toDay(r.n) < OMS_LAST_DAY + 1);
        assert.deepEqual(rows.map((r) => r.n), Array.from({ length: expected }, (_, i) => i), 'aucune ligne sautée');
        for (const { n, sd } of rows) {
          // Un mois de l'OMS fait 30,4375 jours : le mois 1 tombe entre les jours 30 et 31 (droite entre les deux).
          const day = Math.min(toDay(n), OMS_LAST_DAY); // 24 mois : 730,5 jours, un demi-jour après la table
          const [a, b] = [omsAt(T, kind, Math.floor(day)), omsAt(T, kind, Math.ceil(day))];
          OMS_LINES.forEach((line, i) => {
            const v = (a[line] + (b[line] - a[line]) * (day % 1)) / (kind === 'poids' ? 1000 : 1);
            // PDF à une décimale : au plus 0,05 d'écart (et l'arrondi des 3 décimales de la table).
            assert.ok(Math.abs(v - sd[i + 1]) <= 0.0506, `${kind}, ${unit} ${n}, ligne ${line} : ${v} dans l'app, ${sd[i + 1]} dans le PDF`);
          });
        }
      });
    }
  }
  test('chaque jour de 0 à 730, cinq lignes toujours dans l\'ordre, sans marche d\'un jour à l\'autre', () => {
    for (const kind of KINDS) {
      assert.deepEqual(Object.keys(T[kind]), OMS_LINES);
      for (const line of OMS_LINES) assert.equal(T[kind][line].length, 731);
      for (let d = 0; d <= 730; d++) {
        OMS_LINES.forEach((line, i) => {
          if (i) assert.ok(T[kind][line][d] > T[kind][OMS_LINES[i - 1]][d], `${kind} jour ${d}`);
          if (d > 0) assert.ok(Math.abs(T[kind][line][d] - T[kind][line][d - 1]) < (kind === 'poids' ? 80 : 260), `${kind} ${line} : marche au jour ${d}`);
        });
      }
    }
  });
});

describe('place d\'une mesure', () => {
  const at = (kind, day) => omsAt(T, kind, day);
  test('entre deux lignes, sur une ligne, au-delà', () => {
    const p = at('poids', 63);
    const place = (v) => omsPlace(T, 'poids', 63, v);
    assert.equal(place(p.M - 20), 'entre −1 et M');
    assert.equal(place(p.M + 20), 'entre M et +1');
    assert.equal(place(p['-1'] - 20), 'entre −2 et −1');
    assert.equal(place(p['+1'] + 20), 'entre +1 et +2');
    assert.equal(place(p.M), 'sur M');
    assert.equal(place(p.M - 1), 'entre −1 et M'); // un gramme
    assert.equal(place(p['-2']), 'sur −2');
    assert.equal(place(p['-2'] - 1), 'sous −2');
    assert.equal(place(p['+2'] + 1), 'au-dessus de +2');
  });
  test('taille et périmètre : « sur » à la précision de la saisie (0,1 cm)', () => {
    const m = at('taille', 0).M; // 49,148 cm
    assert.equal(omsPlace(T, 'taille', 0, 49.1), Math.abs(49.1 - m) < 0.05 ? 'sur M' : 'entre −1 et M');
    assert.equal(omsPlace(T, 'taille', 0, 49.3), 'entre M et +1');
    assert.equal(omsPlace(T, 'perimetre', 0, 31), 'sous −2');
  });
  test('hors de la table : rien', () => {
    assert.equal(omsPlace(T, 'poids', 731, 12000), null);
    assert.equal(omsPlace(T, 'poids', -1, 3000), null);
    assert.equal(omsAt(T, 'poids', 2.5), null);
  });
});

describe('période selon l\'âge', () => {
  test('la plus courte qui contient son âge', () => {
    for (const [days, id] of [[0, '3'], [63, '3'], [91, '3'], [92, '6'], [183, '6'], [184, '12'], [365, '12'], [366, '24'], [730, '24'], [900, '24'], [null, '3']]) {
      assert.equal(growthPeriodFor(days), id, `${days} jours`);
    }
  });
});

describe('axes et points', () => {
  const birth = parisWallToMs(2026, 10, 3, 4, 30);
  const baby = { id: 'b', birth_at: new Date(birth).toISOString(), birth_weight_g: 3250, birth_length_cm: 49.5 };
  const w = (days, g, extra = {}) => ({ id: `w${days}`, baby_id: 'b', type: 'croissance', started_at: new Date(birth + days * DAY + 8 * 3_600_000).toISOString(), data: { poids_g: g }, ...extra });
  const chart = (kind, id, events = []) => growthChart(growthSeries(events, baby, kind), birth, T, kind, id);

  test('les mesures à leur âge en jours de Paris, changement d\'heure compris ; sans celles d\'après la période', () => {
    const c = chart('poids', '3', [w(7, 3220), w(30, 4100), w(120, 6000)]);
    assert.deepEqual(c.points.map((p) => [p.day, p.value]), [[0, 3250], [7, 3220], [30, 4100]]);
    assert.deepEqual(chart('poids', '6', [w(120, 6000)]).points.map((p) => p.day), [0, 120]);
    assert.ok(c.points.every((p) => /^(entre|sur|sous|au-dessus)/.test(p.place)));
  });
  test('toutes les lignes et toutes les mesures tiennent dans l\'axe, même loin des repères', () => {
    for (const kind of KINDS) {
      for (const { id, days } of GROWTH_PERIODS) {
        const c = chart(kind, id, kind === 'poids' ? [w(20, 1500), w(60, 9900)] : []);
        const all = [...Object.values(c.lines).flat().map((p) => p.v), ...c.points.map((p) => p.value)];
        assert.ok(Math.min(...all) >= c.y.lo && Math.max(...all) <= c.y.hi, `${kind} ${id}`);
        const named = c.y.grid.filter((g) => g.major).length;
        assert.ok(named >= 3 && named <= 8, `${kind} ${id} : ${named} chiffres sur l'axe`);
        assert.equal(c.lines.M.at(-1).day, days);
      }
    }
  });
  test('axe horizontal : naissance, puis les mois', () => {
    const names = (id) => chart('taille', id).x.filter((t) => t.name).map((t) => t.name.replace(/\s/g, ' '));
    assert.deepEqual(names('3'), ['naissance', '1 mois', '2 mois', '3 mois']);
    assert.deepEqual(names('6'), ['naissance', '2 mois', '4 mois', '6 mois']);
    assert.deepEqual(names('12'), ['naissance', '3 mois', '6 mois', '9 mois', '1 an']);
    assert.deepEqual(names('24'), ['naissance', '6 mois', '1 an', '18 mois', '2 ans']);
    for (const { id, days } of GROWTH_PERIODS) assert.ok(Math.abs(chart('taille', id).x.at(-1).day - days) < 1, id);
  });
  test('quadrillage : bornes rondes, chiffres sur les grands traits', () => {
    const a = growthAxis('poids', 2395, 7470);
    assert.deepEqual([a.lo, a.hi], [2000, 7500]);
    assert.deepEqual(a.grid.filter((g) => g.major).map((g) => g.v), [2000, 3000, 4000, 5000, 6000, 7000]);
  });
});
