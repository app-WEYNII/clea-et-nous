// Clea & Nous — icônes SVG au trait (2 px), reprises des maquettes (design/maquettes).
// Une icône hérite de la couleur du texte (currentColor) : elle suit le thème tout seul.

const PATHS = {
  goutte: '<path d="M12 3.5c3.5 4.2 6 7.6 6 10.5a6 6 0 0 1-12 0c0-2.9 2.5-6.3 6-10.5z"/>',
  biberon: '<path d="M9 3h6M10 3v3l-2 3v10a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2V9l-2-3V3M8 13h8"/>',
  couche: '<path d="M3 6h18v4a9 9 0 0 1-18 0z"/><path d="M7 10a5 5 0 0 0 10 0"/>',
  caca: '<circle cx="12" cy="13" r="7"/><path d="M9 12h.01M15 12h.01"/>',
  lune: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
  soleil: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2"/>',
  tirelait: '<path d="M5 4h14l-5 7v7a2 2 0 0 1-4 0v-7z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  horloge: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  reglages: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
  fermer: '<path d="M6 6l12 12M18 6L6 18"/>',
  retour: '<path d="M15 5l-7 7 7 7"/>',
  suivant: '<path d="M9 5l7 7-7 7"/>',
  pause: '<path d="M9 6v12M15 6v12"/>',
  lecture: '<path d="M8 5.5v13l10-6.5z"/>',
  valider: '<path d="M5 12l5 5 9-10"/>',
  note: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',
  stats: '<path d="M5 20v-8M12 20V5M19 20v-5"/>',
  cadenas: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  sortie: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10"/>',
  photo: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  repondre: '<path d="M4 5h16v11H9l-5 4z"/>',
  reagir: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01"/>',
  // Santé (V2, bloc A)
  thermometre: '<path d="M10 13.8V5a2 2 0 1 1 4 0v8.8a4 4 0 1 1-4 0z"/><path d="M12 9v8"/>',
  pilule: '<g transform="rotate(-45 12 12)"><rect x="3" y="8" width="18" height="8" rx="4"/><path d="M12 8v8"/><path d="M12 8H7a4 4 0 0 0 0 8h5z" fill="currentColor"/></g>',
  calendrier: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>',
  // Bouton rond de l'en-tête (bloc D5) : le même calendrier, avec sa grille de jours.
  agenda: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4M8 13.5h.01M12 13.5h.01M16 13.5h.01M8 17h.01M12 17h.01"/>',
  bain: '<path d="M3 12h18v2a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5z"/><path d="M6 12V6.5a2.5 2.5 0 0 1 5 0M7 19l-1 2M17 19l1 2"/>',
  cordon: '<circle cx="12" cy="12" r="8"/><path d="M12 9.5a2.5 2.5 0 1 0 2.5 2.5"/>',
  ciseaux: '<circle cx="6" cy="7" r="2.5"/><circle cx="6" cy="17" r="2.5"/><path d="M8.2 8.3L20 17M8.2 15.7L20 7"/>',
  coeur: '<path d="M12 20s-7.5-4.6-7.5-10.2A4.2 4.2 0 0 1 12 7.3a4.2 4.2 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20z"/>',
  // Croissance (V2, bloc B) : pèse-bébé à cadran
  balance: '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M8.5 13.5a3.5 3.5 0 0 1 7 0M12 13.5l1.6-1.6M8 4h8"/>',
  // Journal (V3, bloc E) : souvenir (étoile) et journal (livre ouvert)
  etoile: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
  livre: '<path d="M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5z"/><path d="M12 6.5v13"/>',
  video: '<rect x="3" y="6.5" width="12" height="11" rx="2"/><path d="M15 11l6-3.5v9L15 13"/>',
  poignee: '<path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/>', // glisser pour ranger
};

/**
 * @param {keyof PATHS} name
 * @param {number} [size] en px
 * @param {number} [stroke] épaisseur du trait
 * @returns {HTMLSpanElement}
 */
export function icon(name, size = 24, stroke = 2) {
  const span = document.createElement('span');
  span.className = 'icon';
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor"`
    + ` stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">${PATHS[name]}</svg>`;
  return span;
}
