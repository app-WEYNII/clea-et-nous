// Clea & Nous — courtes vidéos des souvenirs (V3, bloc E) : tout se passe sur le téléphone.
//
// - 10 s au plus, MP4 H.264 + AAC, 720p au plus, dans le bon sens, ~3 Mo (jamais plus de 6 Mo), sans
//   position GPS ni modèle de téléphone. La vidéo d'origine n'est jamais envoyée : si la compression
//   échoue, une erreur au message lisible (VideoError), et rien n'est ajouté.
// - Méthode : WebCodecs, par vendor/mediabunny.js (767 Ko, chargée seulement ici, à la demande).
//   iOS 16.4 et Chrome Android 94 au moins. canAddVideo() le vérifie AVANT de proposer le choix.
// - Couleurs : des images en « plage limitée » (16-235), et une étiquette d'accord avec elles. À
//   partir d'un canevas, Safari et Chrome écrivent de la « plage complète », que beaucoup de lecteurs
//   affichent trop contrastée. nv12() convertit, fixRange() corrige l'étiquette : Safari range toute
//   image YUV dans un tampon « complet » et le note ainsi, même quand elle ne l'est pas.
// - Le son est réencodé ; sinon recopié tel quel s'il est déjà en AAC (iPhone avant iOS 26 : pas
//   d'encodeur AAC) ; sinon on demande avant d'ajouter la vidéo sans lui.

import { SOUVENIR_VIDEO_SECONDES } from './calc.js';

const MO = 1024 * 1024;
const TARGET = 3 * MO;
const CEILING = 6 * MO;              // plafond du bucket
const VIDEO_BITRATE = 4_000_000;     // au plus : au-delà, une courte vidéo en 720p n'y gagne rien
const AUDIO_BITRATE = 128_000;
const STUCK = 20_000;                // ms sans progrès, app à l'écran : l'encodeur est bloqué
const ECRAN_709 = { primaries: 'bt709', transfer: 'iec61966-2-1', matrix: 'bt709', fullRange: false };

export const VIDEO_REFUSED = 'Ce téléphone ne peut pas ajouter de vidéo, tu peux ajouter des photos.';
const FAILED = "La vidéo n'a pas pu être compressée sur ce téléphone : elle n'a pas été ajoutée.";

/** Erreur dont le message s'adresse à la famille. */
export class VideoError extends Error {}

/** La bibliothèque ; un échec (hors ligne avant la mise en cache) n'est pas retenu. */
let library = null;
const load = () => (library ??= import('../vendor/mediabunny.js').catch((e) => { library = null; throw e; }));

// ---------- ce téléphone sait-il ? ----------

/** Encode vraiment une image grise : certains téléphones annoncent un encodeur qui ne marche pas. */
async function tryEncoder(config) {
  const { width: w, height: hh } = config;
  let encoder;
  try {
    return await new Promise((resolve) => {
      setTimeout(() => resolve(true), 5000); // lent n'est pas incapable
      let count = 0;
      encoder = new VideoEncoder({ output: () => { count++; }, error: () => resolve(false) });
      encoder.configure(config);
      const frame = new VideoFrame(new Uint8Array(w * hh * 1.5).fill(128), { format: 'NV12', codedWidth: w, codedHeight: hh, timestamp: 0 });
      encoder.encode(frame, { keyFrame: true });
      frame.close();
      encoder.flush().then(() => resolve(count > 0), () => resolve(false));
    });
  } catch {
    return false;
  } finally {
    if (encoder && encoder.state !== 'closed') encoder.close();
  }
}

let able = null;
/** Ce téléphone sait-il compresser une vidéo ? Vérifié une fois par ouverture de l'app. */
export function canAddVideo() {
  able ??= (async () => {
    if (!globalThis.VideoEncoder || !globalThis.VideoDecoder || !globalThis.VideoFrame) return false;
    for (const codec of ['avc1.64001f', 'avc1.42401f']) {
      const config = { codec, width: 720, height: 1280, bitrate: 2_000_000, framerate: 30 };
      const ok = await VideoEncoder.isConfigSupported(config).then((r) => r.supported, () => false);
      if (ok && await tryEncoder(config)) return true;
    }
    return false;
  })();
  return able;
}

// ---------- lire ----------

/**
 * Ce qu'il y a dans une vidéo.
 * @param {Blob} file
 * @returns {Promise<{ duree: number, w: number, h: number, fps: number, son: null | { codec: string|null, canaux: number, hz: number } }>}
 */
export async function readVideo(file) {
  const { ALL_FORMATS, BlobSource, Input } = await load();
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  try {
    const video = await input.getPrimaryVideoTrack();
    if (!video) throw new Error('pas de piste image');
    const son = await input.getPrimaryAudioTrack();
    const tracks = son ? [video, son] : [video];
    return {
      duree: (await input.getDurationFromMetadata(tracks)) ?? await input.computeDuration(tracks),
      w: await video.getDisplayWidth(),
      h: await video.getDisplayHeight(),
      fps: (await video.computePacketStats(120)).averagePacketRate,
      son: son && { codec: await son.getCodec(), canaux: await son.getNumberOfChannels(), hz: await son.getSampleRate() },
    };
  } catch (e) {
    console.warn('Vidéo illisible', e);
    throw new VideoError("Ce fichier n'a pas pu être lu comme une vidéo.");
  } finally {
    input.dispose();
  }
}

// ---------- taille et débit ----------

/**
 * Dimensions finales : 720 × 1280 au plus dans un sens ou dans l'autre, jamais agrandies, multiples
 * de 16 (certains encodeurs Android refusent le reste ; l'écart est rogné, jamais étiré).
 */
export function videoSize({ w, h }, short = 720) {
  const k = Math.min(1, short / Math.min(w, h), (short * 16) / 9 / Math.max(w, h));
  const by16 = (n) => Math.max(16, Math.floor((n * k) / 16 + 0.01) * 16);
  return { w: by16(w), h: by16(h) };
}

/** Débit de l'image pour viser 3 Mo, son compris. */
export const videoBitrate = (seconds) => Math.round(Math.min(VIDEO_BITRATE, (TARGET * 8 * 0.95) / seconds - AUDIO_BITRATE));

// ---------- couleurs ----------

const fixed = (x) => Math.round(x * 65536);
const [YR, YG, YB] = [0.2126, 0.7152, 0.0722].map((k) => fixed((k * 219) / 255));
const [UR, UG] = [0.2126, 0.7152].map((k) => fixed((-k * 224) / 255 / 1.8556));
const [VG, VB] = [0.7152, 0.0722].map((k) => fixed((-k * 224) / 255 / 1.5748));
const [UB, VR] = [-UR - UG, -VG - VB]; // somme nulle : un gris reste exactement gris

/** RVBA → NV12, BT.709, plage limitée. Dimensions paires. Écrite pour la vitesse : ~1 million de pixels par image. */
export function nv12(p, w, h, out) {
  const line = w * 4;
  let uv = w * h;
  for (let y = 0; y < h; y += 2) {
    let n = y * w;
    for (let i = n * 4, end = i + line; i < end; i += 8, n += 2) {
      const j = i + line;
      const r0 = p[i], g0 = p[i + 1], b0 = p[i + 2];
      const r1 = p[i + 4], g1 = p[i + 5], b1 = p[i + 6];
      const r2 = p[j], g2 = p[j + 1], b2 = p[j + 2];
      const r3 = p[j + 4], g3 = p[j + 5], b3 = p[j + 6];
      out[n] = (YR * r0 + YG * g0 + YB * b0 + 1081344) >> 16; // 16,5
      out[n + 1] = (YR * r1 + YG * g1 + YB * b1 + 1081344) >> 16;
      out[n + w] = (YR * r2 + YG * g2 + YB * b2 + 1081344) >> 16;
      out[n + w + 1] = (YR * r3 + YG * g3 + YB * b3 + 1081344) >> 16;
      const r = r0 + r1 + r2 + r3, g = g0 + g1 + g2 + g3, b = b0 + b1 + b2 + b3;
      out[uv++] = (UR * r + UG * g + UB * b + 33685504) >> 18; // 128,5 (somme de 4 pixels)
      out[uv++] = (VR * r + VG * g + VB * b + 33685504) >> 18;
    }
  }
  return out;
}

/** Convertisseur d'images pour Mediabunny : canevas → NV12 en plage limitée. */
function toLimitedRange(VideoSample) {
  let rgba = null;
  let yuv = null;
  return async (image) => {
    const [w, h] = [image.codedWidth, image.codedHeight];
    if (rgba?.length !== w * h * 4) { rgba = new Uint8Array(w * h * 4); yuv = new Uint8Array(w * h * 1.5); }
    await image.copyTo(rgba, { format: 'RGBA' });
    return new VideoSample(nv12(rgba, w, h, yuv), {
      format: 'NV12', codedWidth: w, codedHeight: h, timestamp: image.timestamp, duration: image.duration, colorSpace: ECRAN_709,
    });
  };
}

/**
 * Où est « plage complète » dans l'en-tête H.264 (SPS) : { byte, mask }, ou null si rien n'est dit.
 * Lecture champ par champ de la norme (7.3.2.1 et E.1.1) : le bit n'est pas à une place fixe.
 */
function rangeBit(o, from, end) {
  let [pos, bit, zeros] = [from, 0, 0];
  const read = () => {
    if (bit === 0 && zeros >= 2 && o[pos] === 3) { pos++; zeros = 0; } // octet de protection
    if (pos >= end) throw new RangeError('SPS trop court');
    const b = (o[pos] >> (7 - bit)) & 1;
    if (++bit === 8) { zeros = o[pos] === 0 ? zeros + 1 : 0; bit = 0; pos++; }
    return b;
  };
  const u = (n) => { let v = 0; while (n--) v = v * 2 + read(); return v; };
  const ue = () => { let n = 0; while (!read()) n++; return 2 ** n - 1 + u(n); };
  u(8);
  const profile = u(8);
  u(16);
  ue();
  if ([100, 110, 122, 244, 44, 83, 86, 118, 128].includes(profile)) {
    if (ue() === 3) u(1);
    ue(); ue(); u(1);
    if (u(1)) return null; // matrices d'échelle : aucun encodeur de téléphone n'en écrit
  }
  ue();
  const poc = ue();
  if (poc === 0) ue();
  else if (poc === 1) { u(1); ue(); ue(); for (let n = ue(); n > 0; n--) ue(); }
  ue(); u(1); ue(); ue();
  if (!u(1)) u(1);
  u(1);
  if (u(1)) { ue(); ue(); ue(); ue(); }
  if (!u(1)) return null;
  if (u(1) && u(8) === 255) u(32);
  if (u(1)) u(1);
  if (!u(1)) return null;
  u(3);
  if (bit === 0 && zeros >= 2 && o[pos] === 3) { pos++; zeros = 0; }
  return { byte: pos, mask: 128 >> bit };
}

/**
 * Remet l'étiquette d'un MP4 H.264 en « plage limitée », dans l'en-tête de l'image et dans la boîte
 * « colr » (les images le sont déjà : nv12). Modifie les octets sur place.
 * @param {Uint8Array} o
 * @returns {boolean} une étiquette était à corriger
 */
export function fixRange(o) {
  const find = (word) => {
    const c = [...word].map((x) => x.charCodeAt(0));
    for (let i = 0; i < Math.min(o.length, 4 * MO) - 32; i++) if (o[i] === c[0] && c.every((x, k) => o[i + k] === x)) return i;
    return -1;
  };
  const bits = [];
  const avcc = find('avcC');
  if (avcc > 0) {
    const size = (o[avcc + 10] << 8) | o[avcc + 11];
    try { bits.push(rangeBit(o, avcc + 12, avcc + 12 + size)); } catch { /* en-tête inattendu : laissé tel quel */ }
  }
  const colr = find('colrnclx');
  if (colr > 0) bits.push({ byte: colr + 14, mask: 128 });
  let wrong = false;
  for (const b of bits) if (b && o[b.byte] & b.mask) { wrong = true; o[b.byte] &= ~b.mask; }
  return wrong;
}

// ---------- compresser ----------

/** Rend la promesse, ou une erreur si rien n'avance pendant STUCK ms (le temps passé hors de l'app ne compte pas). */
function watched(promise, progress) {
  let timer;
  let still = 0;
  let last = progress();
  const stuck = new Promise((_, reject) => {
    timer = setInterval(() => {
      const now = progress();
      still = now === last && document.visibilityState === 'visible' ? still + 1000 : 0;
      last = now;
      if (still >= STUCK) reject(new Error('Compression figée'));
    }, 1000);
  });
  promise.catch(() => {}); // si l'on a cessé d'attendre
  return Promise.race([promise, stuck]).finally(() => clearInterval(timer));
}

/** Une compression, de `from` à `to` secondes. sound : 'encoder' | 'copier' | 'sans'. */
async function convert(file, info, { from, to, short, bitrate, sound, signal, onProgress }) {
  const { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output, Quality, VideoSample } = await load();
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  const target = new BufferTarget();
  let conversion = null;
  let steps = 0; // appels de onProgress : la preuve que ça avance
  const stop = () => conversion?.cancel().catch(() => {});
  signal.addEventListener('abort', stop);
  try {
    const size = videoSize(info, short);
    return await watched((async () => {
      conversion = await Conversion.init({
        input,
        output: new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target }),
        tracks: 'primary',        // iPhone récents : une 2e piste de son (spatial) que rien ne lit ailleurs
        copy: sound === 'copier' ? { boundaryPolicy: 'shrink' } : false, // l'image, transformée, est toujours réencodée
        tags: {},                 // ni position GPS, ni modèle de téléphone
        showWarnings: false,
        trim: { start: from, end: to },
        video: {
          codec: 'avc',
          width: size.w, height: size.h, fit: 'cover',
          allowTransformationMetadata: false, // images vraiment tournées, pas une consigne au lecteur
          // Toujours par un canevas (recadrer sur l'image entière y oblige) : le HDR y devient SDR,
          // et l'image en ressort en RVB, prête pour la plage limitée.
          crop: { left: 0, top: 0, width: info.w, height: info.h },
          process: toLimitedRange(VideoSample),
          frameRate: info.fps > 33 ? 30 : undefined,
          keyFrameInterval: 2,
          quality: new Quality({ bitrate }),
        },
        audio: sound === 'sans' ? { discard: true } : sound === 'copier' ? {} : {
          codec: 'aac',
          numberOfChannels: info.son ? Math.min(2, info.son.canaux) : undefined,
          sampleRate: info.son && ![44100, 48000].includes(info.son.hz) ? 48000 : undefined,
          quality: new Quality({ bitrate: AUDIO_BITRATE }),
        },
      });
      const lost = (type) => conversion.discardedTracks.find((d) => d.track.type === type && d.reason !== 'discarded_by_user')?.reason;
      const noImage = lost('video');
      if (noImage) {
        throw new VideoError(noImage === 'no_encodable_target_codec' ? VIDEO_REFUSED : 'Ce téléphone ne sait pas lire le format de cette vidéo : elle n’a pas été ajoutée.');
      }
      if (lost('audio')) return { noSound: true };
      conversion.onProgress = (p) => { steps++; onProgress(p); };
      if (signal.aborted) throw new Error('Annulée');
      await conversion.execute();
      const bytes = new Uint8Array(target.buffer);
      fixRange(bytes);
      return { blob: new Blob([bytes], { type: 'video/mp4' }) };
    })(), () => steps);
  } catch (e) {
    stop();
    throw e;
  } finally {
    signal.removeEventListener('abort', stop);
    input.dispose();
  }
}

/** Une image de la vidéo compressée, en JPEG : sa vignette, et la preuve qu'elle se décode. */
async function frameOf(blob, { w, h, duree }) {
  const { ALL_FORMATS, BlobSource, CanvasSink, Input } = await load();
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(blob) });
  try {
    const k = Math.min(1, 800 / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * k);
    canvas.height = Math.round(h * k);
    const sink = new CanvasSink(await input.getPrimaryVideoTrack(), { width: canvas.width, height: canvas.height, fit: 'fill' });
    const image = await sink.getCanvas(Math.min(0.5, duree / 2));
    canvas.getContext('2d').drawImage(image.canvas, 0, 0);
    return await new Promise((ok) => { canvas.toBlob(ok, 'image/jpeg', 0.95); });
  } finally {
    input.dispose();
  }
}

/**
 * Vidéo choisie → MP4 prêt à envoyer.
 * @param {Blob} file
 * @param {object} info rendu par readVideo(file)
 * @param {object} opts
 * @param {number} [opts.from] début de l'extrait, en secondes
 * @param {AbortSignal} opts.signal
 * @param {(p: number) => void} opts.onProgress de 0 à 1
 * @param {() => Promise<boolean>} opts.askNoSound le son ne peut pas être gardé : continuer sans lui ?
 * @returns {Promise<{ full: Blob, image: Blob, duree: number } | null>} null : annulée (signal, ou askNoSound)
 * @throws {VideoError}
 */
export async function compressVideo(file, info, { from = 0, signal, onProgress, askNoSound }) {
  const to = Math.min(from + SOUVENIR_VIDEO_SECONDES, info.duree);
  let sound = info.son ? 'encoder' : 'sans';
  let bitrate = videoBitrate(to - from);
  try {
    let full = null;
    for (const short of [720, 540, 360]) { // trop lourde : on recommence plus petit
      let r = await convert(file, info, { from, to, short, bitrate, sound, signal, onProgress });
      if (r.noSound && info.son.codec === 'aac') {
        sound = 'copier';
        r = await convert(file, info, { from, to, short, bitrate, sound, signal, onProgress });
      }
      if (r.noSound) {
        if (!await askNoSound()) return null;
        sound = 'sans';
        r = await convert(file, info, { from, to, short, bitrate, sound, signal, onProgress });
      }
      if (r.blob.size <= CEILING) { full = r.blob; break; }
      bitrate = Math.round(bitrate * Math.min(0.6, (TARGET / r.blob.size) * 0.9));
    }
    if (!full) throw new VideoError('Cette vidéo reste trop lourde, même compressée : elle n’a pas été ajoutée.');
    // Relue avant d'être ajoutée : la bonne durée, une image qui se décode, le son annoncé.
    const done = await readVideo(full);
    if (Math.abs(done.duree - (to - from)) > 0.7) throw new Error(`Durée inattendue : ${done.duree} s`);
    const image = await frameOf(full, done);
    if (sound !== 'sans' && !done.son && !await askNoSound()) return null;
    return signal.aborted ? null : { full, image, duree: Math.round(Math.min(done.duree, SOUVENIR_VIDEO_SECONDES) * 10) / 10 };
  } catch (e) {
    if (signal.aborted) return null;
    if (e instanceof VideoError && !e.message.startsWith('Ce fichier')) throw e;
    console.warn('Compression impossible', e);
    throw new VideoError(FAILED);
  }
}
