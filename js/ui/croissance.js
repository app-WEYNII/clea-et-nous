// Clea & Nous — croissance (V2, bloc B) : pesées et mesures, courbes SVG faites main.
// Poids en kilos à la virgule (stocké en grammes), taille et périmètre crânien en cm.
// Les mesures de Cléa sur les repères de l'OMS (js/oms-filles.js, chargé à l'ouverture seulement) :
// une place (« entre −1 et M »), jamais une alerte ni un conseil.
// Droits (appliqués par le serveur, inchangés) : chacun saisit ; la garde ne modifie que
// ses propres mesures (sur celles des autres : le commentaire seulement).

import { h, authorName } from './dom.js';
import { openSheet } from './sheet.js';
import { openScreen } from './screen.js';
import { record, segmented } from './entries.js';
import { babyName } from './sommeil.js';
import { openEventEdit } from './historique.js';
import { growthCurve } from './charts.js';
import * as sync from '../sync.js';
import * as store from '../store.js';
import {
  toMs, parisParts, parisWallToMs, sameParisDay, parseKg, parseCm, weightError, lengthError, headError,
  kgInput, GROWTH, growthSeries, growthSummary, growthGain, formatGain, formatGrowth, describeGrowth, ageAt,
  ageParts, growthChart, growthPeriodFor, GROWTH_PERIODS, omsPlace,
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
  }, h('button', { type: 'button', class: 'sante-btn', onclick: () => openCroissance(ctx, { kind: g.kind }) },
    h('span', { class: 'sante-text' }, `${GROWTH[g.kind].label} ${formatGrowth(g.kind, g.last.value)}`),
    h('span', { class: 'sante-sub' }, [g.gain ? formatGain(g.kind, g.gain) : null, sourceLine(ctx, g.last, now)].filter(Boolean).join(' · ')))));
}

/** Écran Croissance, ouvert sur une mesure (le poids par défaut). */
export function openCroissance(ctx, { kind } = {}) {
  const screen = openScreen({ id: 'croissance', title: 'Croissance', onClose: () => stop() });
  const view = growthView(ctx, { kind });
  const stop = sync.onChange(view.draw);
  screen.body.append(view.el);
  view.draw();
  return screen;
}

/**
 * Les courbes de croissance : écran Croissance et onglet de Stats. Une mesure à la fois, sur les repères
 * de l'OMS ; un tap sur un point donne sa valeur, sa date, l'âge et sa place. Ni alerte, ni couleur de
 * jugement, ni conseil.
 * @returns {{ el: HTMLElement, draw: () => Promise<void> }}
 */
export function growthView(ctx, { kind = 'poids' } = {}) {
  let period = null;  // null : choisie selon son âge
  let chosen = null;  // instant de la mesure touchée ; null : la dernière
  let all = false;    // toutes les mesures, ou les 3 dernières
  let turn = 0;
  const tabs = segmented('Mesure', Object.entries(GROWTH).map(([k, g]) => [k, g.label]), kind, (k) => { kind = k; chosen = null; all = false; draw(); }, 'croissance-onglet');
  tabs.classList.add('screen-tabs');
  tabs.firstChild.classList.add('sr-only');
  const content = h('div', { class: 'croissance-corps' });

  async function draw() {
    const mine = ++turn;
    const [oms, rows] = await Promise.all([import('../oms-filles.js'), store.listEvents(ctx.householdId)]);
    if (mine !== turn) return; // un tap plus récent a déjà redessiné
    const now = Date.now();
    const events = rows.filter((e) => !e.deleted_at);
    const birth = birthMs(ctx);
    content.replaceChildren(
      birth == null || birth > now
        ? h('p', { class: 'card card-detail', 'data-testid': 'croissance-sans-naissance' }, `La courbe a besoin de la date de naissance de ${babyName(ctx)} (Réglages).`)
        : curveCard(oms.OMS_FILLES, events, birth, now),
      h('p', { class: 'growth-note', 'data-testid': 'croissance-note' }, "Repères de l'OMS, différents de ceux du carnet. Seul un médecin peut dire si la courbe est bonne."),
      measureList(events, birth, now),
      h('button', { type: 'button', class: 'btn btn-ink btn-wide', 'data-testid': 'croissance-ajouter', onclick: () => openMeasure(ctx) }, 'Nouvelle mesure'));
  }

  function curveCard(table, events, birth, now) {
    const name = GROWTH[kind].label;
    const series = growthSeries(events, babyOf(ctx), kind, now);
    const shownPeriod = period || growthPeriodFor(ageParts(birth, now)?.days);
    const chart = growthChart(series, birth, table, kind, shownPeriod);
    const { points } = chart;
    const at = points.findIndex((p) => p.ms === chosen);
    const selected = at < 0 ? points.length - 1 : at;
    const p = points[selected] || series[series.length - 1] || null;
    const gain = p ? growthGain(series.slice(0, series.findIndex((q) => q.ms === p.ms && q.event === p.event) + 1)) : null;
    const by = p?.event ? authorName(ctx, p.event) : '';
    const line = (parts) => parts.filter(Boolean).join(' · ');
    return h('section', { class: 'card card-chart', 'data-testid': `croissance-carte-${kind}` },
      h('div', { class: 'growth-read' },
        h('p', { class: 'growth-big', 'data-testid': `croissance-${kind}-valeur` }, p ? formatGrowth(kind, p.value) : '—'),
        h('p', { class: 'card-detail', 'data-testid': `croissance-${kind}-place` }, p ? line([p.place, gain && formatGain(kind, gain)]) : "Aucune mesure pour l'instant."),
        h('p', { class: 'card-detail', 'data-testid': `croissance-${kind}-detail` },
          p ? line([dateLabel(p.ms, now), ageAt(birth, p.ms), p.birth ? `fiche de ${babyName(ctx)}` : by && `par ${by}`]) : '')),
      periodChoice(shownPeriod),
      growthCurve({
        chart, selected, title: `${name} selon l'âge, avec les repères de l'OMS pour les filles`, testid: `courbe-${kind}`,
        axis: (v) => String(kind === 'poids' ? v / 1000 : v).replace('.', ','),
        rows: series.map((q) => [dateLabel(q.ms, now), ageAt(birth, q.ms), formatGrowth(kind, q.value), omsPlace(table, kind, ageParts(birth, q.ms)?.days, q.value) || '']),
        onSelect: (i) => { chosen = points[i].ms; draw(); },
      }),
      h('div', { class: 'chart-legend growth-legend' },
        h('span', { class: 'chart-legend-item' }, h('span', { class: 'growth-key', 'aria-hidden': 'true' }), `Mesures (${GROWTH[kind].unit})`),
        h('span', { class: 'chart-legend-item' }, h('span', { class: 'growth-key growth-key-oms', 'aria-hidden': 'true' }), 'M : médiane des filles')));
  }

  function periodChoice(value) {
    const el = segmented('Période', GROWTH_PERIODS.map((q) => [q.id, q.label]), value, (id) => { period = id; draw(); }, 'croissance-periode');
    el.firstChild.classList.add('sr-only');
    return el;
  }

  /** Les mesures de l'onglet, de la plus récente à la plus ancienne ; un tap ouvre la modification. */
  function measureList(events, birth, now) {
    const list = events.filter((e) => e.type === 'croissance' && e.data?.[GROWTH[kind].key] != null && toMs(e.started_at) <= now)
      .sort((a, b) => toMs(b.started_at) - toMs(a.started_at))
      .map((e) => {
        const by = authorName(ctx, e);
        return h('li', { class: 'sante-row', 'data-testid': 'croissance-mesure', 'data-id': e.id },
          h('button', { type: 'button', class: 'sante-btn', onclick: () => openEventEdit(ctx, e) },
            h('span', { class: 'sante-text' }, formatGrowth(kind, e.data[GROWTH[kind].key])),
            h('span', { class: 'sante-sub' }, [dateLabel(toMs(e.started_at), now), ageAt(birth, toMs(e.started_at)), by ? `par ${by}` : null].filter(Boolean).join(' · '))));
      });
    return h('section', { class: 'card card-list', 'data-testid': 'croissance-liste' },
      h('h3', { class: 'card-title' }, 'Mesures'),
      h('ul', { class: 'sante-list' }, ...(list.length ? list.slice(0, all ? list.length : 3) : [h('li', { class: 'sante-empty' }, "Aucune mesure pour l'instant.")])),
      list.length > 3 && !all
        ? h('button', { type: 'button', class: 'btn btn-neutral btn-wide', 'data-testid': 'croissance-toutes', onclick: () => { all = true; draw(); } }, `Voir les ${list.length} mesures`)
        : null);
  }

  return { el: h('div', { class: 'croissance' }, tabs, content), draw };
}
