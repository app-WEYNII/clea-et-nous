// Clea & Nous — photo en grand : plein écran sur fond sombre, avec sa légende s'il y en a une.
// Fermeture par un tap, un balayage vers le bas ou Échap. Plusieurs photos (un souvenir) :
// balayage gauche / droite, flèches du clavier ou boutons. Tamisée en mode nuit, comme partout.
//
// Une vidéo de souvenir s'ouvre dans la même vue : elle se lit au tap, avec le son, jamais toute seule
// (en y arrivant par balayage, on voit sa vignette et ▶) ; pause au tap, au balayage, à la fermeture
// et quand l'app passe en arrière-plan. Sa vignette reste par-dessus tant qu'aucune image n'est
// affichée : ni écran noir pendant le chargement, ni si le téléphone ne sait pas la lire (message, et
// la légende reste visible).

import { h } from './dom.js';
import { icon } from './icons.js';
import { refreshStatusBar } from '../theme.js';

let current = null;
const SWIPE = 60; // px à parcourir pour changer de photo
const CLOSE = 80; // px vers le bas pour fermer
const NO_IMAGE = 10_000; // ms sans la moindre image alors que la vidéo devrait se lire : illisible
const PROBLEMS = {
  reseau: 'Pas de réseau, et cette vidéo n’est pas encore sur ce téléphone.',
  absente: 'Cette vidéo n’est pas encore arrivée : elle est peut-être en cours d’envoi.',
  illisible: 'Cette vidéo ne se lit pas sur ce téléphone.',
};

/**
 * @param {{ alt: string, caption?: string, url?: string, sources?: (() => Promise<string|null>)[],
 *   video?: { load: () => Promise<{ blob: Blob } | { raison: string }>, forget: () => Promise } }[]} photos
 *   url : adresse locale (blob:) déjà connue ; sources : à essayer dans l'ordre, chacune
 *   remplace la précédente (la vignette, puis la photo entière) ; video : c'est une vidéo, dont les
 *   sources donnent la vignette et load le fichier (forget oublie une copie locale illisible)
 * @param {number} [start] photo ouverte en premier ; une vidéo se lit aussitôt (on vient de la toucher)
 */
export function openPhotoViewer(photos, start = 0) {
  current?.close();
  const many = photos.length > 1;
  const videos = photos.some((p) => p.video);
  let index = start;
  const img = h('img', { class: 'viewer-img', draggable: 'false', 'data-testid': 'photo-grande' });
  const video = videos ? h('video', { class: 'viewer-video', playsinline: true, preload: 'auto', 'data-testid': 'video-grande' }) : null;
  const playBtn = videos ? h('button', { type: 'button', class: 'viewer-play', 'data-testid': 'video-lire' }) : null; // son tap remonte au cadre, plus bas
  const note = videos ? h('div', { class: 'viewer-note', role: 'status', 'data-testid': 'video-message' }) : null;
  const closeBtn = videos ? h('button', {
    type: 'button', class: 'viewer-arrow viewer-close', 'aria-label': 'Fermer', 'data-testid': 'video-fermer', onclick: (ev) => { ev.stopPropagation(); close(); },
  }, icon('fermer', 22, 2.2)) : null;
  const caption = h('p', { class: 'viewer-caption', 'data-testid': 'photo-legende' });
  const counter = h('span', { class: 'viewer-count', 'data-testid': 'photo-compteur' });
  const arrow = (step, iconName, label, testid) => h('button', {
    type: 'button', class: 'viewer-arrow', 'aria-label': label, 'data-testid': testid,
    onclick: (ev) => { ev.stopPropagation(); go(step); },
  }, icon(iconName, 22, 2.2));
  const prev = arrow(-1, 'retour', videos ? 'Précédente' : 'Photo précédente', 'photo-precedente');
  const next = arrow(1, 'suivant', videos ? 'Suivante' : 'Photo suivante', 'photo-suivante');
  // Ce qui suit le doigt. Sans vidéo, l'image seule, comme avant.
  const stage = videos ? h('div', { class: 'viewer-stage' }, video, img, playBtn, note) : img;
  const el = h('div', {
    class: 'viewer', role: 'dialog', 'aria-modal': 'true', tabindex: '-1', 'data-testid': 'photo-plein-ecran',
  },
  stage,
  closeBtn,
  h('div', { class: 'viewer-foot' },
    h('div', { 'aria-live': 'polite' }, caption, many ? h('span', { class: 'sr-only', 'data-viewer': 'position' }) : null),
    many
      ? h('div', { class: 'viewer-nav' }, prev, counter, next)
      : videos ? null : h('p', { class: 'viewer-hint', 'aria-hidden': 'true' }, 'Touchez pour fermer')));
  const previousFocus = document.activeElement;

  /** Affiche la photo `index` ; elle arrive du côté où l'on va (0 : sur place). */
  function show(from = 0) {
    const p = photos[index];
    const mine = index;
    el.setAttribute('aria-label', p.alt);
    img.alt = p.alt;
    caption.textContent = p.caption || '';
    counter.textContent = `${index + 1} / ${photos.length}`;
    if (many) el.querySelector('[data-viewer=position]').textContent = `${p.video ? 'Vidéo' : 'Photo'} ${index + 1} sur ${photos.length}`;
    prev.disabled = index === 0;
    next.disabled = index === photos.length - 1;
    img.dataset.index = String(index);
    if (videos) resetVideo(p);
    const set = (url) => { if (url && current === handle && index === mine) img.src = url; };
    img.removeAttribute('src');
    if (p.url) img.src = p.url;
    (async () => { for (const load of p.sources || []) set(await load()); })();
    if (from) {
      stage.style.transition = 'none';
      stage.style.transform = `translateX(${from * 40}vw)`;
      stage.getBoundingClientRect(); // position de départ prise en compte avant l'animation
    }
    stage.style.transition = '';
    stage.style.transform = '';
  }
  function go(step) {
    if (!photos[index + step]) return;
    index += step;
    show(step);
  }

  // ---------- vidéo ----------
  // data-video du cadre : prete (▶) → charge → lit ⇄ pause → prete (fin), ou probleme (message).
  let file = null;  // adresse blob: du fichier affiché
  let turn = 0;     // change à chaque photo ou relance : une réponse en retard est ignorée
  let watch = null; // minuteur « aucune image »
  const state = () => stage.dataset.video;
  function setVideo(to) {
    stage.dataset.video = to;
    playBtn.hidden = to === 'charge' || to === 'probleme';
    playBtn.setAttribute('aria-label', to === 'lit' ? 'Mettre en pause' : 'Lire la vidéo');
    playBtn.replaceChildren(icon(to === 'lit' ? 'pause' : 'lecture', 34, 2.2));
    note.replaceChildren(...(to === 'charge' ? [h('p', {}, 'Chargement de la vidéo…')] : []));
  }
  /** Quitte la vidéo affichée : lecture arrêtée, fichier rendu. */
  function dropVideo() {
    turn++;
    clearTimeout(watch);
    video.pause();
    if (file) {
      URL.revokeObjectURL(file);
      file = null;
      video.removeAttribute('src');
      video.load();
    }
    delete stage.dataset.image;
  }
  function resetVideo(p) {
    dropVideo();
    if (p.video) setVideo('prete');
    else { delete stage.dataset.video; playBtn.hidden = true; note.replaceChildren(); }
    closeBtn.hidden = !p.video;
  }
  function problem(raison) {
    clearTimeout(watch);
    video.pause();
    delete stage.dataset.image; // la vignette revient
    setVideo('probleme');
    note.replaceChildren(
      h('p', {}, PROBLEMS[raison] || PROBLEMS.illisible),
      h('button', { type: 'button', class: 'viewer-retry', 'data-testid': 'video-reessayer', onclick: async (ev) => {
        ev.stopPropagation();
        if (moved && ev.detail) return; // fin d'un balayage
        const p = photos[index];
        dropVideo();
        video.load(); // dans le tap : voir toggle
        const mine = turn;
        setVideo('charge');
        if (raison === 'illisible') await p.video.forget().catch(() => {}); // peut-être une copie abîmée
        if (mine === turn) play();
      } }, 'Réessayer'));
  }
  /** Lit la vidéo affichée, en la chargeant d'abord s'il le faut. */
  async function play() {
    const mine = turn;
    if (!file) {
      setVideo('charge');
      const r = await photos[index].video.load().catch(() => ({ raison: 'reseau' }));
      if (mine !== turn) return;
      if (!r.blob) { problem(r.raison); return; }
      file = URL.createObjectURL(r.blob);
      video.src = file;
    }
    clearTimeout(watch);
    watch = setTimeout(() => {
      if (mine === turn && stage.dataset.image !== 'oui' && state() !== 'pause' && document.visibilityState === 'visible') problem('illisible');
    }, NO_IMAGE);
    try {
      await video.play();
    } catch (e) {
      if (mine !== turn || state() === 'probleme') return;
      if (e.name === 'NotAllowedError') { clearTimeout(watch); setVideo('prete'); } // iOS veut un nouveau tap : ▶
      else if (e.name !== 'AbortError') problem('illisible');
    }
  }
  /** Tap sur la vidéo. */
  function toggle() {
    if (state() === 'lit') { video.pause(); return; }
    if (state() !== 'prete' && state() !== 'pause') return;
    // iOS n'autorise le son que dans le tap : load() lève la restriction pour cet élément, la lecture
    // peut alors commencer une fois le fichier arrivé.
    if (!file) video.load();
    play();
  }
  if (videos) {
    const shown = () => { if (file) stage.dataset.image = 'oui'; }; // une image est à l'écran : la vignette s'efface
    video.addEventListener('playing', () => {
      if (!file) return;
      if (!video.videoWidth) { problem('illisible'); return; } // le son seul : ce téléphone ne décode pas l'image
      setVideo('lit');
      if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(shown);
      else video.addEventListener('timeupdate', shown, { once: true });
    });
    video.addEventListener('pause', () => { if (file && state() === 'lit') setVideo(video.ended ? 'prete' : 'pause'); });
    video.addEventListener('ended', () => { if (file && state() !== 'probleme') setVideo('prete'); });
    video.addEventListener('error', () => { if (file) problem('illisible'); });
  }
  const onHidden = () => { if (document.visibilityState === 'hidden') video?.pause(); };
  document.addEventListener('visibilitychange', onHidden);

  // Le doigt : vertical (vers le bas) = fermer, horizontal = changer de photo. Le premier
  // mouvement net décide de l'axe, jusqu'au lâcher.
  let at = null; // { x, y } : point de départ
  let axis = null;
  let dx = 0;
  let dy = 0;
  let moved = false;
  el.addEventListener('pointerdown', (ev) => {
    // Flèches et croix seulement : ▶ et « Réessayer » sont au milieu de l'écran, un balayage part souvent d'eux.
    if (ev.target.closest('.viewer-arrow')) return;
    at = { x: ev.clientX, y: ev.clientY };
    axis = null; dx = 0; dy = 0; moved = false;
    stage.style.transition = 'none';
  });
  el.addEventListener('pointermove', (ev) => {
    if (!at) return;
    dx = ev.clientX - at.x;
    dy = ev.clientY - at.y;
    if (!axis && Math.max(Math.abs(dx), Math.abs(dy)) > 6) { axis = many && Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'; moved = true; }
    if (axis === 'x') {
      const edge = !photos[index + (dx < 0 ? 1 : -1)]; // au bout : la photo résiste
      stage.style.transform = `translateX(${edge ? dx / 4 : dx}px)`;
    } else if (axis === 'y') {
      stage.style.transform = `translateY(${Math.max(0, dy)}px)`;
      el.style.setProperty('--viewer-fade', String(Math.max(0.3, 1 - Math.max(0, dy) / 400)));
    }
  });
  const release = (ev) => {
    if (!at) return;
    at = null;
    el.style.removeProperty('--viewer-fade');
    if (ev.type === 'pointerup' && axis === 'y' && dy > CLOSE) { close(); return; }
    stage.style.transition = '';
    stage.style.transform = '';
    if (ev.type === 'pointerup' && axis === 'x' && Math.abs(dx) > SWIPE) go(dx < 0 ? 1 : -1);
  };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
  el.addEventListener('click', (ev) => {
    if (moved && ev.detail) return; // fin d'un geste (detail 0 : clavier)
    if (photos[index].video && stage.contains(ev.target)) toggle(); // sur la vidéo : lire ou mettre en pause
    else close();
  });
  const onKey = (ev) => {
    if (ev.key === 'Escape') { ev.stopImmediatePropagation(); close(); } // la feuille dessous reste ouverte
    if (ev.key === 'ArrowLeft') go(-1);
    if (ev.key === 'ArrowRight') go(1);
    if (ev.key === ' ' && photos[index].video && !ev.target.closest?.('button')) { ev.preventDefault(); toggle(); }
  };
  document.addEventListener('keydown', onKey, true);

  function close() {
    if (current !== handle) return;
    current = null;
    if (videos) dropVideo();
    document.removeEventListener('visibilitychange', onHidden);
    document.removeEventListener('keydown', onKey, true);
    el.remove();
    refreshStatusBar(); // iOS 26 : sinon la barre d'état reste noire
    previousFocus?.focus?.({ preventScroll: true });
  }
  const handle = { close };
  current = handle;
  show();
  document.body.append(el);
  el.focus({ preventScroll: true });
  if (photos[index].video) toggle(); // on vient de toucher cette vidéo : elle se lit
  return handle;
}

export const closePhotoViewer = () => current?.close();
