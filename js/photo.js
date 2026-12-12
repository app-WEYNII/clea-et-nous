// Clea & Nous — photo du bébé (Supabase Storage, bucket PRIVÉ « avatars »).
// Compression sur le téléphone (carré centré, 512 px, JPEG < 100 Ko), envoi par les parents,
// lecture authentifiée par tous les membres, copie dans IndexedDB pour l'avoir hors ligne.
// babies.photo_updated_at sert de clé de cache : une nouvelle photo change la clé partout.

import { supabase } from './auth.js';
import * as store from './store.js';
import { squareCrop } from './calc.js';

const BUCKET = 'avatars';
export const MAX_BYTES = 100 * 1024;
const SIDES = [512, 448, 384, 320];
const QUALITIES = [0.8, 0.72, 0.64, 0.56];

const cacheKey = (babyId) => `photo:${babyId}`;
export const photoPath = (householdId, babyId) => `${householdId}/${babyId}.jpg`;

/** Lit l'image choisie. <img> applique l'orientation EXIF (iOS 13.4+, Chrome 81+), le canvas aussi. */
export function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Cette image n'a pas pu être lue.")); };
    img.src = url;
  });
}

export const toJpeg = (canvas, q) => new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', q));

/**
 * Recadre au carré (centré), réduit à 512 px au plus et compresse en JPEG ~80 %.
 * Si le fichier dépasse 100 Ko, baisse la qualité puis la taille.
 * @param {Blob} file
 * @returns {Promise<{ blob: Blob, side: number }>}
 */
export async function compressPhoto(file) {
  const img = await loadImage(file);
  const w = img.naturalWidth;
  const hgt = img.naturalHeight;
  if (!w || !hgt) throw new Error("Cette image n'a pas pu être lue.");
  let last = null;
  for (const max of SIDES) {
    const { sx, sy, side, out } = squareCrop(w, hgt, max);
    const canvas = document.createElement('canvas');
    canvas.width = out;
    canvas.height = out;
    const g = canvas.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, sx, sy, side, side, 0, 0, out, out);
    for (const q of QUALITIES) {
      const blob = await toJpeg(canvas, q);
      if (!blob) throw new Error("Cette image n'a pas pu être compressée.");
      last = { blob, side: out };
      if (blob.size < MAX_BYTES) return last;
    }
  }
  if (last.blob.size >= MAX_BYTES) throw new Error('Photo trop lourde, même compressée.');
  return last;
}

/**
 * Parent : envoie la photo (remplace la précédente), puis note son chemin et l'heure du
 * changement dans babies (ce qui la fait apparaître chez tout le monde via le Realtime).
 * @returns {Promise<string>} le nouvel horodatage (clé de cache)
 */
export async function uploadPhoto(householdId, babyId, blob) {
  const path = photoPath(householdId, babyId);
  const up = await supabase.storage.from(BUCKET).upload(path, blob, {
    upsert: true, contentType: 'image/jpeg', cacheControl: '0', // jamais d'ancienne copie en cache HTTP
  });
  if (up.error) throw up.error;
  const stamp = new Date().toISOString();
  const { error } = await supabase.from('babies')
    .update({ photo_path: path, photo_updated_at: stamp }).eq('id', babyId);
  if (error) throw error;
  await remember(babyId, stamp, blob);
  return stamp;
}

async function remember(babyId, stamp, blob) {
  await store.metaSet(cacheKey(babyId), { stamp, type: blob.type || 'image/jpeg', buf: await blob.arrayBuffer() });
}

// Une seule URL d'objet par bébé, recréée seulement quand la photo change.
const urls = new Map(); // babyId → { stamp, url }
const loading = new Map(); // babyId → Promise

function urlFor(babyId, stamp, blob) {
  const prev = urls.get(babyId);
  if (prev?.stamp === stamp) return prev.url;
  if (prev) URL.revokeObjectURL(prev.url);
  const url = URL.createObjectURL(blob);
  urls.set(babyId, { stamp, url });
  return url;
}

/**
 * URL locale (blob:) de la photo du bébé, ou null s'il n'en a pas.
 * Copie locale à jour → tout de suite ; sinon téléchargement authentifié puis copie locale ;
 * hors ligne, l'ancienne copie vaut mieux que rien.
 * @param {{ id: string, photo_path?: string|null, photo_updated_at?: string|null }} baby
 */
export function photoUrl(baby) {
  if (!baby?.photo_path) return Promise.resolve(null);
  const stamp = baby.photo_updated_at || baby.photo_path;
  const cached = urls.get(baby.id);
  if (cached?.stamp === stamp) return Promise.resolve(cached.url);
  const key = `${baby.id}|${stamp}`;
  if (!loading.has(key)) {
    loading.set(key, (async () => {
      const saved = await store.metaGet(cacheKey(baby.id));
      if (saved?.stamp === stamp) return urlFor(baby.id, stamp, new Blob([saved.buf], { type: saved.type }));
      try {
        const { data, error } = await supabase.storage.from(BUCKET).download(baby.photo_path);
        if (error) throw error;
        await remember(baby.id, stamp, data);
        return urlFor(baby.id, stamp, data);
      } catch {
        return saved ? urlFor(baby.id, saved.stamp, new Blob([saved.buf], { type: saved.type })) : null;
      }
    })().finally(() => loading.delete(key)));
  }
  return loading.get(key);
}

/**
 * Remplit une pastille ronde : la photo si elle existe, sinon l'initiale.
 * Ne touche au DOM que si ce qu'il faut afficher a changé (l'accueil se redessine souvent).
 */
export function fillAvatar(el, baby, initial) {
  const want = baby?.photo_path ? (baby.photo_updated_at || baby.photo_path) : '';
  if (!want) {
    if (el.dataset.photo !== '' || el.textContent !== initial) {
      el.dataset.photo = '';
      el.textContent = initial;
    }
    return;
  }
  if (el.dataset.photo === want) return;
  if (!el.querySelector('img')) el.textContent = initial; // l'initiale en attendant
  el.dataset.photoWanted = want;
  photoUrl(baby).then((url) => {
    if (el.dataset.photoWanted !== want) return; // une autre photo a été demandée entre-temps
    if (!url) { el.dataset.photo = ''; el.textContent = initial; return; }
    // Hors ligne avec une ancienne copie : on l'affiche, et on réessaiera au prochain rendu.
    el.dataset.photo = urls.get(baby.id)?.stamp === want ? want : 'ancienne';
    el.replaceChildren(Object.assign(document.createElement('img'), { src: url, alt: '', className: 'avatar-img', draggable: false }));
  });
}
