// Clea & Nous — calendrier (bloc D3) : un mois (mois précédent / suivant), le détail du jour
// touché, puis tous les prochains RDV. Ouvert depuis l'écran Santé. Tous les rôles.
// Repères de la grille : RDV, fièvre, pesées / mesures, souvenirs (les rappels, médicaments et soins,
// trop fréquents, ne sont que dans le détail du jour). La couleur n'est jamais seule : chaque
// repère est repris en mots dans le détail et dans le libellé du jour pour les lecteurs d'écran.
// Droits inchangés (serveur) : chacun crée des RDV, la garde ne modifie que les siens.

import { h, doerName } from './dom.js';
import { icon } from './icons.js';
import { openScreen } from './screen.js';
import { openRdv } from './sante.js';
import { openEventEdit } from './historique.js';
import { ageLine } from './journal.js';
import { addToAgenda } from './agenda.js';
import * as sync from '../sync.js';
import * as store from '../store.js';
import {
  toMs, parisDay, formatClock, describeEvent, isFever, RDV_LABEL, RDV_TITLE,
  monthGrid, monthLabel, longDayLabel, shiftMonth, compareMonth, calendarRange, calendarMarks, calendarDay,
  dayKey, daysUntilLabel, upcomingRdvs, formatRdvWhen,
} from '../calc.js';

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const WEEKDAYS = [['L', 'lundi'], ['M', 'mardi'], ['M', 'mercredi'], ['J', 'jeudi'], ['V', 'vendredi'], ['S', 'samedi'], ['D', 'dimanche']];

/**
 * @param {object} ctx
 * @param {{ day?: {y:number, mo:number, d:number} }} [opts] jour sélectionné (aujourd'hui par défaut)
 */
export function openCalendrier(ctx, { day } = {}) {
  const screen = openScreen({ id: 'calendrier', title: 'Calendrier', onClose: () => stop() });
  const stop = sync.onChange(render);
  let selected = day || parisDay(Date.now());
  let month = { y: selected.y, mo: selected.mo };
  const content = h('div', { class: 'cal' });
  screen.body.append(content);

  const select = (d) => {
    selected = d;
    month = { y: d.y, mo: d.mo };
    render();
  };

  async function render() {
    const now = Date.now();
    const events = (await store.listEvents(ctx.householdId)).filter((e) => !e.deleted_at);
    const reminders = ctx.reminders || [];
    const range = calendarRange(ctx.babies[0]?.birth_at, now);
    const todayKey = dayKey(parisDay(now));
    const selKey = dayKey(selected);
    const marks = calendarMarks(events, month, now);

    // ---------- en-tête du mois ----------
    const go = (n) => { month = shiftMonth(month, n); render(); };
    const prev = h('button', {
      type: 'button', class: 'round-btn cal-nav', 'data-testid': 'cal-prev', 'aria-label': 'Mois précédent',
      disabled: compareMonth(month, range.min) <= 0, onclick: () => go(-1),
    }, icon('retour', 20, 2.2));
    const next = h('button', {
      type: 'button', class: 'round-btn cal-nav', 'data-testid': 'cal-next', 'aria-label': 'Mois suivant',
      disabled: compareMonth(month, range.max) >= 0, onclick: () => go(1),
    }, icon('suivant', 20, 2.2));
    const nowDay = parisDay(now);
    const isThisMonth = compareMonth(month, nowDay) === 0;

    // ---------- grille ----------
    const grid = h('div', { class: 'cal-grid', role: 'grid', 'aria-label': monthLabel(month) },
      ...WEEKDAYS.map(([l, full]) => h('span', { class: 'cal-wd', 'aria-hidden': 'true', title: full }, l)));
    for (const c of monthGrid(month)) {
      if (!c) { grid.append(h('span', { class: 'cal-blank', 'aria-hidden': 'true' })); continue; }
      const key = dayKey(c);
      const m = marks.get(key) || { rdv: 0, fievre: false, pesee: false, souvenir: false };
      const said = [
        m.rdv ? (m.rdv > 1 ? `${m.rdv} RDV` : '1 RDV') : null, m.fievre ? 'fièvre' : null, m.pesee ? 'pesée ou mesure' : null,
        m.souvenir ? 'souvenir' : null,
      ].filter(Boolean);
      grid.append(h('button', {
        type: 'button', class: 'cal-day', 'data-testid': 'cal-day', 'data-day': key,
        'data-past': key < todayKey ? '' : null, 'data-today': key === todayKey ? '' : null,
        'data-sel': key === selKey ? '' : null, 'data-rdv': m.rdv ? '' : null,
        'aria-pressed': String(key === selKey),
        'aria-label': `${longDayLabel(c)}${key === todayKey ? ", aujourd'hui" : ''}${said.length ? `, ${said.join(', ')}` : ''}`,
        onclick: () => select(c),
      },
      h('span', { class: 'cal-n' }, String(c.d)),
      h('span', { class: 'cal-dots', 'aria-hidden': 'true' },
        m.rdv ? h('span', { class: 'cal-dot d-rdv' }) : null,
        m.fievre ? h('span', { class: 'cal-dot d-fievre' }) : null,
        m.pesee ? h('span', { class: 'cal-dot d-pesee' }) : null,
        m.souvenir ? h('span', { class: 'cal-dot d-souvenir' }) : null)));
    }
    const legend = h('div', { class: 'cal-legend', 'aria-hidden': 'true' },
      ...[['rdv', 'RDV'], ['fievre', 'Fièvre'], ['pesee', 'Pesée / mesure'], ['souvenir', 'Souvenir']].map(([k, l]) => h('span', {}, h('span', { class: `cal-dot d-${k}` }), l)));

    const monthCard = h('section', { class: 'card cal-month-card', 'data-testid': 'cal-mois' },
      h('div', { class: 'cal-head' }, prev,
        h('h3', { class: 'cal-month', 'data-testid': 'cal-titre', 'aria-live': 'polite' }, cap(monthLabel(month))), next),
      grid, legend,
      isThisMonth ? null : h('button', {
        type: 'button', class: 'link-btn cal-today', 'data-testid': 'cal-aujourdhui', onclick: () => select(nowDay),
      }, "Revenir à aujourd'hui"));

    content.replaceChildren(monthCard, dayCard(ctx, events, reminders, selected, now), nextCard(ctx, events, now, select));
  }
  render();
  return screen;
}

// ---------- détail du jour sélectionné ----------

const row = (testid, iconName, title, sub, { age = null, onclick = null, alert = false, extra = null, attrs = {} } = {}) => h('li', {
  class: `cal-row${alert ? ' cal-row-alert' : ''}`, 'data-testid': testid, ...attrs,
},
h(onclick ? 'button' : 'div', { ...(onclick ? { type: 'button', onclick } : {}), class: 'cal-row-main' },
  h('span', { class: 'cal-ico' }, icon(iconName, 20)),
  h('span', { class: 'cal-txt' }, h('span', { class: 'cal-t' }, title), age ? h('span', { class: 'cal-age' }, age) : null, sub ? h('span', { class: 'cal-s' }, sub) : null)),
extra);

const ITEM_ICON = { temperature: 'thermometre', croissance: 'balance', soin: 'bain', medicament: 'pilule', rappel_saute: 'pilule', souvenir: 'etoile' };

function rdvRow(ctx, e, now) {
  const t = toMs(e.started_at);
  const by = doerName(ctx, e);
  return row('cal-rdv', 'calendrier', `RDV ${RDV_LABEL[e.data?.categorie] || 'autre'} · ${formatClock(t)}`,
    [t > now ? daysUntilLabel(t, now) : null, e.data?.notes, by ? `par ${by}` : null].filter(Boolean).join(' · '),
    {
      onclick: () => openEventEdit(ctx, e),
      attrs: { 'data-id': e.id },
      // RDV à venir : vers l'agenda du téléphone (tous les rôles).
      extra: t > now ? h('button', {
        type: 'button', class: 'cal-ics', 'data-testid': 'agenda-ajouter', onclick: () => addToAgenda(ctx, e),
      }, icon('calendrier', 18), 'Ajouter à mon agenda') : null,
    });
}

function reminderRow(ctx, st) {
  const r = st.reminder;
  const title = [r.label, r.dose].filter(Boolean).join(' · ');
  const take = st.takes.at(-1);
  const name = (e) => { const n = doerName(ctx, e); return n ? ` par ${n}` : ''; };
  const sub = st.state === 'donne' ? `donnée à ${formatClock(toMs(take.started_at))}${name(take)}`
    : st.state === 'saute' ? `pas aujourd'hui${name(st.skip)}`
      : `rappel à ${formatClock(st.dueMs)}`;
  return row('cal-rappel', 'pilule', title, sub, { attrs: { 'data-state': st.state } });
}

function itemRow(ctx, e, now, events) {
  const d = describeEvent(e, now, events, ctx.reminders || []);
  const by = doerName(ctx, e);
  const fever = e.type === 'temperature' && isFever(e.data?.celsius);
  return row('cal-item', ITEM_ICON[e.type] || 'note', d.detail ? `${d.title} · ${d.detail}` : d.title,
    `${formatClock(toMs(e.started_at))}${by ? ` · par ${by}` : ''}`,
    { age: e.type === 'souvenir' ? ageLine(ctx, e, now) : null, onclick: () => openEventEdit(ctx, e), alert: fever, attrs: { 'data-type': e.type, 'data-id': e.id } });
}

function dayCard(ctx, events, reminders, day, now) {
  const { rdvs, reminders: rems, items } = calendarDay(events, reminders, day, now, ctx.babies[0]?.id);
  const date = `${day.d} ${new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long' }).format(new Date(Date.UTC(day.y, day.mo - 1, 15)))}`;
  const rows = [
    ...rdvs.map((e) => rdvRow(ctx, e, now)),
    ...rems.map((st) => reminderRow(ctx, st)),
    ...items.map((e) => itemRow(ctx, e, now, events)),
  ];
  return h('section', { class: 'card card-list cal-day-card', 'data-testid': 'cal-jour', 'data-day': dayKey(day) },
    h('h3', { class: 'card-title' }, cap(longDayLabel(day))),
    rdvs.length ? null : h('p', { class: 'cal-empty', 'data-testid': 'cal-vide' }, 'Aucun rendez-vous.'),
    rows.length ? h('ul', { class: 'cal-list' }, ...rows) : null,
    h('button', {
      type: 'button', class: 'btn btn-neutral btn-wide', 'data-testid': 'cal-ajouter-rdv',
      onclick: () => openRdv(ctx, { date: dayKey(day) }),
    }, icon('plus', 18, 2.2), rdvs.length ? 'Autre RDV ce jour' : `Ajouter un RDV le ${date}`));
}

// ---------- prochains RDV (tous) ----------

function nextCard(ctx, events, now, select) {
  const rdvs = upcomingRdvs(events, now);
  return h('section', { class: 'card card-list', 'data-testid': 'cal-prochains' },
    h('h3', { class: 'card-title' }, 'Prochains RDV'),
    h('ul', { class: 'cal-list' }, ...(rdvs.length
      ? rdvs.map((e) => {
        const t = toMs(e.started_at);
        return row('cal-prochain', 'calendrier', `${RDV_TITLE[e.data?.categorie] || 'RDV'} · ${formatRdvWhen(t, now)}`,
          [daysUntilLabel(t, now), e.data?.notes].filter(Boolean).join(' · '),
          { onclick: () => select(parisDay(t)), attrs: { 'data-id': e.id } });
      })
      : [h('li', { class: 'cal-empty' }, 'Aucun rendez-vous à venir.')])));
}
