// Clea & Nous — saisies : couche, biberon, tire-lait, note, menu « + ».
// Règle : enregistrer d'abord, compléter ensuite. Un tap sur un choix ENREGISTRE ;
// les détails (couleur, consistance…) se précisent après, sans rien bloquer.
// « C'était : Maintenant / −10 min / −30 min / Autre… » se règle AVANT le tap, s'il le faut.

import { h } from './dom.js';
import { icon } from './icons.js';
import { openSheet } from './sheet.js';
import { showToast } from './toast.js';
import * as wakePrompt from './wake-prompt.js';
import * as sync from '../sync.js';
import * as store from '../store.js';
import { lastEvent, summary24h, atClockTime, formatClock, orderedMembers, withDoer, DOER_LABEL, MINUTE } from '../calc.js';
import { openHistorique } from './historique.js';
import { healthActions, openSante } from './sante.js';
import { openMeasure } from './croissance.js';
import { openSouvenir, openJournal } from './journal.js';

/**
 * Enregistre une saisie (maintenant ou à l'heure choisie), puis le toast « Annuler ·
 * Modifier l'heure » ; pendant un sommeil, il demande aussi « elle est réveillée ? »
 * (tétée, biberon, couche, bain : voir wake-prompt.js).
 */
export async function record(ctx, fields, message, atMs = Date.now(), { changeTime = true } = {}) {
  const row = await sync.save({
    baby_id: ctx.babies[0].id,
    started_at: new Date(atMs).toISOString(),
    ...fields,
  });
  showToast({
    message,
    event: row,
    question: await wakePrompt.questionFor(ctx, row),
    onUndo: () => { wakePrompt.forget(row.id); return sync.softDelete(row.id); },
    onChangeTime: changeTime ? (ms) => sync.save({ id: row.id, started_at: new Date(ms).toISOString() }) : null,
  });
  return row;
}

// ---------- composants ----------

/** Choix exclusif (lait, sein, affichage…) : pastilles à bascule. */
export function segmented(label, options, value, onChange, testid) {
  const buttons = options.map(([v, text]) => h('button', {
    type: 'button', class: 'seg-btn', 'aria-pressed': String(v === value), 'data-value': v,
    'data-testid': testid ? `${testid}-${v}` : null,
  }, text));
  buttons.forEach((b) => b.addEventListener('click', () => {
    buttons.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    onChange(b.dataset.value);
  }));
  const id = `lbl-${testid || label}`;
  return h('div', { class: 'field' },
    h('p', { class: 'field-label', id }, label),
    h('div', { class: 'seg', role: 'group', 'aria-labelledby': id }, ...buttons));
}

/**
 * Ligne « C'était : Maintenant / −10 min / −30 min / Autre… ».
 * @returns {{ el: HTMLElement, atMs: () => number }}
 */
export function whenPicker() {
  const opts = [[0, 'Maintenant'], [10, '−10 min'], [30, '−30 min'], ['autre', 'Autre…']];
  let choice = 0;
  const input = h('input', {
    type: 'time', class: 'input when-input', hidden: true, value: formatClock(Date.now()),
    'aria-label': 'Heure précise', 'data-testid': 'when-input',
  });
  const buttons = opts.map(([v, label]) => h('button', {
    type: 'button', class: 'when-opt', 'aria-pressed': String(v === 0), 'data-testid': `when-${v}`,
  }, label));
  buttons.forEach((b, i) => b.addEventListener('click', () => {
    choice = opts[i][0];
    buttons.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    input.hidden = choice !== 'autre';
  }));
  return {
    el: h('div', { class: 'field when' },
      h('p', { class: 'field-label', id: 'lbl-when' }, "C'était"),
      h('div', { class: 'when-opts', role: 'group', 'aria-labelledby': 'lbl-when' }, ...buttons),
      input),
    atMs() {
      const now = Date.now();
      if (choice === 'autre') return atClockTime(now, input.value) ?? now;
      return now - choice * MINUTE;
    },
  };
}

/**
 * « Changée par », « Donné par », « Couchée par » : les membres du foyer, toujours dans le même
 * ordre. null s'il n'y a personne d'autre à choisir. onChange(userId) seulement si on y touche.
 */
export function doerField(ctx, type, value, onChange) {
  const members = orderedMembers(ctx.members);
  if (members.length < 2) return null;
  const buttons = members.map((m) => h('button', {
    type: 'button', class: 'chip', 'aria-pressed': String(m.user_id === value), 'data-testid': 'fait-par', 'data-user': m.user_id,
  }, m.display_name));
  buttons.forEach((b) => b.addEventListener('click', () => {
    buttons.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    onChange(b.dataset.user);
  }));
  return h('div', { class: 'field', 'data-testid': 'champ-fait-par' },
    h('p', { class: 'field-label', id: 'lbl-fait-par' }, DOER_LABEL[type]),
    h('div', { class: 'chips chips-who', role: 'group', 'aria-labelledby': 'lbl-fait-par' }, ...buttons));
}

/** Grille de quantités : un tap = enregistrer. « Autre » ouvre un réglage fin. */
function amounts(presets, lastMl, onPick, testid) {
  const grid = h('div', { class: 'amounts' }, ...presets.map((ml) => h('button', {
    type: 'button', class: 'amount', 'data-testid': `${testid}-${ml}`,
    'data-last': ml === lastMl ? 'true' : null,
    onclick: () => onPick(ml),
  }, h('span', { class: 'amount-n' }, String(ml)), h('span', { class: 'amount-u' }, 'ml'))));

  let value = lastMl || 100;
  const out = h('output', { class: 'stepper-value', 'data-testid': `${testid}-autre-valeur` }, `${value} ml`);
  const save = h('button', {
    type: 'button', class: 'btn btn-primary btn-wide', 'data-testid': `${testid}-autre-ok`, onclick: () => onPick(value),
  }, `Enregistrer ${value} ml`);
  const step = (d) => {
    value = Math.max(5, Math.min(400, value + d));
    out.textContent = `${value} ml`;
    save.textContent = `Enregistrer ${value} ml`;
  };
  const custom = h('div', { class: 'stepper stepper-amount', hidden: true },
    h('button', { type: 'button', class: 'step-btn', 'aria-label': 'Moins 10 ml', onclick: () => step(-10) }, '−10'),
    out,
    h('button', { type: 'button', class: 'step-btn', 'aria-label': 'Plus 10 ml', onclick: () => step(10) }, '+10'),
    save);
  const other = h('button', {
    type: 'button', class: 'amount amount-other', 'data-testid': `${testid}-autre`,
    onclick: () => { custom.hidden = false; grid.hidden = true; },
  }, 'Autre');
  grid.append(other);
  return h('div', { class: 'field' }, grid, custom);
}

/** Réglage d'un nombre (minutes…) avec − et +. */
export function stepper(label, value, { step = 5, min = 0, max = 120, unit = 'min', onChange, testid }) {
  const text = () => `${value} ${unit}`;
  const out = h('output', { class: 'stepper-value', 'data-testid': testid }, text());
  const set = (d) => { value = Math.max(min, Math.min(max, value + d)); out.textContent = text(); onChange(value); };
  return h('div', { class: 'field' },
    h('p', { class: 'field-label' }, label),
    h('div', { class: 'stepper' },
      h('button', { type: 'button', class: 'step-btn', 'aria-label': `${label} : moins ${step} ${unit}`, 'data-testid': testid && `${testid}-moins`, onclick: () => set(-step) }, `−${step}`),
      out,
      h('button', { type: 'button', class: 'step-btn', 'aria-label': `${label} : plus ${step} ${unit}`, 'data-testid': testid && `${testid}-plus`, onclick: () => set(step) }, `+${step}`)));
}

// ---------- couche ----------

export const COULEURS = [['jaune', 'Jaune'], ['vert', 'Vert'], ['marron', 'Marron'], ['noir', 'Noir'], ['autre', 'Autre']];
export const CONSISTANCES = [['liquide', 'Liquide'], ['grumeleuse', 'Grumeleuse'], ['molle', 'Molle'], ['dure', 'Dure'], ['glaireuse', 'Glaireuse']];

export function openCouche(ctx) {
  const sheet = openSheet({
    title: 'Couche', subtitle: 'Un tap enregistre. Les détails viennent après.', testid: 'sheet-couche',
  });
  const when = whenPicker();
  let doer = ctx.userId; // moi, à chaque ouverture
  const choice = (kind, label, iconName, data, message) => h('button', {
    type: 'button', class: `big-choice big-choice-${kind}`, 'data-testid': `couche-${kind}`,
    onclick: async () => {
      const row = await record(ctx, { type: 'couche', data: withDoer(data, doer, ctx.userId) }, message, when.atMs());
      if (data.caca) cacaDetails(sheet, row);
      else sheet.close();
    },
  },
  icon(iconName, 26),
  h('span', { class: 'big-choice-label' }, label),
  kind !== 'deux' ? h('span', { class: 'big-choice-count', 'data-count': kind }) : null);

  // En haut de la feuille : les grands boutons et « C'était » ne changent pas de place sous le pouce.
  sheet.body.append(...[
    doerField(ctx, 'couche', doer, (id) => { doer = id; }),
    h('div', { class: 'big-choices' },
      choice('pipi', 'Pipi', 'goutte', { pipi: true, caca: false }, 'Pipi enregistré'),
      choice('caca', 'Caca', 'caca', { pipi: false, caca: true }, 'Caca enregistré'),
      choice('deux', 'Les deux', 'couche', { pipi: true, caca: true }, 'Pipi + caca enregistrés')),
    when.el,
  ].filter(Boolean));

  // Compteurs sur 24 h glissantes, posés dès que la base locale répond.
  store.listEvents(ctx.householdId).then((events) => {
    const s = summary24h(events, Date.now());
    for (const [kind, n] of [['pipi', s.pipis], ['caca', s.cacas]]) {
      const el = sheet.body.querySelector(`[data-count=${kind}]`);
      if (el) el.textContent = `${n} en 24 h`;
    }
  });
}

/** Après l'enregistrement : couleur et consistance, facultatives. Chaque tap met à jour la saisie. */
function cacaDetails(sheet, row) {
  const data = { ...row.data };
  const update = (key) => (v) => {
    if (data[key] === v) delete data[key]; else data[key] = v;
    sync.save({ id: row.id, data: { ...data } });
  };
  const chips = (label, options, key) => {
    const buttons = options.map(([v, text]) => h('button', {
      type: 'button', class: 'chip', 'aria-pressed': 'false', 'data-value': v, 'data-testid': `${key}-${v}`,
    }, key === 'couleur' ? h('span', { class: `swatch swatch-${v}`, 'aria-hidden': 'true' }) : null, text));
    const pick = update(key);
    buttons.forEach((b) => b.addEventListener('click', () => {
      pick(b.dataset.value);
      buttons.forEach((x) => x.setAttribute('aria-pressed', String(data[key] === x.dataset.value)));
    }));
    return h('div', { class: 'field' },
      h('p', { class: 'field-label' }, label),
      h('div', { class: 'chips' }, ...buttons));
  };

  sheet.setTitle('Couche enregistrée');
  sheet.setSubtitle('Tu peux préciser, si tu veux.');
  sheet.body.replaceChildren(
    chips('Couleur', COULEURS, 'couleur'),
    chips('Consistance', CONSISTANCES, 'consistance'),
    h('button', { type: 'button', class: 'btn btn-couche btn-wide', 'data-testid': 'details-ok', onclick: sheet.close }, 'Terminé'));
}

// ---------- biberon ----------

export async function openBiberon(ctx) {
  const sheet = openSheet({ title: 'Biberon', subtitle: 'Un tap sur la quantité enregistre.', testid: 'sheet-biberon' });
  const last = lastEvent(await store.listEvents(ctx.householdId), 'biberon');
  let lait = last?.data?.lait || 'infantile';
  let doer = ctx.userId; // moi, à chaque ouverture
  const when = whenPicker();
  sheet.body.append(...[
    doerField(ctx, 'biberon', doer, (id) => { doer = id; }),
    segmented('Lait', [['infantile', 'Infantile'], ['maternel', 'Maternel']], lait, (v) => { lait = v; }, 'lait'),
    amounts([30, 60, 90, 120, 150, 180], Number(last?.data?.ml) || null, (ml) => {
      sheet.close();
      record(ctx, { type: 'biberon', data: withDoer({ ml, lait }, doer, ctx.userId) }, `Biberon de ${ml} ml enregistré`, when.atMs());
    }, 'biberon'),
    when.el,
  ].filter(Boolean));
}

// ---------- tire-lait ----------

export async function openTirage(ctx) {
  const sheet = openSheet({ title: 'Tire-lait', subtitle: 'Un tap sur la quantité enregistre.', testid: 'sheet-tirage' });
  const last = lastEvent(await store.listEvents(ctx.householdId), 'tirage');
  let sein = last?.data?.sein || '2';
  const when = whenPicker();
  sheet.body.append(
    segmented('Sein', [['G', 'Gauche'], ['D', 'Droit'], ['2', 'Les deux']], sein, (v) => { sein = v; }, 'sein'),
    amounts([20, 40, 60, 80, 100, 120], Number(last?.data?.ml) || null, (ml) => {
      sheet.close();
      record(ctx, { type: 'tirage', data: { ml, sein } }, `Tire-lait de ${ml} ml enregistré`, when.atMs());
    }, 'tirage'),
    when.el);
}

// ---------- menu « + » ----------

/**
 * Saisies moins courantes. Mode garde : ni tire-lait, ni tétée.
 * @param {object} ctx
 * @param {{ openManualTetee?: () => void }} [more]
 */
export function openPlus(ctx, { openManualTetee } = {}) {
  const sheet = openSheet({ title: 'Autre saisie', testid: 'sheet-plus' });
  // Santé : température, médicament, RDV, et les soins en un tap (tous les rôles). Les tuiles
  // s'affichent tout de suite ; « il y a 2 j » sous les soins dès que la base locale répond.
  const health = healthActions(ctx, () => sheet.close());
  store.listEvents(ctx.householdId).then((events) => {
    health.replaceWith(healthActions(ctx, () => sheet.close(), events.filter((e) => !e.deleted_at)));
  });
  const parent = ctx.role === 'parent';
  const entry = (testid, theme, iconName, label, sub, onclick) => h('button', {
    type: 'button', class: `menu-row menu-row-${theme}`, 'data-testid': testid, onclick,
  },
  icon(iconName, 24),
  h('span', { class: 'menu-row-text' }, h('span', { class: 'menu-row-label' }, label), sub ? h('span', { class: 'menu-row-sub' }, sub) : null),
  icon('suivant', 18));

  sheet.body.append(
    health,
    h('div', { class: 'menu' },
    parent ? entry('plus-tirage', 'repas', 'tirelait', 'Tire-lait', 'Quantité et sein', () => openTirage(ctx)) : null,
    parent && openManualTetee
      ? entry('plus-tetee-passee', 'repas', 'horloge', 'Tétée passée', 'Oublié le chrono ?', openManualTetee)
      : null,
    entry('plus-croissance', 'neutre', 'balance', 'Pesée / mesure', 'Poids, taille, périmètre crânien', () => openMeasure(ctx)),
    entry('plus-note', 'neutre', 'note', 'Note', 'Un mot pour la famille', () => openNote(ctx)),
    entry('plus-souvenir', 'neutre', 'etoile', 'Souvenir', 'Une première fois, un moment à garder', () => openSouvenir(ctx)),
    entry('plus-journal', 'neutre', 'livre', 'Journal', `Tous les souvenirs de ${ctx.babies[0]?.first_name || 'bébé'}`, () => { sheet.close(); openJournal(ctx); }),
    entry('plus-sante', 'neutre', 'coeur', 'Santé', 'Médicaments, températures, RDV, soins, croissance', () => { sheet.close(); openSante(ctx); }),
    entry('plus-historique', 'neutre', 'horloge', 'Journée', 'Tout ce qui a été noté', () => openHistorique(ctx))));
}

/** Note libre : un texte et une heure, visible dans la journée. Tous les rôles. */
export function openNote(ctx) {
  const sheet = openSheet({ title: 'Note', subtitle: 'Visible par toute la famille', testid: 'sheet-note' });
  const text = h('textarea', {
    class: 'input textarea', rows: '4', maxlength: '1000', placeholder: "Ce qui s'est passé…",
    'aria-label': 'Texte de la note', 'data-testid': 'note-texte',
  });
  const when = whenPicker();
  const save = h('button', {
    type: 'button', class: 'btn btn-primary btn-wide', disabled: true, 'data-testid': 'note-save',
  }, 'Enregistrer la note');
  text.addEventListener('input', () => { save.disabled = !text.value.trim(); });
  save.addEventListener('click', async () => {
    const texte = text.value.trim();
    if (!texte) return;
    const atMs = when.atMs();
    sheet.close();
    await record(ctx, { type: 'note', data: { texte, premiere_fois: false } }, 'Note enregistrée', atMs);
  });
  sheet.body.append(h('div', { class: 'field' }, text), when.el, save);
  setTimeout(() => text.focus(), 50);
}
