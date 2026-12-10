// Clea & Nous — journée (historique) : un jour calendaire (heure de Paris), tous types confondus.
// Un tap sur une saisie l'ouvre pour la modifier ou la supprimer (avec confirmation).
// Un membre « garde » ne peut modifier ou supprimer que ses propres saisies.

import { h, canEdit, authorName } from './dom.js';
import { icon } from './icons.js';
import { openScreen } from './screen.js';
import { openSheet } from './sheet.js';
import { showToast } from './toast.js';
import { segmented, COULEURS, CONSISTANCES } from './entries.js';
import * as store from '../store.js';
import * as sync from '../sync.js';
import {
  parisDay, shiftDay, dayLabel, eventsOnDay, daySummary, describeEvent, formatClock, formatDuration,
  toMs, wallTimeOnDay, teteeSetStart, teteeSetEnd, describeCouche,
} from '../calc.js';

const iso = (ms) => new Date(ms).toISOString();
const THEME_OF = { tetee: 'repas', biberon: 'repas', tirage: 'repas', sommeil: 'sommeil', couche: 'couche' };
const dateFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
const fullDate = (day) => dateFmt.format(new Date(Date.UTC(day.y, day.mo - 1, day.d, 12)));
const dayIndex = (p) => Date.UTC(p.y, p.mo - 1, p.d);

export function openHistorique(ctx) {
  let day = parisDay(Date.now());
  const screen = openScreen({ id: 'historique', title: "Aujourd'hui", onClose: () => stop() });
  const stop = sync.onChange(render);

  const prev = h('button', {
    type: 'button', class: 'round-btn', 'aria-label': 'Jour précédent', 'data-testid': 'jour-precedent',
    onclick: () => { day = shiftDay(day, -1); render(); },
  }, icon('retour', 20, 2.2));
  const next = h('button', {
    type: 'button', class: 'round-btn', 'aria-label': 'Jour suivant', 'data-testid': 'jour-suivant',
    onclick: () => { day = shiftDay(day, 1); render(); },
  }, icon('suivant', 20, 2.2));
  const dateEl = h('p', { class: 'day-nav-date' });
  const pills = h('div', { class: 'pills', 'data-testid': 'jour-resume' });
  const list = h('ol', { class: 'timeline', 'data-testid': 'timeline' });

  screen.body.append(
    h('div', { class: 'day-nav' }, prev, dateEl, next),
    h('section', { class: 'card card-list' }, pills, list));

  async function render() {
    const now = Date.now();
    const events = await store.listEvents(ctx.householdId);
    screen.setTitle(dayLabel(day, now));
    dateEl.textContent = fullDate(day);
    next.disabled = dayIndex(day) >= dayIndex(parisDay(now)); // pas de jour futur

    const s = daySummary(events, day, now);
    const pill = (theme, n, label, wide) => h('span', { class: `pill pill-${theme}${wide ? ' pill-wide' : ''}` }, `${n} ${label}`);
    pills.replaceChildren(
      pill('repas', s.repas, 'repas'),
      pill('couche', s.pipis, s.pipis >= 2 ? 'pipis' : 'pipi'),
      pill('couche', s.cacas, s.cacas >= 2 ? 'cacas' : 'caca'),
      pill('sommeil', formatDuration(s.sommeilMs), 'dodo', true));

    const items = eventsOnDay(events, day);
    list.replaceChildren(...(items.length
      ? items.map((e) => item(ctx, e, now))
      : [h('li', { class: 'timeline-empty' }, 'Rien de noté ce jour-là.')]));
  }
  render();
}

function item(ctx, e, now) {
  const { title, detail } = describeEvent(e, now);
  const by = authorName(ctx, e);
  const editable = canEdit(ctx, e);
  const time = formatClock(toMs(e.started_at));
  return h('li', {
    class: 'tl-item', 'data-testid': 'tl-item', 'data-id': e.id, 'data-type': e.type, 'data-editable': String(editable),
  },
  h('button', {
    type: 'button', class: 'tl-btn', onclick: () => openEdit(ctx, e),
    'aria-label': `${title} à ${time}${editable ? ', modifier' : ', lecture seule'}`,
  },
  h('span', { class: `dot dot-${THEME_OF[e.type] || 'neutre'}`, 'aria-hidden': 'true' }),
  h('span', { class: 'tl-main' },
    h('span', { class: 'tl-title' }, detail ? `${title} · ${detail}` : title),
    by || !editable
      ? h('span', { class: 'tl-by' }, [by ? `par ${by}` : null, editable ? null : 'lecture seule'].filter(Boolean).join(' · '))
      : null),
  h('span', { class: 'tl-time' }, time),
  editable ? null : h('span', { class: 'tl-lock' }, icon('cadenas', 16))));
}

// ---------- modification d'une saisie ----------

function timeField(label, ms, testid) {
  const input = h('input', { type: 'time', class: 'input', value: formatClock(ms), 'aria-label': label, 'data-testid': testid });
  return { input, field: h('div', { class: 'field' }, h('p', { class: 'field-label' }, label), input) };
}

function toggleChips(label, options, values, testidPrefix) {
  const buttons = options.map(([key, text]) => {
    const b = h('button', {
      type: 'button', class: 'chip', 'aria-pressed': String(Boolean(values[key])), 'data-testid': `${testidPrefix}-${key}`,
    }, text);
    b.addEventListener('click', () => { values[key] = !values[key]; b.setAttribute('aria-pressed', String(values[key])); });
    return b;
  });
  return h('div', { class: 'field' }, h('p', { class: 'field-label' }, label), h('div', { class: 'chips' }, ...buttons));
}

function pickChips(label, options, values, key) {
  const buttons = options.map(([v, text]) => h('button', {
    type: 'button', class: 'chip', 'aria-pressed': String(values[key] === v), 'data-value': v, 'data-testid': `edit-${key}-${v}`,
  }, key === 'couleur' ? h('span', { class: `swatch swatch-${v}`, 'aria-hidden': 'true' }) : null, text));
  buttons.forEach((b) => b.addEventListener('click', () => {
    values[key] = values[key] === b.dataset.value ? undefined : b.dataset.value;
    buttons.forEach((x) => x.setAttribute('aria-pressed', String(values[key] === x.dataset.value)));
  }));
  return h('div', { class: 'field' }, h('p', { class: 'field-label' }, label), h('div', { class: 'chips' }, ...buttons));
}

function mlField(value) {
  const input = h('input', {
    type: 'number', inputmode: 'numeric', min: '0', max: '500', step: '5', class: 'input',
    value: String(value ?? ''), 'aria-label': 'Quantité en ml', 'data-testid': 'edit-ml',
  });
  return { input, field: h('div', { class: 'field' }, h('p', { class: 'field-label' }, 'Quantité (ml)'), input) };
}

async function openEdit(ctx, event) {
  const e = (await store.getEvent(event.id)) || event;
  const now = Date.now();
  const { title, detail } = describeEvent(e, now);
  const by = authorName(ctx, e);
  const sheet = openSheet({
    title: `${title} de ${formatClock(toMs(e.started_at))}`,
    subtitle: by ? `Saisie de ${by}` : null,
    testid: 'sheet-edit',
  });

  if (!canEdit(ctx, e)) {
    sheet.body.append(
      h('p', { class: 'sheet-note', 'data-testid': 'edit-readonly' },
        `${detail || title}. Saisie de ${by || 'un parent'} : seuls les parents peuvent la modifier.`));
    return;
  }

  const day = parisDay(toMs(e.started_at));
  const start = timeField(e.type === 'sommeil' ? 'Endormissement' : 'Heure', toMs(e.started_at), 'edit-debut');
  const end = e.ended_at
    ? timeField(e.type === 'sommeil' ? 'Réveil' : 'Fin', toMs(e.ended_at), 'edit-fin')
    : null;
  const d = { ...(e.data || {}) };
  const fields = [end ? h('div', { class: 'field-row' }, start.field, end.field) : start.field];
  let ml = null;

  switch (e.type) {
    case 'couche':
      fields.push(
        toggleChips('Contenu', [['pipi', 'Pipi'], ['caca', 'Caca']], d, 'edit'),
        pickChips('Couleur', COULEURS, d, 'couleur'),
        pickChips('Consistance', CONSISTANCES, d, 'consistance'));
      break;
    case 'biberon':
      ml = mlField(d.ml);
      fields.push(ml.field, segmented('Lait', [['infantile', 'Infantile'], ['maternel', 'Maternel']], d.lait, (v) => { d.lait = v; }, 'edit-lait'));
      break;
    case 'tirage':
      ml = mlField(d.ml);
      fields.push(ml.field, segmented('Sein', [['G', 'Gauche'], ['D', 'Droit'], ['2', 'Les deux']], d.sein, (v) => { d.sein = v; }, 'edit-sein'));
      break;
    case 'sommeil':
      fields.push(segmented('Type', [['sieste', 'Sieste'], ['nuit', 'Nuit']], d.kind, (v) => { d.kind = v; d.kind_manuel = true; }, 'edit-kind'));
      break;
    default: break;
  }

  const error = h('p', { class: 'form-error', role: 'alert' });
  const save = async () => {
    const startMs = wallTimeOnDay(day, start.input.value);
    if (startMs == null) { error.textContent = 'Heure invalide.'; return; }
    const endMs = end ? wallTimeOnDay(day, end.input.value, startMs) : null;
    if (end && endMs == null) { error.textContent = 'Heure de fin invalide.'; return; }
    if (startMs > Date.now() || (endMs && endMs > Date.now())) { error.textContent = "Cette heure n'est pas encore passée."; return; }

    let patch = { id: e.id, started_at: iso(startMs) };
    if (e.type === 'tetee') {
      let t = { ...e, ...teteeSetStart(e, startMs) };
      if (endMs) t = { ...t, ...teteeSetEnd(t, endMs) };
      patch = { id: e.id, started_at: t.started_at, ended_at: t.ended_at, data: t.data };
    } else {
      if (end) patch.ended_at = iso(endMs);
      if (ml) {
        const v = Number(ml.input.value);
        if (!(v > 0)) { error.textContent = 'Quantité invalide.'; return; }
        d.ml = v;
      }
      if (e.type === 'couche' && !d.caca) { delete d.couleur; delete d.consistance; }
      patch.data = Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined));
    }
    sheet.close();
    await sync.save(patch);
  };

  const remove = async () => {
    const label = e.type === 'couche' ? `la couche (${describeCouche(e.data)})` : `cette saisie (${title.toLowerCase()})`;
    if (!confirm(`Supprimer ${label} de ${formatClock(toMs(e.started_at))} ?`)) return;
    sheet.close();
    const row = await sync.softDelete(e.id);
    showToast({ message: 'Saisie supprimée', event: row, onUndo: () => sync.save({ id: e.id, deleted_at: null }) });
  };

  const theme = THEME_OF[e.type] || 'repas';
  sheet.body.append(
    ...fields,
    error,
    h('div', { class: 'btn-pair' },
      h('button', { type: 'button', class: 'btn btn-danger', 'data-testid': 'edit-delete', onclick: remove }, 'Supprimer'),
      h('button', { type: 'button', class: `btn btn-${theme}`, 'data-testid': 'edit-save', onclick: save }, 'Enregistrer')));
}
