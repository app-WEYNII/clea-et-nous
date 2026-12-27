// Clea & Nous — ajouter une courte vidéo à un souvenir : choisir ou filmer, extrait de 10 s si elle
// est plus longue, compression sur le téléphone (js/video.js), puis onAdd. Rien n'est ajouté sans que
// tout ait réussi ; un téléphone qui ne sait pas compresser le dit dès le tap, avant tout choix.

import { h } from './dom.js';
import { icon } from './icons.js';
import { SOUVENIR_VIDEO_SECONDES, SOUVENIR_VIDEOS_MAX } from '../calc.js';
import { canAddVideo, compressVideo, readVideo, VideoError, VIDEO_REFUSED } from '../video.js';

const instant = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0').replace('.', ',')}`;

/**
 * @param {object} opts
 * @param {(v: { full: Blob, image: Blob, duree: number }) => Promise|void} opts.onAdd vidéo prête
 * @param {(busy: boolean) => void} opts.onBusy une vidéo est en préparation : ne pas enregistrer
 * @returns {{ el: HTMLElement, update: (o: { hidden: boolean, full: boolean }) => void, stop: () => void }}
 *   update : cachée (préparation de photos, 20 éléments) ou pleine (5 vidéos) ; stop : saisie fermée
 */
export function videoPicker({ onAdd, onBusy }) {
  let able = null; // sait-il compresser ? null : pas encore su
  let job = null;  // AbortController de la vidéo en cours
  let limits = { hidden: false, full: false };
  canAddVideo().then((x) => { able = x; });

  const input = (testid, capture) => h('input', {
    type: 'file', accept: 'video/*', capture, class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true', 'data-testid': testid,
    onchange: (ev) => { const [file] = ev.target.files || []; ev.target.value = ''; if (file) add(file); },
  });
  const gallery = input('souvenir-video-input', null);
  const camera = input('souvenir-video-camera', 'environment');
  // Rien ne doit attendre entre le tap et click() : les téléphones n'ouvrent la galerie que dans l'élan
  // du geste. D'où la vérification faite d'avance, à l'ouverture de la saisie.
  const button = (label, iconName, testid, target) => h('button', {
    type: 'button', class: 'btn btn-neutral', 'data-testid': testid,
    onclick: () => { note.textContent = ''; if (able === false) refuse(); else target.click(); },
  }, icon(iconName, 20), label);
  const buttons = h('div', { class: 'btn-pair video-ajout-boutons' },
    button('Filmer', 'video', 'souvenir-video-filmer', camera),
    button('Ajouter une vidéo', 'lecture', 'souvenir-video-choisir', gallery));
  const hint = h('p', { class: 'field-hint', 'data-testid': 'souvenir-video-aide' });
  const note = h('p', { class: 'form-error', role: 'alert', 'data-testid': 'souvenir-video-erreur' });
  const work = h('div', { class: 'video-ajout-travail', 'data-testid': 'souvenir-video-travail' });
  const el = h('div', { class: 'video-ajout' }, buttons, hint, work, note, gallery, camera);

  function render() {
    buttons.hidden = Boolean(job) || limits.hidden || limits.full || able === false && note.textContent === VIDEO_REFUSED;
    hint.hidden = Boolean(job) || limits.hidden || buttons.hidden && !limits.full;
    hint.textContent = limits.full ? `${SOUVENIR_VIDEOS_MAX} vidéos au plus par souvenir.` : `Vidéo : ${SOUVENIR_VIDEO_SECONDES} secondes au plus.`;
  }
  function refuse() {
    note.textContent = VIDEO_REFUSED;
    render();
  }

  /** Une étape à l'écran ; ses boutons répondent par `choose(valeur)`. */
  const ask = (build) => new Promise((resolve) => {
    job.signal.addEventListener('abort', () => resolve(null), { once: true });
    work.replaceChildren(...build(resolve));
    work.scrollIntoView({ block: 'nearest' });
  });
  const choice = (label, cls, testid, onclick) => h('button', { type: 'button', class: `btn ${cls}`, 'data-testid': testid, onclick }, label);

  /** Vidéo trop longue : où commence l'extrait ? En secondes, ou null (annulé). */
  async function chooseStart(file, info) {
    const url = URL.createObjectURL(file);
    const last = Math.floor((info.duree - SOUVENIR_VIDEO_SECONDES) * 10) / 10;
    const preview = h('video', { class: 'video-apercu', playsinline: true, preload: 'auto', 'data-testid': 'souvenir-video-apercu' });
    const play = h('button', { type: 'button', class: 'btn btn-neutral btn-wide', 'data-testid': 'souvenir-video-revoir', onclick: () => {
      if (!preview.paused) { preview.pause(); return; }
      preview.currentTime = from();
      preview.play().catch(() => {});
    } });
    const range = h('input', { type: 'range', min: '0', max: String(last), step: '0.1', value: '0', class: 'video-curseur', 'aria-label': 'Début de l’extrait', 'data-testid': 'souvenir-video-debut' });
    const label = h('p', { class: 'sheet-note video-extrait', 'data-testid': 'souvenir-video-extrait' });
    const from = () => Number(range.value);
    const show = () => {
      const text = `De ${instant(from())} à ${instant(from() + SOUVENIR_VIDEO_SECONDES)}`;
      label.textContent = text;
      range.setAttribute('aria-valuetext', text);
    };
    const mark = () => play.replaceChildren(icon(preview.paused ? 'lecture' : 'pause', 20), preview.paused ? 'Voir l’extrait' : 'Arrêter');
    range.addEventListener('input', () => { show(); preview.pause(); preview.currentTime = from() + 0.001; });
    preview.addEventListener('loadedmetadata', () => {
      preview.currentTime = from() + 0.001; // sinon iOS ne montre aucune image
      requestAnimationFrame(() => work.scrollIntoView({ block: 'end' })); // à sa vraie taille : « Garder » reste à l'écran
    });
    preview.addEventListener('timeupdate', () => { if (!preview.paused && preview.currentTime >= from() + SOUVENIR_VIDEO_SECONDES) preview.pause(); });
    for (const ev of ['play', 'pause', 'ended']) preview.addEventListener(ev, mark);
    // Un format que le lecteur ne montre pas (HEVC sur certains Android) : l'extrait se choisit à l'heure.
    preview.addEventListener('error', () => { preview.hidden = true; play.hidden = true; });
    preview.src = url;
    show();
    mark();
    try {
      return await ask((choose) => [
        h('p', { class: 'field-label' }, `Quel moment garder ? ${SOUVENIR_VIDEO_SECONDES} secondes au plus`),
        preview, range, label, play,
        h('div', { class: 'btn-pair' },
          choice('Annuler', 'btn-neutral', 'souvenir-video-annuler', () => choose(null)),
          choice('Garder cet extrait', 'btn-primary', 'souvenir-video-garder', () => choose(from()))),
      ]);
    } finally {
      preview.pause();
      preview.removeAttribute('src');
      preview.load();
      URL.revokeObjectURL(url);
    }
  }

  /** Avancement, avec « Annuler ». @returns {(p: number) => void} */
  function showProgress() {
    const fill = h('span', {});
    const percent = h('span', { 'data-testid': 'souvenir-video-avance' });
    work.replaceChildren(
      h('p', { class: 'sheet-note' }, h('span', { role: 'status' }, 'Préparation de la vidéo…'), ' ', percent),
      h('div', { class: 'video-barre', 'aria-hidden': 'true' }, fill),
      choice('Annuler', 'btn-neutral', 'souvenir-video-annuler', () => job?.abort()));
    work.scrollIntoView({ block: 'nearest' });
    return (p) => {
      const n = Math.round(Math.max(0, Math.min(1, p)) * 100);
      fill.style.width = `${n}%`;
      percent.textContent = `${n} %`;
    };
  }
  const askNoSound = () => ask((choose) => [
    h('p', { class: 'sheet-note', role: 'alert', 'data-testid': 'souvenir-video-son' }, 'Le son n’a pas pu être gardé.'),
    h('div', { class: 'btn-pair' },
      choice('Annuler', 'btn-neutral', 'souvenir-video-annuler', () => choose(false)),
      choice('Ajouter sans le son', 'btn-primary', 'souvenir-video-sans-son', () => choose(true))),
  ]);

  async function add(file) {
    if (job) return;
    const mine = new AbortController();
    job = mine;
    note.textContent = '';
    onBusy(true);
    render();
    // L'écran qui s'éteint arrêterait la compression.
    const lock = await navigator.wakeLock?.request('screen').catch(() => null);
    try {
      if (!await canAddVideo()) throw new VideoError(VIDEO_REFUSED);
      let progress = showProgress();
      const info = await readVideo(file);
      let from = 0;
      if (info.duree > SOUVENIR_VIDEO_SECONDES + 0.1) {
        from = await chooseStart(file, info);
        if (from == null) return;
        progress = showProgress();
      }
      const v = await compressVideo(file, info, {
        from,
        signal: mine.signal,
        onProgress: (p) => progress(p),
        askNoSound: async () => { const yes = await askNoSound(); if (yes) progress = showProgress(); return yes; },
      });
      if (v && !mine.signal.aborted) await onAdd(v);
    } catch (e) {
      if (!mine.signal.aborted) note.textContent = e instanceof VideoError ? e.message : 'La vidéo n’a pas pu être ajoutée.';
      if (!(e instanceof VideoError)) console.error('Vidéo non ajoutée', e);
    } finally {
      lock?.release().catch(() => {});
      job = null;
      work.replaceChildren();
      if (!mine.closed) { onBusy(false); render(); }
    }
  }

  render();
  return {
    el,
    update(next) { limits = next; render(); },
    stop() { if (job) { job.closed = true; job.abort(); } },
  };
}
