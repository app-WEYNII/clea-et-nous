// Clea & Nous — graphiques en SVG fait main (aucune librairie).
// Une couleur par thème, validée pour la vision des couleurs (jour et nuit : voir les
// jetons --chart-* de style.css). Barres fines, bout arrondi, 2 px d'écart entre segments.
// Pas de chiffre sur chaque barre : un tap sur un jour affiche sa valeur au-dessus du
// graphique (aujourd'hui par défaut) ; la moyenne est une ligne pointillée étiquetée.
// La courbe par jour (dayCurve), elle, écrit la valeur au-dessus de chaque point.
// Chaque graphique a son tableau équivalent pour les lecteurs d'écran, dans un <div class="sr-only">
// (jamais sr-only sur la table : voir style.css).

import { h } from './dom.js';

const NS = 'http://www.w3.org/2000/svg';
export const s = (tag, attrs = {}) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  return el;
};

const weekday = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'short' });
const longDay = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
const asDate = (day) => new Date(Date.UTC(day.y, day.mo - 1, day.d, 12));
/** « lun », « mar »… */
export const shortDay = (day) => weekday.format(asDate(day)).replace('.', '');
const dayName = (day, isToday) => (isToday ? "aujourd'hui" : longDay.format(asDate(day)));

/** Légende (≥ 2 séries) : pastille de couleur + libellé, jamais la couleur seule. */
function legend(series) {
  return h('div', { class: 'chart-legend' }, ...series.map((x) => h('span', { class: 'chart-legend-item' },
    h('span', { class: `chart-swatch chart-fill-${x.color}`, 'aria-hidden': 'true' }), x.label)));
}

/** Rectangle au bout du haut arrondi (4 px), ancré sur la ligne de base. */
function topRounded(x, y, w, hgt, r) {
  const rr = Math.min(r, w / 2, hgt);
  return `M${x},${y + hgt}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + hgt}Z`;
}

/**
 * Barres par jour (7 jours), simples ou empilées.
 * @param {object} o
 * @param {{ day: object }[]} o.rows une ligne par jour, du plus ancien à aujourd'hui
 * @param {{ key: string, label: string, color: string }[]} o.series de bas en haut
 * @param {(v: number) => string} o.format valeur lisible (« 8 repas », « 11 h 30 »)
 * @param {number|null} [o.average] moyenne par jour (ligne pointillée), ou null
 * @param {string} o.title titre du graphique (ce qu'il montre)
 * @param {string} o.testid
 */
export function barChart({ rows, series, format, average = null, title, testid }) {
  const W = 320;
  const H = 132;
  const top = 10;
  const base = H - 22;
  const slot = W / rows.length;
  const bw = 22;
  const totals = rows.map((r) => series.reduce((a, x) => a + (Number(r[x.key]) || 0), 0));
  const max = Math.max(...totals, average || 0);
  const scale = max > 0 ? (base - top) / max : 0;
  const today = rows.length - 1;

  const readout = h('p', { class: 'chart-readout', 'aria-live': 'polite', 'data-testid': `${testid}-valeur` });
  const svg = s('svg', {
    viewBox: `0 0 ${W} ${H}`, class: 'chart-svg', role: 'img', 'aria-label': title, focusable: 'false',
  });
  svg.append(s('line', { x1: 0, x2: W, y1: base + 0.5, y2: base + 0.5, class: 'chart-base' }));

  const cols = rows.map((r, i) => {
    const g = s('g', { class: 'chart-col', 'data-i': i });
    const cx = slot * i + slot / 2;
    let y = base;
    const parts = series.map((x) => ({ x, v: Number(r[x.key]) || 0 })).filter((p) => p.v > 0);
    parts.forEach((p, j) => {
      const hgt = Math.max(p.v * scale, 2);
      const last = j === parts.length - 1;
      const gap = j > 0 ? 2 : 0; // 2 px de fond entre deux segments empilés
      const y0 = y - hgt;
      g.append(last
        ? s('path', { d: topRounded(cx - bw / 2, y0, bw, hgt - gap, 4), class: `chart-fill-${p.x.color}` })
        : s('rect', { x: cx - bw / 2, y: y0, width: bw, height: hgt - gap, class: `chart-fill-${p.x.color}` }));
      y = y0;
    });
    const label = s('text', { x: cx, y: H - 5, 'text-anchor': 'middle', class: 'chart-xlabel' });
    label.textContent = shortDay(r.day);
    g.append(label);
    // Zone de tap : toute la colonne (plus large que la barre)
    g.append(s('rect', { x: slot * i, y: 0, width: slot, height: H, class: 'chart-hit' }));
    svg.append(g);
    return g;
  });

  if (average != null && average > 0) {
    const ya = base - average * scale;
    svg.append(s('line', { x1: 0, x2: W, y1: ya, y2: ya, class: 'chart-avg' }));
  }

  const select = (i) => {
    cols.forEach((g, j) => g.classList.toggle('is-selected', j === i));
    const r = rows[i];
    const detail = series.length > 1
      ? ` (${series.map((x) => `${x.label.toLowerCase()} ${format(Number(r[x.key]) || 0)}`).join(', ')})`
      : '';
    readout.replaceChildren(
      h('span', { class: 'chart-readout-day' }, dayName(r.day, i === today)),
      ` · ${format(totals[i])}${detail}`);
  };
  svg.addEventListener('click', (ev) => {
    const g = ev.target.closest?.('.chart-col');
    if (g) select(Number(g.dataset.i));
  });
  select(today);

  const table = h('div', { class: 'sr-only' }, h('table', {},
    h('caption', {}, title),
    h('tr', {}, h('th', {}, 'Jour'), ...series.map((x) => h('th', {}, x.label))),
    ...rows.map((r, i) => h('tr', {}, h('td', {}, dayName(r.day, i === today)),
      ...series.map((x) => h('td', {}, format(Number(r[x.key]) || 0)))))));

  return h('figure', { class: 'chart', 'data-testid': testid },
    h('figcaption', { class: 'chart-title' }, title),
    series.length > 1 ? legend(series) : null,
    readout,
    max > 0 ? svg : h('p', { class: 'chart-empty' }, 'Rien de noté sur ces 7 jours.'),
    average != null && average > 0
      ? h('p', { class: 'chart-avg-label' }, h('span', { class: 'chart-avg-key', 'aria-hidden': 'true' }), `moyenne : ${format(average)} par jour`)
      : null,
    table);
}

/**
 * Courbe d'un nombre par jour (7 jours), axe à partir de 0, valeur écrite au-dessus de chaque
 * point. Le jour en cours a un point creux, relié en pointillé et marqué « en cours » : la
 * journée n'est pas finie, ce n'est pas une baisse. Un jour sans valeur (null : avant la
 * première saisie) n'a pas de point. La moyenne est écrite au bout de sa ligne, dans une marge
 * à droite des points. Un tap sur un jour (7 zones) donne le détail au-dessus du graphique.
 * @param {object} o
 * @param {{ day: object, value: number|null, detail: string, ongoing: boolean }[]} o.points
 * @param {number|null} o.average moyenne par jour complet, ou null (pas de ligne)
 * @param {(v: number) => string} o.format nombre lisible (« 8,5 »)
 * @param {string} o.unit ce qui est compté (« repas »), pour les lecteurs d'écran
 * @param {string} o.title
 * @param {string} o.testid
 */
export function dayCurve({ points, average = null, format, unit, title, testid }) {
  const W = 320;
  const H = 172;
  const top = 34;      // place de la valeur au-dessus du point le plus haut
  const base = H - 36; // sous l'axe : le jour, puis « en cours »
  const step = 43;     // ≥ 44 px par zone de tap une fois la carte à la largeur d'un iPhone 13
  const x = (i) => step / 2 + step * i;
  const values = points.map((p) => p.value ?? 0);
  const max = Math.max(...values, average || 0);
  const y = (v) => base - (max > 0 ? (v / max) * (base - top) : 0);
  const today = points.length - 1;
  const BEFORE = 'avant la première saisie';
  const label = (p, i) => `${dayName(p.day, i === today)}${p.ongoing ? ', en cours' : ''}`;
  const avgText = average != null && average > 0 ? format(average) : null;

  const readout = h('p', { class: 'chart-readout', 'aria-live': 'polite', 'data-testid': `${testid}-valeur` });
  const table = h('div', { class: 'sr-only' }, h('table', {},
    h('caption', {}, avgText ? `${title} (moyenne : ${avgText} ${unit})` : title),
    h('tr', {}, h('th', {}, 'Jour'), h('th', {}, title)),
    ...points.map((p, i) => h('tr', {}, h('td', {}, label(p, i)), h('td', {}, p.value == null ? BEFORE : p.detail)))));
  const figure = (...content) => h('figure', { class: 'chart', 'data-testid': testid },
    h('figcaption', { class: 'chart-title' }, title), ...content, table);
  if (!(max > 0)) return figure(h('p', { class: 'chart-empty' }, 'Rien de noté sur ces 7 jours.'));

  const svg = s('svg', {
    viewBox: `0 0 ${W} ${H}`, class: 'chart-svg', role: 'img', focusable: 'false',
    'aria-label': avgText ? `${title}, moyenne ${avgText}` : title,
  });
  const text = (content, attrs) => { const t = s('text', attrs); t.textContent = content; return t; };
  svg.append(
    s('line', { x1: 0, x2: W, y1: base + 0.5, y2: base + 0.5, class: 'chart-base' }),
    text('0', { x: 0, y: base - 4, class: 'chart-ylabel' }));
  if (avgText) {
    const ya = y(average);
    svg.append(
      s('line', { x1: 0, x2: W, y1: ya, y2: ya, class: 'chart-avg' }),
      text('moy.', { x: W, y: ya - 18, 'text-anchor': 'end', class: 'chart-ylabel' }),
      text(avgText, { x: W, y: ya - 5, 'text-anchor': 'end', class: 'chart-avg-value', 'data-testid': `${testid}-moyenne` }));
  }
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    if (a.value == null || b.value == null) continue;
    svg.append(s('line', {
      x1: x(i - 1), y1: y(a.value), x2: x(i), y2: y(b.value),
      class: `chart-line chart-line-repas${b.ongoing ? ' chart-line-ongoing' : ''}`,
    }));
  }
  const cols = points.map((p, i) => {
    const g = s('g', { class: 'chart-col', 'data-i': i });
    if (p.value != null) {
      g.append(
        s('circle', { cx: x(i), cy: y(p.value), r: 4, class: `chart-dot chart-dot-repas${p.ongoing ? ' chart-dot-ongoing' : ''}` }),
        text(format(p.value), { x: x(i), y: y(p.value) - 10, 'text-anchor': 'middle', class: 'chart-value' }));
    }
    g.append(text(shortDay(p.day), { x: x(i), y: base + 16, 'text-anchor': 'middle', class: 'chart-xlabel' }));
    if (p.ongoing) g.append(text('en cours', { x: x(i), y: base + 30, 'text-anchor': 'middle', class: 'chart-xlabel' }));
    // Zone de tap : toute la colonne ; la dernière va jusqu'au bord (marge de la moyenne).
    const from = step * i;
    g.append(s('rect', { x: from, y: 0, width: (i === today ? W : from + step) - from, height: H, class: 'chart-hit' }));
    svg.append(g);
    return g;
  });

  const select = (i) => {
    cols.forEach((g, j) => {
      g.classList.toggle('is-selected', j === i);
      g.querySelector('circle')?.setAttribute('r', j === i ? 6 : 4);
    });
    const p = points[i];
    readout.replaceChildren(
      h('span', { class: 'chart-readout-day' }, label(p, i)), ` · ${p.value == null ? BEFORE : p.detail}`);
  };
  svg.addEventListener('click', (ev) => {
    const g = ev.target.closest?.('.chart-col');
    if (g) select(Number(g.dataset.i));
  });
  select(today);
  return figure(readout, svg);
}

/**
 * Balance entre deux parts (gauche / droite) : le verdict, une barre horizontale avec un repère
 * au milieu (50 %), puis chaque part étiquetée sous son côté (pas de légende).
 * @param {{ label: string, pct: number, detail: string, color: string }[]} o.parts gauche puis droite
 */
export function balanceBar({ parts, verdict, title, testid }) {
  return h('figure', { class: 'chart', 'data-testid': testid },
    h('figcaption', { class: 'chart-title' }, title),
    h('p', { class: 'balance-verdict', 'data-testid': `${testid}-verdict` }, verdict),
    h('div', { class: 'balance', role: 'img', 'aria-label': `${title} : ${parts.map((p) => `${p.label} ${p.pct} %`).join(', ')}` },
      h('span', { class: 'balance-mid-label', 'aria-hidden': 'true' }, '50 %'),
      h('div', { class: 'split' }, ...parts.filter((p) => p.pct > 0).map((p) => h('span', {
        class: `split-part chart-bg-${p.color}`, style: `flex-grow: ${p.pct}`,
      }))),
      h('span', { class: 'balance-mid', 'aria-hidden': 'true', 'data-testid': `${testid}-milieu` })),
    h('div', { class: 'split-labels' }, ...parts.map((p) => h('div', { class: 'split-label' },
      h('span', { class: 'split-name' },
        h('span', { class: `chart-swatch chart-fill-${p.color}`, 'aria-hidden': 'true' }), `${p.label} ${p.pct} %`),
      ' ', h('span', { class: 'split-detail' }, p.detail)))));
}

/** Tuile chiffre : libellé, gros chiffre, détail. */
export function statTile({ label, value, detail, theme, testid, onclick }) {
  const tag = onclick ? 'button' : 'div';
  return h(tag, {
    class: `card stat-tile${onclick ? ' card-tap' : ''}`, type: onclick ? 'button' : null, 'data-testid': testid, onclick,
  },
  h('span', { class: `card-label${theme ? ` card-label-${theme}` : ''}` }, label),
  h('span', { class: 'stat-value' }, value),
  detail ? h('span', { class: 'card-detail' }, detail) : null);
}

/**
 * Courbe d'une mesure dans le temps (croissance) : une seule série, donc pas de légende.
 * Trait de 2 px, points de 8 px ; l'axe vertical suit les valeurs (il ne part pas de zéro :
 * c'est l'évolution qui compte), avec deux repères discrets (plus petite et plus grande
 * valeur) dans une marge à gauche, hors de la zone de tracé. Un tap près d'un point affiche sa valeur au-dessus du graphique (le dernier par
 * défaut) ; tableau équivalent pour les lecteurs d'écran.
 * @param {object} o
 * @param {{ ms: number, value: number, when: string, age?: string|null }[]} o.points du plus ancien au plus récent
 * @param {(v: number) => string} o.format valeur lisible (« 3,450 kg »)
 * @param {string} o.title ce que montre la courbe
 * @param {string} o.testid
 * @param {string} [o.empty] texte sans aucun point
 */
export function lineChart({ points, format, title, testid, empty = 'Aucune mesure pour l\'instant.' }) {
  const W = 320;
  const H = 150;
  const left = 62;   // marge des repères chiffrés : jamais sous un point ni sous la courbe
  const right = W - 6;
  const top = 14;
  const base = H - 24;
  const readout = h('p', { class: 'chart-readout', 'aria-live': 'polite', 'data-testid': `${testid}-valeur` });
  const label = (p) => [p.when, p.age].filter(Boolean).join(' · ');
  const table = h('div', { class: 'sr-only' }, h('table', {},
    h('caption', {}, title),
    h('tr', {}, h('th', {}, 'Date'), h('th', {}, 'Âge'), h('th', {}, 'Valeur')),
    ...points.map((p) => h('tr', {}, h('td', {}, p.when), h('td', {}, p.age || ''), h('td', {}, format(p.value))))));
  if (!points.length) {
    return h('figure', { class: 'chart', 'data-testid': testid },
      h('figcaption', { class: 'chart-title' }, title), h('p', { class: 'chart-empty' }, empty), table);
  }

  const xs = points.map((p) => p.ms);
  const ys = points.map((p) => p.value);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  let [y0, y1] = [Math.min(...ys), Math.max(...ys)];
  const pad = (y1 - y0) * 0.12 || Math.max(Math.abs(y1) * 0.05, 1);
  y0 -= pad; y1 += pad;
  const px = (ms) => (x1 === x0 ? (left + right) / 2 : left + ((ms - x0) / (x1 - x0)) * (right - left - 8) + 4);
  const py = (v) => base - ((v - y0) / (y1 - y0)) * (base - top);

  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart-svg', role: 'img', 'aria-label': title, focusable: 'false' });
  svg.append(s('line', { x1: left, x2: W, y1: base + 0.5, y2: base + 0.5, class: 'chart-base' }));
  // Repères : plus petite et plus grande valeur (lignes de grille discrètes, chiffres en encre de texte).
  const ticks = [...new Set([Math.min(...ys), Math.max(...ys)])];
  for (const v of ticks) {
    const y = py(v);
    svg.append(s('line', { x1: left, x2: W, y1: y, y2: y, class: 'chart-grid' }));
    const t = s('text', { x: left - 8, y: y + 4, 'text-anchor': 'end', class: 'chart-ylabel' });
    t.textContent = format(v);
    svg.append(t);
  }
  if (points.length > 1) {
    svg.append(s('polyline', {
      points: points.map((p) => `${px(p.ms).toFixed(1)},${py(p.value).toFixed(1)}`).join(' '), class: 'chart-line',
    }));
  }
  const dots = points.map((p, i) => {
    const c = s('circle', { cx: px(p.ms), cy: py(p.value), r: 4, class: 'chart-dot', 'data-i': i });
    svg.append(c);
    return c;
  });
  // Étiquettes de l'axe horizontal : la première et la dernière mesure seulement.
  const xl = (p, anchor) => {
    const t = s('text', { x: px(p.ms), y: H - 6, 'text-anchor': anchor, class: 'chart-xlabel' });
    t.textContent = p.age || p.when;
    svg.append(t);
  };
  xl(points[0], points.length > 1 ? 'start' : 'middle');
  if (points.length > 1) xl(points[points.length - 1], 'end');
  // Zone de tap : tout le graphique ; le point le plus proche horizontalement est choisi.
  const hit = s('rect', { x: 0, y: 0, width: W, height: H, class: 'chart-hit' });
  svg.append(hit);

  const select = (i) => {
    dots.forEach((d, j) => { d.classList.toggle('is-selected', j === i); d.setAttribute('r', j === i ? 6 : 4); });
    readout.replaceChildren(h('span', { class: 'chart-readout-day' }, label(points[i])), ` · ${format(points[i].value)}`);
  };
  svg.addEventListener('click', (ev) => {
    const r = svg.getBoundingClientRect();
    const x = ((ev.clientX - r.left) / r.width) * W;
    let best = 0;
    points.forEach((p, i) => { if (Math.abs(px(p.ms) - x) < Math.abs(px(points[best].ms) - x)) best = i; });
    select(best);
  });
  select(points.length - 1);

  return h('figure', { class: 'chart', 'data-testid': testid },
    h('figcaption', { class: 'chart-title' }, title), readout, svg, table);
}
