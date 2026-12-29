// Clea & Nous — écran d'accueil (design/maquettes/Accueil-*.dc.html).
// Lisible d'un coup d'œil : chaque carte = une icône, un libellé, un gros chiffre, une ligne.
// Navigation (Journée, Réglages) en haut à droite ; rappel, sommeil et actions dans le bloc du bas
// (bloc-bas.js), sous la zone qui défile.

import { h, canEdit, doerName } from './dom.js';
import { icon } from './icons.js';
import * as store from '../store.js';
import * as sync from '../sync.js';
import {
  lastEvent, lastMeal, daySummary, elapsedParts, formatElapsed, feedingLevel, describeCouche, describeEvent,
  toMs, ongoing, nextBreast, lastSein, teteeState, formatChrono, formatDuration, formatClock, formatWhen,
  awakeMs, nightBounds, nightWakings, parisDay, dayBounds, plural, isEntry, sleepState, HOUR,
  isFever, healthCard, RDV_TITLE, healthCardText, babyAge, ringData,
} from '../calc.js';
import { ringButton, ringKey, ringIsRead } from './anneau.js';
import { bottomBlock } from './bloc-bas.js';
import { openSante } from './sante.js';
import { openCroissance } from './croissance.js';
import { openCouche, openBiberon } from './entries.js';
import { openRepas, openTeteeScreen, SEIN, SEIN_NOM } from './tetee.js';
import { toggleSommeil, babyName, KIND_LABEL } from './sommeil.js';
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
let signOutHandler = null;
let head = null;         // éléments de l'en-tête mis à jour au rendu
let bottom = null;       // le bloc du bas (bloc-bas.js)
let dockObserver = null; // sa hauteur → --dock-h : les toasts se placent au-dessus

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
  bottom = bottomBlock(() => ctx);
  head = header(bottom.pill);
  root.replaceChildren(
    h('div', { class: 'home-scroll', 'data-testid': 'home-scroll' },
      h('div', { class: 'home', 'data-testid': 'home' }, head.el, h('div', { class: 'home-cards' }))),
    bottom.el);
  dockObserver = new ResizeObserver(() => {
    if (bottom) document.documentElement.style.setProperty('--dock-h', `${bottom.el.offsetHeight}px`);
  });
  dockObserver.observe(bottom.el);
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
  dockObserver?.disconnect();
  dockObserver = null;
  bottom?.unmount();
  bottom = null;
  document.documentElement.style.setProperty('--dock-h', '0px');
  keepAwake(false);
  running = null;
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
  bottom.update(events, now);
  updateChrono();
}

/** « 2 h 10 », « 45 min » ; « 0 min » la première minute (tient dans une carte). */
const shortElapsed = (ms) => (elapsedParts(ms).length ? formatElapsed(ms) : '0 min');

const cardLabel = (theme, iconName, text) => h('span', { class: `card-label card-label-${theme}` }, icon(iconName, 16, 2.2), text);

// ---------- en-tête ----------

/** @param {HTMLElement} pill pastille des rappels repliés (bloc-bas.js), à côté de « Synchronisé » */
function header(pill) {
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
  const round = (testid, iconName, label, onclick) => h('button', {
    type: 'button', class: 'round-btn head-btn', 'data-testid': testid, 'aria-label': label, onclick,
  }, icon(iconName, 21));
  const settings = () => openReglages(ctx, { onSignOut: signOutHandler });
  // Garde : deux boutons, leur nom écrit dessous (la Journée par « Tout voir », les Stats en bas de
  // la Journée ; pas de réglages du foyer, seulement l'affichage de cet appareil).
  const named = (testid, iconName, label, onclick) => h('button', {
    type: 'button', class: 'head-named', 'data-testid': testid, onclick,
  }, h('span', { class: 'round-btn' }, icon(iconName, 21)), h('span', { class: 'head-named-label' }, label));
  const buttons = isParent()
    ? [
      round('open-historique', 'horloge', 'Journée', () => openHistorique(ctx)),
      round('open-stats', 'stats', 'Stats', () => openStats(ctx)),
      round('open-calendrier', 'agenda', 'Calendrier', () => openCalendrier(ctx)),
      round('open-reglages', 'reglages', 'Réglages', settings),
    ]
    : [
      named('open-calendrier', 'agenda', 'Calendrier', () => openCalendrier(ctx)),
      named('open-reglages', 'reglages', 'Affichage', settings),
    ];
  // Grille : pastille (2 lignes) | prénom | boutons ronds ; dessous, l'âge et la pastille de
  // synchro se partagent toute la largeur (« 11 mois et 30 jours » tient en entier). Un rappel
  // replié : les deux pastilles passent sur leur propre ligne.
  const el = h('header', { class: 'home-head' },
    initial,
    name,
    h('div', { class: 'head-btns' }, ...buttons),
    h('div', { class: 'home-sub' }, age, h('div', { class: 'home-pills' }, pill, status)));
  return { el, name, age, status, initial };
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
        ? 'Touche Repas pour noter le premier.'
        : 'Touche Biberon pour noter le premier.'));
  }

  const meal = last.event;
  const elapsed = now - last.endMs;
  const alertH = Number(ctx.household.feeding_alert_hours);
  const level = feedingLevel(elapsed, alertH);
  const by = doerName(ctx, meal);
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
  const by = doerName(ctx, t);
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

/** Met à jour les chiffres des chronos (tétée, ligne de sommeil) sans reconstruire l'écran. */
function updateChrono() {
  bottom?.tick();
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

// ---------- cartes Sommeil et Couche ----------

/** « dont 28 min dormies », « dont 1 h dormie ». */
const sleptLabel = (ms) => {
  const min = Math.floor(ms / 60_000);
  return `dont ${formatDuration(ms)} ${min <= 1 || min === 60 ? 'dormie' : 'dormies'}`;
};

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
  // Sommeil en cours : « Sieste » ou « Nuit » en titre (elle peut être réveillée un moment : on
  // n'écrit pas « dort »), sa durée depuis l'endormissement, puis le temps dormi s'il y a un réveil.
  let detail;
  if (sleeping) {
    const st = sleepState(sleeping, events, now);
    detail = st.wakings || st.open ? sleptLabel(st.sleptMs) : `depuis ${formatClock(toMs(sleeping.started_at))}`;
  } else {
    detail = wakings
      ? `${plural(wakings, 'réveil')} ${night.current ? 'cette nuit' : 'la nuit dernière'}`
      : `réveillée ${formatWhen(toMs(last.ended_at), now)}`;
  }

  const content = [
    cardLabel('sommeil', 'lune', sleeping ? KIND_LABEL[kind] : 'Éveillée'),
    h('span', { class: 'card-num' }, shortElapsed(sleeping ? now - toMs(sleeping.started_at) : awakeMs(events, now))),
    h('span', { class: 'card-detail' }, detail),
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

// ---------- Aujourd'hui ----------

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
 * L'anneau et ses compteurs : le jour de Paris, de 0 h à 24 h, à toute heure (les réveils de la
 * nuit sont dans la carte Sommeil). Un tap n'importe où dans la carte ouvre la Journée ; un
 * glissement sur l'anneau lit les heures.
 */
function todayCard(events, now) {
  const title = "Aujourd'hui";
  const day = parisDay(now);
  const s = daySummary(events, day, now);

  // Chaque compteur porte la forme et la couleur de sa piste : c'est la légende de l'anneau.
  const count = (kind, testid, n, label) => h('li', { class: 'ring-count', 'data-testid': testid },
    ringKey(kind), h('span', {}, h('span', { class: 'stat-n' }, n), `\u00a0${label}`));

  const recent = [...events]
    .filter((e) => isEntry(e) && toMs(e.started_at) <= now)
    .sort((a, b) => toMs(b.started_at) - toMs(a.started_at))
    .slice(0, 2);

  return h('section', { class: 'card card-today', 'aria-labelledby': 'today-title', onclick: () => openHistorique(ctx) },
    h('div', { class: 'today-main' },
      ...ringButton(ringData(events, dayBounds(day), now), { title, sommeilMs: s.sommeilMs, nowMs: now, events, onEnd: refresh }),
      h('div', { class: 'today-side' },
        h('div', { class: 'today-head' },
          h('h2', { class: 'today-title', id: 'today-title' }, title),
          h('button', { type: 'button', class: 'link-btn', 'data-testid': 'voir-historique' }, 'Tout voir')),
        h('ul', { class: 'ring-counts' },
          count('sommeil', 'stat-sommeil', formatDuration(s.sommeilMs), 'dodo'),
          count('repas', 'stat-repas', String(s.repas), 'repas'),
          count('pipi', 'stat-pipis', String(s.pipis), s.pipis >= 2 ? 'pipis' : 'pipi'),
          count('caca', 'stat-cacas', String(s.cacas), s.cacas >= 2 ? 'cacas' : 'caca')))),
    h('ul', { class: 'recent' }, ...(recent.length
      ? recent.map((e) => {
        const by = doerName(ctx, e);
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
 * Trois boutons : la température (moins de 24 h ; ouvre Santé) ou, sans elle, le dernier poids
 * (ouvre la courbe) ; le médicament du jour (ouvre Santé) ; le prochain RDV, sans limite de date
 * (ouvre le calendrier à son jour). Gris neutre ; la couleur d'alerte est réservée à la fièvre et
 * à deux prises du même médicament.
 */
function santeCard(events, now) {
  const data = healthCard(events, ctx.reminders || [], now, ctx.babies[0]);
  const t = healthCardText(data, now, (e) => doerName(ctx, e));
  const cell = (testid, iconName, c, onclick, { more = '', ...attrs } = {}) => h('button', {
    type: 'button', class: 'hc-cell', 'data-testid': testid, onclick,
    'data-alert': c.alert ? 'true' : null, 'data-ok': c.ok ? 'true' : null, 'data-due': c.due ? 'true' : null,
    'aria-label': [`${c.k} : ${c.v}`, c.s, more].filter(Boolean).join(', '), ...attrs,
  },
  h('span', { class: 'hc-k' }, iconName ? icon(iconName, 15) : null, h('span', { class: 'hc-k-text' }, c.k), iconName ? null : icon('suivant', 13, 2.6)),
  h('span', { class: 'hc-v' }, c.v),
  h('span', { class: 'hc-s' }, c.s));
  const { rdv } = data;
  return h('section', { class: 'card health-card', 'data-testid': 'health-card', 'aria-label': 'Santé' },
    t.temp
      ? cell('hc-temp', 'thermometre', t.temp, () => openSante(ctx), { 'data-fever': String(Boolean(t.temp.alert)) })
      : cell('hc-poids', null, t.poids, () => openCroissance(ctx)),
    cell('hc-med', 'pilule', t.med, () => openSante(ctx)),
    cell('hc-rdv', 'calendrier', t.rdv, () => openCalendrier(ctx, rdv ? { day: parisDay(toMs(rdv.started_at)) } : {}),
      { more: rdv ? RDV_TITLE[rdv.data?.categorie] : '' }));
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
    tetee: () => (isParent() ? openRepas(ctx) : null),
  };
  actions[action]?.();
}
