// Clea & Nous — photos et vidéos des souvenirs (V3, bloc E) : buckets PRIVÉS « souvenirs » (JPEG)
// et « souvenirs-videos » (MP4).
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
// - Une vidéo suit le même chemin : sa vignette va avec les photos (même forme de nom), son fichier
//   dans son propre bucket. Les photos partent avant les vidéos. Une vidéo n'est téléchargée qu'au
//   tap, puis gardée : VIDEOS_MAX octets au plus sur ce téléphone, les moins récemment vues effacées
//   d'abord, jamais une vidéo pas encore envoyée (c'est la seule copie).
// - Un échec définitif (droits, souvenir supprimé entre-temps) n'est jamais silencieux :
//   onPhotoFailure prévient l'interface.

import { supabase } from './auth.js';
import * as store from './store.js';
import * as sync from './sync.js';
import { loadImage, toJpeg } from './photo.js';
import { fitWithin, isVideo, souvenirMiniPath, souvenirPhotos, videosToForget } from './calc.js';

const BUCKET = 'souvenirs';
const VIDEO_BUCKET = 'souvenirs-videos';
const VIDEOS_MAX = 60 * 1024 * 1024; // gardées sur ce téléphone : une vingtaine
export const FULL = { max: 1600, bytes: 300 * 1024 };
export const MINI = { max: 400, bytes: 40 * 1024 };
const SCALES = [1, 0.85, 0.7, 0.55, 0.4];
const QUALITIES = [0.8, 0.72, 0.64, 0.56];
const PENDING = 'souvenirs:envoi'; // [{ id, path, v }] : id du souvenir, une entrée par photo
const VIDEOS = 'souvenirs:videos'; // [{ key, bytes, seen }] : vidéos gardées ici, et quand elles ont été vues
const RETRY_DELAYS = [3000, 10000, 30000, 60000];

/** Clé de la copie locale ; pour une ancienne photo (<souvenir>.jpg), la même qu'avant. */
const blobKey = ({ path, v }, kind) => `souvenir:${path.slice(path.lastIndexOf('/') + 1).replace(/\.(jpg|mp4)$/, '')}:${v}:${kind}`;
const isVideoFile = ({ path }) => path.endsWith('.mp4');

/**
 * Modifie une liste du magasin meta, une modification à la fois : elle est lue puis réécrite, et un
 * ajout fait entre les deux serait effacé, sans un mot.
 */
function listEditor(key) {
  let last = Promise.resolve();
  return (change) => {
    const done = last.then(async () => store.metaSet(key, await change((await store.metaGet(key)) || [])));
    last = done.catch(() => {}); // un échec n'empêche pas les modifications suivantes
    return done;
  };
}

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

/** Vignette d'une vidéo, à partir d'une de ses images (JPEG). */
export const compressMini = async (image) => shrink(await loadImage(image), MINI);

// ---------- copie locale ----------

async function keep(photo, kind, blob) {
  const video = kind === 'full' && isVideoFile(photo);
  const key = blobKey(photo, kind);
  await store.metaSet(key, { type: video ? 'video/mp4' : blob.type || 'image/jpeg', buf: await blob.arrayBuffer() });
  if (video) await seeVideo(key, blob.size);
}

const editVideos = listEditor(VIDEOS);
/** Note qu'une vidéo gardée ici vient d'être vue (ou ajoutée). */
const seeVideo = (key, bytes) => editVideos((list) => [...list.filter((x) => x.key !== key), { key, bytes, seen: Date.now() }]);

/** Efface les vidéos en trop sur ce téléphone, sauf celles en attente d'envoi et `current`. */
async function trimVideos(current = null) {
  await editVideos(async (list) => {
    const keepKeys = new Set([...savingKeys, ...(await pendingList()).map((x) => blobKey(x, 'full')), current]);
    const out = new Set(videosToForget(list, VIDEOS_MAX, keepKeys));
    for (const key of out) await store.metaDelete(key);
    return list.filter((x) => !out.has(x.key));
  });
}

/** Oublie la copie locale d'une photo retirée. */
export async function forgetPhoto(photo) {
  for (const kind of ['mini', 'full']) {
    const key = blobKey(photo, kind);
    await store.metaDelete(key);
    const url = urls.get(key);
    if (url) { URL.revokeObjectURL(url); urls.delete(key); }
  }
  if (isVideoFile(photo)) await editVideos((list) => list.filter((x) => x.key !== blobKey(photo, 'full')));
}

// ---------- file d'envoi ----------

const failureListeners = new Set();
/** Appelé quand des photos ne peuvent définitivement pas être envoyées : cb({ status, count, videos }), dont `videos` vidéos. */
export function onPhotoFailure(cb) { failureListeners.add(cb); return () => failureListeners.delete(cb); }

const changeListeners = new Set();
/** Appelé quand une photo vient d'arriver sur le serveur (l'indicateur « en cours d'envoi » disparaît). */
export function onPhotoChange(cb) { changeListeners.add(cb); return () => changeListeners.delete(cb); }

const pendingList = async () => (await store.metaGet(PENDING)) || [];
const editPending = listEditor(PENDING);
const sameItem = (a, b) => a.path === b.path && a.v === b.v;
const dropPending = (item) => editPending((list) => list.filter((x) => !sameItem(x, item)));

// Souvenirs en cours d'enregistrement : leurs photos sont déjà dans la file mais la ligne ne les
// cite pas encore, il ne faut pas les croire retirées.
const saving = new Set();
const savingKeys = new Set(); // copies locales de leurs vidéos : à ne pas effacer pour faire de la place

/**
 * Enregistre un souvenir et ses nouvelles photos : copie locale (affichée tout de suite), file
 * d'envoi, puis la ligne ; les photos partent une fois la ligne sur le serveur.
 * @param {string} id id du souvenir
 * @param {{ path: string, v: string, full: Blob, mini: Blob }[]} photos nouvelles photos et vidéos
 * @param {() => Promise} save enregistre la ligne qui les cite
 */
export async function saveWithPhotos(id, photos, save) {
  saving.add(id);
  const keys = photos.filter(isVideo).map((p) => blobKey(p, 'full'));
  keys.forEach((k) => savingKeys.add(k));
  try {
    for (const p of photos) {
      await keep(p, 'full', p.full);
      await keep(p, 'mini', p.mini);
    }
    if (photos.length) await editPending((list) => [...list, ...photos.map(({ path, v }) => ({ id, path, v }))]);
    await save();
  } finally {
    saving.delete(id);
    keys.forEach((k) => savingKeys.delete(k));
  }
  if (keys.length) await trimVideos().catch(() => {}); // la place : jamais une raison de rater l'envoi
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
  const video = isVideoFile({ path });
  try {
    const { error } = await supabase.storage.from(video ? VIDEO_BUCKET : BUCKET).upload(path, blob, {
      upsert: true, contentType: video ? 'video/mp4' : 'image/jpeg', cacheControl: '0', // remplaçable : jamais d'ancienne copie en cache HTTP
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

/**
 * La prochaine à envoyer, hors `seen` : les photos d'abord, puis les vidéos (plus lourdes). La file
 * est relue à chaque fois : une photo ajoutée pendant l'envoi d'une vidéo passe avant la suivante.
 */
async function nextPending(seen) {
  const list = (await pendingList()).filter((x) => !seen.has(blobKey(x, 'full')));
  return list.find((x) => !isVideoFile(x)) || list[0] || null;
}

/** Envoie les photos et vidéos en attente dont le souvenir est déjà sur le serveur, une par une. */
export async function flushPhotos() {
  if (flushing) { flushAgain = true; return; }
  if (!navigator.onLine) return;
  flushing = true;
  clearTimeout(retryTimer);
  const refused = new Map(); // code → { count, videos }
  try {
    let again;
    do {
      flushAgain = false;
      again = false;
      const seen = new Set(); // une seule fois chacune par passage
      for (let item = await nextPending(seen); item; item = await nextPending(seen)) {
        seen.add(blobKey(item, 'full'));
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
        if (r === 'ok') {
          changeListeners.forEach((cb) => cb(item.id));
          if (isVideoFile(item)) await trimVideos(); // envoyée : elle peut maintenant laisser sa place
        } else {
          console.warn('Photo ou vidéo de souvenir refusée', r, item.path);
          const n = refused.get(r) || { count: 0, videos: 0 };
          refused.set(r, { count: n.count + 1, videos: n.videos + (isVideoFile(item) ? 1 : 0) });
        }
      }
    } while (flushAgain && !again);
    if (again) retryTimer = setTimeout(flushPhotos, RETRY_DELAYS[Math.min(retryIndex++, RETRY_DELAYS.length - 1)]);
    else retryIndex = 0;
  } finally {
    flushing = false;
    for (const [status, n] of refused) failureListeners.forEach((cb) => cb({ status, ...n }));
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

const fetching = new Map(); // clé locale → Promise

/**
 * Le fichier d'une vidéo, à demander au tap seulement : la copie de ce téléphone, sinon téléchargé
 * puis gardé.
 * @param {{ path: string, v: string }} video un élément de souvenirPhotos(e)
 * @returns {Promise<{ blob: Blob } | { raison: 'reseau'|'absente' }>} absente : pas (encore) sur le serveur
 */
export function souvenirVideo(video) {
  const key = blobKey(video, 'full');
  if (!fetching.has(key)) {
    fetching.set(key, (async () => {
      const saved = await store.metaGet(key);
      if (saved) {
        await seeVideo(key, saved.buf.byteLength);
        return { blob: new Blob([saved.buf], { type: 'video/mp4' }) };
      }
      let blob;
      try {
        const { data, error } = await supabase.storage.from(VIDEO_BUCKET).download(video.path);
        if (error || !data) return { raison: [400, 404].includes(Number(error?.status)) ? 'absente' : 'reseau' };
        blob = new Blob([data], { type: 'video/mp4' });
      } catch {
        return { raison: 'reseau' };
      }
      // Pas la place de la garder ? On la lit quand même.
      await keep(video, 'full', blob).then(() => trimVideos(key)).catch((e) => console.warn('Vidéo non gardée', e));
      return { blob };
    })().finally(() => fetching.delete(key)));
  }
  return fetching.get(key);
}

/** Copie locale illisible : on l'oublie pour la retélécharger, sauf si c'est la seule (pas encore envoyée). */
export async function forgetVideoCopy(video) {
  const key = blobKey(video, 'full');
  if ((await pendingList()).some((x) => blobKey(x, 'full') === key)) return;
  await store.metaDelete(key);
  await editVideos((list) => list.filter((x) => x.key !== key));
}

/** Fichiers d'un bucket pour ce foyer : { files, bytes }, vignettes comptées dans la place seulement. */
async function bucketUsage(bucket, householdId) {
  const PAGE = 1000;
  let files = 0;
  let bytes = 0;
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await supabase.storage.from(bucket).list(householdId, { limit: PAGE, offset });
    if (error || !data) throw error || new Error('Liste vide');
    for (const f of data) {
      if (!f.id) continue; // dossier
      if (!f.name.endsWith('_mini.jpg')) files++;
      bytes += Number(f.metadata?.size) || 0;
    }
    if (data.length < PAGE) return { files, bytes };
  }
}

/**
 * Place occupée sur le serveur par les photos et les vidéos des souvenirs du foyer.
 * @returns {Promise<{ photos: number, videos: number, bytes: number }|null>} null hors ligne
 */
export async function mediaUsage(householdId) {
  try {
    const [p, v] = await Promise.all([BUCKET, VIDEO_BUCKET].map((b) => bucketUsage(b, householdId)));
    return { photos: p.files, videos: v.files, bytes: p.bytes + v.bytes };
  } catch {
    return null;
  }
}
