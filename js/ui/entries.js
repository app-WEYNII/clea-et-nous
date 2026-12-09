// Clea & Nous — saisies : couche, biberon, tire-lait, menu « + ».
// Règle : enregistrer d'abord, compléter ensuite. Un tap sur un choix ENREGISTRE ;
// les détails (couleur, consistance…) se précisent après, sans rien bloquer.

import { h } from './dom.js';
import { openSheet } from './sheet.js';
import { showToast } from './toast.js';
import * as sync from '../sync.js';
import * as store from '../store.js';
import { lastEvent } from '../calc.js';
import { getThemeMode, setThemeMode } from '../theme.js';
import { openHistorique } from './historique.js';
import { openReglages } from './reglages.js';

/** Enregistre une saisie maintenant, puis affiche le toast « Annuler · Modifier l'heure ». */
export async function record(ctx, fields, message) {
  const row = await sync.save({
    baby_id: ctx.babies[0].id,
    started_at: new Date().toISOString(),
    ...fields,
  });
  showToast({
    message,
    event: row,
    onUndo: () => sync.softDelete(row.id),
    onChangeTime: (ms) => sync.save({ id: row.id, started_at: new Date(ms).toISOString() }),
  });
  return row;
}

// ---------- composants ----------

/** Choix exclusif (lait, sein, affichage) : boutons à bascule. */
export function segmented(label, options, value, onChange, testid) {
  const buttons = options.map(([v, text]) => h('button', {
    type: 'button', class: 'seg-btn', 'aria-pressed': String(v === value), 'data-value': v,
    'data-testid': testid ? `${testid}-${v}` : null,
  }, text));
  buttons.forEach((b) => b.addEventListener('click', () => {
    buttons.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    onChange(b.dataset.value);
  }));
  return h('div', { class: 'field' },
    h('p', { class: 'field-label', id: `lbl-${label}` }, label),
    h('div', { class: 'seg', role: 'group', 'aria-labelledby': `lbl-${label}` }, ...buttons));
}

/** Grille de quantités : un tap = enregistrer. « Autre » ouvre un réglage fin. */
function amounts(presets, lastMl, onPick, testid) {
  const grid = h('div', { class: 'amounts' }, ...presets.map((ml) => h('button', {
    type: 'button', class: 'amount', 'data-testid': `${testid}-${ml}`,
    'data-last': ml === lastMl ? 'true' : null,
    onclick: () => onPick(ml),
  }, h('span', { class: 'amount-n' }, String(ml)), h('span', { class: 'amount-u' }, 'ml'))));

  let value = lastMl && !presets.includes(lastMl) ? lastMl : (lastMl || 100);
  const out = h('output', { class: 'stepper-value', 'data-testid': `${testid}-autre-valeur` }, `${value} ml`);
  const step = (d) => { value = Math.max(5, Math.min(400, value + d)); out.textContent = `${value} ml`; save.textContent = `Enregistrer ${value} ml`; };
  const save = h('button', { type: 'button', class: 'btn btn-primary', 'data-testid': `${testid}-autre-ok`, onclick: () => onPick(value) }, `Enregistrer ${value} ml`);
  const custom = h('div', { class: 'stepper', hidden: true },
    h('button', { type: 'button', class: 'btn', 'aria-label': 'Moins 10 ml', onclick: () => step(-10) }, '−10'),
    out,
    h('button', { type: 'button', class: 'btn', 'aria-label': 'Plus 10 ml', onclick: () => step(10) }, '+10'),
    save);
  const other = h('button', {
    type: 'button', class: 'amount amount-other', 'data-testid': `${testid}-autre`,
    onclick: () => { custom.hidden = false; other.hidden = true; },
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
      h('button', { type: 'button', class: 'btn', 'aria-label': `${label} : moins ${step} ${unit}`, 'data-testid': testid && `${testid}-moins`, onclick: () => set(-step) }, `−${step}`),
      out,
      h('button', { type: 'button', class: 'btn', 'aria-label': `${label} : plus ${step} ${unit}`, 'data-testid': testid && `${testid}-plus`, onclick: () => set(step) }, `+${step}`)));
}

// ---------- couche ----------

const COULEURS = [['jaune', 'Jaune'], ['vert', 'Vert'], ['marron', 'Marron'], ['noir', 'Noir'], ['autre', 'Autre']];
const CONSISTANCES = [['liquide', 'Liquide'], ['grumeleuse', 'Grumeleuse'], ['molle', 'Molle'], ['dure', 'Dure']];

export function openCouche(ctx) {
  const sheet = openSheet({ title: 'Couche', testid: 'sheet-couche' });
  const choice = (label, data, testid, message) => h('button', {
    type: 'button', class: 'choice', 'data-testid': testid,
    onclick: async () => {
      const row = await record(ctx, { type: 'couche', data }, message);
      if (data.caca) cacaDetails(sheet, row);
      else sheet.close();
    },
  }, label);

  sheet.body.append(h('div', { class: 'choices' },
    choice('Pipi', { pipi: true, caca: false }, 'couche-pipi', 'Pipi enregistré'),
    choice('Caca', { pipi: false, caca: true }, 'couche-caca', 'Caca enregistré'),
    choice('Les deux', { pipi: true, caca: true }, 'couche-deux', 'Pipi + caca enregistrés')));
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
  sheet.body.replaceChildren(
    h('p', { class: 'sheet-note' }, 'Tu peux préciser, si tu veux :'),
    chips('Couleur', COULEURS, 'couleur'),
    chips('Consistance', CONSISTANCES, 'consistance'),
    h('button', { type: 'button', class: 'btn btn-primary btn-wide', 'data-testid': 'details-ok', onclick: sheet.close }, 'Terminé'));
}

// ---------- biberon ----------

export async function openBiberon(ctx) {
  const last = lastEvent(await store.listEvents(ctx.householdId), 'biberon');
  let lait = last?.data?.lait || 'infantile';
  const sheet = openSheet({ title: 'Biberon', testid: 'sheet-biberon' });
  sheet.body.append(
    segmented('Lait', [['infantile', 'Infantile'], ['maternel', 'Maternel']], lait, (v) => { lait = v; }, 'lait'),
    amounts([30, 60, 90, 120, 150, 180], Number(last?.data?.ml) || null, (ml) => {
      sheet.close();
      record(ctx, { type: 'biberon', data: { ml, lait } }, `Biberon de ${ml} ml enregistré`);
    }, 'biberon'));
}

// ---------- tire-lait ----------

export async function openTirage(ctx) {
  const last = lastEvent(await store.listEvents(ctx.householdId), 'tirage');
  let sein = last?.data?.sein || '2';
  const sheet = openSheet({ title: 'Tire-lait', testid: 'sheet-tirage' });
  sheet.body.append(
    segmented('Sein', [['G', 'Gauche'], ['D', 'Droit'], ['2', 'Les deux']], sein, (v) => { sein = v; }, 'sein'),
    amounts([20, 40, 60, 80, 100, 120], Number(last?.data?.ml) || null, (ml) => {
      sheet.close();
      record(ctx, { type: 'tirage', data: { ml, sein } }, `Tire-lait de ${ml} ml enregistré`);
    }, 'tirage'));
}

// ---------- menu « + » ----------

export function openPlus(ctx, { onSignOut }) {
  const sheet = openSheet({ title: 'Plus', testid: 'sheet-plus' });
  const parent = ctx.role === 'parent';
  const entry = (testid, label, onclick) => h('button', { type: 'button', class: 'choice choice-row', 'data-testid': testid, onclick }, label);
  sheet.body.append(
    h('div', { class: 'menu' },
      // Mode garde : ni tire-lait, ni réglages, ni export.
      parent ? entry('plus-tirage', 'Tire-lait', () => openTirage(ctx)) : null,
      entry('plus-historique', 'Historique', () => openHistorique(ctx)),
      parent ? entry('plus-reglages', 'Réglages', () => openReglages(ctx)) : null),
    segmented('Affichage', [['auto', 'Auto'], ['jour', 'Jour'], ['nuit', 'Nuit']], getThemeMode(), setThemeMode, 'theme'),
    h('p', { class: 'sheet-note' }, 'Auto : mode nuit de ' + ctx.household.night_start.slice(0, 5)
      + ' à ' + ctx.household.night_end.slice(0, 5) + '. Réglage propre à ce téléphone.'),
    h('button', {
      type: 'button', class: 'btn btn-link', 'data-testid': 'signout',
      onclick: async () => {
        const pending = sync.getStatus().pending;
        const warn = pending ? `\n${pending} saisie(s) pas encore envoyée(s) seront perdues.` : '';
        if (confirm(`Se déconnecter de ce téléphone ?${warn}`)) { sheet.close(); onSignOut(); }
      },
    }, 'Se déconnecter'));
}
