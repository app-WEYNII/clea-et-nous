// Clea & Nous — écran plein (historique, réglages) posé au-dessus de l'accueil.
// Le bouton « retour » d'Android et le geste retour d'iOS le referment : une entrée
// est ajoutée à l'historique du navigateur à l'ouverture.

import { h } from './dom.js';
import { closeSheet } from './sheet.js';

let current = null;

window.addEventListener('popstate', () => {
  if (current && history.state?.screen !== current.id) current.remove();
});

/**
 * @param {{ id: string, title: string, onClose?: () => void }} opts
 * @returns {{ body: HTMLElement, setTitle: (t: string) => void, close: () => void }}
 */
export function openScreen({ id, title, onClose }) {
  if (current) current.remove();
  closeSheet();

  const heading = h('h2', { class: 'screen-title', id: `screen-${id}-title` }, title);
  const body = h('div', { class: 'screen-body' });
  const back = h('button', { type: 'button', class: 'btn screen-back', 'data-testid': 'screen-back' }, 'Retour');
  const el = h('section', {
    class: 'screen', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `screen-${id}-title`,
    'data-testid': `screen-${id}`,
  }, h('header', { class: 'screen-head' }, back, heading), body);

  const handle = {
    id,
    remove() {
      if (current !== handle) return;
      current = null;
      el.remove();
      document.body.classList.remove('has-screen');
      onClose?.();
    },
    close() {
      if (history.state?.screen === id) history.back(); // déclenche popstate → remove
      else handle.remove();
    },
    setTitle(t) { heading.textContent = t; },
    body,
  };
  back.addEventListener('click', handle.close);

  history.pushState({ screen: id }, '');
  document.body.append(el);
  document.body.classList.add('has-screen');
  current = handle;
  back.focus({ preventScroll: true });
  return handle;
}

export const closeScreen = () => current?.remove();
