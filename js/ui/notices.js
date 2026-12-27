// Clea & Nous — avis du serveur affichés à l'écran (sync.onNotice).
// Quand le serveur refuse ou neutralise une saisie, l'app le DIT (toast d'erreur) au lieu
// de revenir en silence à l'état précédent ; quand un sommeil / une tétée / un réveil était
// déjà en cours sur un autre téléphone, elle affiche celui-là et le précise.

import * as sync from '../sync.js';
import { showNotice } from './toast.js';
import { memberName } from './dom.js';
import { formatClock, toMs, neutralizedDetail, doneBy } from '../calc.js';

let stop = null;

const REFUS = {
  42501: "Tu n'as pas les droits pour cette saisie.",
  23505: 'Elle a déjà été enregistrée sur un autre téléphone.',
  23503: "La saisie visée n'existe plus.",
  23514: 'Une valeur a été refusée par le serveur.',
};

/** Message d'un avis, ou null s'il n'y a rien à dire. Pur (testé par les e2e). */
export function noticeMessage(ctx, n) {
  const by = memberName(ctx, n.row?.created_by); // l'auteur : c'est lui qui a les droits
  const name = ctx.babies?.[0]?.first_name || 'Bébé';
  if (n.kind === 'adopted') {
    const since = formatClock(toMs(n.row.started_at));
    const doer = memberName(ctx, doneBy(n.row, ctx.members));
    const par = doer ? ` · par ${doer}` : '';
    if (n.row.type === 'sommeil') return { tone: 'info', message: `${name} dort déjà depuis ${since}${par}` };
    if (n.row.type === 'tetee') return { tone: 'info', message: `Une tétée est déjà en cours depuis ${since}${par}` };
    if (n.row.type === 'reveil') return { tone: 'info', message: `Réveil déjà noté à ${since}${par}` };
    if (n.row.type === 'rappel_saute') {
      const label = ctx.reminders?.find((r) => r.id === n.row.data?.reminder_id)?.label || 'Ce rappel';
      return { tone: 'info', message: `${label} : « pas aujourd'hui » déjà noté${par}` };
    }
    return null;
  }
  if (n.kind === 'neutralized') {
    // Parent ou auteur : la neutralisation vient d'un champ figé, pas d'un manque de droits.
    const allowed = ctx.role === 'parent' || n.row.created_by === ctx.userId;
    return {
      tone: 'error',
      message: 'Modification non enregistrée',
      detail: neutralizedDetail({ keys: n.keys, allowed, by, type: n.row.type }),
    };
  }
  if (n.kind === 'refused') {
    return { tone: 'error', message: 'Saisie non enregistrée', detail: REFUS[n.code] || 'Le serveur a refusé cette saisie.' };
  }
  return null;
}

/** Branche l'affichage des avis ; getCtx renvoie le contexte courant du foyer. */
export function mountNotices(getCtx) {
  stop?.();
  stop = sync.onNotice((n) => {
    const m = noticeMessage(getCtx(), n);
    if (m) showNotice(m);
  });
}

export function unmountNotices() { stop?.(); stop = null; }
