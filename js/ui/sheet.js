// Clea & Nous — feuille qui monte du bas de l'écran (à portée de pouce) :
// poignée, titre + sous-titre, bouton rond « Fermer ».

import { h } from './dom.js';
import { icon } from './icons.js';
import { refreshStatusBar } from '../theme.js';

let current = null;

/**
 * Ouvre une feuille ; une seule à la fois.
 * @param {{ title: string, subtitle?: string, testid?: string, onClose?: () => void }} opts
 * @returns {{ body: HTMLElement, close: () => void, setTitle: (t: string) => void, setSubtitle: (t: string) => void }}
 */
export function openSheet({ title, subtitle, testid, onClose }) {
  current?.close();

  const heading = h('h2', { class: 'sheet-title', id: 'sheet-title' }, title);
  const sub = h('p', { class: 'sheet-sub', hidden: !subtitle }, subtitle || '');
  const closeBtn = h('button', { class: 'sheet-close round-btn', type: 'button', 'aria-label': 'Fermer' }, icon('fermer', 20, 2.2));
  const body = h('div', { class: 'sheet-body' });
  const panel = h('div', {
    class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sheet-title',
    'data-testid': testid || 'sheet',
  },
  h('div', { class: 'sheet-grab', 'aria-hidden': 'true' }),
  h('div', { class: 'sheet-head' }, h('div', { class: 'sheet-titles' }, heading, sub), closeBtn),
  body);
  const backdrop = h('div', { class: 'sheet-backdrop' });

  // Hauteur de la feuille : le toast se place juste au-dessus.
  const ro = new ResizeObserver(() => {
    document.documentElement.style.setProperty('--sheet-h', `${panel.offsetHeight}px`);
  });

  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const previousFocus = document.activeElement;

  function close() {
    if (current !== handle) return;
    current = null;
    ro.disconnect();
    document.documentElement.style.setProperty('--sheet-h', '0px');
    document.removeEventListener('keydown', onKey);
    panel.remove();
    backdrop.remove();
    refreshStatusBar(); // iOS 26 : sinon la barre d'état garde la teinte du voile
    previousFocus?.focus?.({ preventScroll: true });
    onClose?.();
  }

  backdrop.addEventListener('click', close);
  closeBtn.addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  document.body.append(backdrop, panel);
  ro.observe(panel);
  queueMicrotask(() => panel.querySelector('.sheet-body button')?.focus({ preventScroll: true }));

  const handle = {
    body,
    close,
    setTitle: (t) => { heading.textContent = t; },
    setSubtitle: (t) => { sub.textContent = t || ''; sub.hidden = !t; },
  };
  current = handle;
  return handle;
}

export const closeSheet = () => current?.close();
