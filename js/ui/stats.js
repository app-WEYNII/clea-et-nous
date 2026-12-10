// Clea & Nous — statistiques sur 7 jours calendaires (heure de Paris).
// - openStatDetail : page de détail ouverte par un tap sur une carte de l'accueil
//   (Repas, Sommeil, Couches) ;
// - openStats : onglet « Stats » (bouton rond de l'en-tête) : résumé de la semaine
//   et « Qui a fait quoi ».
// Les calculs sont dans calc.js (fonctions pures, testées) ; ici, seulement l'affichage.

import { h, memberName, DISCLAIMER } from './dom.js';
import { icon } from './icons.js';
import { openScreen } from './screen.js';
import { barChart, splitBar, statTile, shortDay } from './charts.js';
import { segmented } from './entries.js';
import { toggleSommeil, setSleepKind, babyName } from './sommeil.js';
import * as store from '../store.js';
import * as sync from '../sync.js';
import {
  mealStats, sleepStats, diaperStats, whoDidWhat, dailyAverage, ongoing, formatDuration, formatClock,
  toMs, plural, parisDay,
} from '../calc.js';

const TITLES = { repas: 'Repas', sommeil: 'Sommeil', couches: 'Couches' };

/** « 7,5 » : une décimale au plus, à la française. */
const dec = (v) => (v == null ? '–' : new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(v));
const dur = (ms) => (ms == null ? '–' : formatDuration(ms));
const countOf = (word, pluralWord) => (v) => `${dec(v)} ${v >= 2 ? (pluralWord || `${word}s`) : word}`;

function disclaimer() {
  return h('p', { class: 'disclaimer', 'data-testid': 'disclaimer' }, DISCLAIMER);
}

/** Écran rafraîchi à chaque changement des données (sync, Realtime). */
function liveScreen(id, title, render) {
  let stop = () => {};
  const screen = openScreen({ id, title, onClose: () => stop() });
  screen.body.classList.add('stats');
  const draw = async () => {
    const scroller = screen.body.closest('.screen');
    const scroll = scroller?.scrollTop;
    screen.body.replaceChildren(...(await render()).filter(Boolean));
    if (scroller) scroller.scrollTop = scroll;
  };
  stop = sync.onChange(draw);
  draw();
  return screen;
}

const sevenDays = h.bind(null, 'p', { class: 'stats-sub' }, '7 derniers jours');

// ---------- pages de détail ----------

export function openStatDetail(ctx, kind) {
  return liveScreen(`stats-${kind}`, TITLES[kind], async () => {
    const events = await store.listEvents(ctx.householdId);
    const now = Date.now();
    if (kind === 'repas') return mealPage(events, now);
    if (kind === 'sommeil') return sleepPage(ctx, events, now);
    return diaperPage(events, now);
  });
}

function mealPage(events, now) {
  const m = mealStats(events, now);
  const avg = dailyAverage(m.rows, 'repas', m.firstMs);
  const avgMl = dailyAverage(m.rows, 'biberonMl', m.firstMs);
  const hasBiberon = m.rows.some((r) => r.biberonMl > 0);
  return [
    sevenDays(),
    h('div', { class: 'stat-grid' },
      statTile({ label: 'Par jour', value: dec(avg), detail: 'repas en moyenne', theme: 'repas', testid: 'stat-repas-jour' }),
      statTile({ label: 'Intervalle', value: dur(m.intervalMoyenMs), detail: 'entre deux repas', theme: 'repas', testid: 'stat-intervalle' }),
      statTile({ label: 'Tétée', value: dur(m.teteeMoyenneMs), detail: m.tetees ? `en moyenne (${plural(m.tetees, 'tétée')})` : 'aucune tétée', theme: 'repas', testid: 'stat-tetee' }),
      statTile({ label: 'Biberon', value: avgMl ? `${dec(avgMl)} ml` : '–', detail: 'par jour en moyenne', theme: 'repas', testid: 'stat-ml' })),
    h('section', { class: 'card card-chart' }, barChart({
      rows: m.rows, series: [{ key: 'repas', label: 'Repas', color: 'repas' }],
      format: countOf('repas', 'repas'), average: avg, title: 'Repas par jour', testid: 'chart-repas',
    })),
    m.seins.G + m.seins.D > 0
      ? h('section', { class: 'card card-chart' }, splitBar({
        title: 'Tétées : gauche / droite', testid: 'chart-seins', format: formatDuration,
        parts: [{ label: 'Gauche', value: m.seins.G, color: 'repas' }, { label: 'Droit', value: m.seins.D, color: 'repas-2' }],
      }))
      : null,
    hasBiberon
      ? h('section', { class: 'card card-chart' }, barChart({
        rows: m.rows, series: [{ key: 'biberonMl', label: 'Biberon', color: 'repas' }],
        format: (v) => `${dec(v)} ml`, average: avgMl, title: 'Biberon : ml par jour', testid: 'chart-ml',
      }))
      : null,
    disclaimer(),
  ];
}

function sleepPage(ctx, events, now) {
  const { night_start: ns, night_end: ne } = ctx.household;
  const st = sleepStats(events, now, ns, ne);
  const avg = dailyAverage(st.rows, 'totalMs', st.firstMs);
  const sleeping = ongoing(events, 'sommeil');
  const nightRows = st.nights.map((n) => ({ day: n.day, reveils: n.reveils ?? 0 }));
  return [
    sleeping ? sleepingCard(ctx, sleeping, now) : null,
    sevenDays(),
    h('div', { class: 'stat-grid' },
      statTile({ label: 'Par jour', value: dur(avg), detail: 'de sommeil en moyenne', theme: 'sommeil', testid: 'stat-sommeil-jour' }),
      statTile({
        label: 'Plus longue', value: dur(st.plusLongue?.ms),
        detail: !st.plusLongue ? 'aucun sommeil'
          : st.plusLongue.ongoing ? `en cours depuis ${formatClock(st.plusLongue.startMs)}`
            : `${shortDay(parisDay(st.plusLongue.startMs))} à ${formatClock(st.plusLongue.startMs)}`,
        theme: 'sommeil', testid: 'stat-plus-longue',
      }),
      statTile({
        label: 'Réveils', value: dec(st.reveilsMoyen),
        detail: st.reveilsMoyen == null ? 'aucune nuit terminée' : 'par nuit en moyenne', theme: 'sommeil', testid: 'stat-reveils',
      }),
      statTile({
        label: 'Siestes', value: String(st.siestes),
        detail: st.siesteMoyenneMs ? `${dur(st.siesteMoyenneMs)} en moyenne` : 'sur 7 jours',
        theme: 'sommeil', testid: 'stat-siestes',
      })),
    h('section', { class: 'card card-chart' }, barChart({
      rows: st.rows,
      series: [{ key: 'nuitMs', label: 'Nuit', color: 'nuit' }, { key: 'siesteMs', label: 'Siestes', color: 'sieste' }],
      format: dur, average: avg, title: 'Sommeil par jour', testid: 'chart-sommeil',
    })),
    h('section', { class: 'card card-chart' }, barChart({
      rows: nightRows, series: [{ key: 'reveils', label: 'Réveils', color: 'nuit' }],
      format: countOf('réveil'), average: st.reveilsMoyen, title: 'Réveils nocturnes, par nuit (jour du réveil)', testid: 'chart-reveils',
    })),
    disclaimer(),
  ];
}

/** Elle dort : sieste ou nuit, et réveil (ce que proposait la carte Sommeil). */
function sleepingCard(ctx, sleeping, now) {
  const name = babyName(ctx);
  const since = toMs(sleeping.started_at);
  return h('section', { class: 'card card-form', 'data-testid': 'sleep-now' },
    h('span', { class: 'card-label card-label-sommeil' }, icon('lune', 18), 'Dort depuis'),
    h('span', { class: 'card-num' }, formatDuration(now - since)),
    h('span', { class: 'card-detail' }, `endormie à ${formatClock(since)}`),
    segmented('Type de sommeil', [['sieste', 'Sieste'], ['nuit', 'Nuit']], sleeping.data?.kind === 'nuit' ? 'nuit' : 'sieste',
      (kind) => setSleepKind(sleeping.id, kind), 'sleep-kind'),
    h('button', {
      type: 'button', class: 'btn btn-sommeil btn-wide', 'data-testid': 'sleep-wake',
      onclick: () => toggleSommeil(ctx),
    }, icon('soleil', 22), `${name} se réveille`));
}

function diaperPage(events, now) {
  const d = diaperStats(events, now);
  const pipis = dailyAverage(d.rows, 'pipis', d.firstMs);
  const cacas = dailyAverage(d.rows, 'cacas', d.firstMs);
  const rows = d.rows.map((r) => ({ ...r, couches: r.pipis + r.cacas }));
  return [
    sevenDays(),
    h('div', { class: 'stat-grid' },
      statTile({ label: 'Pipis', value: dec(pipis), detail: 'par jour en moyenne', theme: 'couche', testid: 'stat-pipis' }),
      statTile({ label: 'Cacas', value: dec(cacas), detail: 'par jour en moyenne', theme: 'couche', testid: 'stat-cacas' })),
    h('section', { class: 'card card-chart' }, barChart({
      rows,
      series: [{ key: 'pipis', label: 'Pipis', color: 'pipi' }, { key: 'cacas', label: 'Cacas', color: 'caca' }],
      format: (v) => dec(v), title: 'Pipis et cacas par jour', testid: 'chart-couches',
    })),
    disclaimer(),
  ];
}

// ---------- onglet Stats ----------

export function openStats(ctx) {
  return liveScreen('stats', 'Stats', async () => {
    const events = await store.listEvents(ctx.householdId);
    const now = Date.now();
    const { night_start: ns, night_end: ne } = ctx.household;
    const m = mealStats(events, now);
    const sl = sleepStats(events, now, ns, ne);
    const dp = diaperStats(events, now);
    const couchesRows = dp.rows.map((r) => ({ ...r, couches: r.pipis + r.cacas }));
    const who = whoDidWhat(events, now, ctx.userId);

    return [
      sevenDays(),
      h('h3', { class: 'stats-h' }, 'La semaine'),
      h('div', { class: 'stat-grid' },
        statTile({
          label: 'Repas', value: dec(dailyAverage(m.rows, 'repas', m.firstMs)), detail: 'par jour', theme: 'repas',
          testid: 'week-repas', onclick: () => openStatDetail(ctx, 'repas'),
        }),
        statTile({
          label: 'Sommeil', value: dur(dailyAverage(sl.rows, 'totalMs', sl.firstMs)), detail: 'par jour', theme: 'sommeil',
          testid: 'week-sommeil', onclick: () => openStatDetail(ctx, 'sommeil'),
        }),
        statTile({
          label: 'Couches', value: dec(dailyAverage(couchesRows, 'couches', dp.firstMs)), detail: 'pipis + cacas par jour', theme: 'couche',
          testid: 'week-couches', onclick: () => openStatDetail(ctx, 'couches'),
        }),
        statTile({
          label: 'Réveils', value: dec(sl.reveilsMoyen), detail: sl.reveilsMoyen == null ? 'aucune nuit terminée' : 'par nuit', theme: 'sommeil',
          testid: 'week-reveils', onclick: () => openStatDetail(ctx, 'sommeil'),
        })),
      h('section', { class: 'card card-chart' }, barChart({
        rows: m.rows, series: [{ key: 'repas', label: 'Repas', color: 'repas' }],
        format: countOf('repas', 'repas'), average: dailyAverage(m.rows, 'repas', m.firstMs), title: 'Repas par jour', testid: 'week-chart-repas',
      })),
      h('section', { class: 'card card-chart' }, barChart({
        rows: sl.rows,
        series: [{ key: 'nuitMs', label: 'Nuit', color: 'nuit' }, { key: 'siesteMs', label: 'Siestes', color: 'sieste' }],
        format: dur, average: dailyAverage(sl.rows, 'totalMs', sl.firstMs), title: 'Sommeil par jour', testid: 'week-chart-sommeil',
      })),
      h('h3', { class: 'stats-h' }, 'Qui a fait quoi'),
      whoTable(ctx, who),
      disclaimer(),
    ];
  });
}

function whoTable(ctx, who) {
  if (!who.length) return h('p', { class: 'card card-detail', 'data-testid': 'qui' }, 'Rien de noté sur ces 7 jours.');
  const num = (v) => h('td', { class: 'who-n' }, String(v));
  return h('section', { class: 'card card-list' },
    h('table', { class: 'who', 'data-testid': 'qui' },
      h('thead', {}, h('tr', {},
        h('th', { scope: 'col' }, h('span', { class: 'sr-only' }, 'Personne')),
        h('th', { scope: 'col', class: 'who-n' }, 'Couches'),
        h('th', { scope: 'col', class: 'who-n' }, 'Biberons'),
        h('th', { scope: 'col', class: 'who-n' }, 'Couchers'))),
      h('tbody', {}, ...who.map((w) => h('tr', { 'data-testid': 'qui-ligne', 'data-user': w.userId },
        h('th', { scope: 'row' }, memberName(ctx, w.userId) || 'Ancien membre'),
        num(w.couches), num(w.biberons), num(w.couchers))))));
}
