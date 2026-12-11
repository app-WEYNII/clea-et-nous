// Clea & Nous — réglages.
// Parents : fiche de Cléa, plage nuit, seuil d'alerte des repas, prénom affiché. Enregistrés
// directement sur le serveur (réseau requis) : ce sont des réglages rares, pas des saisies.
// Tout le monde (garde comprise) : « Cet appareil » — affichage Auto / Jour / Nuit, déconnexion.

import { h } from './dom.js';
import { icon } from './icons.js';
import { openScreen } from './screen.js';
import { segmented } from './entries.js';
import { openSheet } from './sheet.js';
import { supabase } from '../auth.js';
import * as sync from '../sync.js';
import { parisParts, parisWallToMs, kgInput, parseKg, parseCm, weightError, lengthError } from '../calc.js';
import { getThemeMode, setThemeMode } from '../theme.js';
import { compressPhoto, uploadPhoto, fillAvatar } from '../photo.js';
import { exportData } from './export.js';
import { openImpression } from './impression.js';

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

/**
 * Diagnostic de l'écran (bloc D1, provisoire) : marge réservée en haut par le téléphone
 * (safe-area-inset-top), app installée ou non, version d'iOS. Sert à vérifier sur l'iPhone
 * pourquoi l'heure et la batterie chevauchent l'en-tête.
 */
function screenInfo() {
  const probe = h('div', { style: 'position:fixed;top:0;left:0;width:1px;height:env(safe-area-inset-top, 0px);visibility:hidden;pointer-events:none' });
  document.body.append(probe);
  const inset = Math.round(probe.getBoundingClientRect().height);
  probe.remove();
  const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ios = /OS (\d+)_(\d+)(?:_(\d+))? like Mac OS X/.exec(navigator.userAgent);
  return [
    `marge du haut ${inset} px`,
    installed ? 'app installée' : 'navigateur',
    ios ? `iOS ${ios[1]}.${ios[2]}${ios[3] ? `.${ios[3]}` : ''}` : null,
    `${innerWidth} × ${innerHeight}`,
  ].filter(Boolean).join(' · ');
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
    }, icon('sortie', 20), 'Se déconnecter'),
    h('p', { class: 'field-hint', 'data-testid': 'diag-ecran' }, `Écran : ${screenInfo()}`));

  if (!parent) {
    screen.body.append(device);
    return;
  }

  const baby = ctx.babies[0];
  const name = baby?.first_name || 'Bébé';
  const birth = input({ type: 'datetime-local', value: toLocalInput(baby?.birth_at), 'data-testid': 'reg-naissance' });
  // Poids en kilos à la virgule française (« 3,250 »), enregistré en grammes.
  const weight = input({ type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: '3,250', value: kgInput(baby?.birth_weight_g), 'data-testid': 'reg-poids' });
  weight.addEventListener('blur', () => { const g = parseKg(weight.value); if (g > 0) weight.value = kgInput(g); });
  // Taille en cm, virgule française (« 49,5 »).
  const cmInput = (v) => (v == null || v === '' ? '' : String(Number(v)).replace('.', ','));
  const length = input({ type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: '49,5', value: cmInput(baby?.birth_length_cm), 'data-testid': 'reg-taille' });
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
    const grams = parseKg(weight.value);
    const cm = parseCm(length.value);
    const invalid = weightError(grams, 'naissance') || lengthError(cm, 'naissance');
    if (invalid) { status.textContent = invalid; status.dataset.kind = 'error'; return; }

    saveBtn.disabled = true;
    status.textContent = 'Enregistrement…';
    status.dataset.kind = '';
    const results = await Promise.all([
      baby && supabase.from('babies').update({
        birth_at: fromLocalInput(birth.value),
        birth_weight_g: grams,
        birth_length_cm: cm,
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
    if (baby) Object.assign(baby, { birth_at: fromLocalInput(birth.value), birth_weight_g: grams, birth_length_cm: cm });
    status.dataset.kind = 'ok';
    status.textContent = 'Réglages enregistrés.';
    sync.notifyContextChange();
  });

  screen.body.append(
    section(name,
      baby ? photoField(ctx, baby, name) : null,
      field('Naissance', birth),
      h('div', { class: 'field-row' }, field('Poids (kg)', weight), field('Taille (cm)', length))),
    section('Nuit et repas',
      h('div', { class: 'field-row' }, field('Début de la nuit', nightStart), field('Fin de la nuit', nightEnd)),
      h('p', { class: 'field-hint' }, "L'affichage tamisé s'active sur cette plage (en Auto), et les sommeils commencés dedans comptent comme des nuits."),
      field('Rappel repas après (heures)', alert, 'Le temps depuis le dernier repas passe en ambre 30 min avant, puis en rouge.')),
    section('Toi',
      field('Prénom affiché sur tes saisies', display)),
    status,
    saveBtn,
    remindersSection(ctx),
    exportSection(ctx),
    device);
}

// ---------- export et impression (parents, bloc C) ----------

function exportSection(ctx) {
  const status = h('p', { class: 'form-status', role: 'status', 'data-testid': 'reg-export-statut' });
  const btn = h('button', { type: 'button', class: 'btn btn-neutral btn-wide', 'data-testid': 'reg-export' }, 'Exporter les données (JSON)');
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    status.dataset.kind = '';
    status.textContent = 'Préparation…';
    try {
      const r = await exportData(ctx);
      status.dataset.kind = 'ok';
      status.textContent = r.how === 'annule' ? 'Export annulé.'
        : `${r.name} : ${r.count} saisie${r.count >= 2 ? 's' : ''}${r.how === 'partage' ? ', partagé.' : ', téléchargé.'}`;
    } catch (err) {
      status.dataset.kind = 'error';
      status.textContent = `Export impossible : ${err?.message || err}`;
    } finally {
      btn.disabled = false;
    }
  });
  return section('Export et impression',
    h('p', { class: 'field-hint' }, 'Toutes les saisies (notes et commentaires compris, sans les réactions ni la photo), dans un fichier à garder.'),
    btn,
    status,
    h('button', {
      type: 'button', class: 'btn btn-neutral btn-wide', 'data-testid': 'reg-impression', onclick: () => openImpression(ctx),
    }, '7 jours pour le pédiatre (impression)'));
}

// ---------- rappels (parents) ----------
// Une heure par jour ; le bandeau s'affiche une fois l'heure passée, tant que rien n'est noté.
// « Désactiver » plutôt que supprimer : les prises passées gardent leur rappel.

function remindersSection(ctx) {
  const list = h('ul', { class: 'sante-list', 'data-testid': 'reg-rappels' });
  const draw = () => {
    const all = [...(ctx.reminders || [])].sort((a, b) => Number(b.active) - Number(a.active)
      || String(a.time_of_day || '').localeCompare(String(b.time_of_day || '')));
    list.replaceChildren(...(all.length ? all.map((r) => h('li', { class: 'sante-row', 'data-testid': 'reg-rappel', 'data-id': r.id, 'data-active': String(r.active) },
      h('button', { type: 'button', class: 'sante-btn', onclick: () => openReminder(ctx, r, draw) },
        h('span', { class: 'sante-text' }, [r.label, r.dose].filter(Boolean).join(' · ')),
        h('span', { class: 'sante-sub' }, r.active ? `chaque jour à ${String(r.time_of_day || '00:00').slice(0, 5)}` : 'désactivé'))))
      : [h('li', { class: 'sante-empty' }, 'Aucun rappel. Par exemple : Vitamine D, chaque jour à 9:00.')]));
  };
  draw();
  return section('Rappels',
    list,
    h('button', {
      type: 'button', class: 'btn btn-neutral btn-wide', 'data-testid': 'reg-rappel-ajouter',
      onclick: () => openReminder(ctx, null, draw),
    }, 'Ajouter un rappel'));
}

function openReminder(ctx, reminder, redraw) {
  const sheet = openSheet({ title: reminder ? 'Rappel' : 'Nouveau rappel', subtitle: 'Visible par toute la famille', testid: 'sheet-rappel' });
  const label = input({ type: 'text', maxlength: '100', autocomplete: 'off', placeholder: 'Vitamine D', value: reminder?.label || '', 'data-testid': 'rappel-libelle' });
  const dose = input({ type: 'text', maxlength: '100', autocomplete: 'off', placeholder: '1 goutte', value: reminder?.dose || '', 'data-testid': 'rappel-dose' });
  const time = input({ type: 'time', value: String(reminder?.time_of_day || '09:00').slice(0, 5), 'data-testid': 'rappel-heure' });
  const status = h('p', { class: 'form-status', role: 'status', 'data-testid': 'rappel-statut' });

  const write = async (fields) => {
    status.textContent = 'Enregistrement…';
    status.dataset.kind = '';
    const q = reminder
      ? supabase.from('reminders').update(fields).eq('id', reminder.id)
      : supabase.from('reminders').insert({ household_id: ctx.householdId, baby_id: ctx.babies[0].id, ...fields });
    const { data, error } = await q.select().single().then((r) => r, (err) => ({ error: err }));
    if (error) {
      status.dataset.kind = 'error';
      status.textContent = navigator.onLine ? `Enregistrement refusé : ${error.message}` : "Pas de connexion : le rappel n'est pas enregistré.";
      return;
    }
    ctx.reminders = [...(ctx.reminders || []).filter((r) => r.id !== data.id), data];
    redraw();
    sheet.close();
    sync.notifyContextChange();
  };
  const save = () => {
    const l = label.value.trim();
    if (!l) { status.textContent = 'Indique le nom du rappel.'; status.dataset.kind = 'error'; return; }
    if (!time.value) { status.textContent = "Indique l'heure du rappel."; status.dataset.kind = 'error'; return; }
    write({ label: l, dose: dose.value.trim() || null, time_of_day: time.value, ...(reminder ? {} : { active: true }) });
  };

  sheet.body.append(
    field('Médicament ou soin', label),
    h('div', { class: 'field-row' }, field('Dose', dose), field('Chaque jour à', time)),
    status,
    h('div', { class: 'btn-pair' },
      reminder
        ? h('button', {
          type: 'button', class: 'btn btn-neutral', 'data-testid': reminder.active ? 'rappel-desactiver' : 'rappel-reactiver',
          onclick: () => write({ active: !reminder.active }),
        }, reminder.active ? 'Désactiver' : 'Réactiver')
        : null,
      h('button', { type: 'button', class: 'btn btn-primary', 'data-testid': 'rappel-enregistrer', onclick: save }, 'Enregistrer')));
}

/**
 * Photo de profil : galerie ou appareil photo (le sélecteur du téléphone propose les deux),
 * recadrage carré centré et compression sur place, aperçu, puis envoi (réseau requis).
 */
function photoField(ctx, baby, name) {
  const initial = name.charAt(0).toUpperCase();
  const preview = h('div', { class: 'avatar avatar-xl', 'aria-hidden': 'true', 'data-testid': 'reg-photo-apercu' });
  fillAvatar(preview, baby, initial);
  const status = h('p', { class: 'form-status', role: 'status', 'data-testid': 'reg-photo-statut' });
  const file = h('input', { type: 'file', accept: 'image/*', class: 'sr-only', tabindex: '-1', 'data-testid': 'reg-photo-fichier' });
  const pick = h('button', { type: 'button', class: 'btn btn-neutral', 'data-testid': 'reg-photo' },
    icon('photo', 20), baby.photo_path ? 'Changer la photo' : 'Ajouter une photo');
  const save = h('button', { type: 'button', class: 'btn btn-primary', hidden: true, 'data-testid': 'reg-photo-enregistrer' }, 'Utiliser cette photo');
  const cancel = h('button', { type: 'button', class: 'btn btn-neutral', hidden: true, 'data-testid': 'reg-photo-annuler' }, 'Annuler');
  let pending = null; // { blob, url }

  const say = (text, kind = '') => { status.textContent = text; status.dataset.kind = kind; };
  const reset = () => {
    if (pending) URL.revokeObjectURL(pending.url);
    pending = null;
    save.hidden = true;
    cancel.hidden = true;
    pick.hidden = false;
    preview.dataset.photo = '-'; // force le rafraîchissement
    fillAvatar(preview, ctx.babies.find((b) => b.id === baby.id) || baby, initial);
  };

  pick.addEventListener('click', () => file.click());
  file.addEventListener('change', async () => {
    const chosen = file.files?.[0];
    file.value = '';
    if (!chosen) return;
    say('Préparation de la photo…');
    try {
      const { blob } = await compressPhoto(chosen);
      if (pending) URL.revokeObjectURL(pending.url);
      pending = { blob, url: URL.createObjectURL(blob) };
      preview.dataset.photo = 'apercu';
      preview.replaceChildren(h('img', { src: pending.url, alt: '', class: 'avatar-img' }));
      save.hidden = false;
      cancel.hidden = false;
      pick.hidden = true;
      say(`Aperçu : carré centré, ${Math.max(1, Math.round(blob.size / 1024))} Ko.`);
    } catch (err) {
      say(err.message || "Cette image n'a pas pu être lue.", 'error');
    }
  });
  cancel.addEventListener('click', () => { reset(); say(''); });
  save.addEventListener('click', async () => {
    if (!pending) return;
    save.disabled = true;
    say('Envoi de la photo…');
    try {
      const stamp = await uploadPhoto(ctx.householdId, baby.id, pending.blob);
      baby.photo_path = `${ctx.householdId}/${baby.id}.jpg`;
      baby.photo_updated_at = stamp;
      pick.lastChild.textContent = 'Changer la photo';
      reset();
      say('Photo enregistrée.', 'ok');
      sync.notifyContextChange();
    } catch (err) {
      say(navigator.onLine ? `Envoi refusé : ${err.message}` : "Pas de connexion : la photo n'est pas envoyée.", 'error');
    } finally {
      save.disabled = false;
    }
  });

  return h('div', { class: 'photo-field' },
    preview,
    h('div', { class: 'photo-actions' }, pick, save, cancel, file),
    status);
}
