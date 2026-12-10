// Clea & Nous — sommeil : un seul bouton qui bascule « s'endort » / « se réveille » (Terminer),
// et, pendant le sommeil, des réveils notés SANS le clore : « Réveillée » puis « Rendormie ».
// Sieste ou nuit : déduit de l'heure d'endormissement et de la plage nuit du foyer,
// sauf si on l'a choisi à la main (kind_manuel : true fige la valeur).
// Tout membre (garde comprise) pilote un sommeil en cours, quel que soit son auteur ; le
// serveur l'autorise tant qu'il est en cours et 15 min après (voir events_before_write).

import { showToast } from './toast.js';
import * as sync from '../sync.js';
import * as store from '../store.js';
import { ongoing, sleepKind, toMs, endSleepPlan, openWaking, formatClock } from '../calc.js';

const iso = (ms) => new Date(ms).toISOString();
export const babyName = (ctx) => ctx.babies[0]?.first_name || 'Bébé';
export const KIND_LABEL = { sieste: 'Sieste', nuit: 'Nuit' };

/** Dodo (elle s'endort) ou Réveil (Terminer le sommeil en cours). */
export async function toggleSommeil(ctx) {
  const events = await store.listEvents(ctx.householdId);
  const cur = ongoing(events, 'sommeil');
  if (cur) return endSleep(ctx, cur, events);

  // Sieste ou nuit : choisi d'après la plage nuit du foyer ; le toast permet de changer.
  const now = Date.now();
  const { night_start: ns, night_end: ne } = ctx.household;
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

/**
 * Terminer le sommeil : à maintenant ; si elle est réveillée (réveil ouvert), à l'heure de
 * ce réveil, qui est alors retiré (elle ne s'est pas rendormie).
 */
export async function endSleep(ctx, sleep, events) {
  const all = events || await store.listEvents(ctx.householdId);
  const { endedMs, removeWakingId } = endSleepPlan(sleep, all, Date.now());
  const row = await sync.save({ id: sleep.id, ended_at: iso(endedMs) });
  if (removeWakingId) await sync.softDelete(removeWakingId);
  showToast({
    message: `${babyName(ctx)} se réveille`,
    event: row,
    baseMs: endedMs,
    onUndo: async () => { // elle dort toujours (et le réveil retiré revient)
      await sync.save({ id: sleep.id, ended_at: null });
      if (removeWakingId) await sync.save({ id: removeWakingId, deleted_at: null });
    },
    onChangeTime: (ms) => sync.save({ id: sleep.id, ended_at: iso(Math.max(ms, toMs(sleep.started_at))) }),
  });
  return row;
}

/**
 * « Réveillée » : un réveil s'ouvre pendant le sommeil, qui continue. atMs : heure de début
 * (celle d'une saisie, « elle est réveillée ? ») ; par défaut maintenant.
 */
export async function startWaking(ctx, sleep, atMs = null) {
  const existing = openWaking(await store.listEvents(ctx.householdId), sleep, Date.now());
  if (existing) return existing; // déjà réveillée (noté ailleurs) : rien à faire
  const now = Date.now();
  const startMs = Math.min(Math.max(atMs ?? now, toMs(sleep.started_at)), now);
  const row = await sync.save({
    baby_id: sleep.baby_id, type: 'reveil', started_at: iso(startMs),
    data: { cible: sleep.id },
  });
  showToast({
    message: atMs == null ? 'Réveil noté' : `Réveil noté à ${formatClock(startMs)}`,
    event: row,
    onUndo: () => sync.softDelete(row.id),
    onChangeTime: (ms) => sync.save({ id: row.id, started_at: iso(Math.min(Math.max(ms, toMs(sleep.started_at)), Date.now())) }),
  });
  return row;
}

/** « Rendormie » : le réveil ouvert se ferme, le sommeil continue. */
export async function resumeSleep(ctx, waking) {
  const now = Date.now();
  const row = await sync.save({ id: waking.id, ended_at: iso(Math.max(now, toMs(waking.started_at))) });
  showToast({
    message: `${babyName(ctx)} s'est rendormie`,
    event: row,
    baseMs: now,
    onUndo: () => sync.save({ id: waking.id, ended_at: null }),
    onChangeTime: (ms) => sync.save({ id: waking.id, ended_at: iso(Math.min(Math.max(ms, toMs(waking.started_at)), Date.now())) }),
  });
  return row;
}

/** Choix manuel sieste / nuit : figé ensuite (kind_manuel). */
export async function setSleepKind(id, kind) {
  const cur = await store.getEvent(id);
  if (cur) await sync.save({ id, data: { ...cur.data, kind, kind_manuel: true } });
}
