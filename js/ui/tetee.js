// Clea & Nous — tétée : lancement (2 taps), chrono partagé, saisie après coup.
// Le chrono se calcule toujours à partir des horodatages des segments, jamais d'un
// compteur : il est juste sur tous les téléphones, même après un écran verrouillé.

import { h } from './dom.js';
import { openSheet } from './sheet.js';
import { showToast } from './toast.js';
import { segmented, stepper } from './entries.js';
import * as sync from '../sync.js';
import * as store from '../store.js';
import {
  ongoing, nextBreast, teteeStart, teteeSwitch, teteePause, teteeResume, teteeStop,
  teteeState, teteeSetStart, teteeSetEnd, manualTetee, formatDuration, formatClock,
  atClockTime, MINUTE, toMs,
} from '../calc.js';

export const SEIN = { G: 'gauche', D: 'droit' };
const iso = (ms) => new Date(ms).toISOString();

/** Bouton Tétée : choix du sein (le conseillé en avant) ou saisie d'une tétée passée. */
export async function openTetee(ctx) {
  const events = await store.listEvents(ctx.householdId);
  if (ongoing(events, 'tetee')) {
    document.querySelector('[data-testid=chrono]')?.scrollIntoView({ behavior: 'smooth' });
    return;
  }
  const next = nextBreast(events);
  const sheet = openSheet({ title: 'Tétée', testid: 'sheet-tetee' });
  const start = (sein) => h('button', {
    type: 'button', class: 'choice choice-sein', 'data-testid': `tetee-start-${sein}`,
    'data-next': sein === next ? 'true' : null,
    onclick: () => { sheet.close(); startTetee(ctx, sein); },
  },
  h('span', { class: 'choice-main' }, `Sein ${SEIN[sein]}`),
  sein === next ? h('span', { class: 'choice-sub' }, 'conseillé') : null);

  sheet.body.append(
    h('div', { class: 'choices choices-2' }, start('G'), start('D')),
    h('button', {
      type: 'button', class: 'btn btn-link', 'data-testid': 'tetee-manuelle',
      onclick: () => openManualTetee(ctx, next),
    }, 'Noter une tétée passée'));
}

/** Lance une tétée, sauf si une autre est déjà en cours (lancée ailleurs). */
export async function startTetee(ctx, sein) {
  if (ongoing(await store.listEvents(ctx.householdId), 'tetee')) return null;
  const now = Date.now();
  const row = await sync.save({
    baby_id: ctx.babies[0].id, type: 'tetee', started_at: iso(now), data: teteeStart(sein, now),
  });
  showToast({
    message: `Tétée commencée, sein ${SEIN[sein]}`,
    event: row,
    onUndo: () => sync.softDelete(row.id),
    onChangeTime: async (ms) => {
      const cur = await store.getEvent(row.id);
      if (cur) await sync.save({ id: row.id, ...teteeSetStart(cur, ms) });
    },
  });
  return row;
}

/** Boutons du chrono : changer de sein, pause, reprise, stop. */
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
      if (latest) await sync.save({ id, ...teteeSetEnd(latest, ms) });
    },
  });
}

/** Tétée oubliée : heure de début, premier sein, durée de chaque sein. */
function openManualTetee(ctx, next) {
  const sheet = openSheet({ title: 'Tétée passée', testid: 'sheet-tetee-manuelle' });
  let first = next || 'G';
  let minFirst = 10;
  let minSecond = 10;
  const time = h('input', {
    type: 'time', class: 'time-input', value: formatClock(Date.now() - 45 * MINUTE),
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
          onUndo: () => sync.softDelete(row.id),
        });
      },
    }, 'Enregistrer'));
}
