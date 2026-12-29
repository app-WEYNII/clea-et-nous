// Clea & Nous — notifications (bloc F) : le réglage « Notifications sur ce téléphone », et l'ouverture de
// l'app au bon endroit après un tap. L'abonnement lui-même est dans push.js, l'affichage dans sw.js.

import { h } from './dom.js';
import * as store from '../store.js';
import * as sync from '../sync.js';
import { showNotice } from './toast.js';
import { openReminderCheck } from './sante.js';
import { openCalendrier } from './calendrier.js';
import { reopen } from '../plus-tard.js';
import { parseTarget, parisDay, toMs } from '../calc.js';
import { pushState, enablePush, disablePush, sendTrial, checkPush, pushWanted, tidyNotifications, PushError } from '../push.js';

// ---------- réglage (Cet appareil, parents seulement : le serveur refuse l'abonnement d'une garde) ----------

const STATE_TEXT = {
  installer: 'Sur iPhone : ouvre l\'app depuis l\'écran d\'accueil (pas dans Safari) pour les activer.',
  absent: 'Pas disponibles dans ce navigateur.',
  bloque: 'Bloquées dans les réglages du téléphone (Notifications, Clea & Nous).',
};
const HINT = 'Médicament pas encore noté ; rendez-vous, la veille à 19:00 et 1 h avant. Réglage propre à ce téléphone.';

export function notificationsField(ctx) {
  const btn = (testid, label, kind, onclick) => h('button', { type: 'button', class: `btn ${kind}`, 'data-testid': testid, onclick }, label);
  const state = h('p', { class: 'field-hint', 'data-testid': 'notif-etat' }, 'Vérification…');
  const actions = h('div', { class: 'notif-actions' });
  const status = h('p', { class: 'form-status', role: 'status', 'data-testid': 'notif-statut' });
  const say = (text, kind = '') => { status.textContent = text; status.dataset.kind = kind; };

  /** Exécute une action, boutons bloqués, et dit ce qui s'est passé. */
  async function run(first, work, done) {
    actions.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    say(first);
    try {
      await work();
      await draw();
      say(done, 'ok');
    } catch (err) {
      await draw();
      say(err instanceof PushError ? err.message : `Échec : ${err?.message || err}`, 'error');
    }
  }

  async function draw() {
    const { state: s, reg } = await pushState();
    el.dataset.state = s;
    state.textContent = STATE_TEXT[s] || HINT;
    if (s === 'non') {
      // enablePush part dans le tap même : l'iPhone n'accepte la demande d'autorisation qu'à ce moment-là.
      actions.replaceChildren(btn('notif-activer', 'Activer les notifications', 'btn-neutral btn-wide',
        () => run('Activation…', () => enablePush(ctx, reg), 'Notifications activées sur ce téléphone.')));
    } else if (s === 'oui') {
      actions.replaceChildren(h('div', { class: 'btn-pair' },
        btn('notif-desactiver', 'Désactiver', 'btn-neutral', () => run('Désactivation…', disablePush, 'Notifications désactivées sur ce téléphone.')),
        btn('notif-essai', 'Envoyer un essai', 'btn-neutral', () => run('Envoi…', () => sendTrial(ctx), 'Essai envoyé : la notification arrive dans quelques secondes.'))));
    } else actions.replaceChildren();
  }

  const el = h('div', { class: 'field', 'data-testid': 'notifications', role: 'group', 'aria-labelledby': 'lbl-notif' },
    h('p', { class: 'field-label', id: 'lbl-notif' }, 'Notifications sur ce téléphone'), state, actions, status);
  draw().catch(() => { state.textContent = STATE_TEXT.absent; });
  return el;
}

// ---------- ouvrir au bon endroit ----------

const PENDING_CACHE = 'clea-et-nous-a-ouvrir'; // écrit par sw.js (notificationclick)
const PENDING_KEY = './a-ouvrir';
const FRESH = 2 * 60 * 1000;                   // un tap plus ancien ne rouvre rien
let getCtx = null;
let stopChange = null;
let lastAt = 0;

/** Destination laissée par le service worker, une seule fois ; null s'il n'y en a pas. */
async function takePending() {
  if (!('caches' in window)) return null;
  try {
    if (!(await caches.has(PENDING_CACHE))) return null;
    const cache = await caches.open(PENDING_CACHE);
    const res = await cache.match(PENDING_KEY);
    if (!res) return null;
    const { ouvrir, at } = await res.json();
    await cache.delete(PENDING_KEY);
    if (at === lastAt || Date.now() - at > FRESH) return null;
    lastAt = at;
    return ouvrir;
  } catch { return null; }
}

async function openTarget(ctx, target) {
  if (target.kind === 'rappel') { reopen(target.id); openReminderCheck(ctx, target.id); return; } // sa ligne revient aussi
  // RDV : son jour dans le calendrier. Déplacé ou supprimé depuis : on relit d'abord.
  await Promise.race([sync.pullDelta(), new Promise((r) => { setTimeout(r, 2000); })]);
  const rdv = await store.getEvent(target.id);
  if (rdv?.type === 'rdv' && !rdv.deleted_at) openCalendrier(ctx, { day: parisDay(toMs(rdv.started_at)) });
  else showNotice({ message: 'Ce rendez-vous a été supprimé.' });
}

let handled = { text: '', at: 0 };

async function openPending(fallback = null) {
  const pending = await takePending();
  const text = pending || fallback;
  const target = parseTarget(text);
  if (!target || !getCtx) return;
  // Le même tap arrive parfois deux fois, par le cache puis par l'adresse : une seule ouverture.
  if (!pending && text === handled.text && Date.now() - handled.at < 5000) return;
  handled = { text, at: Date.now() };
  await openTarget(getCtx(), target);
}

const onMessage = (e) => { if (e.data?.type === 'ouvrir') openPending(); };
const onVisible = () => {
  if (document.visibilityState !== 'visible' || !getCtx) return;
  openPending();
  if (getCtx().role === 'parent') checkPush(getCtx()).catch(() => {});
  tidy();
};

async function tidy() {
  if (!getCtx || !pushWanted()) return;
  const ctx = getCtx();
  await tidyNotifications(ctx.reminders, await store.listEvents(ctx.householdId), Date.now()).catch(() => {});
}

/**
 * Au démarrage de l'app connectée.
 * @param {() => object} context le contexte du moment
 * @param {string|null} opened valeur de ./?ouvrir=… si l'app a été ouverte par une notification
 */
export function startNotifications(context, opened = null) {
  getCtx = context;
  navigator.serviceWorker?.addEventListener('message', onMessage);
  document.addEventListener('visibilitychange', onVisible);
  stopChange = sync.onChange(tidy);
  openPending(opened);
  // Parent devenu garde : ce téléphone ne doit plus rien recevoir.
  if (context().role === 'parent') checkPush(context(), { force: true }).catch(() => {});
  else if (pushWanted()) disablePush().catch(() => {});
}

/** Déconnexion : ce téléphone ne reçoit plus rien. Ne bloque jamais plus de 4 s. */
export async function stopNotifications() {
  getCtx = null;
  navigator.serviceWorker?.removeEventListener('message', onMessage);
  document.removeEventListener('visibilitychange', onVisible);
  stopChange?.();
  stopChange = null;
  await Promise.race([disablePush().catch(() => {}), new Promise((r) => { setTimeout(r, 4000); })]);
}
