// Clea & Nous — échanges autour d'une saisie ou d'une note : réponses (fil chronologique)
// et réactions (6 émojis fixes, une par personne et par émoji, un nouveau tap la retire).
// Stockés comme des events « reponse » / « reaction » (data.cible = id visé) : même synchro,
// même hors-ligne, même Realtime que le reste. Tous les membres peuvent répondre et réagir ;
// chacun ne modifie ou ne retire que les siens (vérifié aussi par le serveur).
// Le fil reste à plat sous la saisie ; on peut répondre à une réponse (data.reponse_a) :
// elle porte alors une ligne « ↳ en réponse à Mamie » qui ramène au message cité.

import { h, canEdit, authorOf, memberName, doerName, notedBy, formatDateTime } from './dom.js';
import { icon } from './icons.js';
import { openSheet } from './sheet.js';
import * as store from '../store.js';
import * as sync from '../sync.js';
import {
  REACTIONS, repliesOf, reactionsOf, ownReaction, canReply, quotedReply, describeEvent, formatClock, parisDay, toMs,
} from '../calc.js';

export const REPLY_MAX = 500;
const LONG_PRESS_MS = 450;

const EMOJI_NAME = { '❤️': 'cœur', '😂': 'rire', '😮': 'surprise', '😢': 'tristesse', '👍': 'pouce levé', '🙏': 'merci' };
const sameDay = (a, b) => { const x = parisDay(a); const y = parisDay(b); return x.y === y.y && x.mo === y.mo && x.d === y.d; };
const when = (iso, now = Date.now()) => (sameDay(toMs(iso), now) ? formatClock(toMs(iso)) : formatDateTime(iso));
const nameOf = (ctx, userId) => memberName(ctx, userId) || 'Ancien membre';

// ---------- actions ----------

/** Ajoute ou retire la réaction de l'utilisateur (réactive l'ancienne ligne plutôt que d'en créer une). */
export async function toggleReaction(ctx, target, emoji) {
  const all = await store.listEvents(ctx.householdId);
  const own = ownReaction(all, target.id, emoji, ctx.userId);
  if (own && !own.deleted_at) return sync.softDelete(own.id);
  if (own) return sync.save({ id: own.id, deleted_at: null, started_at: new Date().toISOString() });
  return sync.save({
    type: 'reaction', baby_id: target.baby_id, started_at: new Date().toISOString(),
    data: { cible: target.id, emoji },
  });
}

/** Envoie une réponse sous une saisie ; replyToId : la réponse citée (même fil), s'il y en a une. */
export function sendReply(ctx, target, text, replyToId = null) {
  const texte = String(text || '').trim().slice(0, REPLY_MAX);
  if (!texte) return null;
  return sync.save({
    type: 'reponse', baby_id: target.baby_id, started_at: new Date().toISOString(),
    data: { cible: target.id, texte, ...(replyToId ? { reponse_a: replyToId } : {}) },
  });
}

// ---------- appui long ----------

/**
 * Appui long sur un élément : lance fn et annule le tap qui suit.
 * (Android ouvre aussi un menu contextuel : on l'empêche.)
 */
export function onLongPress(el, fn) {
  let timer = null;
  let fired = false;
  let origin = null;
  const cancel = () => { clearTimeout(timer); timer = null; };
  el.addEventListener('pointerdown', (ev) => {
    if (ev.button > 0) return;
    fired = false;
    origin = [ev.clientX, ev.clientY];
    cancel();
    timer = setTimeout(() => { timer = null; fired = true; navigator.vibrate?.(15); fn(); }, LONG_PRESS_MS);
  });
  el.addEventListener('pointermove', (ev) => {
    if (timer && origin && Math.hypot(ev.clientX - origin[0], ev.clientY - origin[1]) > 10) cancel(); // défilement
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(type, cancel);
  el.addEventListener('contextmenu', (ev) => ev.preventDefault());
  // Phase de capture : le tap qui termine l'appui long n'ouvre pas la saisie.
  el.addEventListener('click', (ev) => {
    if (fired) { fired = false; ev.stopImmediatePropagation(); ev.preventDefault(); }
  }, true);
}

// ---------- morceaux d'interface ----------

/** Compteurs de réactions (un tap montre qui a réagi). */
function reactionCounters(ctx, target, reactions) {
  return reactions.map((r) => h('button', {
    type: 'button', class: 'react-count', 'aria-pressed': String(r.mine), 'data-emoji': r.emoji,
    'data-testid': 'react-count',
    'aria-label': `${r.count} réaction${r.count >= 2 ? 's' : ''} ${EMOJI_NAME[r.emoji]} : voir qui`,
    onclick: () => openWhoReacted(ctx, target),
  }, h('span', { class: 'react-emoji', 'aria-hidden': 'true' }, r.emoji), h('span', { class: 'react-n' }, String(r.count))));
}

/** Fait défiler jusqu'au message cité (dans le même fil) et le met brièvement en évidence. */
function goToReply(from, id) {
  const cited = from.closest('.thread')?.querySelector(`.reply[data-id="${id}"]`);
  if (!cited) return;
  cited.scrollIntoView({ behavior: 'smooth', block: 'center' });
  cited.classList.remove('reply-flash');
  void cited.offsetWidth; // relance l'animation
  cited.classList.add('reply-flash');
}

/**
 * Fil des réponses, à plat et chronologique : citation éventuelle, auteur · heure, texte,
 * puis « Répondre » (tout le monde) et « Modifier » (les siennes).
 * @param {object[]} events tous les events (supprimés compris : on cite aussi un message retiré)
 * @param {(reply: object) => void} onReply
 */
function thread(ctx, replies, events, now, onReply) {
  return h('ol', { class: 'thread', 'data-testid': 'fil' }, ...replies.map((r) => {
    const mine = canEdit(ctx, r);
    const quoted = quotedReply(events, r);
    const quotedName = quoted ? nameOf(ctx, authorOf(ctx, quoted)) : '';
    let quote = null;
    if (quoted && !quoted.deleted_at) {
      quote = h('button', {
        type: 'button', class: 'reply-quote', 'data-testid': 'reponse-citation', 'data-cite': quoted.id,
        'aria-label': `En réponse à ${quotedName} : voir son message`,
        onclick: (ev) => goToReply(ev.currentTarget, quoted.id),
      }, `↳ en réponse à ${quotedName}`);
    } else if (quoted) {
      quote = h('span', { class: 'reply-quote', 'data-testid': 'reponse-citation' }, `↳ en réponse à ${quotedName} (message retiré)`);
    }
    return h('li', { class: 'reply', 'data-testid': 'reponse', 'data-id': r.id, 'data-mine': String(mine) },
      quote,
      h('span', { class: 'reply-meta' }, `${nameOf(ctx, authorOf(ctx, r))} · ${when(r.started_at, now)}`),
      h('span', { class: 'reply-text' }, r.data?.texte || ''),
      h('div', { class: 'reply-actions' },
        h('button', {
          type: 'button', class: 'reply-action', 'data-testid': 'reponse-repondre',
          'aria-label': `Répondre à ${nameOf(ctx, authorOf(ctx, r))}`, onclick: () => onReply(r),
        }, 'Répondre'),
        mine
          ? h('button', {
            type: 'button', class: 'reply-action', 'data-testid': 'reponse-modifier', onclick: () => openReplyEdit(ctx, r),
          }, 'Modifier')
          : null));
  }));
}

/**
 * Sous un élément de la journée : compteurs, « Réagir », « Répondre », puis le fil.
 * Rien du tout pour une saisie sans échange qu'on ne peut pas commenter (l'appui long suffit).
 */
export function socialBlock(ctx, target, events, now) {
  // events : tous les events du foyer (supprimés compris, pour les citations).
  const reactions = reactionsOf(events, target.id, ctx.userId);
  const replies = repliesOf(events, target.id);
  const replyable = canReply(target);
  if (!reactions.length && !replies.length && !replyable) return null;
  return h('div', { class: 'social', 'data-testid': 'social' },
    h('div', { class: 'social-row' },
      ...reactionCounters(ctx, target, reactions),
      h('button', {
        type: 'button', class: 'social-btn', 'aria-label': 'Réagir', 'data-testid': 'reagir',
        onclick: () => openReactionPicker(ctx, target),
      }, icon('reagir', 18)),
      replyable || replies.length
        ? h('button', {
          type: 'button', class: 'social-btn', 'data-testid': 'repondre',
          onclick: () => openThread(ctx, target, { focusReply: true }),
        }, icon('repondre', 18), 'Répondre')
        : null),
    replies.length
      ? thread(ctx, replies, events, now, (reply) => openThread(ctx, target, { focusReply: true, replyTo: reply }))
      : null);
}

/** Les 6 émojis, ceux de l'utilisateur enfoncés ; un tap ajoute ou retire. */
function reactionBar(ctx, target, reactions, after) {
  const mine = new Set(reactions.filter((r) => r.mine).map((r) => r.emoji));
  const count = Object.fromEntries(reactions.map((r) => [r.emoji, r.count]));
  return h('div', { class: 'react-bar', role: 'group', 'aria-label': 'Réactions' }, ...REACTIONS.map((emoji) => h('button', {
    type: 'button', class: 'react-pick', 'aria-pressed': String(mine.has(emoji)), 'data-emoji': emoji,
    'data-testid': 'react-pick', 'aria-label': EMOJI_NAME[emoji],
    onclick: async () => { await toggleReaction(ctx, target, emoji); after?.(); },
  }, h('span', { class: 'react-emoji', 'aria-hidden': 'true' }, emoji),
  count[emoji] ? h('span', { class: 'react-n' }, String(count[emoji])) : null)));
}

/** Qui a réagi, émoji par émoji. */
function whoList(ctx, reactions) {
  if (!reactions.length) return null;
  return h('ul', { class: 'who-reacted', 'data-testid': 'qui-a-reagi' }, ...reactions.map((r) => h('li', { 'data-emoji': r.emoji },
    h('span', { class: 'react-emoji', 'aria-hidden': 'true' }, r.emoji),
    h('span', { class: 'sr-only' }, `${EMOJI_NAME[r.emoji]} : `),
    r.users.map((u) => (u === ctx.userId ? 'Toi' : nameOf(ctx, u))).join(', '))));
}

// ---------- feuilles ----------

/** Appui long ou bouton « Réagir » : les 6 émojis ; la feuille se ferme après le choix. */
export async function openReactionPicker(ctx, target) {
  const events = await store.listEvents(ctx.householdId);
  const reactions = reactionsOf(events, target.id, ctx.userId);
  const { title } = describeEvent(target, Date.now(), events);
  const sheet = openSheet({ title: 'Réagir', subtitle: `${title} de ${formatClock(toMs(target.started_at))}`, testid: 'sheet-reagir' });
  sheet.body.append(reactionBar(ctx, target, reactions, () => sheet.close()));
}

/** Tap sur un compteur : qui a réagi. */
export async function openWhoReacted(ctx, target) {
  const reactions = reactionsOf(await store.listEvents(ctx.householdId), target.id, ctx.userId);
  const sheet = openSheet({ title: 'Réactions', testid: 'sheet-reactions' });
  sheet.body.append(whoList(ctx, reactions) || h('p', { class: 'sheet-note' }, 'Plus aucune réaction.'));
}

/**
 * Une saisie ou une note avec ses échanges : texte complet, auteur et heure, réactions, fil,
 * champ de réponse. Se met à jour en direct (Realtime) sans effacer la réponse en cours.
 * @param {{ focusReply?: boolean, replyTo?: object|null, extra?: Node[], actions?: Node|null,
 *           title?: string, subtitle?: string, lead?: Node[] }} opts
 *   replyTo : réponse citée par la prochaine réponse (« Répondre » sous un message du fil) ;
 *   title / subtitle / lead : en-tête et contenu propres (souvenir : photo, âge, texte)
 */
export async function openThread(ctx, target, {
  focusReply = false, replyTo = null, extra = [], actions = null, title: ownTitle = null, subtitle = null, lead = null,
} = {}) {
  const now = Date.now();
  const { title, detail } = describeEvent(target, now, await store.listEvents(ctx.householdId));
  const by = doerName(ctx, target) || 'Ancien membre';
  const sheet = openSheet({
    title: ownTitle || `${title} de ${formatClock(toMs(target.started_at))}`,
    subtitle: subtitle || [`par ${by}`, when(target.started_at, now), notedBy(ctx, target)].filter(Boolean).join(' · '),
    testid: 'sheet-fil',
    onClose: () => stop(),
  });

  const dynamic = h('div', { class: 'thread-live' });
  const input = h('textarea', {
    class: 'input textarea', rows: '2', maxlength: String(REPLY_MAX), enterkeyhint: 'send',
    placeholder: 'Répondre…', 'aria-label': 'Ta réponse', 'data-testid': 'reponse-texte',
  });
  const send = h('button', { type: 'button', class: 'btn btn-primary', disabled: true, 'data-testid': 'reponse-envoyer' }, 'Envoyer');
  // « En réponse à Mamie » au-dessus du champ, avec un bouton pour ne plus citer.
  let citing = null;
  const citeLabel = h('span', { class: 'reply-to-label' });
  const cite = h('div', { class: 'reply-to', hidden: true, 'data-testid': 'reponse-a' },
    citeLabel,
    h('button', {
      type: 'button', class: 'round-btn reply-to-cancel', 'aria-label': 'Ne plus citer ce message', 'data-testid': 'reponse-a-annuler',
      onclick: () => setCiting(null),
    }, icon('fermer', 16, 2.2)));
  function setCiting(reply) {
    citing = reply;
    cite.hidden = !reply;
    citeLabel.textContent = reply ? `↳ En réponse à ${nameOf(ctx, authorOf(ctx, reply))} : « ${String(reply.data?.texte || '').slice(0, 60)} »` : '';
    input.placeholder = reply ? `Répondre à ${nameOf(ctx, authorOf(ctx, reply))}…` : 'Répondre…';
    if (reply) input.focus({ preventScroll: true });
  }
  input.addEventListener('input', () => { send.disabled = !input.value.trim(); });
  send.addEventListener('click', async () => {
    const text = input.value;
    const to = citing?.id || null;
    input.value = '';
    send.disabled = true;
    setCiting(null);
    await sendReply(ctx, target, text, to);
  });

  async function render() {
    const events = await store.listEvents(ctx.householdId);
    const current = events.find((e) => e.id === target.id && !e.deleted_at);
    if (!current) { sheet.close(); return; } // supprimée entre-temps
    const reactions = reactionsOf(events, target.id, ctx.userId);
    const replies = repliesOf(events, target.id);
    dynamic.replaceChildren(...[
      reactionBar(ctx, current, reactions),
      whoList(ctx, reactions),
      replies.length ? thread(ctx, replies, events, Date.now(), setCiting) : null,
    ].filter(Boolean)); // le DOM écrirait « null »
  }
  const stop = sync.onChange(render);

  const isNote = target.type === 'note';
  const comment = target.data?.commentaire;
  sheet.body.append(...[
    ...(lead || [isNote
      ? h('p', { class: 'note-full', 'data-testid': 'note-complete' }, target.data?.texte || '')
      : (detail ? h('p', { class: 'sheet-note' }, detail) : null)]),
    comment ? h('p', { class: 'tl-comment', 'data-testid': 'fil-commentaire' }, comment) : null,
    ...extra,
    actions,
    dynamic,
    cite,
    h('div', { class: 'reply-form' }, input, send),
  ].filter(Boolean));
  await render();
  if (replyTo) setCiting(replyTo);
  else if (focusReply) input.focus({ preventScroll: true });
}

/** Sa propre réponse : modifier le texte ou la retirer (avec confirmation). */
export function openReplyEdit(ctx, reply) {
  const sheet = openSheet({ title: 'Ta réponse', subtitle: when(reply.started_at), testid: 'sheet-reponse' });
  const input = h('textarea', {
    class: 'input textarea', rows: '3', maxlength: String(REPLY_MAX), 'aria-label': 'Ta réponse', 'data-testid': 'reponse-modifier-texte',
  });
  input.value = reply.data?.texte || '';
  const error = h('p', { class: 'form-error', role: 'alert' });
  sheet.body.append(input, error, h('div', { class: 'btn-pair' },
    h('button', {
      type: 'button', class: 'btn btn-danger', 'data-testid': 'reponse-supprimer',
      onclick: async () => {
        if (!confirm('Supprimer ta réponse ?')) return;
        sheet.close();
        await sync.softDelete(reply.id);
      },
    }, 'Supprimer'),
    h('button', {
      type: 'button', class: 'btn btn-primary', 'data-testid': 'reponse-enregistrer',
      onclick: async () => {
        const texte = input.value.trim();
        if (!texte) { error.textContent = 'La réponse est vide.'; return; }
        sheet.close();
        await sync.save({ id: reply.id, data: { ...reply.data, texte: texte.slice(0, REPLY_MAX) } });
      },
    }, 'Enregistrer')));
}
