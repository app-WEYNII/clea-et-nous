// Clea & Nous — pastille de synchro dans l'en-tête :
// point vert « Synchronisé », orange « Hors ligne » ou « 3 en attente ».

import * as sync from '../sync.js';

let unsubscribe = null;

/** Libellé de la pastille : les saisies en attente priment sur « Hors ligne ». */
export function statusLabel({ state, pending }) {
  if (pending) return `${pending} en attente`;
  return state === 'offline' ? 'Hors ligne' : 'Synchronisé';
}

/** @param {HTMLElement} el pastille contenant un .sync-label */
export function mountSyncStatus(el) {
  unmountSyncStatus();
  const label = el.querySelector('.sync-label') || el;
  unsubscribe = sync.onStatus((s) => {
    label.textContent = statusLabel(s);
    el.dataset.state = s.state;
    el.dataset.realtime = s.realtime;
  });
}

export function unmountSyncStatus() {
  unsubscribe?.();
  unsubscribe = null;
}
