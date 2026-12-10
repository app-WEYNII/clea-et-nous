// Clea & Nous — croissance (V2, bloc B) : pesées et mesures, courbes SVG faites main.
// Poids en kilos à la virgule (stocké en grammes), taille et périmètre crânien en cm.
// Aucune courbe de référence, aucun commentaire médical : les mesures de Cléa, telles quelles.
// Droits (appliqués par le serveur, inchangés) : chacun saisit ; la garde ne modifie que
// ses propres mesures (sur celles des autres : le commentaire seulement).

import { h, authorName } from './dom.js';
import { icon } from './icons.js';
import { openSheet } from './sheet.js';
import { openScreen } from './screen.js';
import { record } from './entries.js';
import { openEventEdit } from './historique.js';
import { lineChart } from './charts.js';
import * as sync from '../sync.js';
import * as store from '../store.js';
import {
  toMs, parisParts, parisWallToMs, sameParisDay, parseKg, parseCm, weightError, lengthError, headError,
  kgInput, GROWTH, growthSeries, growthSummary, growthGain, formatGain, formatGrowth, describeGrowth, ageAt,
} from '../calc.js';

const pad = (n) => String(n).padStart(2, '0');
const babyOf = (ctx) => ctx.babies[0];
const birthMs = (ctx) => (babyOf(ctx)?.birth_at ? toMs(babyOf(ctx).birth_at) : null);
const shortDate = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'short' });
const longDate = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'short', year: 'numeric' });
/** « 9 déc. » cette année, « 9 déc. 2026 » sinon. */
const dateLabel = (ms, now) => (parisParts(ms).y === parisParts(now).y ? shortDate : longDate).format(new Date(ms));
/** Valeur d'un <input type="date"> pour le jour de Paris de ms. */
export const dateValue = (ms) => { const p = parisParts(ms); return `${p.y}-${pad(p.mo)}-${pad(p.d)}`; };

/**
 * Jour choisi → instant de la mesure : maintenant si c'est aujourd'hui, sinon midi (Paris).
 * @returns {number|null} null si la date est illisible
 */
export function measureMs(value, now = Date.now()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!m) return null;
  const noon = parisWallToMs(+m[1], +m[2], +m[3], 12, 0);
  return sameParisDay(noon, now) ? now : noon;
}

/**
 * Champs poids / taille / périmètre crânien, communs à la saisie et à la modification.
 * read() → { data } (clés renseignées seulement) ou { error }.
 */
export function measureFields(d = {}) {
  const input = (label, value, placeholder, testid) => {
    const el = h('input', {
      type: 'text', inputmode: 'decimal', autocomplete: 'off', class: 'input', placeholder,
      'aria-label': label, 'data-testid': testid,
    });
    el.value = value ?? '';
    return { el, field: h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), el) };
  };
  const cm = (v) => (v == null ? '' : String(v).replace('.', ','));
  const poids = input('Poids (kg)', d.poids_g != null ? kgInput(d.poids_g) : '', '3,450', 'mesure-poids');
  const taille = input('Taille (cm)', cm(d.taille_cm), '52,5', 'mesure-taille');
  const pc = input('Périmètre crânien (cm)', cm(d.perimetre_cm), '36', 'mesure-pc');
  return {
    el: h('div', { class: 'field-stack' }, poids.field, h('div', { class: 'field-row' }, taille.field, pc.field)),
    focus: () => poids.el.focus(),
    read() {
      const g = parseKg(poids.el.value);
      const t = parseCm(taille.el.value);
      const p = parseCm(pc.el.value);
      if (g === null && t === null && p === null) return { error: 'Indique au moins une mesure.' };
      const error = weightError(g, 'pesee') || lengthError(t, 'mesure') || headError(p);
      if (error) return { error };
      const data = {};
      if (g !== null) data.poids_g = g;
      if (t !== null) data.taille_cm = Math.round(t * 10) / 10;
      if (p !== null) data.perimetre_cm = Math.round(p * 10) / 10;
      return { data };
    },
  };
}

/** Saisie d'une pesée ou d'une mesure (tous les rôles). */
export function openMeasure(ctx) {
  const sheet = openSheet({ title: 'Pesée / mesure', subtitle: 'Une seule valeur suffit', testid: 'sheet-croissance' });
  const fields = measureFields();
  const now = Date.now();
  const date = h('input', {
    type: 'date', class: 'input', value: dateValue(now), max: dateValue(now), 'aria-label': 'Date de la mesure', 'data-testid': 'mesure-date',
  });
  const error = h('p', { class: 'form-error', role: 'alert', 'data-testid': 'mesure-erreur' });
  const save = async () => {
    const { data, error: err } = fields.read();
    if (err) { error.textContent = err; return; }
    const atMs = measureMs(date.value);
    if (atMs == null) { error.textContent = 'Indique la date de la mesure.'; return; }
    if (atMs > Date.now()) { error.textContent = "Cette date n'est pas encore passée."; return; }
    // Écart avec la pesée précédente, annoncé dans le toast (« +180 g en 6 j »).
    const events = await store.listEvents(ctx.householdId);
    const pending = { id: '_', baby_id: babyOf(ctx).id, type: 'croissance', started_at: new Date(atMs).toISOString(), data };
    const series = growthSeries([...events, pending], babyOf(ctx), 'poids', Date.now());
    const gain = data.poids_g != null && series[series.length - 1]?.event === pending ? formatGain('poids', growthGain(series)) : '';
    sheet.close();
    const title = data.poids_g != null && data.taille_cm == null && data.perimetre_cm == null ? 'Pesée' : 'Mesure';
    await record(ctx, { type: 'croissance', data }, `${title} enregistrée · ${describeGrowth(data)}${gain ? ` (${gain})` : ''}`, atMs, { changeTime: false });
  };
  sheet.body.append(
    fields.el,
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Date'), date),
    error,
    h('button', { type: 'button', class: 'btn btn-primary btn-wide', 'data-testid': 'mesure-save', onclick: save }, 'Enregistrer'));
  setTimeout(() => fields.focus(), 50);
}

/** « le 9 déc. par Maman », « à la naissance (fiche) ». */
function sourceLine(ctx, point, now) {
  if (!point) return '';
  if (point.birth) return 'à la naissance (fiche de Cléa)';
  const by = authorName(ctx, point.event);
  return `le ${dateLabel(point.ms, now)}${by ? ` par ${by}` : ''}`;
}

/** Lignes « Poids 3,980 kg · +180 g en 6 j », pour l'écran Santé. Un tap ouvre l'écran Croissance. */
export function growthRows(ctx, events, now) {
  return growthSummary(events, babyOf(ctx), now).filter((g) => g.last).map((g) => h('li', {
    class: 'sante-row', 'data-testid': `croissance-${g.kind}`,
  }, h('button', { type: 'button', class: 'sante-btn', onclick: () => openCroissance(ctx) },
    h('span', { class: 'sante-text' }, `${GROWTH[g.kind].label} ${formatGrowth(g.kind, g.last.value)}`),
    h('span', { class: 'sante-sub' }, [g.gain ? formatGain(g.kind, g.gain) : null, sourceLine(ctx, g.last, now)].filter(Boolean).join(' · ')))));
}

/** Écran Croissance : dernière valeur et écart pour chaque mesure, sa courbe, puis la liste des mesures. */
export function openCroissance(ctx) {
  const screen = openScreen({ id: 'croissance', title: 'Croissance', onClose: () => stop() });
  const stop = sync.onChange(render);
  const content = h('div', { class: 'croissance' });
  screen.body.append(
    h('button', { type: 'button', class: 'btn btn-primary btn-wide', 'data-testid': 'croissance-ajouter', onclick: () => openMeasure(ctx) },
      icon('balance', 20), ' Nouvelle pesée / mesure'),
    content);

  async function render() {
    const now = Date.now();
    const events = (await store.listEvents(ctx.householdId)).filter((e) => !e.deleted_at);
    const birth = birthMs(ctx);
    const cards = growthSummary(events, babyOf(ctx), now).map((g) => {
      const points = g.series.map((p) => ({
        ms: p.ms, value: p.value, when: p.birth ? 'naissance' : dateLabel(p.ms, now), age: p.birth ? null : ageAt(birth, p.ms),
      }));
      return h('section', { class: 'card card-chart', 'data-testid': `croissance-carte-${g.kind}` },
        h('span', { class: 'card-label' }, GROWTH[g.kind].label),
        g.last
          ? h('p', { class: 'growth-big', 'data-testid': `croissance-${g.kind}-valeur` }, formatGrowth(g.kind, g.last.value))
          : null,
        g.last
          ? h('p', { class: 'card-detail', 'data-testid': `croissance-${g.kind}-detail` },
            [g.gain ? `${formatGain(g.kind, g.gain)} depuis la précédente` : null, sourceLine(ctx, g.last, now)].filter(Boolean).join(' · '))
          : null,
        lineChart({
          points, format: (v) => formatGrowth(g.kind, v), title: `${GROWTH[g.kind].label} au fil du temps`,
          testid: `courbe-${g.kind}`, empty: 'Aucune mesure pour l\'instant.',
        }));
    });

    const list = events.filter((e) => e.type === 'croissance' && toMs(e.started_at) <= now)
      .sort((a, b) => toMs(b.started_at) - toMs(a.started_at))
      .map((e) => {
        const by = authorName(ctx, e);
        return h('li', { class: 'sante-row', 'data-testid': 'croissance-mesure', 'data-id': e.id },
          h('button', { type: 'button', class: 'sante-btn', onclick: () => openEventEdit(ctx, e) },
            h('span', { class: 'sante-text' }, describeGrowth(e.data)),
            h('span', { class: 'sante-sub' }, [dateLabel(toMs(e.started_at), now), ageAt(birth, toMs(e.started_at)), by ? `par ${by}` : null].filter(Boolean).join(' · '))));
      });

    content.replaceChildren(
      ...cards,
      h('section', { class: 'card card-list', 'data-testid': 'croissance-liste' },
        h('h3', { class: 'card-title' }, 'Mesures'),
        h('ul', { class: 'sante-list' }, ...(list.length ? list : [h('li', { class: 'sante-empty' }, 'Aucune mesure pour l\'instant.')]))));
  }
  render();
  return screen;
}
