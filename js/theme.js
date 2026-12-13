// Clea & Nous — thème jour / nuit.
// Choix mémorisé par appareil : 'auto' (plage nuit du foyer), 'jour' ou 'nuit'.
// Le script en tête de index.html applique le thème AVANT le premier affichage
// (pas de flash blanc à 3 h du matin) ; ce module le tient ensuite à jour.

import { isNightTime } from './calc.js';

const MODE_KEY = 'clea-et-nous-theme';           // 'auto' | 'jour' | 'nuit'
const RANGE_KEY = 'clea-et-nous-plage-nuit';     // « 20:00-07:00 », relu par le script de tête
const DEFAULT_RANGE = { night_start: '20:00', night_end: '07:00' };
const BAR_COLORS = { jour: '#F6F1EA', nuit: '#000000' };

let household = null;
let timer = null;
let lastTheme = null;

export const getThemeMode = () => localStorage.getItem(MODE_KEY) || 'auto';

export function setThemeMode(mode) {
  localStorage.setItem(MODE_KEY, mode);
  applyTheme();
}

/** Démarre le suivi automatique (réévalué chaque minute et au retour au premier plan). */
export function startTheme(h) {
  setHousehold(h);
  clearInterval(timer);
  timer = setInterval(applyTheme, 60_000);
  document.removeEventListener('visibilitychange', applyTheme);
  document.addEventListener('visibilitychange', applyTheme);
}

/** Le foyer a changé (plage nuit modifiée) ou n'est pas encore connu (null). */
export function setHousehold(h) {
  household = h;
  if (h) localStorage.setItem(RANGE_KEY, `${h.night_start.slice(0, 5)}-${h.night_end.slice(0, 5)}`);
  applyTheme();
}

export function applyTheme() {
  const mode = getThemeMode();
  const range = household || DEFAULT_RANGE;
  const night = mode === 'nuit' || (mode === 'auto' && isNightTime(Date.now(), range.night_start, range.night_end));
  const theme = night ? 'nuit' : 'jour';
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR_COLORS[theme]);
  if (theme !== lastTheme) { lastTheme = theme; refreshStatusBar(); }
  return theme;
}

/**
 * Fait relire à Safari (iOS 26) la couleur de la barre d'état. Il ne suit plus theme-color : il
 * prend le fond de l'élément fixe collé en haut de l'écran, et ne le relit pas toujours quand ce
 * fond ou l'élément du dessus change (voile d'une feuille retiré, thème changé). Une bande neuve
 * (clone, même id) le force. À appeler après la fermeture de tout voile plein écran.
 */
export function refreshStatusBar() {
  requestAnimationFrame(() => {
    const strip = document.getElementById('statusbar-tint');
    strip?.replaceWith(strip.cloneNode(false));
  });
}
