// Clea & Nous — écran plein (tétée en cours, journée, réglages) posé au-dessus de l'accueil.
// En-tête : bouton rond « retour », titre centré. Le bouton « retour » d'Android et le
// geste retour d'iOS le referment : une entrée est ajoutée à l'historique du navigateur. Chaque
// ouverture a sa propre clé : le même écran peut déjà être dans l'historique (Stats › Repas, retour,
// Stats), et son nom seul ferait ignorer le premier retour.

import { h } from './dom.js';
import { icon } from './icons.js';
import { closeSheet } from './sheet.js';

let current = null;

window.addEventListener('popstate', () => {
  if (current && history.state?.key !== current.key) current.remove();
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
  const back = h('button', {
    type: 'button', class: 'round-btn screen-back', 'aria-label': "Retour à l'accueil", 'data-testid': 'screen-back',
  }, icon('retour', 22, 2.2));
  const el = h('section', {
    class: 'screen', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `screen-${id}-title`,
    'data-testid': `screen-${id}`, 'data-screen': id,
  }, h('div', { class: 'screen-inner' },
    h('header', { class: 'screen-head' }, back, heading, h('span', { class: 'screen-head-end', 'aria-hidden': 'true' })),
    body));

  const key = crypto.randomUUID();
  const handle = {
    id,
    key,
    remove() {
      if (current !== handle) return;
      current = null;
      el.remove();
      document.body.classList.remove('has-screen');
      onClose?.();
    },
    close() {
      if (history.state?.key === key) history.back(); // déclenche popstate → remove
      else handle.remove();
    },
    setTitle(t) { heading.textContent = t; },
    body,
  };
  back.addEventListener('click', handle.close);

  history.pushState({ screen: id, key }, '');
  document.body.append(el);
  document.body.classList.add('has-screen');
  current = handle;
  back.focus({ preventScroll: true });
  return handle;
}

export const closeScreen = () => current?.remove();

/** Identifiant de l'écran ouvert, ou null. */
export const currentScreen = () => current?.id ?? null;
