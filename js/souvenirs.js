// Clea & Nous — photos des souvenirs (V3, bloc E) : bucket PRIVÉ « souvenirs ».
//
// - Compression sur le téléphone : la photo (1600 px de long au plus, ~300 Ko) et sa vignette
//   (400 px, ~40 Ko), JPEG. Le plan gratuit offre 1 Go de stockage : ~3 000 souvenirs.
// - Enregistrer d'abord : le souvenir part tout de suite (outbox) ; la photo attend dans une
//   file locale (IndexedDB, magasin meta) et part APRÈS la ligne du souvenir, car la policy du
//   bucket vérifie que ce souvenir existe et qu'on en est l'auteur (ou un parent). Hors ligne,
//   elle part au retour du réseau. En attendant, ce téléphone l'affiche depuis sa copie locale.
// - Lecture : vignette dans le fil, photo entière à l'ouverture ; chacune copiée dans IndexedDB
//   (clé souvenir:<id>:<photo_v>:<mini|full>) pour le hors-ligne et pour ne pas la retélécharger
//   (trafic sortant du plan gratuit).
// - Un échec définitif (droits, souvenir supprimé entre-temps) n'est jamais silencieux :
//   onPhotoFailure prévient l'interface.

import { supabase } from './auth.js';
import * as store from './store.js';
import * as sync from './sync.js';
import { loadImage, toJpeg } from './photo.js';
import { fitWithin, souvenirMiniPath } from './calc.js';

const BUCKET = 'souvenirs';
export const FULL = { max: 1600, bytes: 300 * 1024 };
export const MINI = { max: 400, bytes: 40 * 1024 };
const SCALES = [1, 0.85, 0.7, 0.55, 0.4];
const QUALITIES = [0.8, 0.72, 0.64, 0.56];
const PENDING = 'souvenirs:envoi'; // [{ id, path, v }]
const RETRY_DELAYS = [3000, 10000, 30000, 60000];

const blobKey = (id, v, kind) => `souvenir:${id}:${v}:${kind}`;

// ---------- compression ----------

async function shrink(img, { max, bytes }) {
  const base = fitWithin(img.naturalWidth, img.naturalHeight, max);
  if (!base.w) throw new Error("Cette image n'a pas pu être lue.");
  let last = null;
  for (const k of SCALES) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(base.w * k));
    canvas.height = Math.max(1, Math.round(base.h * k));
    const g = canvas.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const q of QUALITIES) {
      const blob = await toJpeg(canvas, q);
      if (!blob) throw new Error("Cette image n'a pas pu être compressée.");
      last = blob;
      if (blob.size <= bytes) return blob;
    }
  }
  if (!last || last.size > bytes) throw new Error('Photo trop lourde, même compressée.');
  return last;
}

/**
 * Photo choisie → { full, mini } en JPEG (orientation EXIF appliquée par le navigateur).
 * @param {Blob} file
 */
export async function compressSouvenirPhoto(file) {
  const img = await loadImage(file);
  return { full: await shrink(img, FULL), mini: await shrink(img, MINI) };
}

// ---------- copie locale ----------

async function keep(id, v, kind, blob) {
  await store.metaSet(blobKey(id, v, kind), { type: blob.type || 'image/jpeg', buf: await blob.arrayBuffer() });
}

/** Oublie la copie locale d'une ancienne version de la photo (remplacée ou retirée). */
export async function forgetPhoto(id, v) {
  if (!v) return;
  await Promise.all(['mini', 'full'].map((k) => store.metaDelete(blobKey(id, v, k))));
  for (const k of ['mini', 'full']) {
    const key = blobKey(id, v, k);
    const url = urls.get(key);
    if (url) { URL.revokeObjectURL(url); urls.delete(key); }
  }
}

// ---------- file d'envoi ----------

const failureListeners = new Set();
/** Appelé quand une photo ne peut définitivement pas être envoyée : cb({ id, status }). */
export function onPhotoFailure(cb) { failureListeners.add(cb); return () => failureListeners.delete(cb); }

const changeListeners = new Set();
/** Appelé quand une photo vient d'arriver sur le serveur (l'indicateur « en cours d'envoi » disparaît). */
export function onPhotoChange(cb) { changeListeners.add(cb); return () => changeListeners.delete(cb); }

const pendingList = async () => (await store.metaGet(PENDING)) || [];
async function dropPending(id) {
  await store.metaSet(PENDING, (await pendingList()).filter((x) => x.id !== id));
}

/** Ids des souvenirs dont la photo attend d'être envoyée depuis ce téléphone. */
export async function pendingPhotoIds() {
  return new Set((await pendingList()).map((x) => x.id));
}

/**
 * Met une photo en attente d'envoi (et la garde en local, pour l'afficher tout de suite).
 * À appeler AVANT d'enregistrer le souvenir qui la porte (data.photo_path, data.photo_v).
 */
export async function queuePhoto(id, path, v, { full, mini }) {
  await keep(id, v, 'full', full);
  await keep(id, v, 'mini', mini);
  await store.metaSet(PENDING, [...(await pendingList()).filter((x) => x.id !== id), { id, path, v }]);
}

let flushing = false;
let flushAgain = false;
let retryTimer = null;
let retryIndex = 0;

/** Résultat d'un dépôt : 'ok', 'retry' (passager : réseau, serveur, jeton) ou un code d'échec. */
async function upload(path, blob) {
  try {
    const { error } = await supabase.storage.from(BUCKET).upload(path, blob, {
      upsert: true, contentType: 'image/jpeg', cacheControl: '0', // remplaçable : jamais d'ancienne copie en cache HTTP
    });
    if (!error) return 'ok';
    const status = Number(error.status ?? error.statusCode) || 0;
    if (!status || status >= 500 || status === 401 || status === 408 || status === 429) return 'retry';
    return status;
  } catch {
    return 'retry';
  }
}

/** Envoie les photos en attente dont le souvenir est déjà sur le serveur. */
export async function flushPhotos() {
  if (flushing) { flushAgain = true; return; }
  if (!navigator.onLine) return;
  flushing = true;
  clearTimeout(retryTimer);
  try {
    do {
      flushAgain = false;
      for (const item of await pendingList()) {
        const e = await store.getEvent(item.id);
        // Souvenir refusé (retiré du local), supprimé, ou photo retirée / remplacée entre-temps.
        if (!e || e.deleted_at || e.data?.photo_path !== item.path || (e.data?.photo_v || null) !== item.v) {
          await dropPending(item.id);
          continue;
        }
        if (e._pending || await store.outboxGet(item.id)) continue; // la ligne n'est pas encore sur le serveur
        const blobs = {};
        for (const kind of ['mini', 'full']) {
          const saved = await store.metaGet(blobKey(item.id, item.v, kind));
          if (saved) blobs[kind] = new Blob([saved.buf], { type: saved.type });
        }
        if (!blobs.mini || !blobs.full) { await dropPending(item.id); failureListeners.forEach((cb) => cb({ id: item.id, status: 'local' })); continue; }
        let r = await upload(souvenirMiniPath(item.path), blobs.mini);
        if (r === 'ok') r = await upload(item.path, blobs.full);
        if (r === 'retry') {
          retryTimer = setTimeout(flushPhotos, RETRY_DELAYS[Math.min(retryIndex++, RETRY_DELAYS.length - 1)]);
          return;
        }
        await dropPending(item.id);
        if (r === 'ok') changeListeners.forEach((cb) => cb(item.id));
        else {
          console.warn('Photo de souvenir refusée par le serveur', r, item.id);
          failureListeners.forEach((cb) => cb({ id: item.id, status: r }));
        }
      }
    } while (flushAgain);
    retryIndex = 0;
  } finally {
    flushing = false;
  }
}

let stopSync = null;
const onOnline = () => { retryIndex = 0; flushPhotos(); };
const onVisible = () => { if (document.visibilityState === 'visible') flushPhotos(); };

/** Branche l'envoi : après chaque synchro (la ligne du souvenir est arrivée), au retour du réseau. */
export function startPhotoSync() {
  stopPhotoSync();
  stopSync = sync.onChange(() => flushPhotos());
  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisible);
  flushPhotos();
}

export function stopPhotoSync() {
  stopSync?.();
  stopSync = null;
  clearTimeout(retryTimer);
  window.removeEventListener('online', onOnline);
  document.removeEventListener('visibilitychange', onVisible);
}

// ---------- lecture ----------

const urls = new Map();    // clé locale → URL blob:
const loading = new Map(); // clé locale → Promise

/**
 * URL locale (blob:) de la vignette ('mini') ou de la photo entière ('full') d'un souvenir, ou
 * null (pas de photo, pas encore envoyée par un autre téléphone, ou hors ligne sans copie).
 */
export function souvenirPhotoUrl(e, kind = 'mini') {
  const path = e?.data?.photo_path;
  if (!path) return Promise.resolve(null);
  const v = e.data.photo_v || path;
  const key = blobKey(e.id, v, kind);
  if (urls.has(key)) return Promise.resolve(urls.get(key));
  if (!loading.has(key)) {
    loading.set(key, (async () => {
      const saved = await store.metaGet(key);
      let blob = saved ? new Blob([saved.buf], { type: saved.type }) : null;
      if (!blob) {
        try {
          const { data, error } = await supabase.storage.from(BUCKET).download(kind === 'mini' ? souvenirMiniPath(path) : path);
          if (error || !data) return null;
          blob = data;
          await keep(e.id, v, kind, blob);
        } catch {
          return null;
        }
      }
      const url = URL.createObjectURL(blob);
      urls.set(key, url);
      return url;
    })().finally(() => loading.delete(key)));
  }
  return loading.get(key);
}

/**
 * Place occupée par les photos de souvenirs du foyer (lecture de la liste du bucket).
 * @returns {Promise<{ files: number, bytes: number }|null>} null hors ligne
 */
export async function photoUsage(householdId) {
  const PAGE = 1000;
  let files = 0;
  let bytes = 0;
  try {
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await supabase.storage.from(BUCKET).list(householdId, { limit: PAGE, offset });
      if (error || !data) return null;
      for (const f of data) {
        if (!f.id) continue; // dossier
        if (!f.name.endsWith('_mini.jpg')) files++;
        bytes += Number(f.metadata?.size) || 0;
      }
      if (data.length < PAGE) return { files, bytes };
    }
  } catch {
    return null;
  }
}
