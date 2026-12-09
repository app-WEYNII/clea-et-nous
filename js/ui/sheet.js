// Clea & Nous — panneau de saisie qui monte du bas de l'écran (à portée de pouce).

import { h } from './dom.js';

let current = null;

/**
 * Ouvre un panneau ; un seul à la fois.
 * @param {{ title: string, testid?: string, onClose?: () => void }} opts
 * @returns {{ body: HTMLElement, close: () => void, setTitle: (t: string) => void }}
 */
export function openSheet({ title, testid, onClose }) {
  current?.close();

  const heading = h('h2', { class: 'sheet-title', id: 'sheet-title' }, title);
  const closeBtn = h('button', { class: 'sheet-close', type: 'button', 'aria-label': 'Fermer' }, '×');
  const body = h('div', { class: 'sheet-body' });
  const panel = h('div', {
    class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sheet-title',
    'data-testid': testid || 'sheet',
  }, h('div', { class: 'sheet-head' }, heading, closeBtn), body);
  const backdrop = h('div', { class: 'sheet-backdrop' });

  // Hauteur du panneau : le toast se place juste au-dessus.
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
    previousFocus?.focus?.();
    onClose?.();
  }

  backdrop.addEventListener('click', close);
  closeBtn.addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  document.body.append(backdrop, panel);
  ro.observe(panel);
  panel.querySelector('button:not(.sheet-close)')?.focus({ preventScroll: true });

  const handle = { body, close, setTitle: (t) => { heading.textContent = t; } };
  current = handle;
  return handle;
}

export const closeSheet = () => current?.close();
