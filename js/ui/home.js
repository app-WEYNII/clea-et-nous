// Clea & Nous — écran d'accueil (design/maquettes/Accueil-*.dc.html).
// Lisible d'un coup d'œil : chaque carte = une icône, un libellé, un gros chiffre, une ligne.
// Navigation (Journée, Réglages) en haut à droite ; rappel, sommeil et actions dans le bloc du bas
// (bloc-bas.js), sous la zone qui défile. Quand Cléa dort, la grande carte du dodo (carte-dodo.js).

import { h, canEdit, doerName } from './dom.js';
import { icon } from './icons.js';
import * as store from '../store.js';
import * as sync from '../sync.js';
import {
  lastEvent, lastMeal, daySummary, elapsedParts, formatElapsed, feedingLevel, describeCouche, describeEvent,
  toMs, ongoing, nextBreast, lastSein, teteeState, formatChrono, formatDuration, formatClock,
  sleepNow, dodoKind, nightOf, KIND_LABEL, dayLines, parisDay, dayBounds, HOUR, isFever, healthCard, rdvHeading, healthCardText, babyAge, ringData,
} from '../calc.js';
import { ringButton, ringKey, ringIsRead } from './anneau.js';
import { bottomBlock } from './bloc-bas.js';
import { dodoCard } from './carte-dodo.js';
import { openSante } from './sante.js';
import { openCroissance } from './croissance.js';
import { openCouche, openBiberon } from './entries.js';
import { openRepas, openTeteeScreen, SEIN, SEIN_NOM } from './tetee.js';
import { toggleSommeil, babyName } from './sommeil.js';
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
let dodo = null;         // la grande carte « Cléa dort » (carte-dodo.js), la même à chaque rendu
let fading = null;       // elle vient de se réveiller : le minuteur du fondu de cette carte, puis 'fini'
const FADE = 200;        // ms, comme .cd dans style.css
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
  dodo = dodoCard(() => openStatDetail(ctx, 'sommeil'));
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
  clearTimeout(fading);
  fading = null;
  dodo = null;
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

  updateHeader(now);
  const big = bigSleepCard(events, now);
  place(cards, [
    running ? runningCard(running) : mealCard(events, now),
    ...(big ? [big, coucheCard(events, now, true)] : [h('div', { class: 'card-pair' }, sleepCard(events, now), coucheCard(events, now))]),
    santeCard(events, now),
    // Un doigt lit l'anneau : sa carte reste (la retirer couperait le geste) et suit à la fin de la lecture (onEnd).
    [...cards.children].find(ringIsRead) || todayCard(events, now),
  ]);
  bottom.update(events, now);
  updateChrono();
}

/**
 * Les cartes, dans l'ordre. Celles qui étaient déjà là ne sont ni retirées ni déplacées, les autres se
 * posent autour : une carte retirée, même un instant, perd le doigt posé dessus et relance ses animations.
 */
function place(cards, wanted) {
  for (const card of [...cards.children]) if (!wanted.includes(card)) card.remove();
  wanted.forEach((card, i) => { if (cards.children[i] !== card) cards.insertBefore(card, cards.children[i] || null); });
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

/**
 * Le temps écoulé, la barre et l'alerte partent de la FIN du dernier repas (calc.js › lastMeal).
 * Avec le carré « prochain sein » (parents), la carte a deux boutons côte à côte dans le code, jamais
 * l'un dans l'autre : une couche transparente sous le texte (stats Repas) et le carré, par-dessus
 * (feuille Repas). Sans carré (garde, aucune tétée notée), la carte entière reste un seul bouton.
 */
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

  const hide = next ? 'true' : null; // le bouton des stats le dit déjà aux lecteurs d'écran
  const content = [h('div', { class: 'meal-top' },
    h('div', { class: 'meal-main', 'aria-hidden': hide },
      cardLabel('repas', 'goutte', 'Dernier repas'),
      h('span', { class: 'meal-ago' }, 'il y a'),
      h('span', { class: 'meal-time' }, shortElapsed(elapsed))),
    next
      ? h('button', {
        type: 'button', class: 'next-badge next-badge-btn', 'data-testid': 'next-breast',
        'aria-label': `Prochain sein : ${SEIN[next]}. Noter un repas`, onclick: () => openRepas(ctx),
      },
      h('span', { class: 'next-badge-k' }, 'PROCHAIN'),
      h('span', { class: 'next-badge-v' }, next),
      h('span', { class: 'next-badge-n' }, SEIN_NOM[next]))
      : null),
  h('div', { class: 'meal-foot', 'aria-hidden': hide },
    alertH > 0
      ? h('div', { class: 'progress', role: 'presentation' }, h('div', { class: 'progress-fill', style: `width:${pct.toFixed(1)}%` }))
      : null,
    h('div', { class: 'meta-row' },
      h('span', { class: 'meta-main' }, `${what}${by ? ` · par ${by}` : ''}`),
      alertH > 0 ? h('span', { class: 'meta-end' }, `rappel à ${formatDuration(alertH * HOUR)}`) : null))];
  const attrs = { 'data-testid': 'hero', 'data-level': level };
  if (!next) return h('button', { ...detailLink('repas'), ...attrs, class: 'card card-meal card-tap' }, ...content);
  return h('section', { ...attrs, class: 'card card-meal card-split', 'aria-label': 'Dernier repas' },
    h('button', {
      ...detailLink('repas'), class: 'card-cover', 'data-testid': 'hero-stats',
      'aria-label': `Dernier repas il y a ${shortElapsed(elapsed)}, ${what}${by ? ` par ${by}` : ''}. Voir les stats des repas`,
    }),
    ...content);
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

/** Chaque seconde, sans reconstruire l'écran : le chrono de la tétée, la question « Elle est réveillée ? ». */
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

/**
 * Elle dort : la grande carte, avec le dodo en cours seulement. Elle vient de se réveiller : la même, le
 * temps de son fondu. Sinon null, et l'accueil reprend ses deux petites cartes.
 */
function bigSleepCard(events, now) {
  dodo.setPhoto(ctx.babies[0]); // éveillée aussi : la photo est prête quand elle s'endort
  const { current, sleep } = sleepNow(events, now);
  if (current) {
    clearTimeout(fading);
    fading = null;
    dodo.update({ id: sleep.id, name: babyName(ctx), elapsed: shortElapsed(now - current.startMs), since: formatClock(current.startMs) });
    return dodo.el;
  }
  if (!dodo.el.isConnected || fading === 'fini') { fading = null; return null; }
  if (!fading) {
    dodo.el.dataset.state = 'part'; // plus « dort » : ce dodo est fini
    fading = setTimeout(() => { fading = 'fini'; refresh(); }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : FADE);
  }
  return dodo.el;
}

/** Éveillée : depuis son dernier réveil, et son dernier dodo. */
function sleepCard(events, now) {
  const { last } = sleepNow(events, now);
  const [state, label, num, detail] = last
    ? ['eveillee', 'Éveillée', shortElapsed(now - last.endMs), `dernier dodo ${formatDuration(last.endMs - last.startMs)}`]
    : ['none', 'Sommeil', '—', 'pas encore noté'];
  return h('button', {
    ...detailLink('sommeil'), class: 'card card-small card-tap', 'data-testid': 'sleep', 'data-state': state,
  },
  cardLabel('sommeil', 'lune', label),
  h('span', { class: 'card-num' }, num),
  h('span', { class: 'card-detail' }, detail));
}

/** @param {boolean} [wide] sous la grande carte du dodo : toute la largeur, sur une ligne */
function coucheCard(events, now, wide = false) {
  const c = lastEvent(events, 'couche');
  return h('button', { ...detailLink('couches'), class: `card card-tap ${wide ? 'card-wide' : 'card-small'}`, 'data-testid': 'last-couche' },
    cardLabel('couche', 'couche', 'Couche'),
    h('span', { class: 'card-num' }, c ? shortElapsed(now - toMs(c.started_at)) : '—'),
    h('span', { class: 'card-detail' }, c ? describeCouche(c.data) : 'pas encore notée'));
}

// ---------- Aujourd'hui ----------

const THEME_OF = { tetee: 'repas', biberon: 'repas', tirage: 'repas', sommeil: 'sommeil', couche: 'couche' };

/** Libellé court d'une ligne récente (dayLines) : « Couche · pipi + caca », « Sieste · 1 h 20 », « Endormie ». */
function recentText({ event: e, dodo }, now, events) {
  const d = e.data || {};
  switch (e.type) {
    case 'couche': return `Couche · ${describeCouche(d)}`;
    case 'biberon': return `Biberon · ${d.ml} ml`;
    case 'tirage': return `Tire-lait · ${d.ml} ml`;
    case 'tetee': return e.ended_at ? `Tétée · ${formatDuration(teteeState(e, now).totalMs)}` : 'Tétée · en cours';
    case 'sommeil':
      if (dodo.ongoing) return 'Endormie';
      return `${KIND_LABEL[dodoKind(dodo, nightOf(ctx.household))]} · ${formatDuration(dodo.endMs - dodo.startMs)}`;
    case 'note': return `Note · ${d.texte || ''}`;
    default: {
      const x = describeEvent(e, now, events, ctx.reminders || []);
      return x.detail ? `${x.title} · ${x.detail}` : x.title;
    }
  }
}

/**
 * L'anneau et ses compteurs : le jour de Paris, de 0 h à 24 h, à toute heure. Un tap n'importe où dans la carte ouvre la Journée ; un
 * glissement sur l'anneau lit les heures.
 */
function todayCard(events, now) {
  const title = "Aujourd'hui";
  const day = parisDay(now);
  const s = daySummary(events, day, now);

  // Chaque compteur porte la forme et la couleur de sa piste : c'est la légende de l'anneau.
  const count = (kind, testid, n, label) => h('li', { class: 'ring-count', 'data-testid': testid },
    ringKey(kind), h('span', {}, h('span', { class: 'stat-n' }, n), `\u00a0${label}`));

  const recent = dayLines(events, { start: -Infinity, end: Infinity }, now).slice(0, 2);

  return h('section', { class: 'card card-today', 'aria-labelledby': 'today-title', onclick: () => openHistorique(ctx) },
    h('div', { class: 'today-main' },
      ...ringButton(ringData(events, dayBounds(day), now, nightOf(ctx.household)), { title, sommeilMs: s.sommeilMs, nowMs: now, events, onEnd: refresh }),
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
      ? recent.map((line) => {
        const e = line.event;
        const by = doerName(ctx, e);
        const fever = e.type === 'temperature' && isFever(e.data?.celsius);
        return h('li', { class: 'recent-row', 'data-testid': 'recent', 'data-type': e.type, 'data-fever': fever ? 'true' : null },
          h('span', { class: `dot dot-${fever ? 'alerte' : THEME_OF[e.type] || 'neutre'}`, 'aria-hidden': 'true' }),
          h('span', { class: 'recent-text' }, recentText(line, now, events)),
          h('span', { class: 'recent-meta' }, `${formatClock(line.startMs)}${by ? ` · ${by}` : ''}`));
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
      { more: rdv ? rdvHeading(rdv.data) : '' }));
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
