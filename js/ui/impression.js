// Clea & Nous — « 7 jours pour le pédiatre » (V2, bloc C), pour les parents (Réglages).
// Une page lisible à l'écran (aperçu) et imprimable (CSS print + window.print()), A4, en noir
// et blanc. 7 derniers jours par défaut ; « Jusqu'au » choisit une autre semaine. Contenu :
// calc.js › weekReport (jour par jour, puis températures, médicaments, croissance, RDV,
// soins, notes et commentaires avec leurs réponses). Aucune mention médicale.

import { h, authorName, doerName } from './dom.js';
import { icon } from './icons.js';
import { openScreen } from './screen.js';
import * as sync from '../sync.js';
import * as store from '../store.js';
import {
  toMs, formatClock, formatDuration, formatCelsius, isFever, describeGrowth, describeEvent, formatGrowth, formatGain,
  GROWTH, RDV_LABEL, SOIN_LABEL, ageAt, parisParts, periodEndMs, weekReport, plural,
} from '../calc.js';

const pad = (n) => String(n).padStart(2, '0');
const TZ = 'Europe/Paris';
const dayFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
const longDayFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const whenFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' });
const birthFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, day: 'numeric', month: 'long', year: 'numeric' });
const asDate = (day) => new Date(Date.UTC(day.y, day.mo - 1, day.d, 12));
/** « jeu. 9 déc. 08:00 » */
const when = (ms) => `${whenFmt.format(new Date(ms))} ${formatClock(ms)}`;
const dateValue = (ms) => { const p = parisParts(ms); return `${p.y}-${pad(p.mo)}-${pad(p.d)}`; };

export function openImpression(ctx) {
  const screen = openScreen({ id: 'impression', title: '7 jours pour le pédiatre', onClose: () => stop() });
  const stop = sync.onChange(render);
  const now = Date.now();
  const until = h('input', {
    type: 'date', class: 'input', value: dateValue(now), max: dateValue(now), 'aria-label': "Jusqu'au", 'data-testid': 'impr-jusquau',
  });
  until.addEventListener('change', render);
  const canPrint = typeof window.print === 'function';
  const controls = h('div', { class: 'card card-form no-print' },
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, "7 jours, jusqu'au"), until),
    canPrint
      ? h('button', { type: 'button', class: 'btn btn-primary btn-wide', 'data-testid': 'impr-imprimer', onclick: () => window.print() },
        icon('note', 20), ' Imprimer ou enregistrer en PDF')
      : h('p', { class: 'field-hint' }, "L'impression n'est pas disponible sur ce téléphone."));
  const report = h('article', { class: 'print-report', 'data-testid': 'impr-rapport' });
  screen.body.append(controls, report);

  async function render() {
    const nowMs = Date.now();
    const endMs = periodEndMs(until.value, nowMs) ?? nowMs;
    const baby = ctx.babies[0];
    const hh = ctx.household;
    const events = await store.listEvents(ctx.householdId);
    const r = weekReport(events, { endMs, nightStart: hh.night_start, nightEnd: hh.night_end, baby });
    const by = (e) => { const n = doerName(ctx, e); return n ? ` · ${n}` : ''; };
    const birthMs = baby?.birth_at ? toMs(baby.birth_at) : null;
    const first = r.days[0].day;
    const last = r.days[r.days.length - 1].day;

    const section = (title, testid, rows, empty = 'Rien de noté sur ces 7 jours.') => h('section', { class: 'pr-section', 'data-testid': testid },
      h('h2', { class: 'pr-h2' }, title),
      rows.length ? h('ul', { class: 'pr-list' }, ...rows) : h('p', { class: 'pr-empty' }, empty));
    const li = (...parts) => h('li', {}, ...parts);
    const replies = (list) => (list.length ? h('ul', { class: 'pr-replies' }, ...list.map((x) => li(
      `↳ ${authorName(ctx, x) || '?'}, ${formatClock(toMs(x.started_at))} : ${x.data?.texte || ''}`))) : null);

    // Jour par jour
    const table = h('table', { class: 'pr-table', 'data-testid': 'impr-jours' },
      h('thead', {}, h('tr', {},
        h('th', { scope: 'col' }, 'Jour'), h('th', { scope: 'col' }, 'Repas'), h('th', { scope: 'col' }, 'Biberons'),
        h('th', { scope: 'col' }, 'Dormi'), h('th', { scope: 'col' }, 'Réveils'), h('th', { scope: 'col' }, 'Pipis'), h('th', { scope: 'col' }, 'Cacas'))),
      h('tbody', {}, ...r.days.map((d) => h('tr', {},
        h('th', { scope: 'row' }, dayFmt.format(asDate(d.day)).replace('.', '')),
        h('td', {}, String(d.repas), d.repas ? h('span', { class: 'pr-sub' }, ` (${plural(d.tetees, 'tétée')}, ${d.biberons} bib.)`) : null),
        h('td', {}, d.biberonMl ? `${d.biberonMl} ml` : '—'),
        h('td', {}, formatDuration(d.dormiMs),
          d.dormiMs ? h('span', { class: 'pr-sub pr-block' }, `nuit ${formatDuration(d.nuitMs)} · siestes ${formatDuration(d.siesteMs)}`) : null),
        h('td', {}, String(d.reveils)),
        h('td', {}, String(d.pipis)),
        h('td', {}, String(d.cacas))))));

    const s = r.semaine;
    const weekLine = [
      `${plural(s.repas, 'repas', 'repas')} sur 7 jours`,
      s.biberonMl ? `${s.biberonMl} ml de biberon` : null,
      s.teteeMoyenneMs != null ? `tétée moyenne ${formatDuration(s.teteeMoyenneMs)}` : null,
      s.intervalMoyenMs != null ? `${formatDuration(s.intervalMoyenMs)} entre deux repas en moyenne, de début à début` : null,
      s.plusLongue ? `plus longue période dormie : ${formatDuration(s.plusLongue.ms)}` : null,
    ].filter(Boolean).join(' · ');

    const growth = r.croissance.filter((g) => g.last).map((g) => li(
      h('strong', {}, `${GROWTH[g.kind].label} : ${formatGrowth(g.kind, g.last.value)}`),
      ` (${g.last.birth ? 'naissance' : when(g.last.ms)})`,
      g.gain ? ` · ${formatGain(g.kind, g.gain)} depuis la précédente` : ''));
    const mesures = r.mesures.map((e) => li(`${when(toMs(e.started_at))} : ${describeGrowth(e.data)}${by(e)}`));

    report.replaceChildren(
      h('header', { class: 'pr-head' },
        h('h1', { class: 'pr-h1' }, `${baby?.first_name || 'Bébé'} · 7 jours`),
        h('p', { class: 'pr-meta', 'data-testid': 'impr-periode' },
          `Du ${longDayFmt.format(asDate(first))} au ${longDayFmt.format(asDate(last))}`),
        birthMs != null
          ? h('p', { class: 'pr-meta' }, `Née le ${birthFmt.format(new Date(birthMs))} · ${ageAt(birthMs, endMs)}`
            + (baby.birth_weight_g ? ` · ${formatGrowth('poids', baby.birth_weight_g)} à la naissance` : ''))
          : null,
        h('p', { class: 'pr-meta pr-muted' }, `Imprimé le ${when(nowMs)} · Clea & Nous`)),
      h('section', { class: 'pr-section' }, h('h2', { class: 'pr-h2' }, 'Jour par jour'), h('div', { class: 'pr-scroll' }, table),
        h('p', { class: 'pr-week', 'data-testid': 'impr-semaine' }, weekLine)),
      section('Températures', 'impr-temperatures', r.temperatures.map((e) => li(
        isFever(e.data?.celsius) ? h('strong', {}, formatCelsius(e.data?.celsius)) : formatCelsius(e.data?.celsius),
        ` · ${when(toMs(e.started_at))}${by(e)}`))),
      section('Médicaments', 'impr-medicaments', r.medicaments.map((e) => li(
        h('strong', {}, String(e.data?.nom || '')), e.data?.dose ? ` (${e.data.dose})` : '', ` · ${when(toMs(e.started_at))}${by(e)}`))),
      h('section', { class: 'pr-section', 'data-testid': 'impr-croissance' },
        h('h2', { class: 'pr-h2' }, 'Croissance'),
        growth.length ? h('ul', { class: 'pr-list' }, ...growth) : h('p', { class: 'pr-empty' }, 'Aucune mesure.'),
        mesures.length ? h('p', { class: 'pr-sub' }, 'Mesures de ces 7 jours :') : null,
        mesures.length ? h('ul', { class: 'pr-list' }, ...mesures) : null),
      section('Rendez-vous', 'impr-rdv', r.rdvs.map((e) => li(
        h('strong', {}, `${toMs(e.started_at) > nowMs ? 'À venir · ' : ''}${RDV_LABEL[e.data?.categorie] || 'autre'}`),
        ` · ${when(toMs(e.started_at))}${e.data?.notes ? ` · ${e.data.notes}` : ''}`))),
      section('Soins', 'impr-soins', r.soins.map((e) => li(`${SOIN_LABEL[e.data?.soin] || 'Soin'} · ${when(toMs(e.started_at))}${by(e)}`))),
      section('Notes et commentaires', 'impr-notes', [
        ...r.notes.map(({ event: e, reponses }) => li(
          h('strong', {}, `${when(toMs(e.started_at))}${by(e)}`), ` : ${e.data?.texte || ''}`, replies(reponses))),
        ...r.commentaires.map(({ event: e, reponses }) => {
          const d = describeEvent(e, nowMs, events, ctx.reminders || []);
          return li(h('strong', {}, `${d.title}, ${when(toMs(e.started_at))}${by(e)}`), ` : ${e.data.commentaire}`, replies(reponses));
        }),
      ]));
  }
  render();
  return screen;
}
