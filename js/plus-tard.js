// Clea & Nous — « Pas encore » sur un rappel (v34) : sa ligne se replie en pastille, sur CE téléphone.
// Rien n'est écrit en base : les autres téléphones et les notifications ne changent pas. La ligne
// revient au créneau suivant du rappel (calc.js › laterHides), ou en touchant la pastille ou la
// notification. État propre à l'appareil (comme le thème) : localStorage, jamais synchronisé.

const KEY = 'clea-et-nous-rappels-plus-tard'; // { [id du rappel]: instant du tap }
const KEEP = 2 * 86_400_000;                  // au-delà, un créneau est forcément passé
const listeners = new Set();
let front = null; // rappel redemandé (pastille ou notification) : il passe devant les autres

/** Rappels repliés : { [id]: instant du tap }. */
export function laterMap() {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; }
}

/** Rappel à montrer en premier s'il y en a plusieurs, ou null. */
export const frontReminder = () => front;

function save(map) {
  localStorage.setItem(KEY, JSON.stringify(map));
  for (const fn of listeners) fn();
}

/** « Pas encore » : la ligne de ce rappel se replie. */
export function notYet(id, nowMs = Date.now()) {
  if (front === id) front = null;
  const kept = Object.entries(laterMap()).filter(([, at]) => nowMs - at < KEEP);
  save({ ...Object.fromEntries(kept), [id]: nowMs });
}

/** La ligne de ce rappel revient, devant les autres. */
export function reopen(id) {
  front = id;
  const map = laterMap();
  delete map[id];
  save(map);
}

/** @returns {() => void} pour se désabonner */
export function onLaterChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
