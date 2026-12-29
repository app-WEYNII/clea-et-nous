// Clea & Nous — souvenirs (V3, bloc E) : la liste, un souvenir ouvert, la saisie.
// « Premières fois » et moments à garder : titre, date, texte, jusqu'à 20 photos légendées.
// - Saisie depuis « Nouveau souvenir » ou « + › Souvenir » (tous les rôles, garde comprise) : premières fois proposées
//   en un tap, date du jour par défaut (jamais dans le futur), photos choisies ensemble dans la
//   galerie puis compressées une par une sur le téléphone. On peut en ajouter plus tard.
// - Les photos se rangent en glissant leur poignée (un tap dessus : « Monter / Descendre ») ; la
//   couverture se choisit à part, et reste la même photo quand on change l'ordre.
// - Liste depuis « Souvenirs » dans la barre : du plus récent au plus ancien, groupée par mois,
//   l'âge de Cléa à chaque souvenir (« Cléa avait 3 semaines »), la photo de couverture et « 6 photos ».
// - Un souvenir s'ouvre avec ses photos (en grille, légende dessous ; un tap : plein écran, on
//   passe de l'une à l'autre en balayant), son texte et ses échanges (réactions, réponses).
// - Une vidéo (10 s au plus) se range, se légende et se choisit comme une photo : vignette avec sa
//   durée (« 0:08 »), lecture au tap en plein écran.
// Les souvenirs d'avant (une seule photo, photo_path) passent par les mêmes fonctions :
// souvenirPhotos, souvenirCover et withPhotos (calc.js).
// Droits (serveur, règle générale du trigger) : la garde ne modifie que ses souvenirs ;
// sur ceux des autres, elle commente, répond et réagit.

import { h, canEdit, authorName } from './dom.js';
import { icon } from './icons.js';
import { openSheet } from './sheet.js';
import { openScreen } from './screen.js';
import { showToast } from './toast.js';
import { openThread, onLongPress, openReactionPicker } from './social.js';
import { openPhotoViewer } from './photo-viewer.js';
import { dragRow, shiftRow } from './ranger.js';
import { videoPicker } from './video-ajout.js';
import { record } from './entries.js';
import { measureMs, dateValue } from './croissance.js';
import * as sync from '../sync.js';
import * as store from '../store.js';
import * as souvenirs from '../souvenirs.js';
import {
  isVideo, videoLength, mediaCount, souvenirVideoPath, SOUVENIR_VIDEOS_MAX,
  toMs, memoryAge, memoryFeed, memoryDateLabel, memoryDayLabel, souvenirError, souvenirPhotoPath,
  souvenirPhotos, souvenirCover, withPhotos, mergePhotos, mergeCover, COUVERTURE_ANCIENNE,
  reactionsOf, repliesOf, plural, formatBytes,
  SOUVENIR_SUGGESTIONS, SOUVENIR_TITRE_MAX, SOUVENIR_TEXTE_MAX, SOUVENIR_PHOTOS_MAX, SOUVENIR_LEGENDE_MAX,
} from '../calc.js';

const babyOf = (ctx) => ctx.babies[0];
const birthMs = (ctx) => (babyOf(ctx)?.birth_at ? toMs(babyOf(ctx).birth_at) : null);
const firstName = (ctx) => babyOf(ctx)?.first_name || 'Bébé';
const FREE_QUOTA = 1024 ** 3; // 1 Go de stockage sur le plan gratuit

/** « Cléa avait 3 semaines », « Cléa a 8 jours » (aujourd'hui) ; null sans date de naissance. */
export const ageLine = (ctx, e, now) => memoryAge(firstName(ctx), birthMs(ctx), toMs(e.started_at), now);

// ---------- photo d'un souvenir ----------

/**
 * Cadre d'une photo (un élément de souvenirPhotos) : la vignette, ou la photo entière, remplie
 * dès qu'elle est là. Pas encore arrivée (envoyée depuis un autre téléphone) : on réessaie.
 */
function photoFrame(photo, { kind: wanted = 'mini', cls = 'souvenir-thumb', onTap = null, alt = '' } = {}) {
  const kind = isVideo(photo) ? 'mini' : wanted; // le fichier d'une vidéo n'est demandé qu'au tap
  const el = h(onTap ? 'button' : 'span', {
    class: `${cls} souvenir-photo-wait`, 'data-testid': onTap ? 'souvenir-photo' : 'souvenir-vignette', 'data-photo': photo.id || COUVERTURE_ANCIENNE,
    ...(onTap ? { type: 'button', 'aria-label': `${isVideo(photo) ? 'Lire' : 'Voir en grand'} : ${alt}`, disabled: true } : { 'aria-hidden': 'true' }),
  }, icon('photo', kind === 'full' ? 28 : 22));
  let tries = 0;
  const show = (src, state) => {
    el.classList.remove('souvenir-photo-wait');
    el.dataset.state = state;
    el.replaceChildren(h('img', { src, alt, class: 'souvenir-img', draggable: 'false' }), ...videoBadge(photo));
    if (onTap) { el.disabled = false; el.onclick = onTap; }
  };
  const fill = async () => {
    // Photo entière : la vignette d'abord (souvent déjà en local), puis la photo entière.
    const mini = await souvenirs.souvenirPhotoUrl(photo, 'mini');
    if (mini) show(mini, kind === 'full' ? 'vignette' : 'ok');
    const full = kind === 'full' ? await souvenirs.souvenirPhotoUrl(photo, 'full') : null;
    if (full) show(full, 'ok');
    if (mini || full) return;
    el.dataset.state = 'attente';
    if (onTap) el.replaceChildren(icon(isVideo(photo) ? 'video' : 'photo', 28), h('span', { class: 'souvenir-photo-note' }, `${isVideo(photo) ? 'Vidéo' : 'Photo'} en cours d'envoi`));
    if (tries++ < 6) setTimeout(() => { if (el.isConnected) fill(); }, 10_000);
  };
  fill();
  return el;
}

/** Durée d'une vidéo, posée sur sa vignette : « ▶ 0:08 » ; rien pour une photo. */
const videoBadge = (photo) => (isVideo(photo)
  ? [h('span', { class: 'video-badge', 'data-testid': 'video-duree', 'aria-hidden': 'true' }, icon('lecture', 13, 3), videoLength(photo.duree))]
  : []);

/**
 * Photo ouverte en plein écran : la vignette tout de suite, puis la photo entière. Une vidéo : sa
 * vignette, et son fichier au tap.
 */
const viewerItem = (photo, titre) => ({
  alt: photoAlt(photo, titre),
  caption: photo.legende,
  sources: (isVideo(photo) ? ['mini'] : ['mini', 'full']).map((kind) => () => souvenirs.souvenirPhotoUrl(photo, kind)),
  video: isVideo(photo) ? { load: () => souvenirs.souvenirVideo(photo), forget: () => souvenirs.forgetVideoCopy(photo) } : null,
});
const photoAlt = (photo, titre) => `${isVideo(photo) ? 'Vidéo' : 'Photo'} : ${photo.legende || titre}`;

/** Photos d'un souvenir ouvert : une seule en grand, plusieurs en grille ; la légende dessous. */
function photoGallery(e) {
  const photos = souvenirPhotos(e);
  if (!photos.length) return null;
  const titre = e.data?.titre || 'Souvenir';
  const one = photos.length === 1;
  return h('div', { class: one ? 'souvenir-seule' : 'souvenir-grid', 'data-testid': 'souvenir-photos' }, ...photos.map((p, i) => h('figure', { class: 'souvenir-figure' },
    photoFrame(p, {
      kind: one ? 'full' : 'mini', cls: one ? 'souvenir-big' : 'souvenir-tile', alt: photoAlt(p, titre),
      onTap: () => openPhotoViewer(photos.map((x) => viewerItem(x, titre)), i),
    }),
    p.legende ? h('figcaption', { class: 'souvenir-legende', 'data-testid': 'souvenir-legende-lue' }, p.legende) : null)));
}

// ---------- lire un souvenir ----------

/** Un souvenir : photos, titre, âge puis date, texte, puis ses échanges. Modifier / Supprimer si on peut. */
export async function openSouvenirView(ctx, event) {
  const e = (await store.getEvent(event.id)) || event;
  const d = e.data || {};
  const by = authorName(ctx, e);
  const age = ageLine(ctx, e, Date.now());
  const actions = canEdit(ctx, e)
    ? h('div', { class: 'btn-pair' },
      h('button', { type: 'button', class: 'btn btn-danger', 'data-testid': 'souvenir-supprimer', onclick: () => removeSouvenir(ctx, e) }, 'Supprimer'),
      h('button', { type: 'button', class: 'btn btn-neutral', 'data-testid': 'souvenir-modifier', onclick: () => openSouvenir(ctx, e) }, 'Modifier'))
    : null;
  const lead = [
    photoGallery(e),
    h('div', { class: 'souvenir-when' },
      age ? h('p', { class: 'souvenir-age', 'data-testid': 'souvenir-age' }, age) : null,
      h('p', { class: 'souvenir-date', 'data-testid': 'souvenir-jour' }, memoryDateLabel(toMs(e.started_at)))),
    d.texte ? h('p', { class: 'note-full', 'data-testid': 'souvenir-texte-complet' }, d.texte) : null,
  ].filter(Boolean);
  return openThread(ctx, e, {
    title: d.titre || 'Souvenir', subtitle: by ? `Souvenir noté par ${by}` : 'Souvenir', lead, actions,
  });
}

async function removeSouvenir(ctx, e) {
  if (!confirm(`Supprimer le souvenir « ${e.data?.titre || ''} » ?`)) return;
  const row = await sync.softDelete(e.id);
  showToast({ message: 'Souvenir supprimé', event: row, onUndo: () => sync.save({ id: e.id, deleted_at: null }) });
}

// ---------- saisie / modification ----------

/**
 * Nouveau souvenir, ou modification d'un souvenir (auteur ou parent).
 * @param {object} ctx
 * @param {object} [existing]
 */
export function openSouvenir(ctx, existing = null) {
  const d = existing?.data || {};
  const id = existing?.id || crypto.randomUUID(); // connu dès l'ouverture : il est dans le nom des photos
  const sheet = openSheet({
    title: existing ? 'Modifier le souvenir' : 'Souvenir',
    subtitle: existing ? null : 'Une première fois, un moment à garder',
    testid: 'sheet-souvenir',
    onClose: () => {
      picker.stop();
      photos.forEach((p) => p.preview && URL.revokeObjectURL(p.preview));
    },
  });
  const now = Date.now();
  const titre = h('input', {
    type: 'text', class: 'input', maxlength: String(SOUVENIR_TITRE_MAX), autocomplete: 'off', enterkeyhint: 'next',
    placeholder: 'Premier sourire', 'aria-label': 'Titre du souvenir', 'data-testid': 'souvenir-titre',
  });
  titre.value = d.titre || '';
  const suggestions = existing ? null : h('div', { class: 'chips souvenir-chips', role: 'group', 'aria-label': 'Premières fois' },
    ...SOUVENIR_SUGGESTIONS.map((t) => h('button', {
      type: 'button', class: 'chip', 'data-testid': 'souvenir-suggestion', onclick: () => { titre.value = t; titre.focus(); },
    }, t)));
  const date = h('input', {
    type: 'date', class: 'input', value: dateValue(existing ? toMs(existing.started_at) : now), max: dateValue(now),
    'aria-label': 'Date du souvenir', 'data-testid': 'souvenir-date',
  });
  const texte = h('textarea', {
    class: 'input textarea', rows: '4', maxlength: String(SOUVENIR_TEXTE_MAX), placeholder: 'Ce qui s’est passé, ce qu’on veut retenir…',
    'aria-label': 'Texte du souvenir', 'data-testid': 'souvenir-texte',
  });
  texte.value = d.texte || '';

  // Photos et vidéos : celles du souvenir (déjà enregistrées), puis les nouvelles ({ full, mini, preview }).
  const opened = souvenirPhotos(existing);
  const openedCover = souvenirCover(existing);
  let photos = opened.map((p) => ({ ...p }));
  let cover = photos.find((p) => p.path === openedCover?.path) || null; // toujours une photo précise, dès qu'il y en a une
  const fileInput = h('input', {
    type: 'file', accept: 'image/*', multiple: true, class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true', 'data-testid': 'souvenir-photo-input',
  });
  const photoList = h('ul', { class: 'souvenir-photo-list', 'data-testid': 'souvenir-photo-liste' });
  const rows = new Map(); // ligne → { p, update(place, nombre) }
  let preparing = false;  // des photos ou une vidéo choisies sont en cours de compression
  const orderHint = h('p', { class: 'field-hint', 'data-testid': 'souvenir-photo-aide' }, 'Glisse la poignée pour changer l’ordre. La couverture s’affiche dans la liste des souvenirs.');
  const moved = h('p', { class: 'sr-only', role: 'status' });
  const progress = h('p', { class: 'sheet-note', role: 'status', hidden: true, 'data-testid': 'souvenir-photo-preparation' });
  const pick = h('button', {
    type: 'button', class: 'btn btn-neutral btn-wide', 'data-testid': 'souvenir-photo-choisir', onclick: () => fileInput.click(),
  }, icon('photo', 20), h('span', {}));
  const picker = videoPicker({
    onBusy: (busy) => { preparing = busy; save.disabled = busy; error.textContent = ''; updatePhotos(); },
    onAdd: async ({ full, image, duree }) => {
      const mini = await souvenirs.compressMini(image);
      if (save.isConnected) addItem({ type: 'video', duree, full, mini });
    },
  });
  const error = h('p', { class: 'form-error', role: 'alert', 'data-testid': 'souvenir-erreur' });
  const save = h('button', { type: 'button', class: 'btn btn-primary btn-wide', 'data-testid': 'souvenir-save' }, 'Enregistrer');

  /** Après tout changement : l'ordre est celui des lignes ; la couverture retirée laisse sa place à la première. */
  function updatePhotos() {
    const list = [...photoList.children];
    photos = list.map((row) => rows.get(row).p);
    if (!photos.includes(cover)) cover = photos[0] || null;
    list.forEach((row, i) => rows.get(row).update(i, list.length));
    orderHint.hidden = photos.length < 2;
    pick.lastChild.textContent = photos.length ? 'Ajouter d’autres photos' : 'Ajouter des photos';
    pick.hidden = preparing || photos.length >= SOUVENIR_PHOTOS_MAX;
    picker.update({ hidden: preparing || photos.length >= SOUVENIR_PHOTOS_MAX, full: photos.filter(isVideo).length >= SOUVENIR_VIDEOS_MAX });
  }
  /** Une photo ou une vidéo prête : une ligne de plus, à la fin. */
  function addItem(item) {
    const itemId = crypto.randomUUID();
    const path = (isVideo(item) ? souvenirVideoPath : souvenirPhotoPath)(ctx.householdId, id, itemId);
    photoList.append(photoRow({ id: itemId, path, legende: '', v: new Date().toISOString(), preview: URL.createObjectURL(item.mini), ...item }));
    updatePhotos();
  }
  /** « Monter / Descendre » sous une seule ligne à la fois (null : aucune). */
  function showMoves(row) {
    for (const x of photoList.children) {
      const open = x === row;
      x.querySelector('.souvenir-photo-moves').hidden = !open;
      x.querySelector('.souvenir-poignee').setAttribute('aria-expanded', String(open));
    }
  }
  function move(row, step) {
    if (!shiftRow(row, step)) return;
    updatePhotos();
    row.scrollIntoView({ block: 'nearest' });
    const { p } = rows.get(row);
    moved.textContent = `${isVideo(p) ? 'Vidéo' : 'Photo'} ${photos.indexOf(p) + 1} sur ${photos.length}`;
  }
  /** Une photo (ou une vidéo) de la saisie : poignée, vignette, légende, couverture, retirer ; seule, ni poignée ni couverture. */
  function photoRow(p) {
    const nom = isVideo(p) ? 'vidéo' : 'photo';
    const legende = h('input', {
      type: 'text', class: 'input', maxlength: String(SOUVENIR_LEGENDE_MAX), autocomplete: 'off', enterkeyhint: 'done',
      placeholder: 'Légende (Grand-père…)', 'aria-label': `Légende de la ${nom}`, 'data-testid': 'souvenir-legende',
      oninput: () => { p.legende = legende.value; },
    });
    legende.value = p.legende;
    const handle = h('button', {
      type: 'button', class: 'souvenir-poignee', 'aria-expanded': 'false', 'data-testid': 'souvenir-poignee',
      onclick: () => showMoves(moves.hidden ? row : null),
      onkeydown: (ev) => {
        const step = { ArrowUp: -1, ArrowDown: 1 }[ev.key];
        if (step) { ev.preventDefault(); move(row, step); }
      },
    }, icon('poignee', 22, 3));
    const coverBtn = h('button', {
      type: 'button', class: 'souvenir-couverture', 'data-testid': 'souvenir-couverture',
      onclick: () => { cover = p; updatePhotos(); },
    }, icon('valider', 16, 2.6), 'Couverture');
    const step = (n, label, testid) => h('button', {
      type: 'button', class: 'btn btn-neutral', 'data-testid': testid, onclick: () => move(row, n),
    }, label);
    const up = step(-1, 'Monter', 'souvenir-monter');
    const down = step(1, 'Descendre', 'souvenir-descendre');
    const moves = h('div', { class: 'souvenir-photo-moves', hidden: true }, up, down);
    const row = h('li', { class: 'souvenir-photo-row', 'data-testid': 'souvenir-photo-ligne' },
      handle,
      p.preview
        ? h('span', { class: 'souvenir-thumb' }, h('img', { src: p.preview, alt: `Aperçu de la ${nom}`, class: 'souvenir-img', draggable: 'false', 'data-testid': 'souvenir-apercu' }), ...videoBadge(p))
        : photoFrame(p),
      h('div', { class: 'souvenir-photo-fields' },
        legende,
        h('div', { class: 'souvenir-photo-actions' },
          coverBtn,
          h('button', {
            type: 'button', class: 'round-btn souvenir-photo-off', 'aria-label': `Retirer cette ${nom}`, 'data-testid': 'souvenir-photo-retirer',
            onclick: () => {
              if (p.preview) URL.revokeObjectURL(p.preview);
              rows.delete(row);
              row.remove();
              error.textContent = '';
              updatePhotos();
            },
          }, icon('fermer', 18, 2.2)))),
      moves);
    dragRow(handle, row, { onStart: () => showMoves(null), onDrop: updatePhotos });
    rows.set(row, {
      p,
      update: (i, n) => {
        handle.hidden = n < 2;
        coverBtn.hidden = n < 2;
        if (n < 2) moves.hidden = true;
        handle.setAttribute('aria-label', `Déplacer la ${nom} ${i + 1} sur ${n}`);
        coverBtn.setAttribute('aria-pressed', String(p === cover));
        coverBtn.setAttribute('aria-label', p === cover ? `${nom === 'photo' ? 'Photo' : 'Vidéo'} de couverture` : `Mettre cette ${nom} en couverture`);
        up.disabled = i === 0;
        down.disabled = i === n - 1;
      },
    });
    return row;
  }
  // Une par une : le téléphone ne garde qu'une image entière en mémoire à la fois.
  fileInput.addEventListener('change', async () => {
    const chosen = [...(fileInput.files || [])];
    fileInput.value = '';
    if (!chosen.length) return;
    const files = chosen.slice(0, SOUVENIR_PHOTOS_MAX - photos.length);
    const problems = [];
    if (files.length < chosen.length) problems.push(`${SOUVENIR_PHOTOS_MAX} ${photos.some(isVideo) ? 'photos et vidéos' : 'photos'} au plus : ${plural(chosen.length - files.length, 'photo laissée', 'photos laissées')} de côté.`);
    error.textContent = '';
    save.disabled = true;
    preparing = true;
    updatePhotos();
    progress.hidden = false;
    let failed = 0;
    for (const [i, file] of files.entries()) {
      progress.textContent = files.length > 1 ? `Préparation des photos : ${i + 1} sur ${files.length}` : 'Préparation de la photo…';
      try {
        const { full, mini } = await souvenirs.compressSouvenirPhoto(file);
        if (!save.isConnected) return; // saisie fermée entre-temps
        addItem({ full, mini });
      } catch (err) {
        console.warn('Photo illisible', err);
        failed++;
      }
    }
    if (failed) problems.push(failed > 1 ? `${failed} photos n'ont pas pu être préparées.` : "Une photo n'a pas pu être préparée.");
    error.textContent = problems.join(' ');
    progress.hidden = true;
    save.disabled = false;
    preparing = false;
    updatePhotos();
  });
  photoList.append(...photos.map(photoRow));
  updatePhotos();

  save.addEventListener('click', async () => {
    const t = titre.value.trim();
    const x = texte.value.trim();
    const err = souvenirError({ titre: t, texte: x });
    if (err) { error.textContent = err; return; }
    const atMs = existing && dateValue(toMs(existing.started_at)) === date.value
      ? toMs(existing.started_at) // date inchangée : on garde l'heure
      : measureMs(date.value);
    if (atMs == null) { error.textContent = 'Indique la date du souvenir.'; return; }
    if (atMs > Date.now()) { error.textContent = "Cette date n'est pas encore passée."; return; }

    // Le souvenir a pu changer ailleurs pendant la saisie : on part de sa dernière version.
    const latest = existing ? ((await store.getEvent(id)) || existing) : null;
    const list = mergePhotos(photos, opened, souvenirPhotos(latest));
    const tooMany = list.length > SOUVENIR_PHOTOS_MAX ? `${SOUVENIR_PHOTOS_MAX} ${list.some(isVideo) ? 'photos et vidéos' : 'photos'}`
      : list.filter(isVideo).length > SOUVENIR_VIDEOS_MAX ? `${SOUVENIR_VIDEOS_MAX} vidéos` : null;
    if (tooMany) { error.textContent = `${tooMany} au plus : d'autres ont été ajoutées depuis un autre téléphone.`; return; }
    const data = withPhotos({ ...(latest?.data || {}), titre: t }, list, mergeCover(cover, openedCover, souvenirCover(latest), list));
    if (x) data.texte = x; else delete data.texte;
    save.disabled = true; // un seul enregistrement, même en tapant deux fois
    // Les photos attendent AVANT la ligne : ce téléphone les affiche tout de suite, elles partent ensuite.
    try {
      await souvenirs.saveWithPhotos(id, list.filter((p) => p.full), async () => {
        sheet.close();
        if (existing) await sync.save({ id, started_at: new Date(atMs).toISOString(), data });
        else await record(ctx, { id, type: 'souvenir', data }, `Souvenir enregistré · ${t}`, atMs, { changeTime: false });
      });
    } catch (e) {
      console.error('Souvenir non enregistré', e);
      error.textContent = "Rien n'a été enregistré : il n'y a peut-être plus assez de place sur ce téléphone.";
      save.disabled = false;
      return;
    }
    for (const p of opened) if (!list.some((q) => q.path === p.path)) souvenirs.forgetPhoto(p); // retirée
  });

  sheet.body.append(...[
    suggestions,
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Titre'), titre),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Date'), date),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Texte (facultatif)'), texte),
    h('div', { class: 'field' }, h('p', { class: 'field-label' }, 'Photos et vidéos (facultatives)'), orderHint, photoList, moved, progress, pick, fileInput, picker.el),
    error,
    save,
  ].filter(Boolean));
  if (!existing) setTimeout(() => titre.focus(), 50);
}

// ---------- la liste ----------

/** Écran Souvenirs : « Nouveau souvenir », puis tous les souvenirs, groupés par mois, l'âge de Cléa à chacun. */
export function openSouvenirs(ctx) {
  const screen = openScreen({ id: 'souvenirs', title: 'Souvenirs', onClose: () => { stop(); stopPhotos(); } });
  const stop = sync.onChange(render);
  const stopPhotos = souvenirs.onPhotoChange(render);
  const content = h('div', { class: 'journal', 'data-testid': 'journal' });
  const usage = h('p', { class: 'journal-usage', 'data-testid': 'journal-place' });
  screen.body.append(
    h('button', {
      type: 'button', class: 'btn btn-primary btn-wide', 'data-testid': 'journal-ajouter', onclick: () => openSouvenir(ctx),
    }, icon('etoile', 20), ' Nouveau souvenir'),
    content,
    usage);

  async function render() {
    const now = Date.now();
    const events = await store.listEvents(ctx.householdId);
    const groups = memoryFeed(events, now);
    if (!groups.length) {
      content.replaceChildren(h('section', { class: 'card journal-empty', 'data-testid': 'journal-vide' },
        icon('etoile', 28),
        h('p', {}, `Aucun souvenir pour l'instant.`),
        h('p', { class: 'sheet-note' }, `Premier sourire, premier bain… Garde ici les moments de ${firstName(ctx)}, avec des photos si tu veux.`)));
    } else {
      content.replaceChildren(...groups.map((g) => h('section', { class: 'journal-month', 'data-testid': 'journal-mois', 'data-mois': g.key },
        h('h3', { class: 'journal-month-title' }, g.label.charAt(0).toUpperCase() + g.label.slice(1)),
        h('ol', { class: 'journal-list' }, ...g.items.map((e) => card(ctx, e, events, now))))));
    }
    const u = await souvenirs.mediaUsage(ctx.householdId);
    usage.textContent = u
      ? `${plural(u.photos, 'photo')}${u.videos ? ` · ${plural(u.videos, 'vidéo')}` : ''} · ${formatBytes(u.bytes)} sur ${formatBytes(FREE_QUOTA)} de stockage gratuit`
      : '';
  }
  render();
  return screen;
}

function card(ctx, e, events, now) {
  const d = e.data || {};
  const age = ageLine(ctx, e, now);
  const day = memoryDayLabel(toMs(e.started_at)); // le mois et l'année sont le titre du groupe
  const photos = souvenirPhotos(e);
  const by = authorName(ctx, e);
  const reactions = reactionsOf(events, e.id, ctx.userId);
  const replies = repliesOf(events, e.id).length;
  const social = [
    ...reactions.map((r) => `${r.emoji} ${r.count}`),
    replies ? plural(replies, 'réponse') : null,
  ].filter(Boolean).join(' · ');
  const btn = h('button', {
    type: 'button', class: 'souvenir-card', 'data-testid': 'souvenir', 'data-id': e.id,
    'aria-label': [d.titre, age, day, photos.length ? mediaCount(photos) : null].filter(Boolean).join(', '),
    onclick: () => openSouvenirView(ctx, e),
  },
  photos.length ? photoFrame(souvenirCover(e)) : h('span', { class: 'souvenir-thumb souvenir-thumb-empty', 'aria-hidden': 'true' }, icon('etoile', 22)),
  h('span', { class: 'souvenir-main' },
    h('span', { class: 'souvenir-title', 'data-testid': 'souvenir-titre-affiche' }, d.titre || 'Souvenir'),
    age ? h('span', { class: 'souvenir-age', 'data-testid': 'souvenir-age' }, age) : null,
    h('span', { class: 'souvenir-date', 'data-testid': 'souvenir-jour' }, day),
    d.texte ? h('span', { class: 'souvenir-excerpt' }, d.texte) : null,
    h('span', { class: 'souvenir-by' },
      photos.length > 1 ? h('span', { class: 'souvenir-count', 'data-testid': 'souvenir-nb-photos' }, mediaCount(photos)) : null,
      [photos.length > 1 && (by || social) ? ' · ' : '', [by ? `par ${by}` : null, social || null].filter(Boolean).join(' · ')].join(''))));
  onLongPress(btn, () => openReactionPicker(ctx, e));
  return h('li', { class: 'journal-item' }, btn);
}
