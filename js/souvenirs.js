// Clea & Nous — photos des souvenirs (V3, bloc E) : bucket PRIVÉ « souvenirs ».
//
// - Compression sur le téléphone : la photo (1600 px de long au plus, ~300 Ko) et sa vignette
//   (400 px, ~40 Ko), JPEG. Le plan gratuit offre 1 Go de stockage : ~3 000 photos.
// - Enregistrer d'abord : le souvenir part tout de suite (outbox) ; ses photos attendent dans une
//   file locale (IndexedDB, magasin meta) et partent APRÈS la ligne du souvenir, car la policy du
//   bucket vérifie que ce souvenir existe et qu'on en est l'auteur (ou un parent). Hors ligne,
//   elles partent au retour du réseau. En attendant, ce téléphone les affiche (copie locale).
// - Une entrée PAR PHOTO dans la file : une photo refusée est signalée et n'arrête pas les
//   suivantes. Les entrées d'avant (une photo par souvenir, <foyer>/<souvenir>.jpg) ont la même
//   forme { id, path, v } : elles partent telles quelles.
// - Lecture : vignettes dans le fil, photo entière à l'ouverture ; chacune copiée dans IndexedDB
//   (clé souvenir:<nom du fichier>:<v>:<mini|full>) pour le hors-ligne et pour ne pas la
//   retélécharger (trafic sortant du plan gratuit).
// - Un échec définitif (droits, souvenir supprimé entre-temps) n'est jamais silencieux :
//   onPhotoFailure prévient l'interface.

import { supabase } from './auth.js';
import * as store from './store.js';
import * as sync from './sync.js';
import { loadImage, toJpeg } from './photo.js';
import { fitWithin, souvenirMiniPath, souvenirPhotos } from './calc.js';

const BUCKET = 'souvenirs';
export const FULL = { max: 1600, bytes: 300 * 1024 };
export const MINI = { max: 400, bytes: 40 * 1024 };
const SCALES = [1, 0.85, 0.7, 0.55, 0.4];
const QUALITIES = [0.8, 0.72, 0.64, 0.56];
const PENDING = 'souvenirs:envoi'; // [{ id, path, v }] : id du souvenir, une entrée par photo
const RETRY_DELAYS = [3000, 10000, 30000, 60000];

/** Clé de la copie locale ; pour une ancienne photo (<souvenir>.jpg), la même qu'avant. */
const blobKey = ({ path, v }, kind) => `souvenir:${path.slice(path.lastIndexOf('/') + 1).replace(/\.jpg$/, '')}:${v}:${kind}`;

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

async function keep(photo, kind, blob) {
  await store.metaSet(blobKey(photo, kind), { type: blob.type || 'image/jpeg', buf: await blob.arrayBuffer() });
}

/** Oublie la copie locale d'une photo retirée. */
export async function forgetPhoto(photo) {
  for (const kind of ['mini', 'full']) {
    const key = blobKey(photo, kind);
    await store.metaDelete(key);
    const url = urls.get(key);
    if (url) { URL.revokeObjectURL(url); urls.delete(key); }
  }
}

// ---------- file d'envoi ----------

const failureListeners = new Set();
/** Appelé quand des photos ne peuvent définitivement pas être envoyées : cb({ status, count }). */
export function onPhotoFailure(cb) { failureListeners.add(cb); return () => failureListeners.delete(cb); }

const changeListeners = new Set();
/** Appelé quand une photo vient d'arriver sur le serveur (l'indicateur « en cours d'envoi » disparaît). */
export function onPhotoChange(cb) { changeListeners.add(cb); return () => changeListeners.delete(cb); }

const pendingList = async () => (await store.metaGet(PENDING)) || [];
// La liste est lue puis réécrite : une seule modification à la fois, sinon une photo ajoutée
// pendant qu'une autre part serait effacée de la file, sans un mot.
let editing = Promise.resolve();
function editPending(change) {
  const done = editing.then(async () => store.metaSet(PENDING, change(await pendingList())));
  editing = done.catch(() => {}); // un échec n'empêche pas les modifications suivantes
  return done;
}
const sameItem = (a, b) => a.path === b.path && a.v === b.v;
const dropPending = (item) => editPending((list) => list.filter((x) => !sameItem(x, item)));

// Souvenirs en cours d'enregistrement : leurs photos sont déjà dans la file mais la ligne ne les
// cite pas encore, il ne faut pas les croire retirées.
const saving = new Set();

/**
 * Enregistre un souvenir et ses nouvelles photos : copie locale (affichée tout de suite), file
 * d'envoi, puis la ligne ; les photos partent une fois la ligne sur le serveur.
 * @param {string} id id du souvenir
 * @param {{ path: string, v: string, full: Blob, mini: Blob }[]} photos nouvelles photos
 * @param {() => Promise} save enregistre la ligne qui les cite
 */
export async function saveWithPhotos(id, photos, save) {
  saving.add(id);
  try {
    for (const p of photos) {
      await keep(p, 'full', p.full);
      await keep(p, 'mini', p.mini);
    }
    if (photos.length) await editPending((list) => [...list, ...photos.map(({ path, v }) => ({ id, path, v }))]);
    await save();
  } finally {
    saving.delete(id);
  }
  flushPhotos();
}

let flushing = false;
let flushAgain = false;
let retryTimer = null;
let retryIndex = 0;

/**
 * Résultat d'un dépôt : 'ok' ; 'stop' (réseau, jeton, trop de demandes : les suivantes
 * échoueraient aussi) ; 'later' (panne du serveur sur celle-ci) ; ou un code de refus définitif.
 */
async function upload(path, blob) {
  try {
    const { error } = await supabase.storage.from(BUCKET).upload(path, blob, {
      upsert: true, contentType: 'image/jpeg', cacheControl: '0', // remplaçable : jamais d'ancienne copie en cache HTTP
    });
    if (!error) return 'ok';
    const status = Number(error.status ?? error.statusCode) || 0;
    if (!status || status === 401 || status === 408 || status === 429) return 'stop';
    return status >= 500 ? 'later' : status;
  } catch {
    return 'stop';
  }
}

/** Copies locales d'une photo en attente, ou null s'il en manque une. */
async function localBlobs(item) {
  const [mini, full] = await Promise.all(['mini', 'full'].map((kind) => store.metaGet(blobKey(item, kind))));
  return mini && full ? { mini: new Blob([mini.buf], { type: mini.type }), full: new Blob([full.buf], { type: full.type }) } : null;
}

/** Envoie les photos en attente dont le souvenir est déjà sur le serveur, une par une. */
export async function flushPhotos() {
  if (flushing) { flushAgain = true; return; }
  if (!navigator.onLine) return;
  flushing = true;
  clearTimeout(retryTimer);
  const refused = new Map(); // code → nombre de photos
  try {
    let again;
    do {
      flushAgain = false;
      again = false;
      for (const item of await pendingList()) {
        const e = await store.getEvent(item.id);
        if (saving.has(item.id)) continue;
        // Souvenir refusé (retiré du local), supprimé, ou photo retirée entre-temps.
        if (!e || e.deleted_at || !souvenirPhotos(e).some((p) => sameItem(p, item))) {
          await dropPending(item);
          continue;
        }
        if (e._pending || await store.outboxGet(item.id)) continue; // la ligne n'est pas encore sur le serveur
        const blobs = await localBlobs(item);
        let r = 'local';
        if (blobs) {
          r = await upload(souvenirMiniPath(item.path), blobs.mini);
          if (r === 'ok') r = await upload(item.path, blobs.full);
        }
        if (r === 'stop' || r === 'later') {
          again = true; // on réessaiera ; les autres continuent si le serveur répond
          if (r === 'stop') break;
          continue;
        }
        await dropPending(item);
        if (r === 'ok') changeListeners.forEach((cb) => cb(item.id));
        else {
          console.warn('Photo de souvenir refusée', r, item.path);
          refused.set(r, (refused.get(r) || 0) + 1);
        }
      }
    } while (flushAgain && !again);
    if (again) retryTimer = setTimeout(flushPhotos, RETRY_DELAYS[Math.min(retryIndex++, RETRY_DELAYS.length - 1)]);
    else retryIndex = 0;
  } finally {
    flushing = false;
    for (const [status, count] of refused) failureListeners.forEach((cb) => cb({ status, count }));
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
 * URL locale (blob:) de la vignette ('mini') ou de la photo entière ('full'), ou null (pas
 * encore envoyée par un autre téléphone, ou hors ligne sans copie).
 * @param {{ path: string, v: string }} photo un élément de souvenirPhotos(e)
 */
export function souvenirPhotoUrl(photo, kind = 'mini') {
  const key = blobKey(photo, kind);
  if (urls.has(key)) return Promise.resolve(urls.get(key));
  if (!loading.has(key)) {
    loading.set(key, (async () => {
      const saved = await store.metaGet(key);
      let blob = saved ? new Blob([saved.buf], { type: saved.type }) : null;
      if (!blob) {
        try {
          const { data, error } = await supabase.storage.from(BUCKET).download(kind === 'mini' ? souvenirMiniPath(photo.path) : photo.path);
          if (error || !data) return null;
          blob = data;
          await keep(photo, kind, blob);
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
