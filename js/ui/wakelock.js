// Clea & Nous — garder l'écran allumé pendant une tétée en cours (Wake Lock).
// Testé avant usage : absent sur les anciens Safari, refusé parfois (économie d'énergie).
// Le verrou tombe quand l'app passe en arrière-plan : on le redemande au retour.

let wanted = false;
let lock = null;
let requesting = false;

function mark() {
  document.body.dataset.wakelock = wanted ? (lock ? 'on' : 'demande') : 'off';
}

async function acquire() {
  if (!wanted || lock || requesting || document.visibilityState !== 'visible') return;
  if (!('wakeLock' in navigator)) return;
  requesting = true;
  try {
    const l = await navigator.wakeLock.request('screen');
    if (!wanted) { l.release().catch(() => {}); return; }
    lock = l;
    lock.addEventListener('release', () => { lock = null; mark(); });
  } catch { /* refusé (batterie faible, onglet masqué…) : pas grave */ }
  finally { requesting = false; mark(); }
}

/** Demande (true) ou relâche (false) le maintien de l'écran allumé. */
export function keepAwake(on) {
  if (on === wanted && (!on || lock || requesting)) { mark(); return; }
  wanted = on;
  mark();
  if (on) acquire();
  else if (lock) { const l = lock; lock = null; l.release().catch(() => {}); mark(); }
}

document.addEventListener('visibilitychange', acquire);
