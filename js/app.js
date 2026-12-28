// Clea & Nous — démarrage de l'application.
// Session → contexte du foyer (rôle, membres, bébé) → synchronisation → écran.

import { supabase, getStartupSession, signOut, onSignedOut, requestPersistentStorage } from './auth.js';
import * as store from './store.js';
import * as sync from './sync.js';
import { renderLogin } from './ui/login.js';
import { renderHome, unmountHome, updateHomeContext, runShortcut } from './ui/home.js';
import { closeScreen } from './ui/screen.js';
import { closeSheet } from './ui/sheet.js';
import { startTheme, setHousehold } from './theme.js';
import { unmountSyncStatus } from './ui/sync-status.js';
import { h } from './ui/dom.js';
import { mountNotices, unmountNotices } from './ui/notices.js';
import { startPhotoSync, stopPhotoSync, onPhotoFailure } from './souvenirs.js';
import { showNotice } from './ui/toast.js';
import { startNotifications, stopNotifications } from './ui/notifications.js';
import { forgetLink } from './abonnement.js';

// Photos ou vidéos de souvenir refusées par le serveur : on le dit (jamais de retour silencieux).
onPhotoFailure(({ status, count, videos }) => {
  const nom = !videos ? 'photo' : videos === count ? 'vidéo' : 'photo ou vidéo';
  const noms = !videos ? 'photos' : videos === count ? 'vidéos' : 'photos et vidéos';
  showNotice({
    tone: 'error',
    message: count > 1 ? `${count} ${noms} du souvenir non envoyées` : `${nom[0].toUpperCase()}${nom.slice(1)} du souvenir non envoyée`,
    detail: status === 'local'
      ? `Plus trouvée${count > 1 ? 's' : ''} sur ce téléphone : à ajouter de nouveau.`
      : status === 403 || status === 400
        ? `Le souvenir a été supprimé, ou tu n'as pas les droits pour y mettre une ${nom}.`
        : `Le serveur a refusé ${count > 1 ? `ces ${noms}` : `cette ${nom}`}.`,
  });
});

const root = document.getElementById('app');
let stopContextWatch = null;
let tearingDown = false;

registerServiceWorker();
boot();

async function boot() {
  startTheme(null); // plage nuit par défaut tant que le foyer n'est pas connu
  requestPersistentStorage();
  onSignedOut(() => teardown());

  const { session, networkError } = await getStartupSession();
  const cached = await store.metaGet('context');

  if (session) return startApp(session.user.id);
  // Hors ligne avec une session qui n'a pas pu être renouvelée : on démarre quand même
  // sur les données locales ; le jeton sera renouvelé au retour du réseau.
  if (networkError && cached) return startApp(cached.userId);
  showLogin();
}

function showLogin() {
  document.body.dataset.screen = 'login';
  renderLogin(root, async () => {
    const { data } = await supabase.auth.getSession();
    if (data.session) startApp(data.session.user.id);
  });
}

async function startApp(userId) {
  let ctx;
  try {
    ctx = await loadContext(userId);
  } catch (err) {
    root.replaceChildren(message(err.message));
    return;
  }
  if (!ctx) {
    root.replaceChildren(message("Ce compte n'est rattaché à aucun foyer.",
      h('button', { type: 'button', class: 'btn btn-neutral btn-wide', onclick: () => teardown() }, 'Se déconnecter')));
    return;
  }

  let current = ctx;
  mountNotices(() => current); // refus / neutralisation / « déjà en cours » : on le dit
  await sync.start(supabase, ctx.householdId);
  startPhotoSync(); // photos des souvenirs en attente (bloc E)
  stopContextWatch?.();
  stopContextWatch = sync.onContextChange(async () => {
    try {
      const fresh = await loadContext(userId);
      if (fresh) { current = fresh; setHousehold(fresh.household); updateHomeContext(fresh); }
    } catch { /* hors ligne : on garde le cache */ }
  });
  setHousehold(ctx.household);
  document.body.dataset.screen = 'home';
  renderHome(root, ctx, { onSignOut: () => teardown() });

  // Raccourci Android (./?action=…) : on l'exécute une fois, puis on nettoie l'adresse
  // pour qu'un rechargement ne le rejoue pas. Pareil pour un tap sur une notification
  // (./?ouvrir=rappel:<id> ou rdv:<id>).
  const params = new URLSearchParams(location.search);
  const action = params.get('action');
  const opened = params.get('ouvrir');
  if (action || opened) history.replaceState(null, '', location.pathname);
  if (action) runShortcut(action);
  startNotifications(() => current, opened);
}

/**
 * Charge (en ligne) ou relit (hors ligne) le contexte : foyer, rôle, membres, bébés.
 * @returns {Promise<object|null>} null si le compte n'appartient à aucun foyer
 */
async function loadContext(userId) {
  const cached = await store.metaGet('context');
  try {
    const { data: mine, error: e1, status } = await supabase
      .from('household_members').select('household_id, role, display_name')
      .eq('user_id', userId).limit(1).maybeSingle();
    if (e1) throw Object.assign(new Error(e1.message), { status });
    if (!mine) return null;

    const hh = mine.household_id;
    const [household, members, babies, reminders] = await Promise.all([
      supabase.from('households').select('*').eq('id', hh).single(),
      supabase.from('household_members').select('user_id, role, display_name').eq('household_id', hh),
      supabase.from('babies').select('*').eq('household_id', hh).order('created_at'),
      supabase.from('reminders').select('*').eq('household_id', hh).order('created_at'),
    ]);
    for (const r of [household, members, babies, reminders]) {
      if (r.error) throw Object.assign(new Error(r.error.message), { status: r.status });
    }

    const ctx = {
      userId,
      householdId: hh,
      role: mine.role,
      displayName: mine.display_name,
      household: household.data,
      members: members.data,
      babies: babies.data,
      reminders: reminders.data, // rappels (bloc A) : gardés avec le contexte pour le hors-ligne
    };
    await store.metaSet('context', ctx);
    return ctx;
  } catch (err) {
    // Hors ligne : on repart du dernier contexte connu pour ce compte.
    if (cached?.userId === userId && !err.status) return cached;
    if (!err.status) throw new Error('Pas de connexion internet : le premier démarrage nécessite le réseau.');
    throw err;
  }
}

/** Déconnexion : arrêt de la sync, effacement des données locales, retour à la connexion. */
async function teardown() {
  if (tearingDown) return; // signOut() déclenche lui-même SIGNED_OUT
  tearingDown = true;
  stopContextWatch?.();
  stopContextWatch = null;
  closeSheet();
  closeScreen();
  unmountHome();
  unmountSyncStatus();
  unmountNotices();
  stopPhotoSync();
  await stopNotifications(); // avant signOut : il faut encore la session pour retirer l'abonnement
  await sync.stop();
  await signOut();
  await store.clearAll();
  forgetLink();
  tearingDown = false;
  showLogin();
}

function message(text, ...extra) {
  return h('section', { class: 'message card card-form' }, h('p', {}, text), ...extra);
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch((err) => {
      console.error("Échec de l'enregistrement du service worker", err);
    });
  });
}
