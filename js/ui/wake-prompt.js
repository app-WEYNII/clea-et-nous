// Clea & Nous — « Sommeil en cours : elle est réveillée ? » après une tétée, un biberon, une
// couche ou un bain noté pendant un sommeil (sans réveil ouvert).
// La question est posée dans le toast de la saisie (10 s). Sans réponse, elle prend la place de la
// ligne de sommeil sur CE téléphone (« Elle est réveillée ? · saisie à 03:12 · Oui / Non ») jusqu'à
// une réponse, la fin du sommeil, l'annulation de la saisie ou un réveil noté ailleurs.
// État propre à l'appareil (comme le thème) : localStorage, jamais synchronisé.

import * as store from '../store.js';
import { wakingPrompt, pendingWakingPrompt, suggestsAwake, toMs } from '../calc.js';
import { startWaking } from './sommeil.js';

const KEY = 'clea-et-nous-wake-prompt';
let asking = null; // id de la saisie dont le toast pose la question en ce moment

function read() {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
}
function write(p) {
  if (p) localStorage.setItem(KEY, JSON.stringify(p)); else localStorage.removeItem(KEY);
}

/**
 * Après une saisie : faut-il demander ? Si oui, mémorise la question (elle remplace une
 * éventuelle question plus ancienne) et renvoie l'option `question` du toast ; sinon null.
 */
export async function questionFor(ctx, row) {
  if (!suggestsAwake(row)) return null;
  const events = await store.listEvents(ctx.householdId);
  const sleep = wakingPrompt(events, toMs(row.started_at), Date.now());
  if (!sleep) return null;
  write({ householdId: ctx.householdId, sleepId: sleep.id, eventId: row.id });
  asking = row.id;
  return {
    text: 'Sommeil en cours : elle est réveillée ?',
    yes: { label: 'Noter un réveil', testid: 'toast-wake-yes', run: () => answer(ctx, true) },
    no: { label: 'Non, elle dort', testid: 'toast-wake-no', run: () => answer(ctx, false) },
    // Toast fermé sans réponse : la question passe dans le bloc du bas.
    onClose: () => { if (asking === row.id) asking = null; },
  };
}

/** Question en attente pour le bloc du bas : { sleep, atMs } ou null (le toast la pose encore). */
export function pending(ctx, events, nowMs) {
  const p = read();
  if (!p || p.householdId !== ctx.householdId) return null;
  const live = pendingWakingPrompt(events, p, nowMs);
  if (!live) {
    // Effacée seulement si on SAIT qu'elle n'a plus lieu d'être (réponse ailleurs, sommeil
    // fini, saisie annulée) : sommeil et saisie présents en local. Liste encore incomplète
    // (premier rendu après une réouverture) : on garde la question.
    const known = events.some((e) => e.id === p.sleepId) && events.some((e) => e.id === p.eventId);
    if (known) write(null);
    return null;
  }
  return asking === p.eventId ? null : live;
}

/** Oui : un réveil ouvert démarre à l'heure de la saisie. Non : on oublie la question. */
export async function answer(ctx, yes) {
  const p = read();
  write(null);
  asking = null;
  if (!yes || !p) return;
  const live = pendingWakingPrompt(await store.listEvents(ctx.householdId), p, Date.now());
  if (live) await startWaking(ctx, live.sleep, live.atMs);
}

/** La saisie vient d'être annulée depuis son toast : plus de question. */
export function forget(eventId) {
  const p = read();
  if (p?.eventId === eventId) write(null);
  if (asking === eventId) asking = null;
}
