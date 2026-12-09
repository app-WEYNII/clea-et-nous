// Clea & Nous — écran d'accueil.
// Lisible d'un coup d'œil : le temps depuis le dernier repas en très gros, puis
// la dernière couche, le dernier tire-lait et les 24 dernières heures.
// Actions en bas, à portée de pouce.

import { h } from './dom.js';
import * as store from '../store.js';
import * as sync from '../sync.js';
import {
  lastEvent, summary24h, elapsedParts, relativeLabel, feedingLevel, formatWhen,
  describeCouche, describeSein, toMs,
} from '../calc.js';
import { openCouche, openBiberon, openPlus } from './entries.js';

let ctx = null;
let root = null;
let stopChange = null;
let tick = null;
let signOutHandler = null;

/**
 * @param {HTMLElement} el
 * @param {object} context contexte du foyer (voir app.js)
 * @param {{ onSignOut: () => void }} opts
 */
export function renderHome(el, context, { onSignOut }) {
  unmountHome();
  root = el;
  ctx = context;
  signOutHandler = onSignOut;
  root.replaceChildren(
    h('div', { class: 'home', 'data-testid': 'home' }),
    actionBar());
  stopChange = sync.onChange(refresh);
  tick = setInterval(refresh, 30_000);             // le temps écoulé avance tout seul
  document.addEventListener('visibilitychange', refresh);
  refresh();
}

/** Le contexte a changé (seuil d'alerte, prénom…) : nouveau rendu. */
export function updateHomeContext(context) {
  ctx = context;
  refresh();
}

export function unmountHome() {
  stopChange?.();
  stopChange = null;
  clearInterval(tick);
  document.removeEventListener('visibilitychange', refresh);
  root = null;
}

async function refresh() {
  if (!root || document.visibilityState === 'hidden') return;
  const events = await store.listEvents(ctx.householdId);
  const home = root?.querySelector('.home');
  if (!home) return;
  const now = Date.now();
  home.replaceChildren(hero(events, now), log(events, now), day(events, now));
}

// ---------- repas (héros) ----------

function hero(events, now) {
  const name = ctx.babies[0]?.first_name || 'Bébé';
  const meal = lastEvent(events, ['tetee', 'biberon']);
  if (!meal) {
    return h('section', { class: 'hero', 'data-testid': 'hero', 'data-level': 'calm' },
      h('p', { class: 'hero-lead' }, `Aucun repas noté pour ${name}.`),
      h('p', { class: 'hero-detail' }, 'Touche Biberon pour noter le premier.'));
  }
  const elapsed = now - toMs(meal.started_at);
  const parts = elapsedParts(elapsed);
  const level = feedingLevel(elapsed, ctx.household.feeding_alert_hours);
  const what = meal.type === 'biberon'
    ? `biberon de ${meal.data?.ml} ml`
    : 'tétée';

  return h('section', {
    class: 'hero', 'data-testid': 'hero', 'data-level': level,
    'aria-label': `${name} a mangé ${relativeLabel(elapsed)}`,
  },
  h('p', { class: 'hero-lead' }, parts.length ? `${name} a mangé il y a` : `${name} vient de manger`),
  parts.length
    ? h('p', { class: 'hero-time', 'aria-hidden': 'true' }, ...parts.map((p) => [
      h('span', { class: 'hero-n' }, p.n),
      p.u ? h('span', { class: 'hero-u' }, p.u) : null,
    ]))
    : null,
  h('p', { class: 'hero-detail' }, `${what}, ${formatWhen(toMs(meal.started_at), now)}`));
}

// ---------- dernières saisies ----------

function log(events, now) {
  const rows = [];
  const couche = lastEvent(events, 'couche');
  rows.push(row('Couche', couche, now, couche && describeCouche(couche.data), 'last-couche'));

  const tirage = lastEvent(events, 'tirage');
  if (tirage) {
    rows.push(row('Tire-lait', tirage, now,
      `${tirage.data?.ml} ml, ${describeSein(tirage.data?.sein)}`, 'last-tirage'));
  }
  return h('dl', { class: 'log' }, ...rows);
}

function row(label, event, now, detail, testid) {
  const t = event ? toMs(event.started_at) : null;
  return h('div', { class: 'log-row', 'data-testid': testid },
    h('dt', { class: 'log-label' }, label),
    h('dd', { class: 'log-when' }, event ? relativeLabel(now - t) : 'pas encore'),
    event ? h('dd', { class: 'log-detail' }, `${detail}, ${formatWhen(t, now)}`) : null);
}

// ---------- 24 dernières heures ----------

function day(events, now) {
  const s = summary24h(events, now);
  const stat = (n, label, testid, extra) => h('div', { class: 'stat', 'data-testid': testid },
    h('span', { class: 'stat-n' }, String(n)),
    h('span', { class: 'stat-l' }, label),
    extra ? h('span', { class: 'stat-x' }, extra) : null);

  return h('section', { class: 'day', 'aria-labelledby': 'day-title' },
    h('h2', { class: 'day-title', id: 'day-title' }, 'Ces dernières 24 h'),
    h('div', { class: 'stats' },
      stat(s.repas, 'repas', 'stat-repas',
        s.biberonMl ? `dont ${s.biberonMl} ml au biberon` : null),
      stat(s.pipis, s.pipis >= 2 ? 'pipis' : 'pipi', 'stat-pipis'),
      stat(s.cacas, s.cacas >= 2 ? 'cacas' : 'caca', 'stat-cacas')));
}

// ---------- barre d'actions ----------

const ICONS = {
  couche: '<path d="M3 7h18v3a9 9 0 0 1-18 0Z"/><path d="M7 7v2.5M17 7v2.5"/>',
  biberon: '<path d="M9 3h6M10 3v3l-2 2.5V20a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1V8.5L14 6V3"/><path d="M8 12h3M8 15.5h3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
};

function icon(name) {
  const span = h('span', { class: 'action-icon', 'aria-hidden': 'true' });
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  return span;
}

function actionBar() {
  const btn = (name, label, onclick, extraClass = '') => h('button', {
    type: 'button', class: `action ${extraClass}`, 'data-testid': `action-${name}`, onclick,
  }, icon(name), h('span', { class: 'action-label' }, label));

  return h('nav', { class: 'actionbar', 'aria-label': 'Noter' },
    btn('couche', 'Couche', () => openCouche(ctx)),
    btn('biberon', 'Biberon', () => openBiberon(ctx)),
    btn('plus', 'Plus', () => openPlus(ctx, { onSignOut: signOutHandler }), 'action-plus'));
}
