// Clea & Nous — journal et souvenirs (V3, bloc E).
// « Premières fois » et moments à garder : titre, date, texte, photo facultative.
// - Saisie depuis « + › Souvenir » (tous les rôles, garde comprise) : premières fois proposées
//   en un tap, date du jour par défaut (jamais dans le futur), photo compressée sur le téléphone.
// - Fil depuis « + › Journal » : du plus récent au plus ancien, groupé par mois, l'âge de Cléa
//   à chaque souvenir (« 3 semaines »).
// - Un souvenir s'ouvre avec sa photo, son texte et ses échanges (réactions, réponses).
// Droits (serveur, règle générale du trigger) : la garde ne modifie que ses souvenirs ;
// sur ceux des autres, elle commente, répond et réagit.

import { h, canEdit, authorName } from './dom.js';
import { icon } from './icons.js';
import { openSheet } from './sheet.js';
import { openScreen } from './screen.js';
import { showToast } from './toast.js';
import { openThread, onLongPress, openReactionPicker } from './social.js';
import { openPhotoViewer } from './photo-viewer.js';
import { record } from './entries.js';
import { measureMs, dateValue } from './croissance.js';
import * as sync from '../sync.js';
import * as store from '../store.js';
import * as souvenirs from '../souvenirs.js';
import {
  toMs, ageLong, memoryFeed, memoryDateLabel, souvenirError, souvenirPhotoPath, reactionsOf, repliesOf, plural,
  formatBytes, SOUVENIR_SUGGESTIONS, SOUVENIR_TITRE_MAX, SOUVENIR_TEXTE_MAX,
} from '../calc.js';

const babyOf = (ctx) => ctx.babies[0];
const birthMs = (ctx) => (babyOf(ctx)?.birth_at ? toMs(babyOf(ctx).birth_at) : null);
const firstName = (ctx) => babyOf(ctx)?.first_name || 'Bébé';
const FREE_QUOTA = 1024 ** 3; // 1 Go de stockage sur le plan gratuit

/** « 3 semaines · 12 décembre 2026 » (l'âge seulement s'il y a une date de naissance). */
function whenLine(ctx, e) {
  const ms = toMs(e.started_at);
  return [ageLong(birthMs(ctx), ms), memoryDateLabel(ms)].filter(Boolean).join(' · ');
}

// ---------- photo d'un souvenir ----------

/**
 * Cadre photo : la vignette (ou la photo entière), remplie dès qu'elle est là. Pas encore
 * arrivée (envoyée depuis un autre téléphone) : « Photo en cours d'envoi », et on réessaie.
 */
function photoFrame(e, { kind = 'mini', cls = 'souvenir-thumb', onTap = null, alt = '' } = {}) {
  const el = h(onTap ? 'button' : 'span', {
    class: `${cls} souvenir-photo-wait`, 'data-testid': kind === 'full' ? 'souvenir-photo' : 'souvenir-vignette',
    ...(onTap ? { type: 'button', 'aria-label': 'Voir la photo en grand', disabled: true } : { 'aria-hidden': 'true' }),
  }, icon('photo', kind === 'full' ? 28 : 22));
  let tries = 0;
  const show = (src, state) => {
    el.classList.remove('souvenir-photo-wait');
    el.dataset.state = state;
    el.replaceChildren(h('img', { src, alt, class: 'souvenir-img', draggable: 'false' }));
    if (onTap) { el.disabled = false; el.onclick = () => onTap(src); }
  };
  const fill = async () => {
    // Photo entière : la vignette d'abord (souvent déjà en local), puis la photo entière.
    const mini = await souvenirs.souvenirPhotoUrl(e, 'mini');
    if (mini) show(mini, kind === 'full' ? 'vignette' : 'ok');
    const full = kind === 'full' ? await souvenirs.souvenirPhotoUrl(e, 'full') : null;
    if (full) show(full, 'ok');
    if (mini || full) return;
    el.dataset.state = 'attente';
    if (kind === 'full') el.replaceChildren(icon('photo', 28), h('span', { class: 'souvenir-photo-note' }, "Photo en cours d'envoi"));
    if (tries++ < 6) setTimeout(() => { if (el.isConnected) fill(); }, 10_000);
  };
  fill();
  return el;
}

// ---------- lire un souvenir ----------

/** Un souvenir : photo, titre, âge et date, texte, puis ses échanges. Modifier / Supprimer si on peut. */
export async function openSouvenirView(ctx, event) {
  const e = (await store.getEvent(event.id)) || event;
  const d = e.data || {};
  const by = authorName(ctx, e);
  const actions = canEdit(ctx, e)
    ? h('div', { class: 'btn-pair' },
      h('button', { type: 'button', class: 'btn btn-danger', 'data-testid': 'souvenir-supprimer', onclick: () => removeSouvenir(ctx, e) }, 'Supprimer'),
      h('button', { type: 'button', class: 'btn btn-neutral', 'data-testid': 'souvenir-modifier', onclick: () => openSouvenir(ctx, e) }, 'Modifier'))
    : null;
  const lead = [
    d.photo_path ? photoFrame(e, {
      kind: 'full', cls: 'souvenir-big', alt: `Photo : ${d.titre}`,
      onTap: (url) => openPhotoViewer(url, firstName(ctx)),
    }) : null,
    h('p', { class: 'souvenir-when', 'data-testid': 'souvenir-age' }, whenLine(ctx, e)),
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
  const sheet = openSheet({
    title: existing ? 'Modifier le souvenir' : 'Souvenir',
    subtitle: existing ? null : 'Une première fois, un moment à garder',
    testid: 'sheet-souvenir',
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

  // Photo : null = inchangée ; { full, mini, preview } = nouvelle ; 'retirer' = retirée.
  let photo = null;
  const fileInput = h('input', {
    type: 'file', accept: 'image/*', class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true', 'data-testid': 'souvenir-photo-input',
  });
  const photoBox = h('div', { class: 'souvenir-photo-field', 'data-testid': 'souvenir-photo-champ' });
  const error = h('p', { class: 'form-error', role: 'alert', 'data-testid': 'souvenir-erreur' });
  const save = h('button', { type: 'button', class: 'btn btn-primary btn-wide', 'data-testid': 'souvenir-save' }, 'Enregistrer');

  const hasPhoto = () => (photo && photo !== 'retirer') || (!photo && d.photo_path);
  function renderPhoto() {
    const pick = (label) => h('button', {
      type: 'button', class: 'btn btn-neutral', 'data-testid': 'souvenir-photo-choisir', onclick: () => fileInput.click(),
    }, icon('photo', 20), label);
    if (!hasPhoto()) { photoBox.replaceChildren(pick('Ajouter une photo')); return; }
    const preview = photo?.preview
      ? h('span', { class: 'souvenir-thumb souvenir-preview' }, h('img', { src: photo.preview, alt: 'Aperçu de la photo', class: 'souvenir-img', 'data-testid': 'souvenir-apercu' }))
      : photoFrame(existing, { cls: 'souvenir-thumb souvenir-preview' });
    photoBox.replaceChildren(preview, h('div', { class: 'souvenir-photo-actions' },
      pick('Changer'),
      h('button', {
        type: 'button', class: 'btn btn-neutral', 'data-testid': 'souvenir-photo-retirer',
        onclick: () => { if (photo?.preview) URL.revokeObjectURL(photo.preview); photo = d.photo_path ? 'retirer' : null; renderPhoto(); },
      }, 'Retirer')));
  }
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    error.textContent = '';
    save.disabled = true;
    photoBox.replaceChildren(h('p', { class: 'sheet-note', 'data-testid': 'souvenir-photo-preparation' }, 'Préparation de la photo…'));
    try {
      const { full, mini } = await souvenirs.compressSouvenirPhoto(file);
      if (photo?.preview) URL.revokeObjectURL(photo.preview);
      photo = { full, mini, preview: URL.createObjectURL(mini) };
    } catch (err) {
      error.textContent = err.message || "Cette photo n'a pas pu être préparée.";
    }
    save.disabled = false;
    renderPhoto();
  });
  renderPhoto();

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

    const id = existing?.id || crypto.randomUUID();
    const data = { ...d, titre: t };
    if (x) data.texte = x; else delete data.texte;
    if (photo === 'retirer') {
      delete data.photo_path;
      delete data.photo_v;
    } else if (photo) {
      data.photo_path = souvenirPhotoPath(ctx.householdId, id);
      data.photo_v = new Date().toISOString();
      // La photo attend AVANT la ligne : ce téléphone l'affiche tout de suite, elle part ensuite.
      await souvenirs.queuePhoto(id, data.photo_path, data.photo_v, photo);
    }
    if (photo && d.photo_v) souvenirs.forgetPhoto(id, d.photo_v); // l'ancienne version, remplacée ou retirée
    sheet.close();
    if (existing) {
      await sync.save({ id, started_at: new Date(atMs).toISOString(), data });
    } else {
      await record(ctx, { id, type: 'souvenir', data }, `Souvenir enregistré · ${t}`, atMs, { changeTime: false });
    }
    souvenirs.flushPhotos();
  });

  sheet.body.append(...[
    suggestions,
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Titre'), titre),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Date'), date),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Texte (facultatif)'), texte),
    h('div', { class: 'field' }, h('p', { class: 'field-label' }, 'Photo (facultative)'), photoBox, fileInput),
    error,
    save,
  ].filter(Boolean));
  if (!existing) setTimeout(() => titre.focus(), 50);
}

// ---------- le fil ----------

/** Écran Journal : tous les souvenirs, groupés par mois, l'âge de Cléa à chacun. */
export function openJournal(ctx) {
  const screen = openScreen({ id: 'journal', title: 'Journal', onClose: () => { stop(); stopPhotos(); } });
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
        h('p', { class: 'sheet-note' }, `Premier sourire, premier bain… Garde ici les moments de ${firstName(ctx)}, avec une photo si tu veux.`)));
    } else {
      content.replaceChildren(...groups.map((g) => h('section', { class: 'journal-month', 'data-testid': 'journal-mois', 'data-mois': g.key },
        h('h3', { class: 'journal-month-title' }, g.label.charAt(0).toUpperCase() + g.label.slice(1)),
        h('ol', { class: 'journal-list' }, ...g.items.map((e) => card(ctx, e, events))))));
    }
    const u = await souvenirs.photoUsage(ctx.householdId);
    usage.textContent = u
      ? `${plural(u.files, 'photo')} · ${formatBytes(u.bytes)} sur ${formatBytes(FREE_QUOTA)} de stockage gratuit`
      : '';
  }
  render();
  return screen;
}

function card(ctx, e, events) {
  const d = e.data || {};
  const by = authorName(ctx, e);
  const reactions = reactionsOf(events, e.id, ctx.userId);
  const replies = repliesOf(events, e.id).length;
  const social = [
    ...reactions.map((r) => `${r.emoji} ${r.count}`),
    replies ? plural(replies, 'réponse') : null,
  ].filter(Boolean).join(' · ');
  const btn = h('button', {
    type: 'button', class: 'souvenir-card', 'data-testid': 'souvenir', 'data-id': e.id,
    'aria-label': `${d.titre}, ${whenLine(ctx, e)}${d.photo_path ? ', avec photo' : ''}`,
    onclick: () => openSouvenirView(ctx, e),
  },
  d.photo_path ? photoFrame(e) : h('span', { class: 'souvenir-thumb souvenir-thumb-empty', 'aria-hidden': 'true' }, icon('etoile', 22)),
  h('span', { class: 'souvenir-main' },
    h('span', { class: 'souvenir-title', 'data-testid': 'souvenir-titre-affiche' }, d.titre || 'Souvenir'),
    h('span', { class: 'souvenir-meta', 'data-testid': 'souvenir-quand' }, whenLine(ctx, e)),
    d.texte ? h('span', { class: 'souvenir-excerpt' }, d.texte) : null,
    h('span', { class: 'souvenir-by' }, [by ? `par ${by}` : null, social || null].filter(Boolean).join(' · '))));
  onLongPress(btn, () => openReactionPicker(ctx, e));
  return h('li', { class: 'journal-item' }, btn);
}
