// Clea & Nous — le bloc du bas de l'accueil (v34) : le rappel, le sommeil en cours et la barre
// d'actions dans une seule surface opaque, collée au bord. Il est SOUS la zone qui défile (voir
// home.js et style.css), jamais dedans ni par-dessus : il ne bouge pas, rien ne passe derrière.
// Ses lignes sont mises à jour sur place : un nouveau rendu ne retire jamais le bouton sous le doigt.

import { h, doerName } from './dom.js';
import { icon } from './icons.js';
import { dueReminders, reminderLine, sleepState, formatChrono, formatClock, plural, ongoing } from '../calc.js';
import { giveMedication, openReminderCheck } from './sante.js';
import { openCouche, openBiberon, openPlus } from './entries.js';
import { openRepas, openManualTetee } from './tetee.js';
import { openSouvenirs } from './journal.js';
import { toggleSommeil, startWaking, resumeSleep, babyName, KIND_LABEL } from './sommeil.js';
import { openStatDetail } from './stats.js';
import * as wakePrompt from './wake-prompt.js';
import { laterMap, frontReminder, notYet, reopen, onLaterChange } from '../plus-tard.js';

const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };
const btn = (cls, testid, label, onclick) => h('button', { type: 'button', class: `dock-btn ${cls}`, 'data-testid': testid, onclick }, label);
const lines = (title, sub) => h('span', { class: 'dock-text' }, title, sub);

/**
 * @param {() => object} getCtx le contexte du foyer du moment
 * @returns {{ el: HTMLElement, pill: HTMLElement, update: (events: object[], now: number) => void, tick: () => void, unmount: () => void }}
 *   el : le bloc ; pill : la pastille « Vitamine D à donner », à placer dans l'en-tête ;
 *   update : nouvelles saisies ; tick : chaque seconde
 */
export function bottomBlock(getCtx) {
  const reminder = reminderSlot(getCtx);
  const sleep = sleepSlot(getCtx);
  const bar = actionBar(getCtx);
  const el = h('div', { class: 'dock', 'data-testid': 'dock' }, h('div', { class: 'dock-inner' }, reminder.el, sleep.el, bar.el));
  return {
    el,
    pill: reminder.pill,
    update(events, now) {
      const sleeping = ongoing(events, 'sommeil');
      reminder.update(events, now);
      sleep.update(sleeping, events, now);
      bar.update(Boolean(ongoing(events, 'tetee')), Boolean(sleeping));
    },
    tick: () => sleep.tick(),
    unmount: () => reminder.unmount(),
  };
}

// ---------- rappel ----------
// Une fois l'heure passée, tant que rien n'est noté aujourd'hui (jour de Paris) : ni prise, ni
// « Pas aujourd'hui ». Une prise notée sur n'importe quel téléphone fait disparaître la ligne.
// « Pas encore » la replie en pastille, sur ce téléphone seulement (plus-tard.js).

function reminderSlot(getCtx) {
  const el = h('div', { class: 'dock-slot' });
  const pillName = h('span', { class: 'late-pill-name' });
  const pill = h('button', {
    type: 'button', class: 'late-pill-btn', hidden: true, 'data-testid': 'reminder-pill',
    onclick: () => { reopen(waiting[0].reminder.id); el.querySelector('.dock-main')?.focus({ preventScroll: true }); },
  }, h('span', { class: 'late-pill' }, icon('pilule', 15, 2.2), pillName, h('span', { class: 'late-pill-end' }, 'à donner')));
  let waiting = [];
  let drawn = '';
  let last = []; // saisies du dernier rendu : « Pas encore » et la pastille répondent tout de suite
  const unmount = onLaterChange(() => update(last, Date.now()));

  function row({ reminder }) {
    const { id, label, dose } = reminder;
    const sub = h('span', { class: 'dock-sub' }, dose || '');
    const give = btn('dock-btn-strong', 'reminder-give', 'Donnée', async () => {
      give.disabled = true;
      later.disabled = true;
      const slow = setTimeout(() => { sub.textContent = 'Vérification…'; }, 400); // réseau lent : on voit qu'il se passe quelque chose
      try { await giveMedication(getCtx(), { nom: label, dose, reminderId: id }); } finally {
        clearTimeout(slow);
        sub.textContent = dose || '';
        give.disabled = false;
        later.disabled = false;
      }
    });
    const later = btn('', 'reminder-later', 'Pas encore', () => { notYet(id); pill.focus({ preventScroll: true }); });
    return h('section', { class: 'dock-row dock-reminder', 'data-testid': 'reminder-banner', 'data-id': id, 'aria-label': `Rappel : ${label}, pas encore notée aujourd'hui` },
      h('button', {
        type: 'button', class: 'dock-main', 'data-testid': 'reminder-open', onclick: () => openReminderCheck(getCtx(), id),
      }, icon('pilule', 22), lines(h('span', { class: 'dock-title' }, label), sub)),
      h('div', { class: 'dock-btns' }, give, later));
  }

  function update(events, now) {
    last = events;
    const ctx = getCtx();
    const due = dueReminders(ctx.reminders || [], events, now, ctx.babies[0]?.id);
    const line = reminderLine(due, laterMap(), frontReminder(), now);
    waiting = line.waiting;
    const r = line.shown?.reminder;
    const key = r ? JSON.stringify([r.id, r.label, r.dose]) : '';
    if (key !== drawn) { drawn = key; el.replaceChildren(...(r ? [row(line.shown)] : [])); }

    pill.hidden = !waiting.length;
    if (!waiting.length) return;
    setText(pillName, waiting.length > 1 ? String(waiting.length) : waiting[0].reminder.label);
    pill.setAttribute('aria-label', `${pillName.textContent} à donner : afficher ${waiting[0].reminder.label}`);
  }

  return { el, pill, update, unmount };
}

// ---------- sommeil (tant qu'elle dort) ----------
// Calculé à partir des heures enregistrées (started_at du sommeil, des réveils) : juste après
// fermeture / réouverture de l'app et identique sur tous les téléphones, garde comprise.
// Terminer le sommeil : le bouton « Fin dodo » de la barre, juste en dessous.

function sleepSlot(getCtx) {
  const el = h('div', { class: 'dock-slot' });
  let now0 = null; // { sleep, events } : le sommeil affiché
  let parts = null;

  function row(sleep) {
    const label = h('span', { 'data-sleep': 'label' });
    const chrono = h('span', { class: 'dock-chrono', 'data-sleep': 'chrono' });
    const detail = h('span', { class: 'dock-sub', 'data-sleep': 'detail' });
    const by = h('span', { class: 'sr-only', 'data-sleep': 'by' });
    const ico = h('span', { class: 'dock-icon' });
    const main = h('button', { type: 'button', class: 'dock-main', 'aria-live': 'off', onclick: () => openStatDetail(getCtx(), 'sommeil') },
      ico, lines(h('span', { class: 'dock-title' }, label, ' ', chrono), detail), by);
    const waking = btn('dock-btn-sommeil', 'sleep-waking', '', () => {
      const st = sleepState(now0.sleep, now0.events, Date.now());
      return st.open ? resumeSleep(getCtx(), st.open) : startWaking(getCtx(), now0.sleep);
    });
    // Question restée sans réponse, sur CE téléphone seulement (wake-prompt.js) : elle prend la place de la ligne.
    const askSub = h('span', { class: 'dock-sub', 'data-sleep': 'prompt' });
    const answer = async (yes) => { await wakePrompt.answer(getCtx(), yes); tick(); };
    const ask = h('div', { class: 'dock-line', 'data-testid': 'sleep-prompt', hidden: true },
      h('span', { class: 'dock-main' }, icon('soleil', 22), lines(h('span', { class: 'dock-title' }, 'Elle est réveillée ?'), askSub)),
      h('div', { class: 'dock-btns' },
        btn('dock-btn-sommeil-strong', 'sleep-prompt-yes', 'Oui', () => answer(true)),
        btn('dock-btn-sommeil', 'sleep-prompt-no', 'Non', () => answer(false))));
    const line = h('div', { class: 'dock-line' }, main, h('div', { class: 'dock-btns' }, waking));
    const section = h('section', { class: 'dock-row dock-sleep', 'data-testid': 'sleep-banner', 'data-id': sleep.id, 'aria-label': 'Sommeil en cours' }, line, ask);
    return { id: sleep.id, section, label, chrono, detail, by, ico, waking, line, ask, askSub };
  }

  function tick() {
    if (!now0 || !parts) return;
    const ctx = getCtx();
    const { sleep, events } = now0;
    const now = Date.now();
    const st = sleepState(sleep, events, now);
    const awake = Boolean(st.open);
    const kind = sleep.data?.kind === 'nuit' ? 'nuit' : 'sieste';
    const state = awake ? 'reveillee' : 'dort';
    if (parts.section.dataset.state !== state) {
      parts.section.dataset.state = state;
      parts.ico.replaceChildren(icon(awake ? 'soleil' : 'lune', 22));
      parts.waking.textContent = awake ? 'Rendormie' : 'Réveillée';
      parts.waking.setAttribute('aria-label', awake
        ? `Rendormie : ${babyName(ctx)} s'est rendormie`
        : `Réveillée : ${babyName(ctx)} se réveille un moment, le sommeil continue`);
    }
    parts.section.dataset.kind = kind;
    setText(parts.label, awake ? 'Réveillée' : 'Dort');
    setText(parts.chrono, formatChrono(awake ? now - st.openSinceMs : st.totalMs));
    setText(parts.detail, `${KIND_LABEL[kind]} en cours${st.wakings ? ` · ${plural(st.wakings, 'réveil')}` : ''}`);
    const doer = doerName(ctx, sleep);
    setText(parts.by, doer ? `, couchée par ${doer}` : '');

    const ask = wakePrompt.pending(ctx, events, now);
    parts.ask.hidden = !ask;
    parts.line.hidden = Boolean(ask);
    if (ask) setText(parts.askSub, `saisie à ${formatClock(ask.atMs)}`);
  }

  return {
    el,
    tick,
    update(sleep, events, now) {
      now0 = sleep ? { sleep, events } : null;
      if (!sleep) wakePrompt.pending(getCtx(), events, now); // sommeil terminé : la question en attente s'efface
      if (parts?.id !== sleep?.id) {
        parts = sleep ? row(sleep) : null;
        el.replaceChildren(...(parts ? [parts.section] : []));
      }
      tick();
    },
  };
}

// ---------- barre d'actions ----------

function actionBar(getCtx) {
  const action = (name, iconName, label, theme, onclick) => h('button', {
    type: 'button', class: `action action-${theme}`, 'data-testid': `action-${name}`, onclick,
  }, h('span', { class: 'action-icon' }, icon(iconName, 24)), h('span', { class: 'action-label' }, label));

  const plus = h('button', {
    type: 'button', class: 'action action-plus', 'data-testid': 'action-plus', 'aria-label': 'Autre saisie',
    onclick: () => openPlus(getCtx(), { openManualTetee: () => openManualTetee(getCtx()) }),
  }, icon('plus', 22, 2.2));
  const dodo = action('dodo', 'lune', 'Dodo', 'sommeil', () => toggleSommeil(getCtx()));
  const couche = action('couche', 'couche', 'Couche', 'couche', () => openCouche(getCtx()));
  const souvenirs = action('souvenirs', 'etoile', 'Souvenirs', 'souvenirs', () => openSouvenirs(getCtx()));
  // Mêmes places pour tous ; seul le premier bouton change. Parents : Repas (tétée ou biberon).
  // Garde : Biberon directement (ni tétée ni tire-lait).
  const parent = getCtx().role === 'parent';
  const repas = parent
    ? action('repas', 'goutte', 'Repas', 'repas-strong', () => openRepas(getCtx()))
    : action('biberon', 'biberon', 'Biberon', 'repas-strong', () => openBiberon(getCtx()));
  const el = h('nav', { class: 'actionbar', 'aria-label': 'Ajouter' }, repas, couche, dodo, souvenirs, plus);

  return {
    el,
    /** Dodo devient « Fin dodo » quand elle dort ; Repas devient « En cours » pendant une tétée. */
    update(teteeRunning, sleeping) {
      const state = sleeping ? 'dort' : 'eveillee';
      const name = babyName(getCtx());
      if (dodo.dataset.state !== state) {
        dodo.dataset.state = state;
        dodo.querySelector('.action-icon').replaceChildren(icon(sleeping ? 'soleil' : 'lune', 24));
        dodo.querySelector('.action-label').textContent = sleeping ? 'Fin dodo' : 'Dodo';
      }
      dodo.setAttribute('aria-label', sleeping ? `Fin dodo : ${name} se réveille` : `Dodo : ${name} s'endort`);
      if (parent) {
        repas.dataset.state = teteeRunning ? 'en-cours' : '';
        setText(repas.querySelector('.action-label'), teteeRunning ? 'En cours' : 'Repas');
        repas.setAttribute('aria-label', teteeRunning ? 'En cours : ouvrir le chrono de la tétée' : 'Repas : tétée ou biberon');
      }
    },
  };
}
