// Clea & Nous — anneau de la journée : un jour (ou une nuit) d'un coup d'œil, en SVG fait main.
// Ouvert en bas, de gauche (0h) à droite (24h). Quatre pistes concentriques, pour qu'une tétée
// et une couche notées à la même heure restent visibles toutes les deux :
//   sommeil (arcs) · repas (traits) · pipi (ronds) · caca (losanges).
// Chaque piste a sa couleur ET sa forme : jamais la couleur seule. Un trait traverse tout à
// l'heure qu'il est ; au centre, la dernière saisie. Les calculs sont dans calc.js (ringData).

import { h } from './dom.js';
import { s } from './charts.js';
import { ringName, describeEvent, formatClock, formatDuration, plural, toMs } from '../calc.js';

const SWEEP = 270;                                  // degrés ; il en reste 90, ouverts en bas
const angle = (at) => ((at * SWEEP - SWEEP / 2) * Math.PI) / 180; // 0 = en haut, sens horaire
const pt = (r, a) => `${(r * Math.sin(a)).toFixed(2)},${(-r * Math.cos(a)).toFixed(2)}`;

// Rayons et tailles (px) : à côté des compteurs (accueil) ou en haut de la Journée.
const SIZES = {
  petit: {
    sommeil: [54, 62], repas: [45, 52], pipi: 40, caca: 32, center: 27, dot: 3, diamond: 5.4, bar: 3.6, corner: 2, now: 1.8,
    box: [-77, -76, 156, 124], ends: [38, 48],
  },
  grand: {
    sommeil: [87, 100], repas: [72, 84], pipi: 63, caca: 51, center: 43, dot: 4.4, diamond: 8, bar: 5, corner: 3, now: 2.2,
    box: [-119, -119, 242, 198], ends: [61, 77],
  },
};

/** Portion d'anneau entre deux rayons et deux angles, coins légèrement arrondis. */
function sector([r0, r1], a0, a1, corner) {
  const c = Math.min(corner, (r1 - r0) / 2, ((a1 - a0) * r0) / 2);
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M${pt(r1, a0 + c / r1)}A${r1},${r1} 0 ${large} 1 ${pt(r1, a1 - c / r1)}Q${pt(r1, a1)} ${pt(r1 - c, a1)}`
    + `L${pt(r0 + c, a1)}Q${pt(r0, a1)} ${pt(r0, a1 - c / r0)}A${r0},${r0} 0 ${large} 0 ${pt(r0, a0 + c / r0)}`
    + `Q${pt(r0, a0)} ${pt(r0 + c, a0)}L${pt(r1 - c, a0)}Q${pt(r1, a0)} ${pt(r1, a0 + c / r1)}Z`;
}

const text = (cls, x, y, content, anchor = 'middle') => {
  const t = s('text', { x: x.toFixed(1), y: y.toFixed(1), class: cls, 'text-anchor': anchor });
  t.textContent = content;
  return t;
};

/** Repère d'une piste, centré en (0, -r) puis tourné à son heure. */
const MARKS = {
  repas: (z) => s('rect', {
    x: -z.bar / 2, y: -z.repas[1], width: z.bar, height: z.repas[1] - z.repas[0], rx: z.bar / 2, class: 'ring-mark chart-fill-repas',
  }),
  pipi: (z) => s('circle', { cx: 0, cy: -z.pipi, r: z.dot, class: 'ring-mark chart-fill-pipi' }),
  caca: (z) => s('rect', {
    x: -z.diamond / 2, y: -z.caca - z.diamond / 2, width: z.diamond, height: z.diamond, rx: 1,
    transform: `rotate(45 0 ${-z.caca})`, class: 'ring-mark chart-fill-caca',
  }),
};

/** Le dessin seul (décoratif : l'appelant porte le texte équivalent). */
function draw(ring, size) {
  const z = SIZES[size];
  const [, R] = z.sommeil;
  const svg = s('svg', {
    viewBox: z.box.join(' '), width: z.box[2], height: z.box[3], class: `ring ring-${size}`, 'aria-hidden': 'true', focusable: 'false',
  });
  const full = [angle(0), angle(1)];
  const line = (r) => `M${pt(r, full[0])}A${r},${r} 0 1 1 ${pt(r, full[1])}`;

  // Pistes et repères d'heure, en retrait.
  svg.append(s('path', { d: sector(z.sommeil, ...full, z.corner), class: 'ring-track' }));
  for (const r of [(z.repas[0] + z.repas[1]) / 2, z.pipi, z.caca]) svg.append(s('path', { d: line(r), class: 'ring-line' }));
  ring.ticks.forEach((t, i) => {
    const isEnd = i === 0 || i === ring.ticks.length - 1;
    if (isEnd) { // dans l'ouverture, sous les bouts de l'anneau
      const side = i === 0 ? -1 : 1;
      svg.append(text('ring-hour', side * z.ends[0], z.ends[1], t.label, i === 0 ? 'start' : 'end'));
      return;
    }
    const a = angle(t.at);
    const [x1, y1] = pt(z.center, a).split(',');
    const [x2, y2] = pt(R, a).split(',');
    svg.append(s('line', { x1, y1, x2, y2, class: 'ring-line' }));
    const sin = Math.sin(a);
    svg.append(text('ring-hour', (R + 4) * sin, -(R + 4) * Math.cos(a) + (Math.abs(sin) < 0.2 ? 0 : 4),
      t.label, Math.abs(sin) < 0.2 ? 'middle' : sin < 0 ? 'end' : 'start'));
  });

  // Sommeil : au moins 2 px entre deux morceaux (un réveil court reste visible), et au moins 2 px de long.
  const px = 2 / R;
  ring.sleeps.forEach((p, i) => {
    const next = ring.sleeps[i + 1];
    const a0 = angle(p.from);
    let a1 = Math.max(angle(p.to), a0 + px);
    if (next && next.from >= p.to) a1 = Math.max(a0 + px, Math.min(a1, angle(next.from) - px));
    svg.append(s('path', { d: sector(z.sommeil, a0, a1, z.corner), class: 'ring-sleep chart-fill-nuit', 'data-ring': 'sommeil' }));
  });

  for (const [kind, list] of [['repas', ring.meals], ['pipi', ring.pipis], ['caca', ring.cacas]]) {
    for (const m of list) {
      const g = s('g', { transform: `rotate(${(m.at * SWEEP - SWEEP / 2).toFixed(2)})`, 'data-ring': kind });
      g.append(MARKS[kind](z));
      svg.append(g);
    }
  }

  if (ring.now != null) {
    const g = s('g', { transform: `rotate(${(ring.now * SWEEP - SWEEP / 2).toFixed(2)})`, 'data-ring': 'maintenant' });
    const l = { x1: 0, x2: 0, y1: -z.center - 1, y2: -R - 1 };
    g.append(
      s('line', { ...l, class: 'ring-now-halo', 'stroke-width': z.now + 3 }),
      s('line', { ...l, class: 'ring-now', 'stroke-width': z.now }),
      s('circle', { cx: 0, cy: -R - 1, r: z.now + 1.2, class: 'ring-now-dot' }));
    svg.append(g);
  }

  // Au centre : la dernière saisie de la période.
  const big = size === 'grand';
  if (ring.last) {
    svg.append(
      text('ring-k', 0, big ? -20 : -12, 'Dernier'),
      text('ring-v', 0, big ? 7 : 5, formatClock(toMs(ring.last.started_at))),
      text('ring-n', 0, big ? 25 : 17, ringName(ring.last)));
  } else {
    svg.append(text('ring-n', 0, big ? -2 : -2, 'Rien'), text('ring-n', 0, big ? 13 : 10, 'de noté'));
  }
  return svg;
}

/** Tableau équivalent (lecteurs d'écran) : sommeils, repas et couches, dans l'ordre. */
function table(ring, caption, nowMs, events) {
  const rows = [
    ...ring.sleeps.map((p) => ({
      ms: p.startMs,
      when: `${formatClock(p.startMs)} → ${p.ongoing ? 'en cours' : formatClock(p.endMs)}`,
      what: `Sommeil, ${formatDuration(p.endMs - p.startMs)}`,
    })),
    ...[...new Set([...ring.meals, ...ring.pipis, ...ring.cacas].map((m) => m.event))].map((e) => {
      const d = describeEvent(e, nowMs, events);
      return { ms: toMs(e.started_at), when: formatClock(toMs(e.started_at)), what: [d.title, d.detail].filter(Boolean).join(', ') };
    }),
  ].sort((a, b) => a.ms - b.ms);
  // sr-only sur un <div>, jamais sur la table (voir style.css).
  return h('div', { class: 'sr-only' }, h('table', { 'data-testid': 'anneau-tableau' },
    h('caption', {}, caption),
    h('tr', {}, h('th', {}, 'Heure'), h('th', {}, 'Saisie')),
    ...(rows.length
      ? rows.map((r) => h('tr', {}, h('td', {}, r.when), h('td', {}, r.what)))
      : [h('tr', {}, h('td', { colspan: '2' }, 'Rien de noté.'))])));
}

/** Petit signe de légende : la forme et la couleur de la piste. */
export function ringKey(kind) {
  const svg = s('svg', { viewBox: '0 0 12 12', width: 12, height: 12, class: 'ring-key', 'aria-hidden': 'true', focusable: 'false' });
  const shape = {
    sommeil: () => s('rect', { x: 0, y: 2.5, width: 12, height: 7, rx: 2, class: 'chart-fill-nuit' }),
    repas: () => s('rect', { x: 4, y: 0.5, width: 4, height: 11, rx: 2, class: 'chart-fill-repas' }),
    pipi: () => s('circle', { cx: 6, cy: 6, r: 4, class: 'chart-fill-pipi' }),
    caca: () => s('rect', { x: 2.5, y: 2.5, width: 7, height: 7, rx: 1, transform: 'rotate(45 6 6)', class: 'chart-fill-caca' }),
    maintenant: () => s('line', { x1: 6, x2: 6, y1: 1, y2: 11, class: 'ring-now', 'stroke-width': 2 }),
  }[kind];
  if (shape) svg.append(shape());
  return svg;
}

/** Résumé en une phrase, pour l'étiquette de l'anneau. */
function summaryLabel(title, ring, sommeilMs) {
  const last = ring.last ? ` Dernière saisie à ${formatClock(toMs(ring.last.started_at))}, ${ringName(ring.last).toLowerCase()}.` : '';
  return `${title} : ${formatDuration(sommeilMs)} de sommeil, ${ring.meals.length} repas, ${plural(ring.pipis.length, 'pipi')}, ${plural(ring.cacas.length, 'caca')}.${last}`;
}

/** Anneau de l'accueil : un bouton (l'appelant gère le tap) et son tableau ; les compteurs servent de légende. */
export function ringButton(ring, { title, sommeilMs, nowMs, events }) {
  return [
    h('button', {
      type: 'button', class: 'ring-btn', 'data-testid': 'anneau', 'aria-label': `${summaryLabel(title, ring, sommeilMs)} Ouvrir la journée.`,
    }, draw(ring, 'petit')),
    table(ring, title, nowMs, events),
  ];
}

/** Anneau de l'écran Journée, avec sa légende. */
export function ringFigure(ring, { title, sommeilMs, nowMs, events }) {
  const item = (kind, label) => h('span', { class: 'chart-legend-item' }, ringKey(kind), label);
  return h('figure', { class: 'chart ring-figure', 'data-testid': 'anneau' },
    h('div', { role: 'img', 'aria-label': summaryLabel(title, ring, sommeilMs) }, draw(ring, 'grand')),
    h('div', { class: 'chart-legend ring-legend' },
      item('sommeil', 'Sommeil'), item('repas', 'Repas'), item('pipi', 'Pipi'), item('caca', 'Caca'),
      ring.now != null ? item('maintenant', 'Maintenant') : null),
    table(ring, title, nowMs, events));
}
