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
