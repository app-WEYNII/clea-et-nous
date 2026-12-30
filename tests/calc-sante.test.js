// Clea & Nous — V2, bloc A : santé (température, médicaments et rappels, RDV, soins).
// Et la preuve que les RDV futurs et les « Pas aujourd'hui » n'entrent dans AUCUN calcul existant.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  HOUR, MINUTE, DAY, parisWallToMs, parisDay, summary24h, daySummary, dayBounds, dayLines, mealStats, sleepStats,
  diaperStats, whoDidWhat, firstEventMs, lastEvent, describeEvent,
  parseCelsius, temperatureError, isFever, formatCelsius, normName, isTakeOf, takesOnDay, activeReminders,
  reminderStatus, dueReminders, medicationSummary, recentMedications, nextRdv, upcomingRdvs, formatRdvWhen,
  lastSoin, daysAgoLabel, lastTemperature, sameParisDay,
} from '../js/calc.js';

const iso = (ms) => new Date(ms).toISOString();
let seq = 0;
const ev = (type, startMs, data = {}, extra = {}) => ({
  id: `e${++seq}`, type, started_at: iso(startMs), ended_at: null, data, deleted_at: null, created_by: 'maman', ...extra,
});
const at = (d, h, mi = 0, mo = 12) => parisWallToMs(2026, mo, d, h, mi);
const NOW = at(10, 15, 0); // jeudi 10 décembre 2026, 15:00 (Paris)
const VITD = { id: 'r-vitd', baby_id: 'b1', label: 'Vitamine D', dose: '1 goutte', time_of_day: '09:00:00', active: true };
const FER = { id: 'r-fer', baby_id: 'b1', label: 'Fer', dose: '', time_of_day: '18:00:00', active: true };
const OFF = { id: 'r-off', baby_id: 'b1', label: 'Ancien', dose: '', time_of_day: '08:00:00', active: false };
const sp = (x) => (typeof x === 'string' ? x.replace(/\u00a0/g, ' ') : x);
const prise = (ms, nom, extra = {}) => ev('medicament', ms, { nom, dose: '1 goutte', ...extra });

describe('température', () => {
  test('parseCelsius : virgule ou point, « °C » toléré, une décimale', () => {
    assert.equal(parseCelsius('37,8'), 37.8);
    assert.equal(parseCelsius('37.85'), 37.9);
    assert.equal(parseCelsius(' 38 °C '), 38);
    assert.equal(parseCelsius('38°'), 38);
    assert.equal(parseCelsius(''), null);
    assert.equal(parseCelsius('abc'), null);
    assert.equal(parseCelsius('3,8'), null);
  });
  test('limites de l\'app : 34 à 43 °C', () => {
    assert.equal(temperatureError(34), null);
    assert.equal(temperatureError(43), null);
    assert.match(temperatureError(33.9), /entre 34 et 43/);
    assert.match(temperatureError(43.1), /entre 34 et 43/);
    assert.match(temperatureError(null), /Indique/);
  });
  test('fièvre à partir de 38 °C ; affichage à la virgule', () => {
    assert.equal(isFever(37.9), false);
    assert.equal(isFever(38), true);
    assert.equal(sp(formatCelsius(38)), '38,0 °C');
    assert.equal(sp(formatCelsius(37.84)), '37,8 °C');
  });
  test('lastTemperature : la plus récente des 24 h, futur et supprimées exclues', () => {
    const a = ev('temperature', NOW - 3 * HOUR, { celsius: 37.2 });
    const b = ev('temperature', NOW - HOUR, { celsius: 38.4 });
    const del = ev('temperature', NOW - 10 * MINUTE, { celsius: 39 }, { deleted_at: iso(NOW) });
    const old = ev('temperature', NOW - 25 * HOUR, { celsius: 39 });
    assert.equal(lastTemperature([a, b, del, old], NOW).id, b.id);
    assert.equal(lastTemperature([old], NOW), null);
  });
});

describe('médicaments : correspondance des prises', () => {
  test('normName : sans majuscules, accents ni espaces', () => {
    assert.equal(normName('Vitamine D'), 'vitamined');
    assert.equal(normName(' vitamine  d '), 'vitamined');
    assert.equal(normName('Paracétamol'), 'paracetamol');
    assert.equal(normName('PARACETAMOL'), 'paracetamol');
  });
  test('isTakeOf : le rappel (reminder_id) d\'abord, sinon le nom', () => {
    const med = { reminderId: VITD.id, nom: VITD.label };
    assert.equal(isTakeOf(prise(NOW, 'Autre nom', { reminder_id: VITD.id }), med), true, 'rappel renommé : rattachée par id');
    assert.equal(isTakeOf(prise(NOW, 'vitamine d'), med), true, 'saisie à la main : rattachée par nom');
    assert.equal(isTakeOf(prise(NOW, 'Fer'), med), false);
    assert.equal(isTakeOf(prise(NOW, 'Vitamine D', {}), med), true);
    assert.equal(isTakeOf({ ...prise(NOW, 'Vitamine D'), deleted_at: iso(NOW) }, med), false, 'supprimée');
    assert.equal(isTakeOf(ev('biberon', NOW, { ml: 60 }), med), false);
  });
  test('takesOnDay : même jour de Paris, futur exclu, saisie en cours de vérification exclue', () => {
    const med = { reminderId: VITD.id, nom: VITD.label };
    const p1 = prise(at(10, 9, 2), 'Vitamine D', { reminder_id: VITD.id });
    const p2 = prise(at(10, 0, 30), 'vitamine d');        // ce jour-là à Paris (23:30 UTC la veille)
    const hier = prise(at(9, 23, 50), 'Vitamine D');
    const ids = takesOnDay([p1, p2, hier], med, NOW, NOW).map((e) => e.id);
    assert.deepEqual(ids, [p2.id, p1.id]);
    assert.deepEqual(takesOnDay([p1, p2], med, NOW, NOW, p1.id).map((e) => e.id), [p2.id]);
    assert.equal(sameParisDay(at(10, 0, 30), at(10, 23, 59)), true);
  });
});

describe('rappels', () => {
  test('activeReminders : actifs du bébé, rangés par heure', () => {
    assert.deepEqual(activeReminders([FER, OFF, VITD], 'b1').map((r) => r.id), [VITD.id, FER.id]);
    assert.deepEqual(activeReminders([{ ...VITD, baby_id: 'b2' }], 'b1'), []);
  });
  test('reminderStatus : à venir, dû (bandeau), donné, pas aujourd\'hui', () => {
    assert.equal(reminderStatus(VITD, [], at(10, 8, 59)).state, 'a-venir');
    assert.equal(reminderStatus(VITD, [], at(10, 9, 0)).state, 'du');
    const donne = prise(at(10, 9, 2), 'Vitamine D', { reminder_id: VITD.id });
    const st = reminderStatus(VITD, [donne], NOW);
    assert.equal(st.state, 'donne');
    assert.equal(st.takes[0].id, donne.id);
    // Donnée AVANT l'heure du rappel (8:30) : le rappel du jour est fait.
    assert.equal(reminderStatus(VITD, [prise(at(10, 8, 30), 'vitamine d')], NOW).state, 'donne');
    const saute = ev('rappel_saute', at(10, 10), { reminder_id: VITD.id });
    assert.equal(reminderStatus(VITD, [saute], NOW).state, 'saute');
    // Un « Pas aujourd'hui » d'hier, ou retiré, ne compte pas.
    assert.equal(reminderStatus(VITD, [ev('rappel_saute', at(9, 10), { reminder_id: VITD.id })], NOW).state, 'du');
    assert.equal(reminderStatus(VITD, [{ ...saute, deleted_at: iso(NOW) }], NOW).state, 'du');
    // La prise d'hier ne vaut pas pour aujourd'hui.
    assert.equal(reminderStatus(VITD, [prise(at(9, 9, 5), 'Vitamine D', { reminder_id: VITD.id })], NOW).state, 'du');
  });
  test('dueReminders : seuls les rappels actifs dont l\'heure est passée et rien n\'est noté', () => {
    const events = [prise(at(10, 9, 5), 'Vitamine D', { reminder_id: VITD.id })];
    assert.deepEqual(dueReminders([VITD, FER, OFF], events, NOW, 'b1').map((s) => s.reminder.id), []);
    assert.deepEqual(dueReminders([VITD, FER, OFF], events, at(10, 18, 5), 'b1').map((s) => s.reminder.id), [FER.id]);
    assert.deepEqual(dueReminders([VITD, FER, OFF], [], at(10, 18, 5), 'b1').map((s) => s.reminder.id), [VITD.id, FER.id]);
  });
});

describe('dernières prises', () => {
  test('medicationSummary : un groupe par rappel (même sans prise) et par nom ; prises du jour comptées', () => {
    const v1 = prise(at(10, 9, 2), 'Vitamine D', { reminder_id: VITD.id }, { created_by: 'maman' });
    const v2 = prise(at(10, 11, 0), 'vitamine d', {}, { created_by: 'mamie' }); // à la main, hors ligne
    const doli = prise(at(10, 12, 0), 'Doliprane', { dose: '2,5 ml' });
    const doli2 = prise(at(10, 14, 0), 'doliprane');
    const vieux = prise(NOW - 3 * DAY, 'Sirop');
    const rows = medicationSummary([v1, v2, doli, doli2, vieux], [VITD, FER, OFF], NOW, { sinceMs: NOW - DAY, babyId: 'b1' });
    const by = Object.fromEntries(rows.map((r) => [r.key, r]));
    assert.equal(by['r:r-vitd'].last.id, v2.id, 'dernière prise par nom rattachée au rappel');
    assert.equal(by['r:r-vitd'].today, 2, '2 prises aujourd\'hui');
    assert.equal(by['r:r-fer'].last, null, 'rappel actif sans prise : affiché');
    assert.equal(by['n:doliprane'].today, 2);
    assert.equal(by['n:doliprane'].nom, 'doliprane', 'le nom de la dernière prise');
    assert.equal(by['n:sirop'], undefined, 'hors de la fenêtre');
    assert.equal(by['r:r-off'], undefined, 'rappel inactif');
    assert.deepEqual(rows.map((r) => r.key), ['n:doliprane', 'r:r-vitd', 'r:r-fer']);
    // Sur 7 jours (écran Santé), le sirop revient.
    assert.ok(medicationSummary([vieux], [], NOW, { sinceMs: NOW - 7 * DAY }).some((r) => r.key === 'n:sirop'));
  });
  test('recentMedications : médicaments sans rappel des 7 derniers jours', () => {
    const v = prise(at(10, 9, 2), 'Vitamine D', { reminder_id: VITD.id });
    const s = prise(NOW - 2 * DAY, 'Sirop');
    const old = prise(NOW - 8 * DAY, 'Ancien sirop');
    assert.deepEqual(recentMedications([v, s, old], [VITD], NOW, 7, 'b1').map((r) => r.nom), ['Sirop']);
  });
});

describe('RDV et soins', () => {
  const futur = ev('rdv', at(12, 10, 30), { categorie: 'pediatre' });
  const loin = ev('rdv', at(20, 9, 0), { categorie: 'vaccin' });
  const passe = ev('rdv', at(8, 14, 0), { categorie: 'pmi' });

  test('nextRdv : le plus proche dans les 7 jours, jamais un passé', () => {
    assert.equal(nextRdv([loin, futur, passe], NOW).id, futur.id);
    assert.equal(nextRdv([loin, passe], NOW), null);
    assert.deepEqual(upcomingRdvs([loin, futur, passe], NOW).map((e) => e.id), [futur.id, loin.id]);
  });
  test('formatRdvWhen : aujourd\'hui, demain, jour de la semaine, date', () => {
    assert.equal(formatRdvWhen(at(10, 17, 0), NOW), "aujourd'hui 17:00");
    assert.equal(formatRdvWhen(at(11, 10, 30), NOW), 'demain 10:30');
    assert.equal(formatRdvWhen(at(12, 10, 30), NOW), 'samedi 10:30');
    assert.match(formatRdvWhen(at(20, 9, 0), NOW), /^dimanche 20 déc\.? 09:00$/);
  });
  test('lastSoin et daysAgoLabel : « Dernier bain : il y a 2 j »', () => {
    const b1 = ev('soin', at(8, 19), { soin: 'bain' });
    const c1 = ev('soin', at(10, 9), { soin: 'cordon' });
    assert.equal(lastSoin([b1, c1], 'bain', NOW).id, b1.id);
    assert.equal(lastSoin([b1, c1], 'ongles', NOW), null);
    assert.equal(sp(daysAgoLabel(at(8, 19), NOW)), 'il y a 2 j');
    assert.equal(daysAgoLabel(at(9, 23, 59), NOW), 'hier');
    assert.equal(daysAgoLabel(at(10, 0, 1), NOW), "aujourd'hui");
  });
  test('describeEvent : titres et détails des nouveaux types', () => {
    assert.equal(sp(describeEvent(ev('temperature', NOW, { celsius: 38.2 }), NOW).detail), '38,2 °C');
    assert.deepEqual(describeEvent(prise(NOW, 'Vitamine D'), NOW), { title: 'Vitamine D', detail: '1 goutte' });
    assert.deepEqual(describeEvent(ev('soin', NOW, { soin: 'bain' }), NOW), { title: 'Bain', detail: '' });
    assert.equal(describeEvent(futur, NOW).title, 'RDV pédiatre');
    assert.equal(describeEvent(ev('rappel_saute', NOW, { reminder_id: VITD.id }), NOW, [], [VITD]).title, "Vitamine D : pas aujourd'hui");
    assert.equal(describeEvent(ev('rappel_saute', NOW, { reminder_id: 'x' }), NOW).title, "Rappel : pas aujourd'hui");
  });
});

describe('les RDV futurs et les « Pas aujourd\'hui » n\'entrent dans aucun calcul existant', () => {
  // Une semaine ordinaire…
  const base = [
    ev('couche', at(10, 8), { pipi: true, caca: false }),
    ev('biberon', at(10, 9), { ml: 90, lait: 'infantile' }),
    ev('sommeil', at(10, 10), { kind: 'sieste', kind_manuel: false }, { ended_at: iso(at(10, 11)) }),
  ];
  // … plus des RDV à venir (aujourd'hui 17:00, demain, dans 10 jours), un « Pas aujourd'hui »
  // et des saisies santé passées.
  const extra = [
    ev('rdv', at(10, 17), { categorie: 'pediatre' }),
    ev('rdv', at(11, 9), { categorie: 'vaccin' }),
    ev('rdv', at(20, 9), { categorie: 'pmi' }),
    ev('rappel_saute', at(10, 9, 30), { reminder_id: VITD.id }),
  ];
  const all = [...base, ...extra];

  test('résumé 24 h de l\'accueil', () => {
    assert.deepEqual(summary24h(all, NOW), summary24h(base, NOW));
  });
  test('récapitulatif de la journée, et la journée elle-même (un RDV apparaît une fois passé)', () => {
    const day = parisDay(NOW);
    assert.deepEqual(daySummary(all, day, NOW), daySummary(base, day, NOW));
    const shown = dayLines(all, dayBounds(day), NOW).map((l) => l.event.type);
    assert.ok(!shown.includes('rdv'), 'RDV de 17:00 pas encore passé');
    assert.ok(dayLines(all, dayBounds(day), at(10, 17, 30)).some((l) => l.event.type === 'rdv'), 'visible une fois passé');
    assert.ok(shown.includes('rappel_saute'), "« Pas aujourd'hui » affiché dans la journée");
  });
  test('stats sur 7 jours (repas, sommeil, couches)', () => {
    assert.deepEqual(mealStats(all, NOW), mealStats(base, NOW));
    assert.deepEqual(sleepStats(all, NOW, '20:00', '07:00'), sleepStats(base, NOW, '20:00', '07:00'));
    assert.deepEqual(diaperStats(all, NOW), diaperStats(base, NOW));
  });
  test('« Qui a fait quoi »', () => {
    assert.deepEqual(whoDidWhat(all, NOW), whoDidWhat(base, NOW));
  });
  test('date de la première saisie : avec l\'heure actuelle, un RDV futur ne compte pas', () => {
    const seul = [ev('rdv', at(12, 10), { categorie: 'pediatre' })];
    assert.equal(firstEventMs(seul, NOW), null, 'RDV futur seul : aucune saisie');
    assert.equal(firstEventMs(seul), at(12, 10), 'sans heure actuelle : comportement historique');
    assert.equal(firstEventMs([ev('rappel_saute', at(1, 9), { reminder_id: VITD.id }), ...base], NOW), at(10, 8),
      "un « Pas aujourd'hui » n'est pas une donnée sur le bébé");
    assert.equal(firstEventMs(all, NOW), at(10, 8));
  });
  test('dernier repas, dernière couche, dernier sommeil : inchangés', () => {
    for (const t of ['tetee', 'biberon', 'couche', 'sommeil']) {
      assert.equal(lastEvent(all, t)?.id, lastEvent(base, t)?.id);
    }
  });
});
