// Clea & Nous — écran d'accueil.
// Lisible d'un coup d'œil : la tétée en cours (chrono) ou le temps depuis le dernier
// repas en très gros, le prochain sein, le sommeil, la dernière couche, les 24 h.
// Actions en bas, à portée de pouce.

import { h, DISCLAIMER } from './dom.js';
import * as store from '../store.js';
import * as sync from '../sync.js';
import {
  lastEvent, summary24h, elapsedParts, relativeLabel, feedingLevel, formatWhen, formatElapsed,
  describeCouche, describeSein, toMs, ongoing, nextBreast, lastSein, teteeState, formatChrono,
  formatDuration, awakeMs, nightBounds, nightWakings, plural,
} from '../calc.js';
import { openCouche, openBiberon, openPlus } from './entries.js';
import { openTetee, teteeAction, SEIN } from './tetee.js';
import { toggleSommeil, setSleepKind, babyName } from './sommeil.js';
import { keepAwake } from './wakelock.js';
import { openHistorique, canEdit } from './historique.js';

const isParent = () => ctx?.role === 'parent';

let ctx = null;
let root = null;
let stopChange = null;
let tick = null;
let chronoTick = null;
let running = null;      // tétée en cours affichée par le chrono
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
  chronoTick = setInterval(updateChrono, 1000);    // le chrono, chaque seconde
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
  clearInterval(chronoTick);
  document.removeEventListener('visibilitychange', refresh);
  keepAwake(false);
  running = null;
  root = null;
}

async function refresh() {
  if (!root || document.visibilityState === 'hidden') return;
  const events = await store.listEvents(ctx.householdId);
  const home = root?.querySelector('.home');
  if (!home) return;
  const now = Date.now();

  running = ongoing(events, 'tetee');
  keepAwake(Boolean(running) && canEdit(ctx, running)); // l'écran de celle qui allaite
  const sleeping = ongoing(events, 'sommeil');

  home.replaceChildren(
    running ? chrono(running) : hero(events, now),
    log(events, now, sleeping),
    day(events, now));
  updateBar(Boolean(running), Boolean(sleeping));
  updateChrono();
}

const memberName = (userId) => ctx.members?.find((m) => m.user_id === userId)?.display_name;

// ---------- tétée en cours ----------

function chrono(t) {
  const btn = (action, label, extra = '') => h('button', {
    type: 'button', class: `btn chrono-btn ${extra}`, 'data-testid': `chrono-${action}`,
    onclick: () => teteeAction(t.id, action),
  }, label);
  const st = teteeState(t, Date.now());
  const by = memberName(t.created_by);

  return h('section', { class: 'chrono', 'data-testid': 'chrono', 'data-id': t.id, 'aria-live': 'off' },
    h('p', { class: 'chrono-lead', 'data-chrono': 'lead' }),
    h('p', { class: 'chrono-time', 'data-chrono': 'total' }),
    h('div', { class: 'chrono-split' },
      h('p', { class: 'chrono-side', 'data-chrono': 'G' }),
      h('p', { class: 'chrono-side', 'data-chrono': 'D' })),
    h('p', { class: 'chrono-meta' },
      `Commencée ${formatWhen(st.startedMs, Date.now())}${by ? `, par ${by}` : ''}`),
    // Mode garde : le chrono se regarde, il ne se pilote pas (saisie d'un parent).
    canEdit(ctx, t)
      ? h('div', { class: 'chrono-actions' },
        btn('switch', 'Changer de sein', 'chrono-switch'),
        st.paused ? btn('resume', 'Reprendre') : btn('pause', 'Pause'),
        btn('stop', 'Stop', 'btn-primary'))
      : null);
}

/** Met à jour les chiffres du chrono sans reconstruire l'écran. */
function updateChrono() {
  const el = root?.querySelector('[data-testid=chrono]');
  if (!el || !running) return;
  const st = teteeState(running, Date.now());
  el.dataset.state = st.paused ? 'paused' : 'running';
  el.querySelector('[data-chrono=lead]').textContent = st.paused
    ? 'Tétée en pause'
    : `Tétée en cours, sein ${SEIN[st.activeSein]}`;
  el.querySelector('[data-chrono=total]').textContent = formatChrono(st.totalMs);
  for (const s of ['G', 'D']) {
    const side = el.querySelector(`[data-chrono=${s}]`);
    side.textContent = `${s === 'G' ? 'Gauche' : 'Droit'} ${formatChrono(st[s])}`;
    side.dataset.active = String(st.activeSein === s);
  }
}

// ---------- repas (héros) ----------

function hero(events, now) {
  const name = babyName(ctx);
  const meal = lastEvent(events, ['tetee', 'biberon']);
  if (!meal) {
    return h('section', { class: 'hero', 'data-testid': 'hero', 'data-level': 'calm' },
      h('p', { class: 'hero-lead' }, `Aucun repas noté pour ${name}.`),
      h('p', { class: 'hero-detail' }, isParent()
        ? 'Touche Tétée ou Biberon pour noter le premier.'
        : 'Touche Biberon pour noter le premier.'));
  }
  const elapsed = now - toMs(meal.started_at);
  const parts = elapsedParts(elapsed);
  const level = feedingLevel(elapsed, ctx.household.feeding_alert_hours);
  let what;
  if (meal.type === 'biberon') {
    what = `biberon de ${meal.data?.ml} ml`;
  } else {
    const st = teteeState(meal, now);
    const sein = lastSein(meal);
    what = `tétée de ${formatDuration(st.totalMs)}${sein ? `, fini sein ${SEIN[sein]}` : ''}`;
  }
  // Mode garde : « Prochain sein » masqué, remplacé par « Dernier repas ».
  const next = isParent() ? nextBreast(events) : null;
  let lead;
  if (isParent()) lead = parts.length ? `${name} a mangé il y a` : `${name} vient de manger`;
  else lead = parts.length ? 'Dernier repas il y a' : "Dernier repas à l'instant";

  return h('section', {
    class: 'hero', 'data-testid': 'hero', 'data-level': level,
    'aria-label': `${name} a mangé ${relativeLabel(elapsed)}`,
  },
  h('p', { class: 'hero-lead' }, lead),
  parts.length
    ? h('p', { class: 'hero-time', 'aria-hidden': 'true' }, ...parts.map((p) => [
      h('span', { class: 'hero-n' }, p.n),
      p.u ? h('span', { class: 'hero-u' }, p.u) : null,
    ]))
    : null,
  h('p', { class: 'hero-detail' }, `${what}, ${formatWhen(toMs(meal.started_at), now)}`),
  next
    ? h('p', { class: 'hero-next', 'data-testid': 'next-breast' },
      h('span', { class: 'hero-next-l' }, 'Prochain sein'),
      h('span', { class: 'hero-next-v' }, SEIN[next].toUpperCase()))
    : null);
}

// ---------- dernières saisies ----------

function log(events, now, sleeping) {
  const rows = [sleepRow(events, now, sleeping)];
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

function sleepRow(events, now, sleeping) {
  const name = babyName(ctx);
  const last = sleeping || lastEvent(events, 'sommeil');
  if (!last) {
    return h('div', { class: 'log-row', 'data-testid': 'sleep', 'data-state': 'none' },
      h('dt', { class: 'log-label' }, 'Sommeil'),
      h('dd', { class: 'log-when' }, 'pas encore'));
  }

  const { night_start: ns, night_end: ne } = ctx.household;
  const night = nightBounds(now, ns, ne);
  const wakings = night ? nightWakings(events, night.start, night.end) : 0;
  const nightLabel = night?.current ? 'cette nuit' : 'la nuit dernière';
  const kind = last.data?.kind === 'nuit' ? 'nuit' : 'sieste';

  let label;
  let when;
  let detail;
  if (sleeping) {
    label = `${name} dort`;
    when = `depuis ${formatElapsed(now - toMs(sleeping.started_at))}`;
    detail = `${kind === 'nuit' ? 'Nuit' : 'Sieste'}, endormie ${formatWhen(toMs(sleeping.started_at), now)}`;
  } else {
    label = `${name} est éveillée`;
    when = `depuis ${formatElapsed(awakeMs(events, now))}`;
    detail = `Réveillée ${formatWhen(toMs(last.ended_at), now)}`;
  }
  if (wakings) detail += `, ${plural(wakings, 'réveil')} ${nightLabel}`;

  const otherKind = kind === 'nuit' ? 'sieste' : 'nuit';
  return h('div', { class: 'log-row log-row-wide', 'data-testid': 'sleep', 'data-state': sleeping ? 'dort' : 'eveillee', 'data-kind': kind },
    h('dt', { class: 'log-label' }, `${label} ${when}`),
    h('dd', { class: 'log-detail' }, detail),
    sleeping
      ? h('dd', { class: 'log-extra' }, h('button', {
        type: 'button', class: 'btn btn-quiet', 'data-testid': 'sleep-kind',
        onclick: () => setSleepKind(sleeping.id, otherKind),
      }, otherKind === 'nuit' ? "C'est sa nuit" : "C'est une sieste"))
      : null);
}

// ---------- 24 dernières heures ----------

function day(events, now) {
  const s = summary24h(events, now);
  const stat = (n, label, testid, extra) => h('div', { class: 'stat', 'data-testid': testid },
    h('span', { class: 'stat-n' }, String(n)),
    h('span', { class: 'stat-l' }, label),
    extra ? h('span', { class: 'stat-x' }, extra) : null);
  const repasExtra = [
    s.tetees ? plural(s.tetees, 'tétée') : null,
    s.biberonMl ? `${s.biberonMl} ml au biberon` : null,
  ].filter(Boolean).join(', ');

  return h('section', { class: 'day', 'aria-labelledby': 'day-title' },
    h('h2', { class: 'day-title', id: 'day-title' }, 'Ces dernières 24 h'),
    h('div', { class: 'stats' },
      stat(s.repas, 'repas', 'stat-repas', repasExtra || null),
      stat(formatDuration(s.sommeilMs), 'de sommeil', 'stat-sommeil'),
      stat(s.pipis, s.pipis >= 2 ? 'pipis' : 'pipi', 'stat-pipis'),
      stat(s.cacas, s.cacas >= 2 ? 'cacas' : 'caca', 'stat-cacas')),
    h('button', {
      type: 'button', class: 'btn btn-wide day-more', 'data-testid': 'voir-historique',
      onclick: () => openHistorique(ctx),
    }, 'Voir toute la journée'),
    h('p', { class: 'disclaimer', 'data-testid': 'disclaimer' }, DISCLAIMER));
}

// ---------- barre d'actions ----------

const ICONS = {
  tetee: '<path d="M12 3.5c3.2 4.2 6 7.6 6 11a6 6 0 0 1-12 0c0-3.4 2.8-6.8 6-11Z"/>',
  couche: '<path d="M3 7h18v3a9 9 0 0 1-18 0Z"/><path d="M7 7v2.5M17 7v2.5"/>',
  dodo: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z"/>',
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

  const plus = btn('plus', 'Plus', () => openPlus(ctx, { onSignOut: signOutHandler }), 'action-plus');
  // Mode garde : Biberon / Couche / Dodo / + (ni tétée ni tire-lait).
  const buttons = isParent()
    ? [btn('tetee', 'Tétée', () => openTetee(ctx)), btn('couche', 'Couche', () => openCouche(ctx)),
      btn('dodo', 'Dodo', () => toggleSommeil(ctx)), btn('biberon', 'Biberon', () => openBiberon(ctx)), plus]
    : [btn('biberon', 'Biberon', () => openBiberon(ctx)), btn('couche', 'Couche', () => openCouche(ctx)),
      btn('dodo', 'Dodo', () => toggleSommeil(ctx)), plus];
  return h('nav', { class: 'actionbar', 'aria-label': 'Noter', 'data-count': String(buttons.length) }, ...buttons);
}

/** Libellés qui dépendent de l'état : Dodo / Réveil, tétée en cours. */
function updateBar(teteeRunning, sleeping) {
  const dodo = root?.querySelector('[data-testid=action-dodo]');
  if (dodo) {
    dodo.dataset.state = sleeping ? 'dort' : 'eveillee';
    dodo.querySelector('.action-label').textContent = sleeping ? 'Réveil' : 'Dodo';
    dodo.setAttribute('aria-label', sleeping ? `${babyName(ctx)} se réveille` : `${babyName(ctx)} s'endort`);
  }
  const tetee = root?.querySelector('[data-testid=action-tetee]');
  if (tetee) tetee.dataset.state = teteeRunning ? 'en-cours' : '';
}

/**
 * Raccourcis Android du manifest (./?action=biberon…) : ouvre directement la saisie.
 * Dodo bascule tout de suite (le toast permet d'annuler). Tétée : parents uniquement.
 */
export function runShortcut(action) {
  const actions = {
    biberon: () => openBiberon(ctx),
    couche: () => openCouche(ctx),
    dodo: () => toggleSommeil(ctx),
    tetee: () => (isParent() ? openTetee(ctx) : null),
  };
  actions[action]?.();
}
