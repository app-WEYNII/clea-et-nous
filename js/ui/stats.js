// Clea & Nous — statistiques sur 7 jours calendaires (heure de Paris).
// - openStatDetail : page de détail ouverte par un tap sur une carte de l'accueil
//   (Repas, Sommeil, Couches) ;
// - openStats : onglet « Stats » (bouton rond de l'en-tête) : résumé de la semaine
//   et « Qui a fait quoi ».
// Les calculs sont dans calc.js (fonctions pures, testées) ; ici, seulement l'affichage.

import { h, memberName } from './dom.js';
import { icon } from './icons.js';
import { openScreen } from './screen.js';
import { barChart, dayCurve, balanceBar, statTile, shortDay } from './charts.js';
import { segmented } from './entries.js';
import { endSleep, startWaking, resumeSleep, setSleepKind, babyName } from './sommeil.js';
import { authorName } from './dom.js';
import * as store from '../store.js';
import * as sync from '../sync.js';
import {
  mealStats, sleepStats, diaperStats, whoDidWhat, dailyAverage, ongoing, formatDuration, formatClock,
  toMs, plural, parisDay, sleepState, sleepWakings, breastBalance, mealCurve,
} from '../calc.js';

const TITLES = { repas: 'Repas', sommeil: 'Sommeil', couches: 'Couches' };

/** « 7,5 » : une décimale au plus, à la française. */
const dec = (v) => (v == null ? '–' : new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(v));
const dur = (ms) => (ms == null ? '–' : formatDuration(ms));
const countOf = (word) => (v) => `${dec(v)} ${v >= 2 ? `${word}s` : word}`;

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

/** « Repas par jour » en courbe : page Repas et onglet Stats. */
const mealCurveCard = (m, testid) => h('section', { class: 'card card-chart' }, dayCurve({
  ...mealCurve(m), format: dec, title: 'Repas par jour', testid, unit: 'repas',
}));

/** Balance gauche / droite sur 7 jours : page Repas et onglet Stats. Rien sans tétée. */
function balanceCard(m, testid) {
  const b = breastBalance(m.seins);
  if (!b) return null;
  const part = (label, side, pct, color) => ({
    label, pct, color, detail: `${formatDuration(m.seins[side])} · ${plural(m.teteesParSein[side], 'tétée')}`,
  });
  return h('section', { class: 'card card-chart' }, balanceBar({
    title: 'Tétées : gauche / droite', testid, verdict: b.verdict,
    parts: [part('Gauche', 'G', b.pctG, 'repas'), part('Droit', 'D', b.pctD, 'repas-2')],
  }));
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
      statTile({ label: 'Intervalle', value: dur(m.intervalMoyenMs), detail: 'entre deux repas, de début à début', theme: 'repas', testid: 'stat-intervalle' }),
      statTile({ label: 'Tétée', value: dur(m.teteeMoyenneMs), detail: m.tetees ? `en moyenne (${plural(m.tetees, 'tétée')})` : 'aucune tétée', theme: 'repas', testid: 'stat-tetee' }),
      statTile({ label: 'Biberon', value: avgMl ? `${dec(avgMl)} ml` : '–', detail: 'par jour en moyenne', theme: 'repas', testid: 'stat-ml' })),
    mealCurveCard(m, 'chart-repas'),
    balanceCard(m, 'chart-seins'),
    hasBiberon
      ? h('section', { class: 'card card-chart' }, barChart({
        rows: m.rows, series: [{ key: 'biberonMl', label: 'Biberon', color: 'repas' }],
        format: (v) => `${dec(v)} ml`, average: avgMl, title: 'Biberon : ml par jour', testid: 'chart-ml',
      }))
      : null,
  ];
}

function sleepPage(ctx, events, now) {
  const { night_start: ns, night_end: ne } = ctx.household;
  const st = sleepStats(events, now, ns, ne);
  const avg = dailyAverage(st.rows, 'totalMs', st.firstMs);
  const avgDuree = dailyAverage(st.rows, 'dureeMs', st.firstMs);
  const reveilsJour = dailyAverage(st.rows, 'reveils', st.firstMs);
  const sleeping = ongoing(events, 'sommeil');
  const nightRows = st.nights.map((n) => ({ day: n.day, reveils: n.reveils ?? 0 }));
  return [
    sleeping ? sleepingCard(ctx, sleeping, events, now) : null,
    sevenDays(),
    h('div', { class: 'stat-grid' },
      statTile({ label: 'Dormi', value: dur(avg), detail: 'par jour en moyenne, réveils déduits', theme: 'sommeil', testid: 'stat-sommeil-jour' }),
      statTile({
        label: 'Durée totale', value: dur(avgDuree),
        detail: reveilsJour ? `par jour, dont ${countOf('réveil')(reveilsJour)} noté${reveilsJour >= 2 ? 's' : ''}` : 'par jour, réveils compris',
        theme: 'sommeil', testid: 'stat-sommeil-duree',
      }),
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
      format: dur, average: avg, title: 'Temps dormi par jour', testid: 'chart-sommeil',
    })),
    h('section', { class: 'card card-chart' }, barChart({
      rows: st.rows, series: [{ key: 'dureeMs', label: 'Durée totale', color: 'nuit' }],
      format: dur, average: avgDuree, title: 'Durée totale par jour (réveils compris)', testid: 'chart-sommeil-duree',
    })),
    h('section', { class: 'card card-chart' }, barChart({
      rows: nightRows, series: [{ key: 'reveils', label: 'Réveils', color: 'nuit' }],
      format: countOf('réveil'), average: st.reveilsMoyen, title: 'Réveils nocturnes, par nuit (jour du réveil)', testid: 'chart-reveils',
    })),
  ];
}

/**
 * Elle dort : sieste ou nuit, réveils de ce sommeil, « Réveillée » / « Rendormie » (le sommeil
 * continue) et « … se réveille » (Terminer). Tous les membres, garde comprise.
 */
function sleepingCard(ctx, sleeping, events, now) {
  const name = babyName(ctx);
  const since = toMs(sleeping.started_at);
  const st = sleepState(sleeping, events, now);
  const by = authorName(ctx, sleeping);
  const wakings = sleepWakings(events, sleeping, now);
  return h('section', { class: 'card card-form', 'data-testid': 'sleep-now', 'data-state': st.open ? 'reveillee' : 'dort' },
    h('span', { class: 'card-label card-label-sommeil' }, icon(st.open ? 'soleil' : 'lune', 18), st.open ? 'Réveillée depuis' : 'Dort depuis'),
    h('span', { class: 'card-num' }, formatDuration(st.open ? now - st.openSinceMs : st.totalMs)),
    h('span', { class: 'card-detail' }, [
      `endormie à ${formatClock(since)}`,
      by ? `par ${by}` : null,
      st.wakings ? `dormi ${formatDuration(st.sleptMs)} sur ${formatDuration(st.totalMs)}` : null,
    ].filter(Boolean).join(' · ')),
    wakings.length
      ? h('ul', { class: 'wake-list', 'data-testid': 'sleep-now-reveils' }, ...wakings.map((w) => h('li', {},
        `Réveil à ${formatClock(w.start)}${w.end ? ` · rendormie à ${formatClock(w.end)}` : ' · pas encore rendormie'}`,
        w.event.data?.commentaire ? h('span', { class: 'wake-note' }, w.event.data.commentaire) : null)))
      : null,
    segmented('Type de sommeil', [['sieste', 'Sieste'], ['nuit', 'Nuit']], sleeping.data?.kind === 'nuit' ? 'nuit' : 'sieste',
      (kind) => setSleepKind(sleeping.id, kind), 'sleep-kind'),
    h('div', { class: 'btn-pair' },
      h('button', {
        type: 'button', class: 'btn btn-neutral', 'data-testid': 'sleep-now-waking',
        onclick: () => (st.open ? resumeSleep(ctx, st.open) : startWaking(ctx, sleeping)),
      }, st.open ? 'Rendormie' : 'Réveillée'),
      h('button', {
        type: 'button', class: 'btn btn-sommeil', 'data-testid': 'sleep-wake',
        onclick: () => endSleep(ctx, sleeping),
      }, icon('soleil', 22), `${name} se réveille`)));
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
          label: 'Sommeil', value: dur(dailyAverage(sl.rows, 'totalMs', sl.firstMs)),
          detail: `dormi par jour, sur ${dur(dailyAverage(sl.rows, 'dureeMs', sl.firstMs))}`, theme: 'sommeil',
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
      balanceCard(m, 'week-chart-seins'),
      mealCurveCard(m, 'week-chart-repas'),
      h('section', { class: 'card card-chart' }, barChart({
        rows: sl.rows,
        series: [{ key: 'nuitMs', label: 'Nuit', color: 'nuit' }, { key: 'siesteMs', label: 'Siestes', color: 'sieste' }],
        format: dur, average: dailyAverage(sl.rows, 'totalMs', sl.firstMs), title: 'Temps dormi par jour', testid: 'week-chart-sommeil',
      })),
      h('h3', { class: 'stats-h' }, 'Qui a fait quoi'),
      whoTable(ctx, who),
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
