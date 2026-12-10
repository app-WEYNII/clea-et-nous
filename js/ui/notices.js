// Clea & Nous — avis du serveur affichés à l'écran (sync.onNotice).
// Quand le serveur refuse ou neutralise une saisie, l'app le DIT (toast d'erreur) au lieu
// de revenir en silence à l'état précédent ; quand un sommeil / une tétée / un réveil était
// déjà en cours sur un autre téléphone, elle affiche celui-là et le précise.

import * as sync from '../sync.js';
import { showNotice } from './toast.js';
import { memberName } from './dom.js';
import { formatClock, toMs } from '../calc.js';

let stop = null;

const REFUS = {
  42501: "Tu n'as pas les droits pour cette saisie.",
  23505: 'Elle a déjà été enregistrée sur un autre téléphone.',
  23503: "La saisie visée n'existe plus.",
  23514: 'Une valeur a été refusée par le serveur.',
};

/** Message d'un avis, ou null s'il n'y a rien à dire. Pur (testé par les e2e). */
export function noticeMessage(ctx, n) {
  const by = memberName(ctx, n.row?.created_by);
  const name = ctx.babies?.[0]?.first_name || 'Bébé';
  if (n.kind === 'adopted') {
    const since = formatClock(toMs(n.row.started_at));
    const par = by ? ` · par ${by}` : '';
    if (n.row.type === 'sommeil') return { tone: 'info', message: `${name} dort déjà depuis ${since}${par}` };
    if (n.row.type === 'tetee') return { tone: 'info', message: `Une tétée est déjà en cours depuis ${since}${par}` };
    if (n.row.type === 'reveil') return { tone: 'info', message: `Réveil déjà noté à ${since}${par}` };
    return null;
  }
  if (n.kind === 'neutralized') {
    const pilotable = n.row.type === 'sommeil' || n.row.type === 'reveil';
    return {
      tone: 'error',
      message: 'Modification non enregistrée',
      detail: `Saisie ${by ? `de ${by}` : "d'un autre membre"} : seuls les parents${by ? ` ou ${by}` : ''} peuvent la changer.`
        + (pilotable ? " Un sommeil ou un réveil reste arrêtable par tous tant qu'il est en cours, et 15 min après." : ''),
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
