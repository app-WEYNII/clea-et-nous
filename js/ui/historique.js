// Clea & Nous — journée (historique) : un jour calendaire (heure de Paris), tous types confondus.
// Un tap sur une saisie l'ouvre pour la modifier ou la supprimer (avec confirmation).
// Un dodo par ligne : un ancien sommeil avec des réveils en a plusieurs, qui ouvrent toutes ce sommeil ;
// son commentaire et ses échanges ne sont que sous la première (calc.js › dayLines).
// Un membre « garde » ne peut modifier ou supprimer que ses propres saisies,
// mais il peut commenter toutes les saisies (data.commentaire).
// Un tap sur une note l'ouvre en lecture (texte complet, échanges, Modifier / Supprimer).
// Sous chaque élément : réactions et fil de réponses (voir social.js) ; appui long = réagir.

import { h, canEdit, authorName, authorOf, doerName, notedBy } from './dom.js';
import { icon } from './icons.js';
import { openScreen } from './screen.js';
import { openSheet } from './sheet.js';
import { measureFields } from './croissance.js';
import { rdvFields } from './sante.js';
import { showToast } from './toast.js';
import { segmented, doerField, COULEURS, CONSISTANCES } from './entries.js';
import { legacyKind } from './sommeil.js';
import { socialBlock, onLongPress, openReactionPicker, openThread } from './social.js';
import { openSouvenirView, ageLine } from './journal.js';
import { openStats } from './stats.js';
import { ringFigure, ringIsRead } from './anneau.js';
import * as store from '../store.js';
import * as sync from '../sync.js';
import {
  parisDay, shiftDay, dayLabel, dayLines, describeDodo, nightOf, daySummary, describeEvent, formatClock, formatDuration,
  toMs, wallTimeOnDay, teteeSetStart, teteeSetEnd, keepSeconds, describeCouche, sleepWakings, sleepPieces, wakingError, plural, MINUTE, HOUR,
  isFever, parseCelsius, temperatureError, parisParts, parisWallToMs, dayBounds, ringData, doneBy, withDoer, DOER_LABEL,
} from '../calc.js';

const iso = (ms) => new Date(ms).toISOString();
const THEME_OF = { tetee: 'repas', biberon: 'repas', tirage: 'repas', sommeil: 'sommeil', couche: 'couche' };
const dateFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
const fullDate = (day) => dateFmt.format(new Date(Date.UTC(day.y, day.mo - 1, day.d, 12)));
const dayIndex = (p) => Date.UTC(p.y, p.mo - 1, p.d);

export function openHistorique(ctx) {
  let day = parisDay(Date.now());
  const screen = openScreen({ id: 'historique', title: "Aujourd'hui", onClose: () => stop() });
  const stop = sync.onChange(render);

  const prev = h('button', {
    type: 'button', class: 'round-btn', 'aria-label': 'Jour précédent', 'data-testid': 'jour-precedent',
    onclick: () => { day = shiftDay(day, -1); render(); },
  }, icon('retour', 20, 2.2));
  const next = h('button', {
    type: 'button', class: 'round-btn', 'aria-label': 'Jour suivant', 'data-testid': 'jour-suivant',
    onclick: () => { day = shiftDay(day, 1); render(); },
  }, icon('suivant', 20, 2.2));
  const dateEl = h('p', { class: 'day-nav-date' });
  const ringCard = h('section', { class: 'card card-ring' });
  const pills = h('div', { class: 'pills', 'data-testid': 'jour-resume' });
  const list = h('ol', { class: 'timeline', 'data-testid': 'timeline' });

  screen.body.append(
    h('div', { class: 'day-nav' }, prev, dateEl, next),
    ringCard,
    h('section', { class: 'card card-list' }, pills, list));
  // Garde : pas de bouton Stats dans l'en-tête de l'accueil, il est ici.
  if (ctx.role !== 'parent') {
    screen.body.append(h('button', {
      type: 'button', class: 'btn btn-neutral btn-wide', 'data-testid': 'jour-stats', onclick: () => openStats(ctx),
    }, icon('stats', 20), 'Voir les stats'));
  }

  async function render() {
    const now = Date.now();
    const events = await store.listEvents(ctx.householdId);
    screen.setTitle(dayLabel(day, now));
    dateEl.textContent = fullDate(day);
    next.disabled = dayIndex(day) >= dayIndex(parisDay(now)); // pas de jour futur

    const s = daySummary(events, day, now);
    // Une saisie arrivée d'un autre téléphone pendant une lecture : l'anneau se refait à la fin.
    if (!ringIsRead(ringCard)) {
      ringCard.replaceChildren(ringFigure(ringData(events, dayBounds(day), now, nightOf(ctx.household)), {
        title: dayLabel(day, now), sommeilMs: s.sommeilMs, nowMs: now, events, onEnd: render,
      }));
    }
    const pill = (theme, n, label, wide) => h('span', { class: `pill pill-${theme}${wide ? ' pill-wide' : ''}` }, `${n} ${label}`);
    pills.replaceChildren(
      pill('repas', s.repas, 'repas'),
      pill('couche', s.pipis, s.pipis >= 2 ? 'pipis' : 'pipi'),
      pill('couche', s.cacas, s.cacas >= 2 ? 'cacas' : 'caca'),
      pill('sommeil', formatDuration(s.sommeilMs), 'dodo', true));

    const lines = dayLines(events, dayBounds(day), now); // un RDV apparaît une fois passé
    list.replaceChildren(...(lines.length
      ? lines.map((line) => item(ctx, line, now, events))
      : [h('li', { class: 'timeline-empty' }, 'Rien de noté ce jour-là.')]));
  }
  render();
}

const COMMENT_MAX = 200;

/** Une ligne de la journée (dayLines) : une saisie, ou un dodo. */
function item(ctx, { event: e, startMs, dodo }, now, events) {
  const { title, detail } = dodo ? describeDodo(dodo, nightOf(ctx.household)) : describeEvent(e, now, events, ctx.reminders || []);
  const fever = e.type === 'temperature' && isFever(e.data?.celsius);
  const isNote = e.type === 'note';
  const isMemory = e.type === 'souvenir'; // un tap l'ouvre (photo, texte, échanges)
  const age = isMemory ? ageLine(ctx, e, now) : null;
  const main = !dodo || dodo.first; // les autres dodos du même sommeil ne répètent rien
  const comment = main ? e.data?.commentaire : null;
  const by = doerName(ctx, e);
  const editable = canEdit(ctx, e);
  const time = formatClock(startMs);
  const btn = h('button', {
    type: 'button', class: 'tl-btn', onclick: () => (isNote ? openNote(ctx, e) : isMemory ? openSouvenirView(ctx, e) : openEdit(ctx, e)),
    'aria-label': `${title} à ${time}${age ? `, ${age}` : ''}${isNote || isMemory ? ', lire' : editable ? ', modifier' : ', lecture seule'}`,
  },
  isMemory
    ? h('span', { class: 'tl-star', 'aria-hidden': 'true' }, icon('etoile', 14, 2))
    : h('span', { class: `dot dot-${fever ? 'alerte' : THEME_OF[e.type] || 'neutre'}`, 'aria-hidden': 'true' }),
  h('span', { class: `tl-main${fever ? ' tl-fever' : ''}` },
    h('span', { class: 'tl-title' }, detail && !isNote ? `${title} · ${detail}` : title),
    isNote && detail ? h('span', { class: 'tl-note', 'data-testid': 'tl-note' }, detail) : null,
    age ? h('span', { class: 'tl-age', 'data-testid': 'tl-age' }, age) : null,
    by || !editable
      ? h('span', { class: 'tl-by' }, [by ? `par ${by}` : null, editable ? null : 'lecture seule'].filter(Boolean).join(' · '))
      : null,
    comment ? h('span', { class: 'tl-comment', 'data-testid': 'tl-comment' }, comment) : null),
  h('span', { class: 'tl-time' }, time),
  editable || isNote || isMemory ? null : h('span', { class: 'tl-lock' }, icon('cadenas', 16)));
  onLongPress(btn, () => openReactionPicker(ctx, e));
  return h('li', {
    class: 'tl-item', 'data-testid': 'tl-item', 'data-id': e.id, 'data-type': e.type, 'data-editable': String(editable),
    'data-fever': fever ? 'true' : null, 'data-suite': main ? null : 'true',
  }, btn, dodo ? wakingNotes(ctx, dodo.notes) : null,
  main ? socialBlock(ctx, e, events, now) : null, // supprimés compris : citations
  ...(dodo?.also || []).map((s) => alsoNoted(ctx, s, events, now)));
}

/** Commentaires des réveils qui suivent ce dodo : « Réveil à 3:10 · par Mamie », puis le texte. */
function wakingNotes(ctx, notes) {
  if (!notes.length) return null;
  return h('ul', { class: 'tl-reveils', 'data-testid': 'tl-reveils' }, ...notes.map((w) => {
    const by = authorName(ctx, w);
    return h('li', { 'data-testid': 'tl-reveil', 'data-id': w.id },
      `Réveil à ${formatClock(toMs(w.started_at))}${by ? ` · par ${by}` : ''}`,
      h('span', { class: 'wake-note' }, w.data.commentaire));
  }));
}

/** Un autre sommeil noté pendant ce dodo : compté une seule fois, mais il reste modifiable. */
function alsoNoted(ctx, sleep, events, now) {
  const by = doerName(ctx, sleep);
  const range = `${formatClock(toMs(sleep.started_at))} → ${sleep.ended_at ? formatClock(toMs(sleep.ended_at)) : 'en cours'}`;
  return h('div', { class: 'tl-also', 'data-testid': 'tl-also', 'data-id': sleep.id },
    h('button', { type: 'button', class: 'tl-also-btn', onclick: () => openEdit(ctx, sleep) },
      `Noté aussi : ${range}${by ? ` · par ${by}` : ''}`),
    sleep.data?.commentaire ? h('span', { class: 'tl-comment' }, sleep.data.commentaire) : null,
    socialBlock(ctx, sleep, events, now));
}

/** Réveils d'un sommeil dans son éditeur : un tap en ouvre un ; « Ajouter un réveil ». */
function wakingsField(ctx, sleep, events, close) {
  const now = Date.now();
  const ws = sleepWakings(events, sleep, now);
  return h('div', { class: 'field', 'data-testid': 'edit-reveils' },
    h('p', { class: 'field-label' }, ws.length ? `Réveils (${ws.length})` : 'Réveils'),
    ...ws.map((w) => h('button', {
      type: 'button', class: 'btn btn-neutral btn-wide wake-row', 'data-testid': 'edit-reveil', 'data-id': w.id,
      onclick: () => { close(); openWakingEdit(ctx, sleep, w.event); },
    }, `${formatClock(w.start)} → ${w.end ? formatClock(w.end) : '…'}${w.event.data?.commentaire ? ` · ${w.event.data.commentaire}` : ''}`)),
    h('button', {
      type: 'button', class: 'btn btn-neutral btn-wide', 'data-testid': 'edit-reveil-ajouter',
      onclick: () => { close(); openWakingEdit(ctx, sleep, null); },
    }, icon('plus', 18, 2.2), 'Ajouter un réveil'));
}

/**
 * Réveil pendant un sommeil, saisi ou corrigé à la main : heure du réveil, puis heure de
 * rendormissement OU durée, note optionnelle. Tout membre en ajoute ; on ne modifie que les
 * siens (parents : tous), comme le serveur.
 */
export async function openWakingEdit(ctx, sleepEvent, waking) {
  const sleep = (await store.getEvent(sleepEvent.id)) || sleepEvent;
  const w = waking ? ((await store.getEvent(waking.id)) || waking) : null;
  const editable = !w || canEdit(ctx, w);
  const by = w ? authorName(ctx, w) : null;
  const sheet = openSheet({
    title: w ? `Réveil de ${formatClock(toMs(w.started_at))}` : 'Ajouter un réveil',
    subtitle: by ? `Saisie de ${by}` : `Pendant le dodo de ${formatClock(toMs(sleep.started_at))}`,
    testid: 'sheet-reveil',
  });
  const comment = commentField(w?.data?.commentaire);
  if (!editable) {
    sheet.body.append(
      h('p', { class: 'sheet-note', 'data-testid': 'edit-readonly' },
        `Réveil noté par ${by || 'un parent'} : seuls les parents peuvent le modifier, mais tu peux le commenter.`),
      comment.field,
      h('button', {
        type: 'button', class: 'btn btn-primary btn-wide', 'data-testid': 'edit-comment-save',
        onclick: async () => { sheet.close(); await sync.save({ id: w.id, data: withComment(w.data, comment.input.value) }); },
      }, 'Enregistrer le commentaire'));
    return;
  }

  const s0 = toMs(sleep.started_at);
  const day = parisDay(s0);
  const now = Date.now();
  const startDefault = w ? toMs(w.started_at) : Math.min(now, sleep.ended_at ? toMs(sleep.ended_at) : now);
  const start = timeField('Réveil', startDefault, 'reveil-debut');
  const end = timeField('Rendormie à', w?.ended_at ? toMs(w.ended_at) : startDefault, 'reveil-fin');
  if (!w?.ended_at) end.input.value = ''; // pas encore rendormie, ou à saisir
  const duree = h('input', {
    type: 'number', inputmode: 'numeric', min: '0', max: '600', step: '1', class: 'input',
    'aria-label': 'Ou durée en minutes', placeholder: 'min', 'data-testid': 'reveil-duree',
  });
  // Rendormie à… OU durée : remplir l'un vide l'autre.
  duree.addEventListener('input', () => { if (duree.value) end.input.value = ''; });
  end.input.addEventListener('input', () => { if (end.input.value) duree.value = ''; });
  const error = h('p', { class: 'form-error', role: 'alert' });

  const save = async () => {
    const startMs = wallTimeOnDay(day, start.input.value, s0 - 1);
    let endMs = null;
    if (duree.value) endMs = startMs == null ? null : startMs + Number(duree.value) * MINUTE;
    else if (end.input.value) endMs = wallTimeOnDay(day, end.input.value, startMs == null ? s0 - 1 : startMs - 1);
    const err = wakingError(sleep, startMs, endMs, Date.now());
    if (err) { error.textContent = err; return; }
    sheet.close();
    const data = withComment(w ? w.data : { cible: sleep.id }, comment.input.value);
    await sync.save(w
      ? { id: w.id, started_at: iso(startMs), ended_at: endMs == null ? null : iso(endMs), data }
      : { baby_id: sleep.baby_id, type: 'reveil', started_at: iso(startMs), ended_at: endMs == null ? null : iso(endMs), data });
  };
  const remove = async () => {
    if (!confirm(`Supprimer le réveil de ${formatClock(toMs(w.started_at))} ?`)) return;
    sheet.close();
    const row = await sync.softDelete(w.id);
    showToast({ message: 'Réveil supprimé', event: row, onUndo: () => sync.save({ id: w.id, deleted_at: null }) });
  };
  sheet.body.append(
    start.field,
    h('div', { class: 'field-row' }, end.field,
      h('div', { class: 'field' }, h('p', { class: 'field-label' }, 'ou durée (min)'), duree)),
    comment.field,
    error,
    w
      ? h('div', { class: 'btn-pair' },
        h('button', { type: 'button', class: 'btn btn-danger', 'data-testid': 'reveil-delete', onclick: remove }, 'Supprimer'),
        h('button', { type: 'button', class: 'btn btn-sommeil', 'data-testid': 'reveil-save', onclick: save }, 'Enregistrer'))
      : h('button', { type: 'button', class: 'btn btn-sommeil btn-wide', 'data-testid': 'reveil-save', onclick: save }, 'Ajouter le réveil'));
}

/** Lire une note : texte complet, auteur et heure, échanges ; Modifier / Supprimer si on en a le droit. */
export function openNote(ctx, note) {
  const actions = canEdit(ctx, note)
    ? h('div', { class: 'btn-pair' },
      h('button', { type: 'button', class: 'btn btn-danger', 'data-testid': 'note-supprimer', onclick: () => removeEvent(ctx, note) }, 'Supprimer'),
      h('button', { type: 'button', class: 'btn btn-neutral', 'data-testid': 'note-modifier', onclick: () => openEdit(ctx, note) }, 'Modifier'))
    : null;
  return openThread(ctx, note, { actions });
}

/** Suppression depuis la journée : confirmation, puis toast « Annuler ». dodos : lignes d'un même sommeil. */
async function removeEvent(ctx, e, closeSheet, dodos = 1) {
  const { title } = describeEvent(e, Date.now(), [], ctx.reminders || []);
  const label = dodos > 1 ? `ce sommeil et ses ${dodos} dodos, commencé à` : e.type === 'couche' ? `la couche (${describeCouche(e.data)})` : e.type === 'note' ? 'cette note' : `cette saisie (${title.toLowerCase()})`;
  if (!confirm(`Supprimer ${label}${dodos > 1 ? '' : ' de'} ${formatClock(toMs(e.started_at))} ?`)) return;
  closeSheet?.();
  const row = await sync.softDelete(e.id);
  showToast({ message: e.type === 'note' ? 'Note supprimée' : 'Saisie supprimée', event: row, onUndo: () => sync.save({ id: e.id, deleted_at: null }) });
}

// ---------- modification d'une saisie ----------

function timeField(label, ms, testid) {
  const input = h('input', { type: 'time', class: 'input', value: formatClock(ms), 'aria-label': label, 'data-testid': testid });
  return { input, field: h('div', { class: 'field' }, h('p', { class: 'field-label' }, label), input) };
}

function toggleChips(label, options, values, testidPrefix) {
  const buttons = options.map(([key, text]) => {
    const b = h('button', {
      type: 'button', class: 'chip', 'aria-pressed': String(Boolean(values[key])), 'data-testid': `${testidPrefix}-${key}`,
    }, text);
    b.addEventListener('click', () => { values[key] = !values[key]; b.setAttribute('aria-pressed', String(values[key])); });
    return b;
  });
  return h('div', { class: 'field' }, h('p', { class: 'field-label' }, label), h('div', { class: 'chips' }, ...buttons));
}

function pickChips(label, options, values, key) {
  const buttons = options.map(([v, text]) => h('button', {
    type: 'button', class: 'chip', 'aria-pressed': String(values[key] === v), 'data-value': v, 'data-testid': `edit-${key}-${v}`,
  }, key === 'couleur' ? h('span', { class: `swatch swatch-${v}`, 'aria-hidden': 'true' }) : null, text));
  buttons.forEach((b) => b.addEventListener('click', () => {
    values[key] = values[key] === b.dataset.value ? undefined : b.dataset.value;
    buttons.forEach((x) => x.setAttribute('aria-pressed', String(values[key] === x.dataset.value)));
  }));
  return h('div', { class: 'field' }, h('p', { class: 'field-label' }, label), h('div', { class: 'chips' }, ...buttons));
}

function mlField(value) {
  const input = h('input', {
    type: 'number', inputmode: 'numeric', min: '0', max: '500', step: '5', class: 'input',
    value: String(value ?? ''), 'aria-label': 'Quantité en ml', 'data-testid': 'edit-ml',
  });
  return { input, field: h('div', { class: 'field' }, h('p', { class: 'field-label' }, 'Quantité (ml)'), input) };
}

/** Champ « Commentaire » (court) d'une saisie. */
function commentField(value) {
  const input = h('input', {
    type: 'text', class: 'input', maxlength: String(COMMENT_MAX), enterkeyhint: 'done',
    placeholder: 'Ajouter un commentaire court', 'aria-label': 'Commentaire', 'data-testid': 'edit-commentaire',
  });
  input.value = value || '';
  return { input, field: h('div', { class: 'field' }, h('p', { class: 'field-label' }, 'Commentaire'), input) };
}

/** data avec le commentaire posé, ou retiré s'il est vide. */
function withComment(data, text) {
  const { commentaire, ...rest } = data || {};
  const c = String(text || '').trim().slice(0, COMMENT_MAX);
  return c ? { ...rest, commentaire: c } : rest;
}

/** Ouvre une saisie pour la modifier (écran Santé, journée). */
export const openEventEdit = (ctx, e) => (e.type === 'note' ? openNote(ctx, e)
  : e.type === 'souvenir' ? openSouvenirView(ctx, e) : openEdit(ctx, e));

const pad2 = (n) => String(n).padStart(2, '0');

async function openEdit(ctx, event) {
  const e = (await store.getEvent(event.id)) || event;
  const now = Date.now();
  const events = e.type === 'sommeil' ? await store.listEvents(ctx.householdId) : [];
  const { title, detail } = describeEvent(e, now, events, ctx.reminders || []);
  const dodos = e.type === 'sommeil' ? sleepPieces(events, e, now).length : 1;
  const by = authorName(ctx, e);
  const sheet = openSheet({
    title: e.type === 'rappel_saute' ? title : `${title} de ${formatClock(toMs(e.started_at))}`,
    subtitle: notedBy(ctx, e) || (by ? `Saisie de ${by}` : null),
    testid: 'sheet-edit',
  });

  const comment = commentField(e.data?.commentaire);

  // Saisie d'un autre (rôle garde) : lecture seule, mais on peut la commenter.
  if (!canEdit(ctx, e)) {
    const saveComment = async () => {
      sheet.close();
      await sync.save({ id: e.id, data: withComment(e.data, comment.input.value) });
    };
    sheet.body.append(
      h('p', { class: 'sheet-note', 'data-testid': 'edit-readonly' },
        `${detail || title}. ${notedBy(ctx, e) && DOER_LABEL[e.type] ? `${DOER_LABEL[e.type]} ${doerName(ctx, e)}. ` : ''}Saisie de ${by || 'un parent'} : seuls les parents peuvent la modifier, mais tu peux la commenter.`),
      e.type === 'sommeil' ? wakingsField(ctx, e, events, () => sheet.close()) : null,
      comment.field,
      h('button', {
        type: 'button', class: 'btn btn-primary btn-wide', 'data-testid': 'edit-comment-save', onclick: saveComment,
      }, 'Enregistrer le commentaire'));
    return;
  }

  const day = parisDay(toMs(e.started_at));
  const start = timeField(e.type === 'sommeil' ? 'Endormissement' : 'Heure', toMs(e.started_at), 'edit-debut');
  // RDV (il peut être à venir) et mesure de croissance (souvent notée après coup) : la date aussi.
  const p = parisParts(toMs(e.started_at));
  const rdvDate = e.type === 'rdv' || e.type === 'croissance'
    ? h('input', { type: 'date', class: 'input', value: `${p.y}-${pad2(p.mo)}-${pad2(p.d)}`, 'aria-label': 'Date', 'data-testid': 'edit-date' })
    : null;
  const end = e.ended_at
    ? timeField(e.type === 'sommeil' ? 'Réveil' : 'Fin', toMs(e.ended_at), 'edit-fin')
    : null;
  const d = { ...(e.data || {}) };
  const fields = e.type === 'rappel_saute' ? [] // le jour et le rappel visé ne changent pas
    : rdvDate ? [h('div', { class: 'field-row' }, h('div', { class: 'field' }, h('p', { class: 'field-label' }, 'Date'), rdvDate), start.field)]
      : [end ? h('div', { class: 'field-row' }, start.field, end.field) : start.field];
  let ml = null;
  let noteText = null;
  let celsius = null;
  let medNom = null;
  let medDose = null;
  let rdvNotes = null;
  let rdvWhat = null;
  let measure = null;
  let doer = null; // choisi ici ; sinon la clé reste telle quelle (membre que ce téléphone ne connaît pas encore)
  const textInput = (label, value, testid, max = 100) => {
    const input = h('input', { type: 'text', class: 'input', maxlength: String(max), autocomplete: 'off', 'aria-label': label, 'data-testid': testid });
    input.value = value ?? '';
    return { input, field: h('div', { class: 'field' }, h('p', { class: 'field-label' }, label), input) };
  };

  switch (e.type) {
    case 'couche':
      fields.push(
        toggleChips('Contenu', [['pipi', 'Pipi'], ['caca', 'Caca']], d, 'edit'),
        pickChips('Couleur', COULEURS, d, 'couleur'),
        pickChips('Consistance', CONSISTANCES, d, 'consistance'));
      break;
    case 'biberon':
      ml = mlField(d.ml);
      fields.push(ml.field, segmented('Lait', [['infantile', 'Infantile'], ['maternel', 'Maternel']], d.lait, (v) => { d.lait = v; }, 'edit-lait'));
      break;
    case 'tirage':
      ml = mlField(d.ml);
      fields.push(ml.field, segmented('Sein', [['G', 'Gauche'], ['D', 'Droit'], ['2', 'Les deux']], d.sein, (v) => { d.sein = v; }, 'edit-sein'));
      break;
    case 'sommeil':
      if (dodos > 1) {
        fields.unshift(h('p', { class: 'sheet-note', 'data-testid': 'edit-dodos' },
          `Ce sommeil a été noté en une fois : ses réveils le coupent en ${plural(dodos, 'dodo')}. Le supprimer les supprime tous.`));
      }
      fields.push(wakingsField(ctx, e, events, () => sheet.close()));
      break;
    case 'note':
      noteText = h('textarea', {
        class: 'input textarea', rows: '4', maxlength: '1000', 'aria-label': 'Texte de la note', 'data-testid': 'edit-note-texte',
      });
      noteText.value = d.texte || '';
      fields.push(h('div', { class: 'field' }, h('p', { class: 'field-label' }, 'Texte'), noteText));
      break;
    case 'temperature':
      celsius = textInput('Température (°C)', d.celsius == null ? '' : String(d.celsius).replace('.', ','), 'edit-celsius', 6);
      celsius.input.setAttribute('inputmode', 'decimal');
      fields.push(celsius.field);
      break;
    case 'medicament':
      medNom = textInput('Médicament', d.nom, 'edit-med-nom');
      medDose = textInput('Dose', d.dose, 'edit-med-dose');
      fields.push(medNom.field, medDose.field);
      break;
    case 'soin':
      fields.push(segmented('Soin', [['bain', 'Bain'], ['cordon', 'Cordon'], ['ongles', 'Ongles']], d.soin, (v) => { d.soin = v; }, 'edit-soin'));
      break;
    case 'rdv':
      rdvWhat = rdvFields(d, 'edit-rdv');
      fields.push(...rdvWhat.els);
      rdvNotes = h('textarea', { class: 'input textarea', rows: '3', maxlength: '1000', 'aria-label': 'Notes', 'data-testid': 'edit-rdv-notes' });
      rdvNotes.value = d.notes || '';
      fields.push(h('div', { class: 'field' }, h('p', { class: 'field-label' }, 'Notes'), rdvNotes));
      break;
    case 'croissance':
      measure = measureFields(d);
      fields.push(measure.el);
      break;
    default: break;
  }
  const who = DOER_LABEL[e.type] ? doerField(ctx, e.type, doneBy(e, ctx.members, ctx.userId), (id) => { doer = id; }) : null;
  if (who) fields.push(who);
  fields.push(comment.field);

  const error = h('p', { class: 'form-error', role: 'alert' });
  const save = async () => {
    if (e.type === 'rappel_saute') {
      sheet.close();
      await sync.save({ id: e.id, data: withComment(e.data, comment.input.value) });
      return;
    }
    // Une tétée garde ses secondes, que les champs ne montrent pas : corriger un commentaire ou une
    // seule des deux heures ne change pas sa durée d'autre chose.
    const readTime = ({ input }, was, afterMs) => {
      if (e.type !== 'tetee') return wallTimeOnDay(day, input.value, afterMs);
      if (input.value === formatClock(toMs(was))) return toMs(was);
      const ms = wallTimeOnDay(day, input.value, afterMs);
      return ms == null ? null : keepSeconds(ms, toMs(was), Date.now());
    };
    let startMs;
    if (rdvDate) {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rdvDate.value);
      const t = /^(\d{1,2}):(\d{2})$/.exec(start.input.value);
      startMs = m && t ? parisWallToMs(+m[1], +m[2], +m[3], +t[1], +t[2]) : null;
    } else startMs = readTime(start, e.started_at);
    if (startMs == null) { error.textContent = 'Heure invalide.'; return; }
    const endMs = end ? readTime(end, e.ended_at, startMs) : null;
    if (end && endMs == null) { error.textContent = 'Heure de fin invalide.'; return; }
    // Un RDV peut être à venir ; le reste a forcément déjà eu lieu.
    if (e.type !== 'rdv' && (startMs > Date.now() || (endMs && endMs > Date.now()))) { error.textContent = "Cette heure n'est pas encore passée."; return; }
    // Une fin tapée avant le début est lue comme celle du lendemain : la tétée durerait presque 24 h.
    if (e.type === 'tetee' && end && (endMs < startMs || endMs - startMs > 12 * HOUR)) { error.textContent = 'La fin doit suivre le début.'; return; }

    let patch = { id: e.id, started_at: iso(startMs) };
    if (e.type === 'tetee') {
      let t = { ...e, ...teteeSetStart(e, startMs) };
      if (endMs) t = { ...t, ...teteeSetEnd(t, endMs) };
      patch = { id: e.id, started_at: t.started_at, ended_at: t.ended_at, data: withComment(t.data, comment.input.value) };
    } else {
      if (end) patch.ended_at = iso(endMs);
      if (ml) {
        const v = Number(ml.input.value);
        if (!(v > 0)) { error.textContent = 'Quantité invalide.'; return; }
        d.ml = v;
      }
      if (noteText) {
        const texte = noteText.value.trim();
        if (!texte) { error.textContent = 'La note est vide.'; return; }
        d.texte = texte;
      }
      if (celsius) {
        const c = parseCelsius(celsius.input.value);
        const err = temperatureError(c);
        if (err) { error.textContent = err; return; }
        d.celsius = c;
      }
      if (medNom) {
        const nom = medNom.input.value.trim();
        if (!nom) { error.textContent = 'Indique le nom du médicament.'; return; }
        d.nom = nom;
        d.dose = medDose.input.value.trim() || undefined;
      }
      if (rdvNotes) d.notes = rdvNotes.value.trim() || undefined;
      if (rdvWhat) Object.assign(d, { precision: undefined }, rdvWhat.read());
      if (measure) {
        const r = measure.read();
        if (r.error) { error.textContent = r.error; return; }
        for (const k of ['poids_g', 'taille_cm', 'perimetre_cm']) d[k] = r.data[k];
      }
      if (e.type === 'couche' && !d.caca) { delete d.couleur; delete d.consistance; }
      if (e.type === 'sommeil') Object.assign(d, legacyKind(ctx, startMs));
      const data = doer ? withDoer(d, doer, authorOf(ctx, e)) : d;
      patch.data = withComment(Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)), comment.input.value);
    }
    sheet.close();
    await sync.save(patch);
  };

  const remove = () => removeEvent(ctx, e, () => sheet.close(), dodos);

  const saveClass = THEME_OF[e.type] ? `btn-${THEME_OF[e.type]}` : 'btn-primary';
  sheet.body.append(
    ...fields,
    error,
    h('div', { class: 'btn-pair' },
      h('button', { type: 'button', class: 'btn btn-danger', 'data-testid': 'edit-delete', onclick: remove }, 'Supprimer'),
      h('button', { type: 'button', class: `btn ${saveClass}`, 'data-testid': 'edit-save', onclick: save }, 'Enregistrer')));
}
