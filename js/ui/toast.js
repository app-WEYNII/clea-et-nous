// Clea & Nous — confirmation après chaque saisie (5 s) :
// « Pipi enregistré · Annuler · Modifier l'heure ».
// « Modifier l'heure » propose −5, −10, −15, −30 min ou une heure précise.

import { h } from './dom.js';
import { atClockTime, formatClock, MINUTE, toMs } from '../calc.js';

const DURATION = 5000;
const QUESTION_DURATION = 10000; // une question laisse le temps de répondre, à moitié endormi
let current = null;

/**
 * @param {object} opts
 * @param {string} opts.message « Pipi enregistré »
 * @param {object} opts.event   event enregistré (id, started_at)
 * @param {number} [opts.baseMs] heure modifiable (par défaut started_at ; ended_at pour un réveil, une fin de tétée)
 * @param {() => Promise} opts.onUndo
 * @param {(ms: number) => Promise} [opts.onChangeTime] absent : pas de bouton « Modifier l'heure »
 * @param {{ label: string, testid?: string, run: () => Promise<string> }} [opts.extra] action en plus
 *   (« Changer en sieste ») ; run renvoie le message de confirmation.
 * @param {{ text: string, yes: object, no: object, onClose?: () => void }} [opts.question]
 *   question à deux réponses (« elle est réveillée ? ») : le toast reste alors 10 s ;
 *   fermé sans réponse, onClose prévient l'appelant (la question passe dans le bloc du bas).
 */
export function showToast({ message, event, baseMs: base, onUndo, onChangeTime, extra, question }) {
  current?.dismiss();

  const text = h('p', { class: 'toast-text', 'data-testid': 'toast-text' }, message);
  const undo = h('button', { class: 'toast-btn', type: 'button', 'data-testid': 'toast-undo' }, 'Annuler');
  const when = h('button', { class: 'toast-btn', type: 'button', 'data-testid': 'toast-time' }, "Modifier l'heure");
  const extraBtn = extra
    ? h('button', { class: 'toast-btn toast-btn-extra', type: 'button', 'data-testid': extra.testid || 'toast-extra' }, extra.label)
    : null;
  const actions = h('div', { class: 'toast-actions' }, extraBtn, undo, onChangeTime ? when : null);
  const timerBar = h('div', { class: 'toast-timer' });
  let questionRow = null;
  if (question) {
    const answerBtn = (opt, strong) => h('button', {
      class: `toast-btn${strong ? ' toast-btn-strong' : ''}`, type: 'button', 'data-testid': opt.testid,
      onclick: async () => {
        questionRow?.remove();
        questionRow = null;
        await opt.run(); // « Oui » ouvre le toast du réveil, qui remplace celui-ci
      },
    }, opt.label);
    questionRow = h('div', { class: 'toast-question', 'data-testid': 'toast-wake' },
      h('p', { class: 'toast-question-text' }, question.text),
      h('div', { class: 'toast-question-actions' }, answerBtn(question.yes, true), answerBtn(question.no, false)));
  }
  const el = h('div', {
    class: 'toast', role: 'status', 'aria-live': 'polite', 'data-testid': 'toast',
    dataset: { eventId: event.id },
  }, text, questionRow, actions, timerBar);

  let timeout = null;
  const baseMs = base ?? toMs(event.started_at); // les décalages partent de l'heure enregistrée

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
    question?.onClose?.();
  }

  function finish(msg) {
    text.textContent = msg;
    actions.replaceChildren();
    questionRow?.remove(); // sans réponse, la question passe dans le bloc du bas
    questionRow = null;
    arm(2500);
  }

  extraBtn?.addEventListener('click', async () => {
    freeze();
    finish(await extra.run());
  });

  undo.addEventListener('click', async () => {
    freeze();
    await onUndo();
    finish('Saisie annulée');
  });

  when.addEventListener('click', () => {
    freeze(); // le temps de choisir, le toast ne disparaît pas
    const apply = async (ms) => {
      await onChangeTime(ms);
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
  // Vibration courte de confirmation (Android ; absente sur iOS, d'où le test).
  if ('vibrate' in navigator) navigator.vibrate(30);
  arm(question ? QUESTION_DURATION : DURATION);
  const handle = { dismiss };
  current = handle;
  return handle;
}

/**
 * Avis sans action d'annulation : erreur (saisie refusée ou neutralisée par le serveur) ou
 * information (« Cléa dort déjà depuis 21:40 · par Maman »). Reste 7 s, ou jusqu'à « OK ».
 * @param {{ message: string, detail?: string, tone?: 'error'|'info' }} opts
 */
export function showNotice({ message, detail, tone = 'info' }) {
  current?.dismiss();
  const el = h('div', {
    class: `toast toast-notice toast-${tone}`, role: tone === 'error' ? 'alert' : 'status',
    'aria-live': tone === 'error' ? 'assertive' : 'polite', 'data-testid': 'notice', dataset: { tone },
  },
  h('p', { class: 'toast-text', 'data-testid': 'notice-text' }, message),
  detail ? h('p', { class: 'toast-detail', 'data-testid': 'notice-detail' }, detail) : null,
  h('div', { class: 'toast-actions' },
    h('button', { class: 'toast-btn', type: 'button', 'data-testid': 'notice-ok', onclick: () => dismiss() }, 'OK')));
  const timeout = setTimeout(() => dismiss(), 7000);
  function dismiss() {
    clearTimeout(timeout);
    el.remove();
    if (current === handle) current = null;
  }
  document.body.append(el);
  if (tone === 'error' && 'vibrate' in navigator) navigator.vibrate([40, 60, 40]);
  const handle = { dismiss };
  current = handle;
  return handle;
}
