// Clea & Nous — ranger une liste verticale : glisser une ligne par sa poignée, avec défilement
// automatique près des bords ; « Monter / Descendre » en secours (shiftRow).
// Quand la ligne en dépasse une autre, c'est la VOISINE qui change de place dans la page : la ligne
// tenue n'en sort jamais, sinon le navigateur perdrait le doigt (et le focus du clavier).
// La liste est en position: relative ; les positions se lisent dans offsetTop, qui ignore les
// transform : une voisine encore en mouvement ne fausse pas le calcul.

import { onGlide } from './glisser.js';

const EDGE = 72;   // px du bord : le défilement commence
const SPEED = 900; // px par seconde, tout au bord

const clamp = (v, min, max) => Math.min(Math.max(v, min), Math.max(min, max));

/** Fait glisser un élément de dy px jusqu'à sa place. */
function settle(el, dy) {
  if (!dy || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 160, easing: 'ease-out' });
}

/** Monte (-1) ou descend (1) une ligne d'un cran ; false si elle est déjà au bout. */
export function shiftRow(row, step) {
  const other = step < 0 ? row.previousElementSibling : row.nextElementSibling;
  if (!other) return false;
  const from = other.offsetTop;
  if (step < 0) row.after(other); else row.before(other);
  settle(other, from - other.offsetTop);
  return true;
}

/**
 * La poignée déplace sa ligne dans la liste.
 * @param {HTMLElement} handle
 * @param {HTMLElement} row
 * @param {{ onStart?: () => void, onDrop: () => void }} o onDrop : l'ordre des lignes est le nouveau
 */
export function dragRow(handle, row, { onStart, onDrop }) {
  let list = null;
  let scroller = null;
  let grab = 0;    // où la ligne est tenue, depuis son bord haut
  let y = 0;       // doigt, en px de la fenêtre
  let shift = 0;   // écart entre la ligne affichée et sa place
  let frame = 0;
  let last = 0;

  /** La ligne sous le doigt, et les voisines qu'elle a dépassées de moitié de l'autre côté. */
  function place() {
    const top = clamp(y - list.getBoundingClientRect().top - grab, 0, list.offsetHeight - row.offsetHeight);
    for (;;) {
      const next = row.nextElementSibling;
      const prev = row.previousElementSibling;
      if (next && top + row.offsetHeight > next.offsetTop + next.offsetHeight / 2) shiftRow(row, 1);
      else if (prev && top < prev.offsetTop + prev.offsetHeight / 2) shiftRow(row, -1);
      else break;
    }
    shift = top - row.offsetTop;
    row.style.transform = `translateY(${shift}px)`;
  }

  /** À chaque image : défile si le doigt est près d'un bord et que la liste continue de ce côté. */
  function tick(now) {
    if (!row.isConnected) return; // saisie fermée pendant le geste
    const dt = Math.min(50, now - last);
    last = now;
    const view = scroller.getBoundingClientRect();
    const box = list.getBoundingClientRect();
    const up = clamp((view.top + EDGE - y) / EDGE, 0, 1);
    const down = clamp((y - (view.bottom - EDGE)) / EDGE, 0, 1);
    const speed = up && box.top < view.top + 16 ? -up : down && box.bottom > view.bottom - 40 ? down : 0;
    if (speed) scroller.scrollTop += Math.sign(speed) * Math.max(1, (Math.abs(speed) * SPEED * dt) / 1000);
    place();
    frame = requestAnimationFrame(tick);
  }

  onGlide(handle, {
    start: (_x, y0) => {
      list = row.parentElement;
      scroller = row.closest('.sheet, .screen');
      grab = y0 - row.getBoundingClientRect().top;
      y = y0;
      if (document.activeElement !== handle) document.activeElement?.blur?.(); // légende en cours : clavier rangé
      onStart?.();
      row.dataset.glisse = 'true';
      last = performance.now();
      frame = requestAnimationFrame(tick);
    },
    move: (_x, y1) => { y = y1; place(); },
    end: () => {
      cancelAnimationFrame(frame);
      delete row.dataset.glisse;
      row.style.transform = '';
      settle(row, shift);
      onDrop();
    },
  });
}
