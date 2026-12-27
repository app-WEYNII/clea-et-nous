// Clea & Nous — service worker
// Stratégie « réseau d'abord » avec repli sur le cache.
// Seules les requêtes GET de la même origine sont gérées : Supabase (autre origine)
// n'est donc JAMAIS mis en cache, ni intercepté.

// Même numéro que VERSION dans js/version.js (affiché dans les Réglages).
const CACHE = 'clea-et-nous-v32';

// App shell, chemins relatifs au scope du SW (sous-chemin GitHub Pages compatible).
const PRECACHE = [
  './',
  './index.html',
  './style.css',
  './manifest.json',
  './config.js',
  './vendor/supabase.js',
  './vendor/mediabunny.js',
  './js/app.js',
  './js/auth.js',
  './js/auth-errors.js',
  './js/calc.js',
  './js/store.js',
  './js/sync.js',
  './js/theme.js',
  './js/version.js',
  './js/ui/dom.js',
  './js/ui/entries.js',
  './js/ui/historique.js',
  './js/ui/home.js',
  './js/ui/icons.js',
  './js/ui/charts.js',
  './js/ui/stats.js',
  './js/ui/social.js',
  './js/ui/photo-viewer.js',
  './js/photo.js',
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
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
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
    if (res.ok && res.type === 'basic') {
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
