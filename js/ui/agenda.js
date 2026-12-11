// Clea & Nous — « Ajouter à mon agenda » (bloc D4) : un RDV vers l'agenda du téléphone.
// Tous les rôles (garde comprise). Rien ne passe par un serveur : le fichier .ics et les liens
// sont fabriqués ici (calc.js). Le lien Google Agenda ouvre le site de Google : seulement sur
// choix explicite (accord de Luc du 11 déc. 2026), et en repli du lien Android.
// - iPhone : « Ouvrir dans Calendrier » (fichier .ics en lien data:, que Safari remet à
//   Calendrier) ; « Partager le fichier » (feuille de partage) ;
// - Android : « Agenda du téléphone » (intent ACTION_INSERT pré-rempli ; à défaut, Chrome
//   suit le lien Google Agenda) ; « Google Agenda (site) » ; « Fichier .ics » ;
// - ailleurs : fichier .ics et Google Agenda.
// Les comportements varient selon les versions d'iOS et d'Android : options à confirmer sur
// les téléphones (voir CLAUDE.md, bloc D4).

import { h } from './dom.js';
import { icon } from './icons.js';
import { openSheet } from './sheet.js';
import { babyName } from './sommeil.js';
import {
  toMs, buildIcs, icsFileName, googleCalendarUrl, androidCalendarIntent, agendaTitle, formatRdvWhen,
} from '../calc.js';

const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = () => /Android/i.test(navigator.userAgent);

/** Partage du fichier si le téléphone l'accepte, sinon téléchargement. → 'partage' | 'annule' | 'telechargement'. */
async function shareOrDownload(ics, name, title) {
  const blob = new Blob([ics], { type: 'text/calendar' });
  const file = typeof File === 'function' ? new File([blob], name, { type: 'text/calendar' }) : null;
  if (file && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return 'partage';
    } catch (err) {
      if (err?.name === 'AbortError') return 'annule';
    }
  }
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name, hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'telechargement';
}

/** Ouvre la feuille « Ajouter à mon agenda » pour ce RDV. */
export function addToAgenda(ctx, rdv) {
  const name = babyName(ctx);
  const title = agendaTitle(rdv, name);
  const ics = buildIcs(rdv, { babyName: name, nowMs: Date.now() });
  const file = icsFileName(rdv);
  const google = googleCalendarUrl(rdv, name);
  const sheet = openSheet({
    title: 'Ajouter à mon agenda', subtitle: `${title} · ${formatRdvWhen(toMs(rdv.started_at), Date.now())}`, testid: 'sheet-agenda',
  });

  const option = (testid, iconName, label, hint, run, strong = false) => h('button', {
    type: 'button', class: `agenda-opt${strong ? ' agenda-opt-strong' : ''}`, 'data-testid': testid,
    onclick: async () => { await run(); },
  },
  h('span', { class: 'agenda-ico' }, icon(iconName, 22)),
  h('span', { class: 'agenda-txt' }, h('span', { class: 'agenda-label' }, label), h('span', { class: 'agenda-hint' }, hint)));

  const fileOpt = (label, hint) => option('agenda-fichier', 'note', label, hint, async () => {
    const how = await shareOrDownload(ics, file, title);
    if (how !== 'annule') sheet.close();
  });
  const googleOpt = (hint) => option('agenda-google', 'calendrier', 'Google Agenda (site)', hint, () => {
    window.open(google, '_blank', 'noopener');
    sheet.close();
  });

  let options;
  if (isIOS()) {
    options = [
      option('agenda-ios', 'calendrier', 'Ouvrir dans Calendrier', "L'iPhone propose d'ajouter l'événement.", () => {
        location.href = `data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`;
        sheet.close();
      }, true),
      fileOpt('Partager le fichier', 'Feuille de partage : Calendrier, Mail, Fichiers…'),
    ];
  } else if (isAndroid()) {
    options = [
      option('agenda-android', 'calendrier', 'Agenda du téléphone', "Nouvel événement pré-rempli dans l'agenda.", () => {
        location.href = androidCalendarIntent(rdv, name, google);
        sheet.close();
      }, true),
      googleOpt('Si l\'agenda du téléphone ne s\'ouvre pas.'),
      fileOpt('Fichier .ics', 'Pour un autre agenda (Samsung, Outlook…).'),
    ];
  } else {
    options = [
      fileOpt('Télécharger le fichier .ics', 'À ouvrir avec votre agenda.'),
      googleOpt('Ouvre Google Agenda dans le navigateur.'),
    ];
  }
  sheet.body.append(
    h('div', { class: 'agenda-opts' }, ...options),
    h('p', { class: 'sheet-note' }, 'Durée indiquée : 1 h, avec une alerte 1 h avant. Une modification du RDV dans l\'app ne suit pas dans l\'agenda.'));
  return sheet;
}
