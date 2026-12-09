// Clea & Nous — confirmation après chaque saisie (5 s) :
// « Pipi enregistré · Annuler · Modifier l'heure ».
// « Modifier l'heure » propose −5, −10, −15, −30 min ou une heure précise.

import { h } from './dom.js';
import { atClockTime, formatClock, MINUTE, toMs } from '../calc.js';

const DURATION = 5000;
let current = null;

/**
 * @param {object} opts
 * @param {string} opts.message « Pipi enregistré »
 * @param {object} opts.event   event enregistré (id, started_at)
 * @param {() => Promise} opts.onUndo
 * @param {(iso: string) => Promise} opts.onChangeTime
 */
export function showToast({ message, event, onUndo, onChangeTime }) {
  current?.dismiss();

  const text = h('p', { class: 'toast-text', 'data-testid': 'toast-text' }, message);
  const undo = h('button', { class: 'toast-btn', type: 'button', 'data-testid': 'toast-undo' }, 'Annuler');
  const when = h('button', { class: 'toast-btn', type: 'button', 'data-testid': 'toast-time' }, "Modifier l'heure");
  const actions = h('div', { class: 'toast-actions' }, undo, when);
  const timerBar = h('div', { class: 'toast-timer' });
  const el = h('div', {
    class: 'toast', role: 'status', 'aria-live': 'polite', 'data-testid': 'toast',
    dataset: { eventId: event.id },
  }, text, actions, timerBar);

  let timeout = null;
  const baseMs = toMs(event.started_at); // les décalages partent de l'heure enregistrée

  function arm(ms) {
    clearTimeout(timeout);
    timerBar.style.animationDuration = `${ms}ms`;
    timerBar.classList.remove('running');
    void timerBar.offsetWidth; // relance l'animation
    timerBar.classList.add('running');
    timeout = setTimeout(dismiss, ms);
  }

  function freeze() {
    clearTimeout(timeout);
    timerBar.classList.remove('running');
  }

  function dismiss() {
    clearTimeout(timeout);
    el.remove();
    if (current === handle) current = null;
  }

  function finish(msg) {
    text.textContent = msg;
    actions.replaceChildren();
    arm(2500);
  }

  undo.addEventListener('click', async () => {
    freeze();
    await onUndo();
    finish('Saisie annulée');
  });

  when.addEventListener('click', () => {
    freeze(); // le temps de choisir, le toast ne disparaît pas
    const apply = async (ms) => {
      await onChangeTime(new Date(ms).toISOString());
      finish(`Heure modifiée : ${formatClock(ms)}`);
    };
    const shifts = [5, 10, 15, 30].map((m) => h('button', {
      class: 'toast-btn', type: 'button', 'data-testid': `toast-shift-${m}`,
      onclick: () => apply(baseMs - m * MINUTE),
    }, `−${m} min`));

    const input = h('input', {
      type: 'time', class: 'toast-time-input', value: formatClock(baseMs),
      'aria-label': 'Heure précise', 'data-testid': 'toast-time-input',
    });
    const ok = h('button', {
      class: 'toast-btn toast-btn-strong', type: 'button', 'data-testid': 'toast-time-ok',
      onclick: () => {
        const ms = atClockTime(Date.now(), input.value);
        if (ms != null) apply(ms);
      },
    }, 'Valider');

    text.textContent = "À quelle heure ?";
    actions.replaceChildren(
      h('div', { class: 'toast-shifts' }, ...shifts),
      h('div', { class: 'toast-exact' }, input, ok));
  });

  document.body.append(el);
  arm(DURATION);
  const handle = { dismiss };
  current = handle;
  return handle;
}
