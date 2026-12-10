// Clea & Nous — sommeil : un seul bouton qui bascule « s'endort » / « se réveille ».
// Sieste ou nuit : déduit de l'heure d'endormissement et de la plage nuit du foyer,
// sauf si on l'a choisi à la main (kind_manuel : true fige la valeur).

import { h } from './dom.js';
import { icon } from './icons.js';
import { openSheet } from './sheet.js';
import { segmented } from './entries.js';
import { showToast } from './toast.js';
import * as sync from '../sync.js';
import * as store from '../store.js';
import { ongoing, sleepKind, toMs, formatClock } from '../calc.js';

const iso = (ms) => new Date(ms).toISOString();
export const babyName = (ctx) => ctx.babies[0]?.first_name || 'Bébé';
export const KIND_LABEL = { sieste: 'Sieste', nuit: 'Nuit' };

export async function toggleSommeil(ctx) {
  const cur = ongoing(await store.listEvents(ctx.householdId), 'sommeil');
  const now = Date.now();
  const { night_start: ns, night_end: ne } = ctx.household;

  if (cur) {
    const row = await sync.save({ id: cur.id, ended_at: iso(now) });
    showToast({
      message: `${babyName(ctx)} se réveille`,
      event: row,
      baseMs: now,
      onUndo: () => sync.save({ id: cur.id, ended_at: null }), // elle dort toujours
      onChangeTime: (ms) => sync.save({ id: cur.id, ended_at: iso(Math.max(ms, toMs(cur.started_at))) }),
    });
    return row;
  }

  // Sieste ou nuit : choisi d'après la plage nuit du foyer ; le toast permet de changer.
  const kind = sleepKind(now, ns, ne);
  const row = await sync.save({
    baby_id: ctx.babies[0].id, type: 'sommeil', started_at: iso(now),
    data: { kind, kind_manuel: false },
  });
  const other = kind === 'nuit' ? 'sieste' : 'nuit';
  showToast({
    message: `${KIND_LABEL[kind]} commencée`,
    event: row,
    extra: {
      label: `Changer en ${other}`,
      testid: 'toast-kind',
      run: async () => { await setSleepKind(row.id, other); return `${KIND_LABEL[other]} commencée`; },
    },
    onUndo: () => sync.softDelete(row.id),
    onChangeTime: async (ms) => {
      const latest = await store.getEvent(row.id);
      const data = latest?.data?.kind_manuel ? latest.data : { ...latest?.data, kind: sleepKind(ms, ns, ne) };
      await sync.save({ id: row.id, started_at: iso(ms), data });
    },
  });
  return row;
}

/** Choix manuel sieste / nuit : figé ensuite (kind_manuel). */
export async function setSleepKind(id, kind) {
  const cur = await store.getEvent(id);
  if (cur) await sync.save({ id, data: { ...cur.data, kind, kind_manuel: true } });
}

/** Carte Sommeil touchée pendant qu'elle dort : sieste ou nuit, et réveil. */
export function openSommeilSheet(ctx, sleeping) {
  const name = babyName(ctx);
  const sheet = openSheet({
    title: `${name} dort`,
    subtitle: `Endormie à ${formatClock(toMs(sleeping.started_at))}`,
    testid: 'sheet-sommeil',
  });
  sheet.body.append(
    segmented('Type de sommeil', [['sieste', 'Sieste'], ['nuit', 'Nuit']], sleeping.data?.kind === 'nuit' ? 'nuit' : 'sieste',
      (kind) => setSleepKind(sleeping.id, kind), 'sleep-kind'),
    h('button', {
      type: 'button', class: 'btn btn-sommeil btn-wide btn-tall', 'data-testid': 'sleep-wake',
      onclick: () => { sheet.close(); toggleSommeil(ctx); },
    }, icon('soleil', 22), `${name} se réveille`));
}
