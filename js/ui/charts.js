// Clea & Nous — graphiques en SVG fait main (aucune librairie).
// Une couleur par thème, validée pour la vision des couleurs (jour et nuit : voir les
// jetons --chart-* de style.css). Barres fines, bout arrondi, 2 px d'écart entre segments.
// Pas de chiffre sur chaque barre : un tap sur un jour affiche sa valeur au-dessus du
// graphique (aujourd'hui par défaut) ; la moyenne est une ligne pointillée étiquetée.
// Chaque graphique a son tableau équivalent pour les lecteurs d'écran.

import { h } from './dom.js';

const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}) => {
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

  const table = h('table', { class: 'sr-only' },
    h('caption', {}, title),
    h('tr', {}, h('th', {}, 'Jour'), ...series.map((x) => h('th', {}, x.label))),
    ...rows.map((r, i) => h('tr', {}, h('td', {}, dayName(r.day, i === today)),
      ...series.map((x) => h('td', {}, format(Number(r[x.key]) || 0))))));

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
 * Répartition en deux parts (gauche / droite) : une barre horizontale, chaque part
 * étiquetée directement (pas de légende).
 */
export function splitBar({ parts, format, title, testid }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  const pct = (v) => (total ? Math.round((v / total) * 100) : 0);
  return h('figure', { class: 'chart', 'data-testid': testid },
    h('figcaption', { class: 'chart-title' }, title),
    h('div', { class: 'split', role: 'img', 'aria-label': `${title} : ${parts.map((p) => `${p.label} ${pct(p.value)} %`).join(', ')}` },
      ...parts.filter((p) => p.value > 0).map((p) => h('span', {
        class: `split-part chart-bg-${p.color}`, style: `flex-grow: ${p.value}`,
      }))),
    h('div', { class: 'split-labels' }, ...parts.map((p) => h('span', { class: 'split-label' },
      h('span', { class: `chart-swatch chart-fill-${p.color}`, 'aria-hidden': 'true' }),
      h('strong', {}, `${p.label} ${pct(p.value)} %`), ` · ${format(p.value)}`))));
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
