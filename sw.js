// Clea & Nous — service worker
// Stratégie « réseau d'abord » avec repli sur le cache.
// Seules les requêtes GET de la même origine sont gérées : Supabase (autre origine)
// n'est donc JAMAIS mis en cache, ni intercepté.

// Même numéro que VERSION dans js/version.js (affiché dans les Réglages).
const CACHE = 'clea-et-nous-v40';
// Où ouvrir l'app après un tap sur une notification (une seule entrée, voir notificationclick).
const A_OUVRIR = 'clea-et-nous-a-ouvrir';

// App shell, chemins relatifs au scope du SW (sous-chemin GitHub Pages compatible).
const PRECACHE = [
  './',
  './index.html',
  './style.css',
  './manifest.json',
  './config.js',
  './vendor/supabase.js',
  './vendor/mediabunny.js',
  './js/abonnement.js',
  './js/app.js',
  './js/auth.js',
  './js/auth-errors.js',
  './js/calc.js',
  './js/store.js',
  './js/sync.js',
  './js/theme.js',
  './js/version.js',
  './js/plus-tard.js',
  './js/oms-filles.js',
  './js/ui/dom.js',
  './js/ui/entries.js',
  './js/ui/historique.js',
  './js/ui/home.js',
  './js/ui/bloc-bas.js',
  './js/ui/carte-dodo.js',
  './js/ui/icons.js',
  './js/ui/charts.js',
  './js/ui/stats.js',
  './js/ui/social.js',
  './js/ui/photo-viewer.js',
  './js/photo.js',
  './js/push.js',
  './js/ui/notifications.js',
  './js/souvenirs.js',
  './js/video.js',
  './js/ui/journal.js',
  './js/ui/video-ajout.js',
  './js/ui/login.js',
  './js/ui/notices.js',
  './js/ui/wake-prompt.js',
  './js/ui/sante.js',
  './js/ui/croissance.js',
  './js/ui/anneau.js',
  './js/ui/glisser.js',
  './js/ui/ranger.js',
  './js/ui/calendrier.js',
  './js/ui/abonnement.js',
  './js/ui/agenda.js',
  './js/ui/export.js',
  './js/ui/impression.js',
  './js/ui/reglages.js',
  './js/ui/screen.js',
  './js/ui/sheet.js',
  './js/ui/sommeil.js',
  './js/ui/sync-status.js',
  './js/ui/tetee.js',
  './js/ui/toast.js',
  './js/ui/wakelock.js',
  './icons/apple-touch-icon-180.png',
  './icons/favicon-32.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== A_OUVRIR).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Supabase et tout tiers : passe-plat

  event.respondWith(networkFirst(req));
});

async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(req);
    if (res.ok && res.type === 'basic' && !req.url.includes('?ouvrir=')) {
      cache.put(req, res.clone());
    }
    return res;
  } catch (err) {
    // Navigation hors ligne (y compris ./?action=biberon, etc.) : on sert l'app shell.
    if (req.mode === 'navigate') {
      const shell = await cache.match('./', { ignoreSearch: true })
        || await cache.match('./index.html');
      if (shell) return shell;
    }
    const cached = await cache.match(req);
    if (cached) return cached;
    throw err;
  }
}

// ---------- notifications (bloc F) ----------
// Message : { web_push: 8030, notification: { title, body, tag, data: { ouvrir } } }, écrit par la fonction
// « notifier » (traitement.js). Chaque message DOIT afficher une notification : Safari retire sinon
// l'abonnement. Sur iPhone, si ce code échoue, le système affiche lui-même le message.

self.addEventListener('push', (event) => {
  let n = null;
  try { n = event.data?.json()?.notification; } catch { /* illisible : notification générique */ }
  n ||= event.notification || {}; // Safari : la notification proposée, déjà lue
  event.waitUntil(display(n));
});

/** Destination du tap : data.ouvrir, sinon l'adresse complète (?ouvrir=…). */
function targetOf(n) {
  if (n.data?.ouvrir) return n.data.ouvrir;
  try { return new URL(n.navigate).searchParams.get('ouvrir') || ''; } catch { return ''; }
}

async function display(n) {
  const tag = n.tag || 'clea-et-nous';
  // La nouvelle remplace l'ancienne du même rappel (tag). On retire aussi l'ancienne à la main : iOS ne
  // l'a pas toujours fait. Échec sans importance : l'affichage passe avant tout.
  try { for (const old of await self.registration.getNotifications({ tag })) old.close(); } catch { /* tant pis */ }
  await self.registration.showNotification(n.title || 'Clea & Nous', {
    body: n.body || '', tag, renotify: true, lang: 'fr', icon: './icons/icon-192.png', data: { ouvrir: targetOf(n) },
  });
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(openAt(event.notification.data?.ouvrir || ''));
});

/**
 * Ouvre l'app au bon endroit. La destination est d'abord écrite dans le cache A_OUVRIR, que l'app lit
 * (js/ui/notifications.js) : iOS ouvre parfois la page d'accueil au lieu de l'adresse demandée (bug WebKit
 * 263687), et un message envoyé à une app en veille peut se perdre.
 */
async function openAt(ouvrir) {
  if (ouvrir) {
    const cache = await caches.open(A_OUVRIR);
    await cache.put('./a-ouvrir', new Response(JSON.stringify({ ouvrir, at: Date.now() }))).catch(() => {});
  }
  const url = new URL(ouvrir ? `./?ouvrir=${encodeURIComponent(ouvrir)}` : './', self.registration.scope).href;
  const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
    .find((c) => c.url.startsWith(self.registration.scope));
  if (open) {
    open.postMessage({ type: 'ouvrir' });
    try { await open.focus(); return; } catch { /* fenêtre qui ne peut plus revenir : on en ouvre une */ }
  }
  await self.clients.openWindow(url).catch(() => {});
}
