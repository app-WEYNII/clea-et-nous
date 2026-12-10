// Clea & Nous — petits utilitaires DOM partagés par les écrans.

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

/** Mention obligatoire (pied des stats et réglages). */
export const DISCLAIMER = 'Indicateurs informatifs : ils ne remplacent pas l\'avis d\'un professionnel de santé.';

/**
 * Auteur d'une saisie. created_by est posé par le serveur : une saisie locale encore en
 * attente n'en a pas, elle vient donc forcément de ce téléphone.
 */
export const authorOf = (ctx, e) => e.created_by ?? ctx.userId;

/** Peut-on modifier ou piloter cette saisie ? (même règle que la RLS côté serveur) */
export const canEdit = (ctx, e) => ctx.role === 'parent' || authorOf(ctx, e) === ctx.userId;

/** Prénom affiché d'un membre du foyer (« Maman »), ou undefined. */
export const memberName = (ctx, userId) => ctx.members?.find((m) => m.user_id === userId)?.display_name;

/** Prénom affiché de l'auteur d'une saisie. */
export const authorName = (ctx, e) => memberName(ctx, authorOf(ctx, e));
