// Clea & Nous — écran d'accueil (design/maquettes/Accueil-*.dc.html).
// Lisible d'un coup d'œil : chaque carte = une icône, un libellé, un gros chiffre, une ligne.
// Navigation (Journée, Réglages) en haut à droite ; actions dans la barre flottante en bas.

import { h, canEdit, authorName } from './dom.js';
import { icon } from './icons.js';
import * as store from '../store.js';
import * as sync from '../sync.js';
import {
  lastEvent, lastMeal, periodSummary, elapsedParts, formatElapsed, feedingLevel, describeCouche, describeEvent,
  toMs, ongoing, nextBreast, lastSein, teteeState, formatChrono, formatDuration, formatClock, formatWhen,
  awakeMs, nightBounds, nightWakings, parisDay, dayBounds, plural, isEntry, sleepState, HOUR,
  dueReminders, isFever, healthCard, healthCardText, babyAge, ringData,
} from '../calc.js';
import { ringButton, ringKey, ringIsRead } from './anneau.js';
import { openSante, giveMedication, skipReminder } from './sante.js';
import { openCouche, openBiberon, openPlus } from './entries.js';
import { openTetee, openTeteeScreen, openManualTetee, SEIN, SEIN_NOM } from './tetee.js';
import { toggleSommeil, endSleep, startWaking, resumeSleep, babyName, KIND_LABEL } from './sommeil.js';
import * as wakePrompt from './wake-prompt.js';
import { openStatDetail, openStats } from './stats.js';
import { keepAwake } from './wakelock.js';
import { openHistorique } from './historique.js';
import { openCalendrier } from './calendrier.js';
import { openReglages } from './reglages.js';
import { mountSyncStatus } from './sync-status.js';
import { fillAvatar } from '../photo.js';
import { openPhotoViewer } from './photo-viewer.js';

const isParent = () => ctx?.role === 'parent';

let ctx = null;
let root = null;
let stopChange = null;
let tick = null;
let chronoTick = null;
let running = null;      // tétée en cours affichée dans la carte Repas
let sleepingNow = null;  // { sleep, events } : sommeil en cours affiché dans le bandeau
let signOutHandler = null;
let head = null;         // éléments de l'en-tête mis à jour au rendu
let bannersObserver = null; // hauteur des bandeaux → --banners-h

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
  head = header();
  root.replaceChildren(
    h('div', { class: 'home', 'data-testid': 'home' }, head.el, h('div', { class: 'home-cards' })),
    h('div', { class: 'banners', 'data-testid': 'banners' },
      h('div', { class: 'reminder-banner-slot', style: 'display:contents' }),
      h('div', { class: 'sleep-banner-slot', style: 'display:contents' })),
    actionBar());
  // Place réservée sous les cartes et position des toasts : hauteur réelle des bandeaux.
  const banners = root.querySelector('.banners');
  bannersObserver = new ResizeObserver(() => {
    const hgt = banners.offsetHeight;
    document.documentElement.style.setProperty('--banners-h', `${hgt ? hgt + 8 : 0}px`);
  });
  bannersObserver.observe(banners);
  mountSyncStatus(head.status);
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
  bannersObserver?.disconnect();
  bannersObserver = null;
  document.documentElement.style.setProperty('--banners-h', '0px');
  keepAwake(false);
  running = null;
  sleepingNow = null;
  delete document.body.dataset.sleep;
  delete document.body.dataset.sleepPrompt;
  root = null;
}

async function refresh() {
  if (!root || document.visibilityState === 'hidden') return;
  const events = (await store.listEvents(ctx.householdId)).filter((e) => !e.deleted_at);
  const cards = root?.querySelector('.home-cards');
  if (!cards) return;
  const now = Date.now();

  running = ongoing(events, 'tetee');
  keepAwake(Boolean(running) && canEdit(ctx, running)); // l'écran de celle qui allaite
  const sleeping = ongoing(events, 'sommeil');

  updateHeader(now);
  const fresh = [
    running ? runningCard(running) : mealCard(events, now),
    h('div', { class: 'card-pair' }, sleepCard(events, now, sleeping), coucheCard(events, now)),
    santeCard(events, now),
    todayCard(events, now),
  ];
  // Un doigt lit l'anneau : sa carte reste en place (la retirer, même un instant, couperait le
  // geste) et les autres se mettent à jour autour. Elle suit à la fin de la lecture (onEnd).
  if (ringIsRead(cards)) {
    [...cards.children].forEach((card, i) => { if (!ringIsRead(card)) card.replaceWith(fresh[i]); });
  } else cards.replaceChildren(...fresh);
  updateBar(Boolean(running), Boolean(sleeping));
  sleepingNow = sleeping ? { sleep: sleeping, events } : null;
  root.querySelector('.sleep-banner-slot').replaceChildren(...(sleeping ? [sleepBanner(sleeping)] : []));
  root.querySelector('.reminder-banner-slot').replaceChildren(
    ...dueReminders(ctx.reminders || [], events, now, ctx.babies[0]?.id).map((st) => reminderBanner(st)));
  if (sleeping) document.body.dataset.sleep = 'on'; else delete document.body.dataset.sleep;
  if (!sleeping) {
    delete document.body.dataset.sleepPrompt;
    wakePrompt.pending(ctx, events, now); // sommeil terminé : la question en attente s'efface
  }
  updateChrono();
}

/** « 2 h 10 », « 45 min » ; « 0 min » la première minute (tient dans une carte). */
const shortElapsed = (ms) => (elapsedParts(ms).length ? formatElapsed(ms) : '0 min');

const cardLabel = (theme, iconName, text) => h('span', { class: `card-label card-label-${theme}` }, icon(iconName, 16, 2.2), text);

// ---------- en-tête ----------

function header() {
  const name = h('h1', { class: 'home-name' });
  const age = h('span', { class: 'home-age' });
  const status = h('span', { id: 'sync-status', class: 'sync-pill', role: 'status', 'aria-live': 'polite' },
    h('span', { class: 'sync-dot', 'aria-hidden': 'true' }), h('span', { class: 'sync-label' }));
  // Pastille : photo de Cléa (un tap l'ouvre en grand) ou son initiale.
  const initial = h('button', {
    type: 'button', class: 'avatar avatar-btn', 'data-testid': 'avatar',
    onclick: () => {
      const img = initial.querySelector('img');
      if (img) openPhotoViewer([{ url: img.src, alt: `Photo de ${babyName(ctx)}` }]);
    },
  });
  // Mode garde : pas de réglages du foyer, seulement l'affichage de cet appareil.
  const settingsLabel = () => (isParent() ? 'Réglages' : 'Affichage');
  const settings = h('button', {
    type: 'button', class: 'round-btn head-btn', 'data-testid': 'open-reglages', 'aria-label': settingsLabel(),
    onclick: () => openReglages(ctx, { onSignOut: signOutHandler }),
  }, icon('reglages', 21));
  // Grille : pastille (2 lignes) | prénom | boutons ronds ; dessous, l'âge et la pastille de
  // synchro se partagent toute la largeur (« 11 mois et 30 jours » tient en entier).
  const el = h('header', { class: 'home-head' },
    initial,
    name,
    h('div', { class: 'head-btns' },
      h('button', {
        type: 'button', class: 'round-btn head-btn', 'data-testid': 'open-historique', 'aria-label': 'Journée',
        onclick: () => openHistorique(ctx),
      }, icon('horloge', 21)),
      h('button', {
        type: 'button', class: 'round-btn head-btn', 'data-testid': 'open-stats', 'aria-label': 'Stats',
        onclick: () => openStats(ctx),
      }, icon('stats', 21)),
      h('button', {
        type: 'button', class: 'round-btn head-btn', 'data-testid': 'open-calendrier', 'aria-label': 'Calendrier',
        onclick: () => openCalendrier(ctx),
      }, icon('agenda', 21)),
      settings),
    h('div', { class: 'home-sub' }, age, status));
  return { el, name, age, status, initial, settings, settingsLabel };
}

function updateHeader(now) {
  const name = babyName(ctx);
  head.name.textContent = name;
  fillAvatar(head.initial, ctx.babies[0], name.charAt(0).toUpperCase());
  const hasPhoto = Boolean(ctx.babies[0]?.photo_path);
  head.initial.setAttribute('aria-label', hasPhoto ? `Voir la photo de ${name}` : name);
  head.initial.setAttribute('aria-disabled', String(!hasPhoto));
  const birthAt = ctx.babies[0]?.birth_at;
  head.age.textContent = babyAge(birthAt ? toMs(birthAt) : null, now) || '';
  head.settings.setAttribute('aria-label', head.settingsLabel());
}

/** Une carte de l'accueil ouvre sa page de détail (7 jours). */
const detailLink = (kind) => ({ type: 'button', onclick: () => openStatDetail(ctx, kind) });

// ---------- carte Repas ----------

/** Le temps écoulé, la barre et l'alerte partent de la FIN du dernier repas (calc.js › lastMeal). */
function mealCard(events, now) {
  const last = lastMeal(events);
  if (!last) {
    return h('button', { ...detailLink('repas'), class: 'card card-meal card-tap', 'data-testid': 'hero', 'data-level': 'calm' },
      cardLabel('repas', 'goutte', 'Dernier repas'),
      h('span', { class: 'meal-empty' }, 'Aucun repas noté'),
      h('span', { class: 'card-detail' }, isParent()
        ? 'Touche Tétée ou Biberon pour noter le premier.'
        : 'Touche Biberon pour noter le premier.'));
  }

  const meal = last.event;
  const elapsed = now - last.endMs;
  const alertH = Number(ctx.household.feeding_alert_hours);
  const level = feedingLevel(elapsed, alertH);
  const by = authorName(ctx, meal);
  const what = meal.type === 'biberon'
    ? `Biberon ${meal.data?.ml} ml`
    : `Tétée ${formatDuration(teteeState(meal, now).totalMs)}`;
  // Mode garde : pas de sein conseillé, le dernier repas tous types confondus.
  const next = isParent() ? nextBreast(events) : null;
  const pct = alertH > 0 ? Math.min(100, (elapsed / (alertH * HOUR)) * 100) : 0;

  return h('button', {
    ...detailLink('repas'), class: 'card card-meal card-tap', 'data-testid': 'hero', 'data-level': level,
  },
  h('div', { class: 'meal-top' },
    h('div', { class: 'meal-main' },
      cardLabel('repas', 'goutte', 'Dernier repas'),
      h('span', { class: 'meal-ago' }, 'il y a'),
      h('span', { class: 'meal-time' }, shortElapsed(elapsed))),
    next
      ? h('div', { class: 'next-badge', 'data-testid': 'next-breast', 'aria-label': `Prochain sein : ${SEIN[next]}` },
        h('span', { class: 'next-badge-k' }, 'PROCHAIN'),
        h('span', { class: 'next-badge-v' }, next),
        h('span', { class: 'next-badge-n' }, SEIN_NOM[next]))
      : null),
  h('div', { class: 'meal-foot' },
    alertH > 0
      ? h('div', { class: 'progress', role: 'presentation' }, h('div', { class: 'progress-fill', style: `width:${pct.toFixed(1)}%` }))
      : null,
    h('div', { class: 'meta-row' },
      h('span', { class: 'meta-main' }, `${what}${by ? ` · par ${by}` : ''}`),
      alertH > 0 ? h('span', { class: 'meta-end' }, `rappel à ${formatDuration(alertH * HOUR)}`) : null)));
}

/** Tétée en cours (lancée ici ou ailleurs) : la carte Repas devient un chrono qui ouvre l'écran. */
function runningCard(t) {
  const by = authorName(ctx, t);
  return h('button', {
    type: 'button', class: 'card card-meal card-tap', 'data-testid': 'chrono', 'data-id': t.id,
    'aria-live': 'off', onclick: () => openTeteeScreen(ctx),
  },
  h('div', { class: 'meal-top' },
    h('div', { class: 'meal-main' },
      cardLabel('repas', 'goutte', 'Tétée en cours'),
      h('span', { class: 'meal-ago' }, `depuis ${formatClock(toMs(t.started_at))}`),
      h('span', { class: 'meal-time', 'data-chrono': 'total' })),
    h('div', { class: 'next-badge next-badge-live' },
      h('span', { class: 'next-badge-k', 'data-chrono': 'state' }),
      h('span', { class: 'next-badge-v', 'data-chrono': 'side' }),
      h('span', { class: 'next-badge-n', 'data-chrono': 'side-name' }))),
  h('p', { class: 'sr-only', 'data-chrono': 'lead' }),
  h('div', { class: 'meta-row' },
    h('span', { class: 'meta-main' }, by ? `lancée par ${by}` : ''),
    h('span', { class: 'meta-end meta-link' }, 'Ouvrir le chrono')));
}

/** Met à jour les chiffres du chrono (tétée et bandeau de sommeil) sans reconstruire l'écran. */
function updateChrono() {
  updateSleepBanner();
  const el = root?.querySelector('[data-testid=chrono]');
  if (!el || !running) return;
  const st = teteeState(running, Date.now());
  const sein = st.activeSein || lastSein(running);
  el.dataset.state = st.paused ? 'paused' : 'running';
  el.querySelector('[data-chrono=total]').textContent = formatChrono(st.totalMs);
  el.querySelector('[data-chrono=state]').textContent = st.paused ? 'EN PAUSE' : 'EN COURS';
  el.querySelector('[data-chrono=side]').textContent = sein || '';
  el.querySelector('[data-chrono=side-name]').textContent = sein ? SEIN_NOM[sein] : '';
  el.querySelector('[data-chrono=lead]').textContent = st.paused
    ? 'Tétée en pause'
    : `Tétée en cours, sein ${SEIN[st.activeSein]}`;
}

// ---------- bandeau de sommeil (permanent tant qu'elle dort) ----------
// Calculé à partir des heures enregistrées (started_at du sommeil, des réveils) : juste après
// fermeture / réouverture de l'app et identique sur tous les téléphones, garde comprise.

function sleepBanner(sleep) {
  const by = authorName(ctx, sleep);
  const kind = sleep.data?.kind === 'nuit' ? 'nuit' : 'sieste';
  const waking = h('button', {
    type: 'button', class: 'sb-btn', 'data-testid': 'sleep-waking',
    onclick: () => {
      const st = sleepState(sleep, sleepingNow?.events || [], Date.now());
      return st.open ? resumeSleep(ctx, st.open) : startWaking(ctx, sleep);
    },
  });
  const stop = h('button', {
    type: 'button', class: 'sb-btn sb-btn-strong', 'data-testid': 'sleep-stop',
    'aria-label': `Terminer : ${babyName(ctx)} se réveille`,
    onclick: () => endSleep(ctx, sleep),
  }, 'Terminer');
  return h('section', {
    class: 'sleep-banner', 'data-testid': 'sleep-banner', 'data-id': sleep.id, 'data-kind': kind,
    'aria-label': 'Sommeil en cours',
  },
  h('button', { type: 'button', class: 'sb-main', onclick: () => openStatDetail(ctx, 'sommeil'), 'aria-live': 'off' },
    h('span', { class: 'sb-icon', 'data-sleep': 'icon' }),
    h('span', { class: 'sb-text' },
      h('span', { class: 'sb-title' },
        h('span', { 'data-sleep': 'label' }), ' ',
        h('span', { class: 'sb-chrono', 'data-sleep': 'chrono' })),
      h('span', { class: 'sb-detail', 'data-sleep': 'detail' }),
      h('span', { class: 'sr-only', 'data-sleep': 'by' }, by ? `lancé par ${by}` : ''))),
  h('div', { class: 'sb-actions' }, waking, stop),
  // Question restée sans réponse, sur CE téléphone seulement (voir wake-prompt.js).
  h('div', { class: 'sb-prompt', 'data-testid': 'sleep-prompt', hidden: true },
    h('span', { class: 'sb-prompt-text', 'data-sleep': 'prompt' }),
    h('button', {
      type: 'button', class: 'sb-btn sb-btn-strong', 'data-testid': 'sleep-prompt-yes',
      onclick: async () => { await wakePrompt.answer(ctx, true); updateSleepBanner(); },
    }, 'Oui'),
    h('button', {
      type: 'button', class: 'sb-btn', 'data-testid': 'sleep-prompt-no',
      onclick: async () => { await wakePrompt.answer(ctx, false); updateSleepBanner(); },
    }, 'Non')));
}

function updateSleepBanner() {
  const el = root?.querySelector('[data-testid=sleep-banner]');
  if (!el || !sleepingNow) return;
  const { sleep, events } = sleepingNow;
  const now = Date.now();
  const st = sleepState(sleep, events, now);
  const kind = sleep.data?.kind === 'nuit' ? 'nuit' : 'sieste';
  const awake = Boolean(st.open);
  el.dataset.state = awake ? 'reveillee' : 'dort';
  const set = (k, v) => { const x = el.querySelector(`[data-sleep=${k}]`); if (x.textContent !== v) x.textContent = v; };
  if (el.dataset.icon !== String(awake)) {
    el.dataset.icon = String(awake);
    el.querySelector('[data-sleep=icon]').replaceChildren(icon(awake ? 'soleil' : 'lune', 22));
  }
  const reveils = st.wakings ? ` · ${plural(st.wakings, 'réveil')}` : '';
  if (awake) {
    set('label', 'Réveillée');
    set('chrono', formatChrono(now - st.openSinceMs));
    set('detail', `${KIND_LABEL[kind]} · dormi ${formatDuration(st.sleptMs)}${reveils}`);
  } else {
    set('label', KIND_LABEL[kind]);
    set('chrono', formatChrono(st.totalMs));
    set('detail', st.wakings
      ? `dormi ${formatDuration(st.sleptMs)}${reveils}`
      : `depuis ${formatClock(toMs(sleep.started_at))}`);
  }
  const ask = wakePrompt.pending(ctx, events, now);
  const promptEl = el.querySelector('[data-testid=sleep-prompt]');
  if (promptEl.hidden !== !ask) promptEl.hidden = !ask;
  if (ask) set('prompt', `Saisie à ${formatClock(ask.atMs)} : réveillée ?`);
  if (ask) document.body.dataset.sleepPrompt = 'on'; else delete document.body.dataset.sleepPrompt;

  const btn = el.querySelector('[data-testid=sleep-waking]');
  const label = awake ? 'Rendormie' : 'Réveillée';
  if (btn.textContent !== label) {
    btn.textContent = label;
    btn.setAttribute('aria-label', awake
      ? `${babyName(ctx)} s'est rendormie`
      : `${babyName(ctx)} se réveille un moment (le sommeil continue)`);
  }
}

// ---------- bandeau de rappel (santé) ----------
// Une fois l'heure passée, tant que rien n'est noté aujourd'hui (jour de Paris) : ni prise,
// ni « Pas aujourd'hui ». Une prise notée sur n'importe quel téléphone le fait disparaître.

function reminderBanner({ reminder, dueMs }) {
  const busy = (btn, run) => async () => { btn.disabled = true; try { await run(); } finally { btn.disabled = false; } };
  const give = h('button', { type: 'button', class: 'rb-btn rb-btn-strong', 'data-testid': 'reminder-give' }, 'Donnée');
  give.addEventListener('click', busy(give, () => giveMedication(ctx, { nom: reminder.label, dose: reminder.dose, reminderId: reminder.id })));
  const skip = h('button', { type: 'button', class: 'rb-btn', 'data-testid': 'reminder-skip' }, "Pas aujourd'hui");
  skip.addEventListener('click', busy(skip, () => skipReminder(ctx, reminder)));
  return h('section', {
    class: 'reminder-banner', 'data-testid': 'reminder-banner', 'data-id': reminder.id, 'aria-label': `Rappel : ${reminder.label}`,
  },
  h('span', { class: 'rb-icon' }, icon('pilule', 22)),
  h('span', { class: 'rb-title' }, `${reminder.label} pas encore donnée aujourd'hui`),
  h('span', { class: 'rb-detail' }, [reminder.dose, `rappel à ${formatClock(dueMs)}`].filter(Boolean).join(' · ')),
  h('div', { class: 'rb-actions' }, give, skip));
}

// ---------- cartes Sommeil et Couche ----------

function sleepCard(events, now, sleeping) {
  const last = sleeping || lastEvent(events, 'sommeil');
  if (!last) {
    return h('button', { ...detailLink('sommeil'), class: 'card card-small card-tap', 'data-testid': 'sleep', 'data-state': 'none' },
      cardLabel('sommeil', 'lune', 'Sommeil'),
      h('span', { class: 'card-num' }, '—'),
      h('span', { class: 'card-detail' }, 'pas encore noté'));
  }

  const { night_start: ns, night_end: ne } = ctx.household;
  const night = nightBounds(now, ns, ne);
  const wakings = night ? nightWakings(events, night.start, night.end) : 0;
  const kind = last.data?.kind === 'nuit' ? 'nuit' : 'sieste';
  // Elle dort : le type en pastille (« Sieste » / « Nuit ») et l'heure d'endormissement.
  let detail;
  if (sleeping) {
    const st = sleepState(sleeping, events, now);
    detail = h('span', { class: 'card-detail card-detail-row' },
      h('span', { class: 'kind-pill', 'data-kind': kind, 'data-testid': 'sleep-kind-pill' }, KIND_LABEL[kind]),
      st.open ? 'réveillée' : st.wakings ? plural(st.wakings, 'réveil') : `depuis ${formatClock(toMs(sleeping.started_at))}`);
  } else {
    detail = h('span', { class: 'card-detail' }, wakings
      ? `${plural(wakings, 'réveil')} ${night.current ? 'cette nuit' : 'la nuit dernière'}`
      : `réveillée ${formatWhen(toMs(last.ended_at), now)}`);
  }

  const content = [
    cardLabel('sommeil', 'lune', sleeping ? 'Dort depuis' : 'Éveillée'),
    h('span', { class: 'card-num' }, shortElapsed(sleeping ? now - toMs(sleeping.started_at) : awakeMs(events, now))),
    detail,
  ];
  // Un tap ouvre la page Sommeil (qui propose aussi sieste / nuit et le réveil quand elle dort).
  return h('button', {
    ...detailLink('sommeil'), class: 'card card-small card-tap',
    'data-testid': 'sleep', 'data-state': sleeping ? 'dort' : 'eveillee', 'data-kind': kind,
  }, ...content);
}

function coucheCard(events, now) {
  const c = lastEvent(events, 'couche');
  return h('button', { ...detailLink('couches'), class: 'card card-small card-tap', 'data-testid': 'last-couche' },
    cardLabel('couche', 'couche', 'Couche'),
    h('span', { class: 'card-num' }, c ? shortElapsed(now - toMs(c.started_at)) : '—'),
    h('span', { class: 'card-detail' }, c ? describeCouche(c.data) : 'pas encore notée'));
}

// ---------- Aujourd'hui / Cette nuit ----------

const THEME_OF = { tetee: 'repas', biberon: 'repas', tirage: 'repas', sommeil: 'sommeil', couche: 'couche' };

/** Libellé court d'une saisie récente : « Couche · pipi + caca », « Tétée · 18 min », « Endormie ». */
function recentText(e, now, events) {
  const d = e.data || {};
  switch (e.type) {
    case 'couche': return `Couche · ${describeCouche(d)}`;
    case 'biberon': return `Biberon · ${d.ml} ml`;
    case 'tirage': return `Tire-lait · ${d.ml} ml`;
    case 'tetee': return e.ended_at ? `Tétée · ${formatDuration(teteeState(e, now).totalMs)}` : 'Tétée · en cours';
    case 'sommeil':
      if (!e.ended_at) return 'Endormie';
      return `${d.kind === 'nuit' ? 'Nuit' : 'Sieste'} · ${formatDuration(sleepState(e, events, now).sleptMs)}`;
    case 'note': return `Note · ${d.texte || ''}`;
    default: {
      const x = describeEvent(e, now, events, ctx.reminders || []);
      return x.detail ? `${x.title} · ${x.detail}` : x.title;
    }
  }
}

/**
 * L'anneau et ses compteurs, sur la même période : le jour depuis minuit, ou, pendant la plage
 * nuit, la nuit du début à la fin. Un tap n'importe où dans la carte ouvre la Journée ; un
 * glissement sur l'anneau lit les heures.
 */
function todayCard(events, now) {
  const { night_start: ns, night_end: ne } = ctx.household;
  const night = nightBounds(now, ns, ne);
  const isNight = Boolean(night?.current);
  const period = isNight ? night : dayBounds(parisDay(now));
  const title = isNight ? 'Cette nuit' : "Aujourd'hui";
  const s = periodSummary(events, period, now);
  const wakings = isNight ? nightWakings(events, night.start, night.end) : 0;

  // Chaque compteur porte la forme et la couleur de sa piste : c'est la légende de l'anneau.
  const count = (kind, testid, n, label) => h('li', { class: 'ring-count', 'data-testid': testid },
    ringKey(kind), h('span', {}, h('span', { class: 'stat-n' }, n), `\u00a0${label}`));

  const recent = [...events]
    .filter((e) => isEntry(e) && toMs(e.started_at) <= now)
    .sort((a, b) => toMs(b.started_at) - toMs(a.started_at))
    .slice(0, 2);

  return h('section', { class: 'card card-today', 'aria-labelledby': 'today-title', onclick: () => openHistorique(ctx) },
    h('div', { class: 'today-main' },
      ...ringButton(ringData(events, period, now), { title, sommeilMs: s.sommeilMs, nowMs: now, events, onEnd: refresh }),
      h('div', { class: 'today-side' },
        h('div', { class: 'today-head' },
          h('h2', { class: 'today-title', id: 'today-title' }, title),
          h('button', { type: 'button', class: 'link-btn', 'data-testid': 'voir-historique' }, 'Tout voir')),
        h('ul', { class: 'ring-counts' },
          count('sommeil', 'stat-sommeil', formatDuration(s.sommeilMs), 'dodo'),
          isNight ? count(null, 'stat-reveils', String(wakings), wakings >= 2 ? 'réveils' : 'réveil') : null,
          count('repas', 'stat-repas', String(s.repas), 'repas'),
          count('pipi', 'stat-pipis', String(s.pipis), s.pipis >= 2 ? 'pipis' : 'pipi'),
          count('caca', 'stat-cacas', String(s.cacas), s.cacas >= 2 ? 'cacas' : 'caca')))),
    h('ul', { class: 'recent' }, ...(recent.length
      ? recent.map((e) => {
        const by = authorName(ctx, e);
        const fever = e.type === 'temperature' && isFever(e.data?.celsius);
        return h('li', { class: 'recent-row', 'data-testid': 'recent', 'data-type': e.type, 'data-fever': fever ? 'true' : null },
          h('span', { class: `dot dot-${fever ? 'alerte' : THEME_OF[e.type] || 'neutre'}`, 'aria-hidden': 'true' }),
          h('span', { class: 'recent-text' }, recentText(e, now, events)),
          h('span', { class: 'recent-meta' }, `${formatClock(toMs(e.started_at))}${by ? ` · ${by}` : ''}`));
      })
      : [h('li', { class: 'recent-row recent-empty' }, 'Rien de noté pour l\'instant.')])));
}

// ---------- carte Santé (bloc D2) ----------

/**
 * Trois cases : dernière température (24 h), médicament du jour (rappel donné / à donner,
 * deux prises en couleur d'alerte), prochain RDV (sans limite de date). Gris neutre ; la
 * couleur d'alerte est réservée à la fièvre et aux deux prises. Un tap ouvre l'écran Santé.
 */
function santeCard(events, now) {
  const t = healthCardText(healthCard(events, ctx.reminders || [], now, ctx.babies[0]?.id), now, (e) => authorName(ctx, e));
  const cell = (testid, iconName, c, attrs = {}) => h('span', {
    class: 'hc-cell', 'data-testid': testid, 'data-alert': c.alert ? 'true' : null, 'data-ok': c.ok ? 'true' : null, ...attrs,
  },
  h('span', { class: 'hc-k' }, icon(iconName, 15), h('span', { class: 'hc-k-text' }, c.k)),
  h('span', { class: 'hc-v' }, c.v),
  h('span', { class: 'hc-s' }, c.s));
  return h('button', {
    type: 'button', class: 'card card-tap health-card', 'data-testid': 'health-card',
    'aria-label': `Santé : ${[t.temp, t.med, t.rdv].map((c) => `${c.k} ${c.v} ${c.s}`).join(', ')}`,
    onclick: () => openSante(ctx),
  },
  cell('hc-temp', 'thermometre', t.temp, { 'data-fever': String(Boolean(t.temp.alert)) }),
  cell('hc-med', 'pilule', t.med),
  cell('hc-rdv', 'calendrier', t.rdv));
}

// ---------- barre d'actions flottante ----------

function actionBar() {
  const btn = (name, iconName, label, theme, onclick) => h('button', {
    type: 'button', class: `action action-${theme}`, 'data-testid': `action-${name}`, onclick,
  }, h('span', { class: 'action-icon' }, icon(iconName, 24)), h('span', { class: 'action-label' }, label));

  const plus = h('button', {
    type: 'button', class: 'action action-plus', 'data-testid': 'action-plus', 'aria-label': 'Autre saisie',
    onclick: () => openPlus(ctx, { openManualTetee: () => openManualTetee(ctx) }),
  }, icon('plus', 22, 2.2));
  const dodo = btn('dodo', 'lune', 'Dodo', 'sommeil', () => toggleSommeil(ctx));
  const couche = btn('couche', 'couche', 'Couche', 'couche', () => openCouche(ctx));
  // Mode garde : Biberon / Couche / Dodo / + (ni tétée ni tire-lait) ; le biberon devient l'action forte.
  const buttons = isParent()
    ? [btn('tetee', 'goutte', 'Tétée', 'repas-strong', () => openTetee(ctx)),
      btn('biberon', 'biberon', 'Biberon', 'repas', () => openBiberon(ctx)), couche, dodo, plus]
    : [btn('biberon', 'biberon', 'Biberon', 'repas-strong', () => openBiberon(ctx)), couche, dodo, plus];
  return h('nav', { class: 'actionbar', 'aria-label': 'Ajouter', 'data-count': String(buttons.length) }, ...buttons);
}

/** États de la barre : Dodo devient Réveil quand elle dort ; Tétée signale une tétée en cours. */
function updateBar(teteeRunning, sleeping) {
  const dodo = root?.querySelector('[data-testid=action-dodo]');
  if (dodo) {
    dodo.dataset.state = sleeping ? 'dort' : 'eveillee';
    dodo.querySelector('.action-icon').replaceChildren(icon(sleeping ? 'soleil' : 'lune', 24));
    dodo.querySelector('.action-label').textContent = sleeping ? 'Réveil' : 'Dodo';
    dodo.setAttribute('aria-label', sleeping ? `${babyName(ctx)} se réveille` : `${babyName(ctx)} s'endort`);
  }
  const tetee = root?.querySelector('[data-testid=action-tetee]');
  if (tetee) {
    tetee.dataset.state = teteeRunning ? 'en-cours' : '';
    tetee.querySelector('.action-label').textContent = teteeRunning ? 'En cours' : 'Tétée';
  }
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
