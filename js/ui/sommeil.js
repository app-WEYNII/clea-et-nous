// Clea & Nous — sommeil : un seul bouton, « Dodo » quand elle est éveillée, « Réveillée » quand elle
// dort. Un réveil termine le dodo ; si elle se rendort, « Dodo » en commence un autre.
// Jusqu'à la v38, « Réveillée » ouvrait un réveil sans clore le sommeil : un tel sommeil peut être
// resté ouvert. « Dodo » le termine alors à l'heure de ce réveil AVANT de créer le nouveau : la base
// n'accepte qu'un sommeil ouvert par bébé, et la file d'envoi garde l'ordre des saisies.
// Tout membre (garde comprise) termine un sommeil en cours, quel que soit son auteur ; le serveur
// l'autorise tant qu'il est en cours et 15 min après (voir events_before_write).

import { showToast } from './toast.js';
import * as sync from '../sync.js';
import * as store from '../store.js';
import { sleepNow, sleepKind, toMs, endSleepPlan, formatClock, nightOf } from '../calc.js';

const iso = (ms) => new Date(ms).toISOString();
export const babyName = (ctx) => ctx.babies[0]?.first_name || 'Bébé';

/** kind n'est plus lu : il reste écrit, selon l'heure de début, pour les téléphones encore en v38. */
export function legacyKind(ctx, startMs) {
  const { start, end } = nightOf(ctx.household);
  return { kind: sleepKind(startMs, start, end), kind_manuel: false };
}

/** Dodo (elle s'endort) ou Réveillée (fin du dodo en cours). */
export async function toggleSommeil(ctx) {
  const events = await store.listEvents(ctx.householdId);
  const now = Date.now();
  const { current, last, sleep } = sleepNow(events, now);
  if (current) return endSleep(ctx, sleep, { events });
  if (sleep) await closeSleep(sleep, events, now); // réveil resté ouvert (v38)

  const row = await sync.save({
    baby_id: ctx.babies[0].id, type: 'sommeil', started_at: iso(now), data: legacyKind(ctx, now),
  });
  showToast({
    message: `${babyName(ctx)} s'endort`,
    event: row,
    onUndo: () => sync.softDelete(row.id),
    onChangeTime: async (ms) => {
      const startMs = Math.max(ms, last?.endMs ?? ms); // pas avant son dernier réveil
      const latest = await store.getEvent(row.id);
      await sync.save({ id: row.id, started_at: iso(startMs), data: { ...latest?.data, ...legacyKind(ctx, startMs) } });
      return startMs;
    },
  });
  return row;
}

/** Clôt un sommeil (endSleepPlan) ; un réveil resté ouvert est retiré : il est devenu la fin. */
async function closeSleep(sleep, events, now, atMs = now) {
  const { endedMs, removeWakingId } = endSleepPlan(sleep, events, now, atMs);
  const row = await sync.save({ id: sleep.id, ended_at: iso(endedMs) });
  if (removeWakingId) await sync.softDelete(removeWakingId);
  return { row, endedMs, removeWakingId };
}

/**
 * Réveillée : le dodo se termine maintenant, ou à atMs (l'heure de la saisie, si elle a répondu
 * « oui » à « Elle est réveillée ? »).
 */
export async function endSleep(ctx, sleep, { events = null, atMs = null } = {}) {
  const now = Date.now();
  const { row, endedMs, removeWakingId } = await closeSleep(sleep, events || await store.listEvents(ctx.householdId), now, atMs ?? now);
  showToast({
    message: atMs == null ? `${babyName(ctx)} se réveille` : `${babyName(ctx)} réveillée à ${formatClock(endedMs)}`,
    event: row,
    baseMs: endedMs,
    onUndo: async () => { // elle dort toujours
      await sync.save({ id: sleep.id, ended_at: null });
      if (removeWakingId) await sync.save({ id: removeWakingId, deleted_at: null });
    },
    onChangeTime: async (ms) => {
      const end = Math.min(Math.max(ms, toMs(sleep.started_at)), Date.now());
      await sync.save({ id: sleep.id, ended_at: iso(end) });
      return end;
    },
  });
  return row;
}
