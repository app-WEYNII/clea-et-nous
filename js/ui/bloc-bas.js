// Clea & Nous — le bloc du bas de l'accueil (v34) : le rappel, le sommeil en cours et la barre
// d'actions dans une seule surface opaque, collée au bord. Il est SOUS la zone qui défile (voir
// home.js et style.css), jamais dedans ni par-dessus : il ne bouge pas, rien ne passe derrière.
// Ses lignes sont mises à jour sur place : un nouveau rendu ne retire jamais le bouton sous le doigt.

import { h, doerName } from './dom.js';
import { icon } from './icons.js';
import { dueReminders, reminderLine, sleepNow, dodoKind, nightOf, KIND_LABEL, formatChrono, formatClock, ongoing } from '../calc.js';
import { giveMedication, openReminderCheck } from './sante.js';
import { openCouche, openBiberon, openPlus } from './entries.js';
import { openRepas, openManualTetee } from './tetee.js';
import { openSouvenirs } from './journal.js';
import { toggleSommeil, babyName } from './sommeil.js';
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
      const { current, sleep: open } = sleepNow(events, now); // réveil resté ouvert (v38) : elle est éveillée
      reminder.update(events, now);
      sleep.update(current ? { sleep: open, dodo: current } : null, events, now);
      bar.update(Boolean(ongoing(events, 'tetee')), Boolean(current));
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
// Le chrono du dodo en cours, calculé à partir des heures enregistrées : juste après fermeture /
// réouverture de l'app et identique sur tous les téléphones, garde comprise. Pas de bouton ici :
// « Réveillée » est dans la barre, juste en dessous.

function sleepSlot(getCtx) {
  const el = h('div', { class: 'dock-slot' });
  let shown = null; // { sleep, dodo, events } : le dodo affiché
  let parts = null;

  function row(sleep) {
    const chrono = h('span', { class: 'dock-chrono', 'data-sleep': 'chrono' });
    const detail = h('span', { class: 'dock-sub', 'data-sleep': 'detail' });
    const by = h('span', { class: 'sr-only', 'data-sleep': 'by' });
    const line = h('div', { class: 'dock-line' },
      h('button', { type: 'button', class: 'dock-main', 'aria-live': 'off', onclick: () => openStatDetail(getCtx(), 'sommeil') },
        h('span', { class: 'dock-icon' }, icon('lune', 22)), lines(h('span', { class: 'dock-title' }, 'Dort ', chrono), detail), by));
    // Question restée sans réponse, sur CE téléphone seulement (wake-prompt.js) : elle prend la place de la ligne.
    const askSub = h('span', { class: 'dock-sub', 'data-sleep': 'prompt' });
    const answer = async (yes) => { await wakePrompt.answer(getCtx(), yes); tick(); };
    const ask = h('div', { class: 'dock-line', 'data-testid': 'sleep-prompt', hidden: true },
      h('span', { class: 'dock-main' }, icon('soleil', 22), lines(h('span', { class: 'dock-title' }, 'Elle est réveillée ?'), askSub)),
      h('div', { class: 'dock-btns' },
        btn('dock-btn-sommeil-strong', 'sleep-prompt-yes', 'Oui', () => answer(true)),
        btn('dock-btn-sommeil', 'sleep-prompt-no', 'Non', () => answer(false))));
    const section = h('section', { class: 'dock-row dock-sleep', 'data-testid': 'sleep-banner', 'data-id': sleep.id, 'aria-label': 'Dodo en cours' }, line, ask);
    return { id: sleep.id, section, chrono, detail, by, line, ask, askSub };
  }

  function tick() {
    if (!shown || !parts) return;
    const now = Date.now();
    setText(parts.chrono, formatChrono(now - shown.dodo.startMs));
    const ask = wakePrompt.pending(getCtx(), shown.events, now);
    parts.ask.hidden = !ask;
    parts.line.hidden = Boolean(ask);
    if (ask) setText(parts.askSub, `saisie à ${formatClock(ask.atMs)}`);
  }

  return {
    el,
    tick,
    update(sleeping, events, now) {
      shown = sleeping ? { ...sleeping, events } : null;
      if (!shown) wakePrompt.pending(getCtx(), events, now); // elle ne dort plus : la question en attente s'efface
      if (parts?.id !== shown?.sleep.id) {
        parts = shown ? row(shown.sleep) : null;
        el.replaceChildren(...(parts ? [parts.section] : []));
      }
      if (!shown) return;
      const ctx = getCtx();
      const kind = dodoKind(shown.dodo, nightOf(ctx.household));
      parts.section.dataset.kind = kind;
      setText(parts.detail, `${KIND_LABEL[kind]} en cours`);
      const doer = doerName(ctx, shown.sleep);
      setText(parts.by, doer ? `, couchée par ${doer}` : '');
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
    /** Dodo devient « Réveillée » quand elle dort ; Repas devient « En cours » pendant une tétée. */
    update(teteeRunning, sleeping) {
      const state = sleeping ? 'dort' : 'eveillee';
      const name = babyName(getCtx());
      if (dodo.dataset.state !== state) {
        dodo.dataset.state = state;
        dodo.querySelector('.action-icon').replaceChildren(icon(sleeping ? 'soleil' : 'lune', 24));
        dodo.querySelector('.action-label').textContent = sleeping ? 'Réveillée' : 'Dodo';
      }
      dodo.setAttribute('aria-label', sleeping ? `Réveillée : ${name} se réveille, fin du dodo` : `Dodo : ${name} s'endort`);
      if (parent) {
        repas.dataset.state = teteeRunning ? 'en-cours' : '';
        setText(repas.querySelector('.action-label'), teteeRunning ? 'En cours' : 'Repas');
        repas.setAttribute('aria-label', teteeRunning ? 'En cours : ouvrir le chrono de la tétée' : 'Repas : tétée ou biberon');
      }
    },
  };
}
