// Clea & Nous — indicateur discret de synchronisation (haut de l'écran).
// « Synchronisé » / « Hors ligne » / « 3 en attente ».

import * as sync from '../sync.js';

let unsubscribe = null;

export function mountSyncStatus(el) {
  unmountSyncStatus();
  unsubscribe = sync.onStatus(({ state, label, realtime }) => {
    el.textContent = label;
    el.dataset.state = state;
    el.dataset.realtime = realtime;
  });
}

export function unmountSyncStatus() {
  unsubscribe?.();
  unsubscribe = null;
}
