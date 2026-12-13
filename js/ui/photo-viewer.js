// Clea & Nous — photo en grand : plein écran sur fond sombre.
// Fermeture par un tap, un balayage vers le bas ou Échap. Tamisée en mode nuit, comme partout.

import { h } from './dom.js';
import { refreshStatusBar } from '../theme.js';

let current = null;

/**
 * @param {string} url URL locale (blob:) de la photo
 * @param {string} name prénom, pour le texte alternatif
 */
export function openPhotoViewer(url, name) {
  current?.close();
  const img = h('img', { class: 'viewer-img', src: url, alt: `Photo de ${name}`, draggable: 'false' });
  const el = h('div', {
    class: 'viewer', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Photo de ${name}`, tabindex: '-1',
    'data-testid': 'photo-plein-ecran',
  }, img, h('p', { class: 'viewer-hint', 'aria-hidden': 'true' }, 'Touchez pour fermer'));
  const previousFocus = document.activeElement;

  // Balayage vers le bas : la photo suit le doigt ; au-delà de 80 px, elle se ferme.
  let startY = null;
  let dy = 0;
  let moved = false;
  el.addEventListener('pointerdown', (ev) => { startY = ev.clientY; dy = 0; moved = false; img.style.transition = 'none'; });
  el.addEventListener('pointermove', (ev) => {
    if (startY == null) return;
    dy = Math.max(0, ev.clientY - startY);
    if (dy > 6) moved = true;
    img.style.transform = `translateY(${dy}px)`;
    el.style.setProperty('--viewer-fade', String(Math.max(0.3, 1 - dy / 400)));
  });
  const release = () => {
    if (startY == null) return;
    startY = null;
    if (dy > 80) { close(); return; }
    img.style.transition = '';
    img.style.transform = '';
    el.style.removeProperty('--viewer-fade');
  };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
  el.addEventListener('click', () => { if (!moved) close(); });
  const onKey = (ev) => { if (ev.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);

  function close() {
    if (current !== handle) return;
    current = null;
    document.removeEventListener('keydown', onKey);
    el.remove();
    refreshStatusBar(); // iOS 26 : sinon la barre d'état reste noire
    previousFocus?.focus?.({ preventScroll: true });
  }
  const handle = { close };
  current = handle;
  document.body.append(el);
  el.focus({ preventScroll: true });
  return handle;
}

export const closePhotoViewer = () => current?.close();
