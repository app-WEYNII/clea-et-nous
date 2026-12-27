// Clea & Nous — petits utilitaires DOM partagés par les écrans.

import { doneBy } from '../calc.js';

/**
 * Crée un élément : h('button', { class: 'btn', onclick }, 'Texte').
 * Les attributs commençant par "on" deviennent des écouteurs.
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

const dateTimeFmt = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

/** Date-heure lisible, toujours en heure de Paris. */
export const formatDateTime = (iso) => dateTimeFmt.format(new Date(iso));

/**
 * Auteur d'une saisie. created_by est posé par le serveur : une saisie locale encore en
 * attente n'en a pas, elle vient donc forcément de ce téléphone.
 */
export const authorOf = (ctx, e) => e.created_by ?? ctx.userId;

/**
 * Peut-on modifier ou piloter cette saisie ? (mêmes règles que le serveur)
 * Réponses et réactions : leur auteur seulement, parents compris.
 */
export const canEdit = (ctx, e) => (e.type === 'reponse' || e.type === 'reaction'
  ? authorOf(ctx, e) === ctx.userId
  : ctx.role === 'parent' || authorOf(ctx, e) === ctx.userId);

/** Prénom affiché d'un membre du foyer (« Maman »), ou undefined. */
export const memberName = (ctx, userId) => ctx.members?.find((m) => m.user_id === userId)?.display_name;

/** Prénom affiché de l'auteur d'une saisie : celui qui l'a notée, et qui en garde les droits. */
export const authorName = (ctx, e) => memberName(ctx, authorOf(ctx, e));

/** Prénom affiché de celui qui l'a fait (data.fait_par), sinon de l'auteur : le « par … » des écrans. */
export const doerName = (ctx, e) => memberName(ctx, doneBy(e, ctx.members, ctx.userId));

/** « Notée par Papa », seulement si celui qui l'a fait est quelqu'un d'autre ; sinon null. */
export function notedBy(ctx, e) {
  const author = authorOf(ctx, e);
  return doneBy(e, ctx.members, ctx.userId) === author ? null : `Notée par ${memberName(ctx, author) || 'un ancien membre'}`;
}
