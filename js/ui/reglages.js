// Clea & Nous — réglages.
// Parents : fiche de Cléa, plage nuit, seuil d'alerte des repas, prénom affiché. Enregistrés
// directement sur le serveur (réseau requis) : ce sont des réglages rares, pas des saisies.
// Tout le monde (garde comprise) : « Cet appareil » — affichage Auto / Jour / Nuit, déconnexion.

import { h, DISCLAIMER } from './dom.js';
import { icon } from './icons.js';
import { openScreen } from './screen.js';
import { segmented } from './entries.js';
import { supabase } from '../auth.js';
import * as sync from '../sync.js';
import { parisParts, parisWallToMs } from '../calc.js';
import { getThemeMode, setThemeMode } from '../theme.js';

const pad = (n) => String(n).padStart(2, '0');

/** timestamptz → valeur d'un <input type="datetime-local"> en heure de Paris. */
function toLocalInput(isoValue) {
  if (!isoValue) return '';
  const p = parisParts(Date.parse(isoValue));
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`;
}

/** Valeur d'un <input type="datetime-local"> (heure de Paris) → ISO ; '' → null. */
function fromLocalInput(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v);
  return m ? new Date(parisWallToMs(+m[1], +m[2], +m[3], +m[4], +m[5])).toISOString() : null;
}

function field(label, input, hint) {
  return h('label', { class: 'field' },
    h('span', { class: 'field-label' }, label),
    input,
    hint ? h('span', { class: 'field-hint' }, hint) : null);
}

const input = (attrs) => h('input', { class: 'input', ...attrs });
const section = (title, ...children) => h('section', { class: 'card card-form' },
  h('h3', { class: 'card-title' }, title), ...children);

/**
 * @param {object} ctx
 * @param {{ onSignOut: () => void }} opts
 */
export function openReglages(ctx, { onSignOut }) {
  const parent = ctx.role === 'parent';
  const screen = openScreen({ id: 'reglages', title: parent ? 'Réglages' : 'Cet appareil' });
  const hh = ctx.household;

  const device = section('Cet appareil',
    segmented('Affichage', [['auto', 'Auto'], ['jour', 'Jour'], ['nuit', 'Nuit']], getThemeMode(), setThemeMode, 'theme'),
    h('p', { class: 'field-hint' }, `Auto : affichage tamisé de ${hh.night_start.slice(0, 5)} à ${hh.night_end.slice(0, 5)}. Réglage propre à ce téléphone.`),
    h('button', {
      type: 'button', class: 'btn btn-neutral btn-wide', 'data-testid': 'signout',
      onclick: async () => {
        const pending = sync.getStatus().pending;
        const warn = pending ? `\n${pending} saisie(s) pas encore envoyée(s) seront perdues.` : '';
        if (confirm(`Se déconnecter de ce téléphone ?${warn}`)) { screen.close(); onSignOut(); }
      },
    }, icon('sortie', 20), 'Se déconnecter'));

  if (!parent) {
    screen.body.append(device, h('p', { class: 'disclaimer', 'data-testid': 'disclaimer' }, DISCLAIMER));
    return;
  }

  const baby = ctx.babies[0];
  const name = baby?.first_name || 'Bébé';
  const birth = input({ type: 'datetime-local', value: toLocalInput(baby?.birth_at), 'data-testid': 'reg-naissance' });
  const weight = input({ type: 'number', inputmode: 'numeric', min: '300', max: '7000', step: '10', value: baby?.birth_weight_g ?? '', 'data-testid': 'reg-poids' });
  const length = input({ type: 'number', inputmode: 'decimal', min: '20', max: '70', step: '0.5', value: baby?.birth_length_cm ?? '', 'data-testid': 'reg-taille' });
  const nightStart = input({ type: 'time', value: hh.night_start.slice(0, 5), 'data-testid': 'reg-nuit-debut' });
  const nightEnd = input({ type: 'time', value: hh.night_end.slice(0, 5), 'data-testid': 'reg-nuit-fin' });
  const alert = input({ type: 'number', inputmode: 'decimal', min: '1', max: '8', step: '0.5', value: hh.feeding_alert_hours, 'data-testid': 'reg-alerte' });
  const display = input({ type: 'text', maxlength: '30', autocomplete: 'nickname', value: ctx.displayName || '', 'data-testid': 'reg-prenom' });
  const status = h('p', { class: 'form-status', role: 'status', 'data-testid': 'reg-statut' });
  const saveBtn = h('button', { type: 'button', class: 'btn btn-primary btn-wide', 'data-testid': 'reg-enregistrer' }, 'Enregistrer');

  saveBtn.addEventListener('click', async () => {
    const hours = Number(alert.value);
    if (!(hours >= 1 && hours <= 8)) { status.textContent = "L'alerte repas doit être entre 1 et 8 heures."; status.dataset.kind = 'error'; return; }
    if (!nightStart.value || !nightEnd.value) { status.textContent = 'Indique le début et la fin de la nuit.'; status.dataset.kind = 'error'; return; }
    if (!display.value.trim()) { status.textContent = 'Indique ton prénom affiché.'; status.dataset.kind = 'error'; return; }

    saveBtn.disabled = true;
    status.textContent = 'Enregistrement…';
    status.dataset.kind = '';
    const results = await Promise.all([
      baby && supabase.from('babies').update({
        birth_at: fromLocalInput(birth.value),
        birth_weight_g: weight.value === '' ? null : Math.round(Number(weight.value)),
        birth_length_cm: length.value === '' ? null : Number(length.value),
      }).eq('id', baby.id),
      supabase.from('households').update({
        night_start: nightStart.value, night_end: nightEnd.value, feeding_alert_hours: hours,
      }).eq('id', ctx.householdId),
      supabase.from('household_members').update({ display_name: display.value.trim() })
        .eq('household_id', ctx.householdId).eq('user_id', ctx.userId),
    ].filter(Boolean)).catch((err) => [{ error: err }]);
    saveBtn.disabled = false;

    const failed = results.find((r) => r?.error);
    if (failed) {
      status.dataset.kind = 'error';
      status.textContent = navigator.onLine
        ? `Enregistrement refusé : ${failed.error.message}`
        : 'Pas de connexion : les réglages ne sont pas enregistrés.';
      return;
    }
    status.dataset.kind = 'ok';
    status.textContent = 'Réglages enregistrés.';
    sync.notifyContextChange();
  });

  screen.body.append(
    section(name,
      field('Naissance', birth),
      h('div', { class: 'field-row' }, field('Poids (g)', weight), field('Taille (cm)', length))),
    section('Nuit et repas',
      h('div', { class: 'field-row' }, field('Début de la nuit', nightStart), field('Fin de la nuit', nightEnd)),
      h('p', { class: 'field-hint' }, "L'affichage tamisé s'active sur cette plage (en Auto), et les sommeils commencés dedans comptent comme des nuits."),
      field('Rappel repas après (heures)', alert, 'Le temps depuis le dernier repas passe en ambre 30 min avant, puis en rouge.')),
    section('Toi',
      field('Prénom affiché sur tes saisies', display)),
    status,
    saveBtn,
    device,
    h('p', { class: 'disclaimer', 'data-testid': 'disclaimer' }, DISCLAIMER));
}
