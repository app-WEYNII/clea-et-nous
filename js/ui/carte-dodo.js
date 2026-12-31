// Clea & Nous — la grande carte « Cléa dort » de l'accueil (v40, design/maquettes/carte-dodo.html).
// Un ciel de nuit, Cléa dans sa capuche d'ourson, son doudou, trois Z. Sa photo prend la place du visage
// dessiné, qui reste toujours dessous : ni rond vide ni image cassée.
// La carte est créée une seule fois et reste en place d'un rendu à l'autre (home.js › place) : seuls ses
// textes changent. La retirer, même un instant, ferait repartir les Z de zéro.
// Couleurs (jour et nuit) et animations dans style.css, classes cd-*. La nuit a ses propres couleurs :
// WebKit (iPhone) ignore un filtre CSS posé sur un groupe SVG.

import { h } from './dom.js';
import { s } from './charts.js';
import { photoUrl } from '../photo.js';

let count = 0; // identifiants SVG uniques dans la page
const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };

/** Le dessin, dans un cadre de 350 × 214. Le visage : un disque de rayon 32 centré en (203, 116). */
const scene = (clip) => `
<g class="cd-lune"><circle cx="312" cy="42" r="30" opacity=".12"/><path d="M318 22a21 21 0 1 0 13 33a17 17 0 0 1-13-33Z"/></g>
<g class="cd-etoiles"><circle cx="188" cy="34" r="2"/><circle class="cd-t2" cx="205" cy="48" r="1.6"/><circle class="cd-t3" cx="150" cy="106" r="1.6"/><circle class="cd-t2" cx="336" cy="96" r="2"/><circle cx="22" cy="144" r="1.8"/><circle class="cd-t3" cx="92" cy="139" r="1.5"/><path class="cd-t2" d="M56 134l2 5 5 2-5 2-2 5-2-5-5-2 5-2Z"/><path class="cd-t3" d="M222 14l1.8 4.4 4.4 1.8-4.4 1.8-1.8 4.4-1.8-4.4-4.4-1.8 4.4-1.8Z"/></g>
<g class="cd-nuage-loin"><circle cx="30" cy="190" r="26"/><circle cx="70" cy="180" r="28"/><circle cx="112" cy="172" r="26"/><circle cx="328" cy="172" r="30"/></g>
<ellipse class="cd-blanc" cx="200" cy="164" rx="42" ry="20"/>
<g class="cd-souffle"><path class="cd-rose" d="M214 176C210 132 240 116 272 118C308 120 330 146 332 192L212 192Z"/><g class="cd-lait"><path d="M268 134l2.4 5.4 5.6.6-4.2 3.9 1.2 5.7-5-2.9-5 2.9 1.2-5.7-4.2-3.9 5.6-.6Z"/><path d="M302 146l2 4.6 4.8.5-3.6 3.3 1 4.8-4.2-2.4-4.2 2.4 1-4.8-3.6-3.3 4.8-.5Z"/><circle cx="288" cy="136" r="2.4"/><circle cx="256" cy="160" r="2.4"/><circle cx="284" cy="164" r="2.4"/><circle cx="318" cy="166" r="2.4"/></g></g>
<g class="cd-tete"><g class="cd-capuche"><circle cx="177" cy="86" r="13"/><circle cx="229" cy="86" r="13"/></g><g class="cd-rose"><circle cx="177" cy="86" r="7"/><circle cx="229" cy="86" r="7"/></g><circle class="cd-capuche" cx="203" cy="116" r="39"/>
<clipPath id="${clip}"><circle cx="203" cy="116" r="32"/></clipPath>
<g clip-path="url(#${clip})"><rect class="cd-peau" x="171" y="84" width="64" height="64"/><path class="cd-trait cd-cheveux" d="M198 84q8 12 1 17q-6 2-6-4"/><g class="cd-joue"><ellipse cx="183" cy="127" rx="7" ry="4.6"/><ellipse cx="223" cy="127" rx="7" ry="4.6"/></g><path class="cd-trait cd-brun" d="M182 116q7 6.5 14 0M210 116q7 6.5 14 0M198 131q5 4.5 10 0"/><path class="cd-trait cd-nez" d="M201 123q2 1.8 4 0"/><g data-photo></g></g>
<circle class="cd-trait cd-bord" cx="203" cy="116" r="32"/></g>
<path class="cd-lait" d="M210 154q34-10 44 10q3 11-8 18l-38 0q-10-17 2-28Z"/><path class="cd-trait cd-pli" d="M216 160q22-7 32 6"/>
<g class="cd-doudou"><circle cx="133" cy="132" r="6.5"/><circle cx="155" cy="132" r="6.5"/><ellipse cx="144" cy="167" rx="17" ry="17"/><ellipse class="cd-ventre" cx="144" cy="168" rx="10" ry="10"/><circle class="cd-doudou-tete" cx="144" cy="143" r="15.5"/><ellipse class="cd-museau" cx="144" cy="149" rx="7.5" ry="5.5"/><ellipse class="cd-truffe" cx="144" cy="146.5" rx="2.4" ry="1.7"/><path class="cd-trait cd-brun cd-fin" d="M134.5 141q3 2.6 6 0M147.5 141q3 2.6 6 0"/></g>
<g class="cd-nuage"><rect x="-2" y="196" width="354" height="20"/><circle cx="8" cy="206" r="24"/><circle cx="46" cy="202" r="26"/><circle cx="88" cy="198" r="26"/><circle cx="130" cy="196" r="25"/><circle cx="174" cy="194" r="27"/><circle cx="220" cy="196" r="27"/><circle cx="264" cy="194" r="26"/><circle cx="306" cy="196" r="27"/><circle cx="344" cy="200" r="26"/></g>
<g class="cd-zzz"><path stroke-width="3.2" d="M242 76h9l-9 11h9"/><path stroke-width="3.8" d="M258 52h12l-12 14h12"/><path stroke-width="4.4" d="M250 18h15l-15 18h15"/></g>`;

/** L'image se lit-elle vraiment ? Vérifié avant de la poser. */
async function readable(url) {
  try { await Object.assign(new Image(), { src: url }).decode(); return true; } catch { return false; }
}

/**
 * @param {() => void} onclick
 * @returns {{ el: HTMLElement, update: (t: { id: string, name: string, elapsed: string, since: string }) => void, setPhoto: (baby: object) => Promise<void> }}
 */
export function dodoCard(onclick) {
  const svg = s('svg', { viewBox: '0 0 350 214', class: 'cd-scene', 'aria-hidden': 'true', focusable: 'false' });
  svg.innerHTML = scene(`cd-tete-${++count}`).replaceAll('\n', '');
  const photo = svg.querySelector('[data-photo]');
  const [who, time, from] = ['cd-qui', 'cd-duree', 'cd-depuis'].map((c) => h('span', { class: c }));
  // cd-place : la place du visage, à droite du texte. Un texte trop large la fait passer dessous, et le
  // ciel grandit : le texte ne passe jamais sur le visage.
  const el = h('button', { type: 'button', class: 'card card-tap cd', 'data-testid': 'sleep', onclick },
    svg, h('span', { class: 'cd-ligne' }, h('span', { class: 'cd-texte' }, who, time, from), h('span', { class: 'cd-place' })));

  let shown = null; // adresse de la photo posée (ou en train de l'être)
  return {
    el,
    update({ id, name, elapsed, since }) {
      el.dataset.state = 'dort';
      el.dataset.id = id;
      setText(who, `${name} dort`);
      setText(time, elapsed);
      setText(from, `depuis ${since}`);
      el.setAttribute('aria-label', `${name} dort depuis ${since}, ${elapsed}. Voir le sommeil`);
    },
    /** Sa photo, ou le visage dessiné : pas de photo, pas encore chargée, hors ligne sans copie, illisible. */
    async setPhoto(baby) {
      const url = await photoUrl(baby).catch(() => null);
      if (url === shown) return;
      shown = url;
      const ok = Boolean(url) && await readable(url);
      if (shown !== url) return; // une autre photo est arrivée entre-temps
      if (!ok) shown = null; // on réessaiera au prochain rendu
      const frame = { x: 171, y: 84, width: 64, height: 64 };
      photo.replaceChildren(...(ok
        ? [s('image', { ...frame, href: url, preserveAspectRatio: 'xMidYMid slice' }), s('rect', { ...frame, class: 'cd-voile' })]
        : []));
    },
  };
}
