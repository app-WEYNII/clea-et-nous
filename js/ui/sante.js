// Clea & Nous — santé (V2, bloc A) : température, médicaments et rappels, rendez-vous, soins.
// Gris neutre partout ; la couleur d'alerte est réservée à la fièvre (≥ 38 °C) et à deux
// prises du même médicament le même jour. Aucune mention médicale.
// Droits (inchangés, appliqués par le serveur) : chacun saisit ; un membre « garde » ne
// modifie que ses propres saisies ; les rappels se gèrent dans Réglages (parents).

import { h, authorName } from './dom.js';
import { icon } from './icons.js';
import { openSheet } from './sheet.js';
import { openScreen } from './screen.js';
import { showToast } from './toast.js';
import { record, whenPicker, segmented } from './entries.js';
import { openEventEdit } from './historique.js';
import { growthRows, openCroissance, openMeasure } from './croissance.js';
import { openCalendrier } from './calendrier.js';
import * as sync from '../sync.js';
import * as store from '../store.js';
import {
  DAY, toMs, formatClock, formatWhen, relativeLabel, parisParts, parisWallToMs,
  parseCelsius, temperatureError, formatCelsius, isFever, takesOnDay, activeReminders, reminderStatus,
  medicationSummary, recentMedications, upcomingRdvs, formatRdvWhen, lastSoin, daysAgoLabel,
  SOIN_LABEL, RDV_LABEL, skipOfDay,
} from '../calc.js';

const remindersOf = (ctx) => ctx.reminders || [];
const babyIdOf = (ctx) => ctx.babies[0]?.id;
const by = (ctx, e) => { const n = authorName(ctx, e); return n ? ` par ${n}` : ''; };
const pad = (n) => String(n).padStart(2, '0');

/** « dernière prise à 09:02 par Maman (il y a 3 h) », « pas encore donnée ». */
export function takeLine(ctx, g, now) {
  if (!g.last) {
    if (!g.reminder) return 'pas de prise récente';
    const st = reminderStatus(g.reminder, [], now);
    return st.state === 'a-venir' ? `rappel à ${formatClock(st.dueMs)}` : "pas encore donnée aujourd'hui";
  }
  const t = toMs(g.last.started_at);
  return `dernière prise ${formatWhen(t, now)}${by(ctx, g.last)} (${relativeLabel(now - t)})`;
}

// ---------- médicament : prise, anti double dose ----------

/** Les events locaux, après un coup d'œil au serveur (une prise faite ailleurs), 1,5 s au plus. */
async function freshEvents(ctx) {
  if (navigator.onLine) await Promise.race([sync.pullDelta(), new Promise((r) => { setTimeout(r, 1500); })]);
  return store.listEvents(ctx.householdId);
}

/** « Déjà donné aujourd'hui à 9:02 par Maman. Enregistrer quand même ? » → true / false. */
function confirmSecondDose(ctx, nom, takes) {
  return new Promise((resolve) => {
    let answered = false;
    const done = (v) => { if (!answered) { answered = true; resolve(v); } };
    const sheet = openSheet({ title: "Déjà donné aujourd'hui", testid: 'sheet-dose', onClose: () => done(false) });
    const list = takes.map((e) => `à ${formatClock(toMs(e.started_at))}${by(ctx, e)}`).join(', ');
    sheet.body.append(
      h('p', { class: 'sheet-note', 'data-testid': 'dose-warning' },
        `${nom} : déjà donné aujourd'hui ${list}. Enregistrer quand même ?`),
      h('div', { class: 'btn-pair' },
        h('button', {
          type: 'button', class: 'btn btn-neutral', 'data-testid': 'dose-cancel',
          onclick: () => { done(false); sheet.close(); },
        }, 'Annuler'),
        h('button', {
          type: 'button', class: 'btn btn-danger', 'data-testid': 'dose-confirm',
          onclick: () => { done(true); sheet.close(); },
        }, 'Enregistrer quand même')));
  });
}

/**
 * Enregistre une prise (depuis le bandeau, un rappel ou un médicament récent, ou à la main).
 * Une 2e prise du même médicament le même jour demande confirmation.
 * @returns {Promise<object|null>} la saisie, ou null si on a renoncé
 */
export async function giveMedication(ctx, { nom, dose, reminderId = null }, atMs = Date.now()) {
  const name = String(nom || '').trim();
  const events = await freshEvents(ctx);
  const takes = takesOnDay(events, { reminderId, nom: name }, atMs, Date.now());
  if (takes.length && !(await confirmSecondDose(ctx, name, takes))) return null;
  const data = { nom: name };
  if (String(dose || '').trim()) data.dose = String(dose).trim();
  if (reminderId) data.reminder_id = reminderId;
  return record(ctx, { type: 'medicament', data }, `${name} : prise enregistrée`, atMs);
}

/** « Pas aujourd'hui » sur un rappel : visible par tous, masque le bandeau pour la journée. */
export async function skipReminder(ctx, reminder) {
  const row = await sync.save({
    baby_id: reminder.baby_id || babyIdOf(ctx),
    type: 'rappel_saute',
    started_at: new Date().toISOString(),
    data: { reminder_id: reminder.id },
  });
  showToast({ message: `${reminder.label} : pas aujourd'hui`, event: row, onUndo: () => sync.softDelete(row.id) });
  return row;
}

// ---------- saisies ----------

export function openTemperature(ctx) {
  const sheet = openSheet({ title: 'Température', subtitle: 'En degrés, par exemple 37,5', testid: 'sheet-temperature' });
  const input = h('input', {
    type: 'text', inputmode: 'decimal', autocomplete: 'off', class: 'input input-big', placeholder: '37,5',
    'aria-label': 'Température en degrés', 'data-testid': 'temp-valeur',
  });
  const error = h('p', { class: 'form-error', role: 'alert', 'data-testid': 'temp-erreur' });
  const when = whenPicker();
  const save = async () => {
    const c = parseCelsius(input.value);
    const err = temperatureError(c);
    if (err) { error.textContent = err; return; }
    const atMs = when.atMs();
    sheet.close();
    await record(ctx, { type: 'temperature', data: { celsius: c } }, `Température ${formatCelsius(c)} enregistrée`, atMs);
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
  input.addEventListener('input', () => { error.textContent = ''; });
  sheet.body.append(
    h('div', { class: 'field' }, input, error),
    when.el,
    h('button', { type: 'button', class: 'btn btn-primary btn-wide', 'data-testid': 'temp-save', onclick: save }, 'Enregistrer'));
  setTimeout(() => input.focus(), 50);
}

export async function openMedication(ctx) {
  const sheet = openSheet({ title: 'Médicament', subtitle: 'Un tap enregistre la prise.', testid: 'sheet-medicament' });
  const now = Date.now();
  const events = await store.listEvents(ctx.householdId);
  const when = whenPicker();
  const give = (med) => async () => { const atMs = when.atMs(); sheet.close(); await giveMedication(ctx, med, atMs); };

  const choice = (testid, label, sub, onclick, attrs = {}) => h('button', {
    type: 'button', class: 'menu-row menu-row-neutre', 'data-testid': testid, onclick, ...attrs,
  }, icon('pilule', 22), h('span', { class: 'menu-row-text' },
    h('span', { class: 'menu-row-label' }, label), sub ? h('span', { class: 'menu-row-sub' }, sub) : null));

  const quick = [
    ...activeReminders(remindersOf(ctx), babyIdOf(ctx)).map((r) => {
      const st = reminderStatus(r, events, now);
      const status = st.takes.length
        ? `donnée à ${formatClock(toMs(st.takes[st.takes.length - 1].started_at))}${by(ctx, st.takes[st.takes.length - 1])}`
        : st.state === 'saute' ? "pas aujourd'hui" : `rappel à ${formatClock(st.dueMs)}`;
      return choice('med-rappel', r.label, [r.dose, status].filter(Boolean).join(' · '),
        give({ nom: r.label, dose: r.dose, reminderId: r.id }), { 'data-id': r.id });
    }),
    ...recentMedications(events, remindersOf(ctx), now, 7, babyIdOf(ctx)).map((g) => choice('med-recent', g.nom,
      [g.dose, takeLine(ctx, g, now)].filter(Boolean).join(' · '), give({ nom: g.nom, dose: g.dose }), { 'data-nom': g.nom })),
  ];

  const nom = h('input', { type: 'text', class: 'input', maxlength: '100', autocomplete: 'off', placeholder: 'Nom', 'aria-label': 'Nom du médicament', 'data-testid': 'med-nom' });
  const dose = h('input', { type: 'text', class: 'input', maxlength: '100', autocomplete: 'off', placeholder: 'Dose (facultatif)', 'aria-label': 'Dose', 'data-testid': 'med-dose' });
  const save = h('button', { type: 'button', class: 'btn btn-primary btn-wide', disabled: true, 'data-testid': 'med-save' }, 'Enregistrer la prise');
  nom.addEventListener('input', () => { save.disabled = !nom.value.trim(); });
  save.addEventListener('click', give({ get nom() { return nom.value; }, get dose() { return dose.value; } }));

  sheet.body.append(
    quick.length ? h('div', { class: 'menu' }, ...quick) : null,
    h('div', { class: 'field' },
      h('p', { class: 'field-label' }, quick.length ? 'Autre médicament' : 'Médicament'),
      h('div', { class: 'field-stack' }, nom, dose)),
    save,
    when.el);
}

/** Valeur d'un <input type="date"> pour le jour de Paris de ms. */
const dateValue = (ms) => { const p = parisParts(ms); return `${p.y}-${pad(p.mo)}-${pad(p.d)}`; };

/** Saisie d'un RDV ; date : « 2026-12-22 » pour pré-remplir le jour (depuis le calendrier). */
export function openRdv(ctx, { date: day = null } = {}) {
  const sheet = openSheet({ title: 'Rendez-vous', subtitle: 'À venir ou passé', testid: 'sheet-rdv' });
  let categorie = 'pediatre';
  const date = h('input', { type: 'date', class: 'input', value: day || dateValue(Date.now()), 'aria-label': 'Date', 'data-testid': 'rdv-date' });
  const time = h('input', { type: 'time', class: 'input', value: '', 'aria-label': 'Heure', 'data-testid': 'rdv-heure' });
  const notes = h('textarea', { class: 'input textarea', rows: '3', maxlength: '1000', placeholder: 'Notes (facultatif)', 'aria-label': 'Notes', 'data-testid': 'rdv-notes' });
  const error = h('p', { class: 'form-error', role: 'alert' });
  const save = async () => {
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.value);
    const t = /^(\d{2}):(\d{2})/.exec(time.value);
    if (!d || !t) { error.textContent = 'Indique la date et l\'heure du rendez-vous.'; return; }
    const ms = parisWallToMs(+d[1], +d[2], +d[3], +t[1], +t[2]);
    const data = { categorie };
    if (notes.value.trim()) data.notes = notes.value.trim();
    sheet.close();
    await record(ctx, { type: 'rdv', data }, `RDV ${RDV_LABEL[categorie]} noté · ${formatRdvWhen(ms, Date.now())}`, ms, { changeTime: false });
  };
  sheet.body.append(
    segmented('Avec', [['pediatre', 'Pédiatre'], ['pmi', 'PMI'], ['vaccin', 'Vaccin'], ['autre', 'Autre']], categorie, (v) => { categorie = v; }, 'rdv-cat'),
    h('div', { class: 'field-row' },
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Date'), date),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Heure'), time)),
    h('div', { class: 'field' }, notes),
    error,
    h('button', { type: 'button', class: 'btn btn-primary btn-wide', 'data-testid': 'rdv-save', onclick: save }, 'Enregistrer le RDV'));
}

const SOIN_MESSAGE = { bain: 'Bain enregistré', cordon: 'Soin du cordon enregistré', ongles: 'Ongles enregistrés' };

/** Soin en un tap (bain, cordon, ongles). Un bain pendant un sommeil pose « elle est réveillée ? ». */
export function recordSoin(ctx, soin) {
  return record(ctx, { type: 'soin', data: { soin } }, SOIN_MESSAGE[soin]);
}

/**
 * Boutons santé, communs au menu « + » et à l'écran Santé : Température, Médicament,
 * Rendez-vous ; puis Bain, Cordon, Ongles en un tap (« il y a 2 j » sous chacun).
 */
export function healthActions(ctx, close, events = [], now = Date.now()) {
  const tile = (testid, iconName, label, sub, onclick) => h('button', {
    type: 'button', class: 'tile', 'data-testid': testid, onclick: () => { close?.(); onclick(); },
  }, icon(iconName, 24), h('span', { class: 'tile-label' }, label), sub != null ? h('span', { class: 'tile-sub', 'data-testid': `${testid}-dernier` }, sub) : null);
  const soin = (k, iconName) => {
    const last = lastSoin(events, k, now);
    return tile(`soin-${k}`, iconName, SOIN_LABEL[k], last ? daysAgoLabel(toMs(last.started_at), now) : '—', () => recordSoin(ctx, k));
  };
  return h('div', { class: 'tiles-wrap' },
    h('div', { class: 'tiles' },
      tile('sante-temperature', 'thermometre', 'Température', null, () => openTemperature(ctx)),
      tile('sante-medicament', 'pilule', 'Médicament', null, () => openMedication(ctx)),
      tile('sante-rdv', 'calendrier', 'Rendez-vous', null, () => openRdv(ctx))),
    h('div', { class: 'tiles' },
      soin('bain', 'bain'), soin('cordon', 'cordon'), soin('ongles', 'ciseaux')));
}

// ---------- écran Santé ----------

export function openSante(ctx) {
  const screen = openScreen({ id: 'sante', title: 'Santé', onClose: () => stop() });
  const stop = sync.onChange(render);
  const actions = h('div');
  const content = h('div', { class: 'sante' });
  screen.body.append(actions, content);

  const row = (e, testid, text, sub, { alert = false, badge = null } = {}) => h('li', {
    class: `sante-row${alert ? ' sante-row-alert' : ''}`, 'data-testid': testid, 'data-id': e?.id || null,
  }, h('button', { type: 'button', class: 'sante-btn', disabled: !e, onclick: () => e && openEventEdit(ctx, e) },
    h('span', { class: 'sante-text' }, text),
    sub ? h('span', { class: 'sante-sub' }, sub) : null,
    badge));
  const block = (title, testid, items, empty) => h('section', { class: 'card card-list', 'data-testid': testid },
    h('h3', { class: 'card-title' }, title),
    h('ul', { class: 'sante-list' }, ...(items.length ? items : [h('li', { class: 'sante-empty' }, empty)])));

  async function render() {
    const now = Date.now();
    const events = (await store.listEvents(ctx.householdId)).filter((e) => !e.deleted_at);
    actions.replaceChildren(healthActions(ctx, null, events, now));

    const meds = medicationSummary(events, remindersOf(ctx), now, { sinceMs: now - 7 * DAY, babyId: babyIdOf(ctx) }).map((g) => {
      const skip = g.reminder ? skipOfDay(events, g.reminder.id, now) : null;
      const sub = skip && !g.today ? `pas aujourd'hui${by(ctx, skip)}` : takeLine(ctx, g, now);
      return row(g.last, 'sante-med', [g.nom, g.dose].filter(Boolean).join(' · '),
        g.reminder ? `${sub} · rappel à ${formatClock(reminderStatus(g.reminder, [], now).dueMs)}` : sub,
        { alert: g.today >= 2, badge: g.today >= 2 ? h('span', { class: 'health-badge' }, `${g.today} prises aujourd'hui`) : null });
    });

    const temps = events
      .filter((e) => e.type === 'temperature' && toMs(e.started_at) <= now && toMs(e.started_at) >= now - 7 * DAY)
      .sort((a, b) => toMs(b.started_at) - toMs(a.started_at))
      .map((e) => row(e, 'sante-temp', formatCelsius(e.data?.celsius), `${formatWhen(toMs(e.started_at), now)}${by(ctx, e)}`,
        { alert: isFever(e.data?.celsius) }));

    const rdvRow = (e) => row(e, 'sante-rdv', `${RDV_LABEL[e.data?.categorie] || 'autre'} · ${formatRdvWhen(toMs(e.started_at), now)}`,
      [e.data?.notes, by(ctx, e).trim()].filter(Boolean).join(' · '));
    // Les 3 prochains (tous sont dans le calendrier), puis ceux des 7 derniers jours.
    const upcoming = upcomingRdvs(events, now);
    const rdvs = [
      ...upcoming.slice(0, 3).map(rdvRow),
      ...(upcoming.length > 3 ? [h('li', { class: 'sante-empty', 'data-testid': 'sante-rdv-autres' },
        `${upcoming.length - 3 === 1 ? 'Un autre RDV' : `${upcoming.length - 3} autres RDV`} à venir dans le calendrier.`)] : []),
      ...events.filter((e) => e.type === 'rdv' && toMs(e.started_at) <= now && toMs(e.started_at) >= now - 7 * DAY)
        .sort((a, b) => toMs(b.started_at) - toMs(a.started_at)).map(rdvRow),
    ];

    const soins = ['bain', 'cordon', 'ongles'].map((k) => {
      const last = lastSoin(events, k, now);
      return row(last, 'sante-soin', `Dernier ${k === 'ongles' ? 'soin des ongles' : k === 'cordon' ? 'soin du cordon' : 'bain'}`,
        last ? `${daysAgoLabel(toMs(last.started_at), now)}${by(ctx, last)}` : 'pas encore noté');
    });

    content.replaceChildren(
      block('Médicaments', 'sante-meds', meds, 'Aucune prise ces 7 derniers jours.'),
      block('Températures', 'sante-temps', temps, 'Aucune température ces 7 derniers jours.'),
      (() => {
        const b = block('Rendez-vous', 'sante-rdvs', rdvs, 'Aucun rendez-vous à venir.');
        b.append(h('button', {
          type: 'button', class: 'btn btn-neutral btn-wide', 'data-testid': 'sante-calendrier', onclick: () => openCalendrier(ctx),
        }, icon('calendrier', 18), 'Voir le calendrier'));
        return b;
      })(),
      block('Soins', 'sante-soins', soins, ''),
      h('section', { class: 'card card-list', 'data-testid': 'sante-croissance' },
        h('h3', { class: 'card-title' }, 'Croissance'),
        h('ul', { class: 'sante-list' }, ...(() => {
          const rows = growthRows(ctx, events, now);
          return rows.length ? rows : [h('li', { class: 'sante-empty' }, 'Aucune mesure pour l\'instant.')];
        })()),
        h('div', { class: 'btn-pair' },
          h('button', { type: 'button', class: 'btn btn-neutral', 'data-testid': 'sante-croissance-ajouter', onclick: () => openMeasure(ctx) }, 'Nouvelle mesure'),
          h('button', { type: 'button', class: 'btn btn-neutral', 'data-testid': 'sante-croissance-courbes', onclick: () => openCroissance(ctx) }, 'Voir les courbes'))));
  }
  render();
  return screen;
}
