// Clea & Nous — PAGE DE DEBUG TEMPORAIRE (phase 2, supprimée en phase 3).
// Liste les events locaux (IndexedDB) et permet d'en créer / supprimer un de test.

import { h, formatDateTime } from './dom.js';
import * as store from '../store.js';
import * as sync from '../sync.js';

let unsubscribe = null;

/**
 * @param {HTMLElement} root
 * @param {object} ctx contexte du foyer (voir app.js)
 * @param {() => void} onSignOut
 */
export function renderDebug(root, ctx, onSignOut) {
  unmountDebug();
  const names = Object.fromEntries(ctx.members.map((m) => [m.user_id, m.display_name]));
  const baby = ctx.babies[0];

  const list = h('ul', { class: 'debug-list', 'data-testid': 'events' });
  const count = h('p', { class: 'debug-count', 'data-testid': 'count' });

  const createBtn = h('button', { class: 'btn btn-primary', 'data-testid': 'create' }, 'Créer un event de test');
  createBtn.addEventListener('click', async () => {
    const row = await sync.save({
      baby_id: baby.id,
      type: 'couche',
      started_at: new Date().toISOString(),
      data: { pipi: true, caca: false },
    });
    root.dataset.lastCreated = row.id; // repère pour les tests automatisés
  });

  async function refresh() {
    const events = (await store.listEvents(ctx.householdId))
      .filter((e) => !e.deleted_at)
      .sort((a, b) => b.started_at.localeCompare(a.started_at));
    count.textContent = `${events.length} event(s) en local`;
    list.replaceChildren(...events.map((e) => {
      const del = h('button', { class: 'btn btn-small', 'data-testid': 'delete' }, 'Supprimer');
      del.addEventListener('click', () => sync.softDelete(e.id));
      return h('li', { 'data-testid': 'event', dataset: { id: e.id } },
        h('span', { class: 'debug-line' },
          `${e.type} · ${formatDateTime(e.started_at)} · par ${names[e.created_by] || ctx.displayName}`, // saisie locale pas encore confirmée : c'est la mienne
          e._pending ? h('em', { class: 'debug-pending' }, ' · en attente') : null),
        del);
    }));
  }

  root.replaceChildren(h('section', { class: 'debug', 'data-testid': 'debug' },
    h('p', { class: 'debug-banner' }, 'Page de debug temporaire'),
    h('p', { 'data-testid': 'whoami' },
      `${ctx.displayName} (${ctx.role}) · foyer « ${ctx.household.name} » · ${baby ? baby.first_name : 'aucun bébé'}`),
    count,
    list,
    h('div', { class: 'debug-actions' },
      createBtn,
      h('button', { class: 'btn', onclick: onSignOut }, 'Se déconnecter'))));

  unsubscribe = sync.onChange(refresh);
  refresh();
}

export function unmountDebug() {
  unsubscribe?.();
  unsubscribe = null;
}
