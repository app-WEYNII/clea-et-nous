// Clea & Nous — glisser le doigt (ou la souris) sur un élément : lire l'anneau de la journée,
// déplacer une photo par sa poignée.
// - Le geste appartient à l'élément : la page ne défile pas. iOS n'ouvre ni loupe, ni sélection,
//   ni menu : touchstart est annulé (touch-action: none, dans style.css, ne suffit pas pour cela).
// - Annuler touchstart supprime aussi le « click » : un appui sans glisser est donc rendu à
//   l'élément par el.click(). Clavier, souris et lecteurs d'écran passent par le click habituel.
// - L'élément doit rester dans la page pendant tout le geste, et ce qu'il contient ne doit pas
//   capter le doigt (pointer-events: none) : le navigateur perd un doigt dont la cible disparaît.

const SLOP = 6; // px parcourus avant de parler de glissement

/**
 * @param {HTMLElement} el
 * @param {object} o
 * @param {(x: number, y: number) => void} [o.start] le glissement commence (point de départ, en px de la fenêtre)
 * @param {(x: number, y: number) => void} o.move à chaque mouvement, le premier compris
 * @param {() => void} o.end le glissement finit : doigt levé ou geste interrompu (appel, retour à l'écran d'accueil…)
 * @param {() => void} [o.down] le doigt se pose, avant même de glisser : l'élément doit rester en place…
 * @param {() => void} [o.up] …jusqu'ici, qu'il y ait eu glissement ou simple tap
 * @param {number} [o.slop] 0 : le geste commence dès que le doigt se pose
 */
export function onGlide(el, { start, move, end, down, up, slop = SLOP }) {
  let g = null;           // geste en cours : { id, x, y, on }
  let cancelled = false;  // touchstart annulé : pas de click natif pour ce doigt
  let mouseEnd = -Infinity;

  const begin = (ev) => {
    g.on = true;
    start?.(g.x, g.y);
    move(ev.clientX, ev.clientY);
  };
  const finish = (ev) => {
    if (!g || (ev.pointerId ?? g.id) !== g.id) return;
    const { on } = g;
    g = null;
    document.removeEventListener('visibilitychange', onHidden);
    if (on) {
      if (ev.pointerType === 'mouse') mouseEnd = ev.timeStamp;
      end();
    } else if (ev.type === 'pointerup' && cancelled) el.click();
    cancelled = false;
    up?.();
  };

  const onHidden = (ev) => { if (document.hidden) finish(ev); };

  el.addEventListener('touchstart', (ev) => { ev.preventDefault(); cancelled = ev.defaultPrevented; }, { passive: false });
  el.addEventListener('contextmenu', (ev) => { if (g) ev.preventDefault(); }); // appui long, Android
  el.addEventListener('pointerdown', (ev) => {
    if (g || (ev.pointerType === 'mouse' && ev.button !== 0)) return; // un seul doigt à la fois
    g = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, on: false };
    try { el.setPointerCapture(g.id); } catch { /* doigt déjà levé */ } // suivi même hors de l'élément
    document.addEventListener('visibilitychange', onHidden);
    down?.();
    if (!slop) begin(ev);
  });
  el.addEventListener('pointermove', (ev) => {
    if (!g || ev.pointerId !== g.id) return;
    if (g.on) move(ev.clientX, ev.clientY);
    else if (Math.hypot(ev.clientX - g.x, ev.clientY - g.y) > slop) begin(ev);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(type, finish);
  // À la souris, un click suit le glissement : ce n'est pas un tap.
  el.addEventListener('click', (ev) => {
    if (ev.timeStamp - mouseEnd > 300) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
  }, true);
}
