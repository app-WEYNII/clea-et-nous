// Clea & Nous — état de la synchro, dans l'en-tête : « 4 jours · tout est à jour ».
// « tout est à jour » / « hors ligne » / « 3 en attente » (libellés propres à l'affichage ;
// sync.js fournit l'état et le nombre de saisies en attente).

import * as sync from '../sync.js';

let unsubscribe = null;

/** Libellé court de l'en-tête. */
export function statusLabel({ state, pending }) {
  if (state === 'ok') return 'tout est à jour';
  if (!pending) return 'hors ligne';
  return state === 'offline' ? `hors ligne · ${pending} en attente` : `${pending} en attente`;
}

export function mountSyncStatus(el) {
  unmountSyncStatus();
  unsubscribe = sync.onStatus((s) => {
    el.textContent = statusLabel(s);
    el.dataset.state = s.state;
    el.dataset.realtime = s.realtime;
  });
}

export function unmountSyncStatus() {
  unsubscribe?.();
  unsubscribe = null;
}
