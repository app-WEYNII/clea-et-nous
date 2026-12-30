// Clea & Nous — repas des parents : tétée (2 taps) ou biberon ; écran « Tétée en cours » partagé, saisie après coup.
// Le chrono se calcule toujours à partir des horodatages des segments, jamais d'un
// compteur : il est juste sur tous les téléphones, même après un écran verrouillé.

import { h, canEdit, authorName } from './dom.js';
import { icon } from './icons.js';
import { openSheet } from './sheet.js';
import { openScreen, currentScreen } from './screen.js';
import { showToast } from './toast.js';
import * as wakePrompt from './wake-prompt.js';
import { segmented, stepper, openBiberon } from './entries.js';
import * as sync from '../sync.js';
import * as store from '../store.js';
import {
  ongoing, nextBreast, lastEvent, lastSein, teteeStart, teteeSwitch, teteePause, teteeResume, teteeStop,
  teteeState, teteeSetStart, teteeSetEnd, keepSeconds, manualTetee, formatDuration, formatClock, formatChrono,
  atClockTime, MINUTE, toMs,
} from '../calc.js';

export const SEIN = { G: 'gauche', D: 'droit' };
export const SEIN_NOM = { G: 'Gauche', D: 'Droit' };
const iso = (ms) => new Date(ms).toISOString();

/** Bouton Repas (parents) : le chrono de la tétée en cours, sinon une seule feuille : un sein, ou le biberon. */
export async function openRepas(ctx) {
  const events = await store.listEvents(ctx.householdId);
  if (ongoing(events, 'tetee')) { openTeteeScreen(ctx); return; }

  const next = nextBreast(events);
  const last = lastSein(lastEvent(events, 'tetee'));
  const sheet = openSheet({ title: 'Repas', subtitle: 'Touche un sein pour lancer le chrono', testid: 'sheet-repas' });
  const card = (sein) => {
    const advised = sein === next;
    let sub = null;
    if (advised) sub = "l'autre côté";
    else if (sein === last) sub = 'dernier utilisé';
    return h('button', {
      type: 'button', class: 'pick', 'data-testid': `tetee-start-${sein}`, 'data-next': advised ? 'true' : null,
      'aria-label': `Sein ${SEIN[sein]}${advised ? ', conseillé' : ''}`,
      onclick: () => { sheet.close(); startTetee(ctx, sein); },
    },
    advised ? h('span', { class: 'pick-tag' }, 'Conseillé') : null,
    h('span', { class: 'pick-letter' }, sein),
    h('span', { class: 'pick-name' }, SEIN_NOM[sein]),
    sub ? h('span', { class: 'pick-sub' }, sub) : null);
  };

  sheet.body.append(
    h('div', { class: 'pick-row' }, card('G'), card('D')),
    h('button', {
      type: 'button', class: 'btn btn-repas-soft btn-tall btn-wide', 'data-testid': 'repas-biberon', onclick: () => openBiberon(ctx),
    }, icon('biberon', 26), 'Biberon'),
    h('button', {
      type: 'button', class: 'btn btn-soft btn-wide', 'data-testid': 'tetee-manuelle',
      onclick: () => openManualTetee(ctx),
    }, icon('horloge', 18), 'Noter une tétée passée'));
}

/** Lance une tétée, sauf si une autre est déjà en cours (lancée ailleurs), puis ouvre le chrono. */
export async function startTetee(ctx, sein) {
  if (ongoing(await store.listEvents(ctx.householdId), 'tetee')) { openTeteeScreen(ctx); return null; }
  const now = Date.now();
  const row = await sync.save({
    baby_id: ctx.babies[0].id, type: 'tetee', started_at: iso(now), data: teteeStart(sein, now),
  });
  openTeteeScreen(ctx);
  showToast({
    message: `Tétée commencée, sein ${SEIN[sein]}`,
    event: row,
    question: await wakePrompt.questionFor(ctx, row),
    onUndo: () => { wakePrompt.forget(row.id); return sync.softDelete(row.id); },
    onChangeTime: async (ms) => {
      const cur = await store.getEvent(row.id);
      if (cur) await sync.save({ id: row.id, ...teteeSetStart(cur, ms) });
    },
  });
  return row;
}

/** Commandes du chrono : changer de sein, pause, reprise, stop. */
export async function teteeAction(id, action) {
  const cur = await store.getEvent(id);
  if (!cur || cur.ended_at || cur.deleted_at) return;
  const now = Date.now();
  if (action === 'switch') return sync.save({ id, data: teteeSwitch(cur.data, now) });
  if (action === 'pause') return sync.save({ id, data: teteePause(cur.data, now) });
  if (action === 'resume') return sync.save({ id, data: teteeResume(cur.data, now) });
  if (action !== 'stop') return;

  const stopped = teteeStop(cur, now);
  const row = await sync.save({ id, ...stopped });
  const total = teteeState({ ...cur, ...stopped }, now).totalMs;
  showToast({
    message: `Tétée terminée : ${formatDuration(total)}`,
    event: row,
    baseMs: toMs(stopped.ended_at),
    // Annuler le stop : la tétée reprend telle qu'elle était (rien n'est supprimé).
    onUndo: () => sync.save({ id, ended_at: null, data: cur.data }),
    onChangeTime: async (ms) => {
      const latest = await store.getEvent(id);
      if (!latest) return ms;
      const fixed = teteeSetEnd(latest, keepSeconds(ms, toMs(latest.ended_at || stopped.ended_at), Date.now()));
      await sync.save({ id, ...fixed });
      return toMs(fixed.ended_at); // dans une pause : la fin du dernier sein
    },
  });
}

// ---------- écran « Tétée en cours » ----------

/**
 * Chrono plein écran de la tétée en cours, quel que soit le membre qui l'a lancée.
 * Un tap sur l'autre sein change de côté. Se referme tout seul quand la tétée se termine
 * (ici ou sur un autre téléphone). Mode garde : on regarde, on ne pilote pas.
 */
export function openTeteeScreen(ctx) {
  if (currentScreen() === 'tetee') return;
  let cur = null;
  const screen = openScreen({
    id: 'tetee', title: 'Tétée en cours',
    onClose: () => { stopChange(); clearInterval(timer); },
  });

  const total = h('p', { class: 'tt-total', 'data-chrono': 'total' });
  const lead = h('p', { class: 'sr-only', 'data-chrono': 'lead' });
  const since = h('p', { class: 'tt-since', 'data-chrono': 'since' });
  const side = (s) => {
    const badge = h('span', { class: 'tt-badge' });
    const time = h('span', { class: 'tt-time' });
    const btn = h('button', {
      type: 'button', class: 'tt-side', 'data-testid': `tt-side-${s}`, 'data-sein': s,
      onclick: () => tapSide(s),
    }, badge, h('span', { class: 'tt-letter' }, s), h('span', { class: 'tt-name' }, SEIN_NOM[s]), time);
    return { btn, badge, time };
  };
  const sides = { G: side('G'), D: side('D') };
  const hint = h('p', { class: 'tt-hint', hidden: true }, "Touche l'autre sein pour changer de côté");
  const pauseLabel = h('span', {});
  const pauseIcon = h('span', { class: 'tt-pause-icon' });
  const pause = h('button', {
    type: 'button', class: 'tt-btn tt-pause', onclick: () => cur && teteeAction(cur.id, st().paused ? 'resume' : 'pause'),
  }, pauseIcon, pauseLabel);
  const stop = h('button', {
    type: 'button', class: 'tt-btn tt-stop', 'data-testid': 'chrono-stop', onclick: () => cur && teteeAction(cur.id, 'stop'),
  }, icon('valider', 20, 2.4), 'Terminer');
  // Masqués jusqu'au premier rendu : on ne sait pas encore qui peut piloter.
  const actions = h('div', { class: 'tt-actions', hidden: true }, pause, stop);
  const readonly = h('p', { class: 'tt-hint', 'data-testid': 'chrono-readonly', hidden: true });

  const view = h('div', { class: 'tt', 'data-testid': 'chrono-screen', 'aria-live': 'off' },
    h('div', { class: 'tt-head' }, total, since, lead),
    h('div', { class: 'tt-sides' }, sides.G.btn, sides.D.btn),
    hint, readonly, actions);
  screen.body.append(view);

  const st = () => teteeState(cur, Date.now());
  const editable = () => cur && canEdit(ctx, cur);

  async function tapSide(s) {
    if (!editable()) return;
    const state = st();
    if (state.activeSein === s) return;
    // En pause : le même sein reprend, l'autre change de côté (et reprend).
    if (state.paused && lastSein(cur) === s) await teteeAction(cur.id, 'resume');
    else await teteeAction(cur.id, 'switch');
  }

  async function render() {
    const events = await store.listEvents(ctx.householdId);
    cur = ongoing(events, 'tetee');
    if (!cur) { screen.close(); return; }
    view.dataset.id = cur.id;
    const by = authorName(ctx, cur);
    since.textContent = `depuis ${formatClock(toMs(cur.started_at))}${by ? ` · lancée par ${by}` : ''}`;
    const can = canEdit(ctx, cur);
    actions.hidden = !can;
    hint.hidden = !can;
    readonly.hidden = can;
    readonly.textContent = `Tétée lancée par ${by || 'un parent'} : elle seule la pilote.`;
    for (const s of ['G', 'D']) sides[s].btn.disabled = !can;
    tick();
  }

  function tick() {
    if (!cur) return;
    const state = st();
    const shown = state.activeSein || lastSein(cur);
    view.dataset.state = state.paused ? 'paused' : 'running';
    total.textContent = formatChrono(state.totalMs);
    lead.textContent = state.paused ? 'Tétée en pause' : `Tétée en cours, sein ${SEIN[state.activeSein]}`;
    for (const s of ['G', 'D']) {
      const on = s === shown;
      sides[s].btn.dataset.on = String(on);
      sides[s].badge.textContent = on ? (state.paused ? 'En pause' : 'En cours') : 'Changer';
      sides[s].time.textContent = formatChrono(state[s]);
    }
    pause.dataset.testid = state.paused ? 'chrono-resume' : 'chrono-pause';
    pauseLabel.textContent = state.paused ? 'Reprendre' : 'Pause';
    pauseIcon.replaceChildren(icon(state.paused ? 'lecture' : 'pause', 20, 2.4));
  }

  const stopChange = sync.onChange(render);
  const timer = setInterval(tick, 1000);
  render();
}

// ---------- tétée oubliée ----------

/** Tétée oubliée : heure de début, premier sein, durée de chaque sein. */
export async function openManualTetee(ctx) {
  const next = nextBreast(await store.listEvents(ctx.householdId));
  const sheet = openSheet({ title: 'Tétée passée', subtitle: 'Pour une tétée faite sans le chrono.', testid: 'sheet-tetee-manuelle' });
  let first = next || 'G';
  let minFirst = 10;
  let minSecond = 10;
  const time = h('input', {
    type: 'time', class: 'input', value: formatClock(Date.now() - 45 * MINUTE),
    'aria-label': 'Heure de début', 'data-testid': 'tetee-manuelle-debut',
  });
  const firstLabel = () => `Sein ${SEIN[first]}`;
  const secondLabel = () => `Puis sein ${SEIN[first === 'G' ? 'D' : 'G']}`;
  const s1 = stepper(firstLabel(), minFirst, { max: 90, onChange: (v) => { minFirst = v; }, testid: 'tetee-manuelle-1' });
  const s2 = stepper(secondLabel(), minSecond, { max: 90, onChange: (v) => { minSecond = v; }, testid: 'tetee-manuelle-2' });
  const relabel = () => {
    s1.querySelector('.field-label').textContent = firstLabel();
    s2.querySelector('.field-label').textContent = secondLabel();
  };

  sheet.body.append(
    h('div', { class: 'field' }, h('p', { class: 'field-label' }, 'Début'), time),
    segmented('Commencé par', [['G', 'Gauche'], ['D', 'Droit']], first, (v) => { first = v; relabel(); }, 'tetee-premier'),
    s1, s2,
    h('button', {
      type: 'button', class: 'btn btn-primary btn-wide', 'data-testid': 'tetee-manuelle-ok',
      onclick: async () => {
        const now = Date.now();
        let startMs = atClockTime(now, time.value);
        if (startMs == null || minFirst + minSecond === 0) return;
        const dur = (minFirst + minSecond) * MINUTE;
        if (startMs + dur > now) startMs = now - dur; // jamais dans le futur
        const m = manualTetee(startMs, first, minFirst, minSecond);
        sheet.close();
        const row = await sync.save({ baby_id: ctx.babies[0].id, type: 'tetee', ...m });
        showToast({
          message: `Tétée de ${formatDuration(dur)} notée`,
          event: row,
          question: await wakePrompt.questionFor(ctx, row),
          onUndo: () => { wakePrompt.forget(row.id); return sync.softDelete(row.id); },
        });
      },
    }, 'Enregistrer'));
}
