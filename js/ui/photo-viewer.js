// Clea & Nous — photo en grand : plein écran sur fond sombre, avec sa légende s'il y en a une.
// Fermeture par un tap, un balayage vers le bas ou Échap. Plusieurs photos (un souvenir) :
// balayage gauche / droite, flèches du clavier ou boutons. Tamisée en mode nuit, comme partout.

import { h } from './dom.js';
import { icon } from './icons.js';
import { refreshStatusBar } from '../theme.js';

let current = null;
const SWIPE = 60; // px à parcourir pour changer de photo
const CLOSE = 80; // px vers le bas pour fermer

/**
 * @param {{ alt: string, caption?: string, url?: string, sources?: (() => Promise<string|null>)[] }[]} photos
 *   url : adresse locale (blob:) déjà connue ; sources : à essayer dans l'ordre, chacune
 *   remplace la précédente (la vignette, puis la photo entière)
 * @param {number} [start] photo ouverte en premier
 */
export function openPhotoViewer(photos, start = 0) {
  current?.close();
  const many = photos.length > 1;
  let index = start;
  const img = h('img', { class: 'viewer-img', draggable: 'false', 'data-testid': 'photo-grande' });
  const caption = h('p', { class: 'viewer-caption', 'data-testid': 'photo-legende' });
  const counter = h('span', { class: 'viewer-count', 'data-testid': 'photo-compteur' });
  const arrow = (step, iconName, label, testid) => h('button', {
    type: 'button', class: 'viewer-arrow', 'aria-label': label, 'data-testid': testid,
    onclick: (ev) => { ev.stopPropagation(); go(step); },
  }, icon(iconName, 22, 2.2));
  const prev = arrow(-1, 'retour', 'Photo précédente', 'photo-precedente');
  const next = arrow(1, 'suivant', 'Photo suivante', 'photo-suivante');
  const el = h('div', {
    class: 'viewer', role: 'dialog', 'aria-modal': 'true', tabindex: '-1', 'data-testid': 'photo-plein-ecran',
  },
  img,
  h('div', { class: 'viewer-foot' },
    h('div', { 'aria-live': 'polite' }, caption, many ? h('span', { class: 'sr-only', 'data-viewer': 'position' }) : null),
    many
      ? h('div', { class: 'viewer-nav' }, prev, counter, next)
      : h('p', { class: 'viewer-hint', 'aria-hidden': 'true' }, 'Touchez pour fermer')));
  const previousFocus = document.activeElement;

  /** Affiche la photo `index` ; elle arrive du côté où l'on va (0 : sur place). */
  function show(from = 0) {
    const p = photos[index];
    const mine = index;
    el.setAttribute('aria-label', p.alt);
    img.alt = p.alt;
    caption.textContent = p.caption || '';
    counter.textContent = `${index + 1} / ${photos.length}`;
    if (many) el.querySelector('[data-viewer=position]').textContent = `Photo ${index + 1} sur ${photos.length}`;
    prev.disabled = index === 0;
    next.disabled = index === photos.length - 1;
    img.dataset.index = String(index);
    const set = (url) => { if (url && current === handle && index === mine) img.src = url; };
    img.removeAttribute('src');
    if (p.url) img.src = p.url;
    (async () => { for (const load of p.sources || []) set(await load()); })();
    if (from) {
      img.style.transition = 'none';
      img.style.transform = `translateX(${from * 40}vw)`;
      img.getBoundingClientRect(); // position de départ prise en compte avant l'animation
    }
    img.style.transition = '';
    img.style.transform = '';
  }
  function go(step) {
    if (!photos[index + step]) return;
    index += step;
    show(step);
  }

  // Le doigt : vertical (vers le bas) = fermer, horizontal = changer de photo. Le premier
  // mouvement net décide de l'axe, jusqu'au lâcher.
  let at = null; // { x, y } : point de départ
  let axis = null;
  let dx = 0;
  let dy = 0;
  let moved = false;
  el.addEventListener('pointerdown', (ev) => {
    if (ev.target.closest('button')) return;
    at = { x: ev.clientX, y: ev.clientY };
    axis = null; dx = 0; dy = 0; moved = false;
    img.style.transition = 'none';
  });
  el.addEventListener('pointermove', (ev) => {
    if (!at) return;
    dx = ev.clientX - at.x;
    dy = ev.clientY - at.y;
    if (!axis && Math.max(Math.abs(dx), Math.abs(dy)) > 6) { axis = many && Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'; moved = true; }
    if (axis === 'x') {
      const edge = !photos[index + (dx < 0 ? 1 : -1)]; // au bout : la photo résiste
      img.style.transform = `translateX(${edge ? dx / 4 : dx}px)`;
    } else if (axis === 'y') {
      img.style.transform = `translateY(${Math.max(0, dy)}px)`;
      el.style.setProperty('--viewer-fade', String(Math.max(0.3, 1 - Math.max(0, dy) / 400)));
    }
  });
  const release = (ev) => {
    if (!at) return;
    at = null;
    el.style.removeProperty('--viewer-fade');
    if (ev.type === 'pointerup' && axis === 'y' && dy > CLOSE) { close(); return; }
    img.style.transition = '';
    img.style.transform = '';
    if (ev.type === 'pointerup' && axis === 'x' && Math.abs(dx) > SWIPE) go(dx < 0 ? 1 : -1);
  };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
  el.addEventListener('click', () => { if (!moved) close(); });
  const onKey = (ev) => {
    if (ev.key === 'Escape') { ev.stopImmediatePropagation(); close(); } // la feuille dessous reste ouverte
    if (ev.key === 'ArrowLeft') go(-1);
    if (ev.key === 'ArrowRight') go(1);
  };
  document.addEventListener('keydown', onKey, true);

  function close() {
    if (current !== handle) return;
    current = null;
    document.removeEventListener('keydown', onKey, true);
    el.remove();
    refreshStatusBar(); // iOS 26 : sinon la barre d'état reste noire
    previousFocus?.focus?.({ preventScroll: true });
  }
  const handle = { close };
  current = handle;
  show();
  document.body.append(el);
  el.focus({ preventScroll: true });
  return handle;
}

export const closePhotoViewer = () => current?.close();
