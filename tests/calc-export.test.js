// Clea & Nous — V2, bloc C : export JSON et « semaine pour le pédiatre ».
// Arbitrages du 10 déc. 2026 : export SANS saisies supprimées, réactions ni photo, AVEC
// notes, commentaires et réponses ; jamais d'e-mail ni d'identifiant de compte.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  HOUR, DAY, parisWallToMs, parisDay, buildExport, exportFileName, EXPORT_VERSION, periodEndMs, weekReport,
} from '../js/calc.js';

const iso = (ms) => new Date(ms).toISOString();
let seq = 0;
const ev = (type, startMs, data = {}, extra = {}) => ({
  id: `e${++seq}`, baby_id: 'b1', type, started_at: iso(startMs), ended_at: null, data, deleted_at: null, created_by: 'u-maman', ...extra,
});
const at = (d, h, mi = 0, mo = 12) => parisWallToMs(2026, mo, d, h, mi);
const NOW = at(10, 15);
const HH = { id: 'hh', name: 'Famille', night_start: '20:00:00', night_end: '07:00:00', feeding_alert_hours: 3 };
const MEMBERS = [
  { user_id: 'u-maman', role: 'parent', display_name: 'Maman', email: 'maman@example.invalid' },
  { user_id: 'u-papi', role: 'garde', display_name: 'Papi & Mamie' },
];
const BABY = { id: 'b1', household_id: 'hh', first_name: 'Cléa', birth_at: iso(at(1, 4, 30, 11)), birth_weight_g: 3250, birth_length_cm: 49.5, photo_path: 'hh/b1.jpg', photo_updated_at: iso(NOW) };
const REM = { id: 'r1', baby_id: 'b1', label: 'Vitamine D', dose: '1 goutte', time_of_day: '09:00:00', active: true };

describe('export JSON', () => {
  const couche = ev('couche', at(10, 8), { pipi: true, caca: false, commentaire: 'un peu rouge' });
  const note = ev('note', at(10, 9), { texte: 'Premier sourire', premiere_fois: true, photo_path: 'hh/notes/x.jpg' }, { created_by: 'u-papi' });
  const reponse = ev('reponse', at(10, 10), { cible: note.id, texte: 'Trop bien !' });
  const reaction = ev('reaction', at(10, 10), { cible: note.id, emoji: '❤️' });
  const supprimee = ev('biberon', at(10, 11), { ml: 90, lait: 'infantile' }, { deleted_at: iso(NOW) });
  const pesee = ev('croissance', at(9, 12), { poids_g: 3980 });
  const out = buildExport({ household: HH, members: MEMBERS, babies: [BABY], reminders: [REM], events: [note, reaction, couche, supprimee, reponse, pesee], nowMs: NOW });

  test('saisies : sans supprimées ni réactions ; notes, commentaires et réponses gardés ; triées', () => {
    assert.deepEqual(out.saisies.map((s) => s.type), ['croissance', 'couche', 'note', 'reponse']);
    assert.equal(out.saisies[1].data.commentaire, 'un peu rouge');
    assert.equal(out.saisies[3].data.cible, note.id, 'une réponse garde sa cible (les id sont exportés)');
    assert.equal(out.saisies[2].par, 'Papi & Mamie');
    assert.equal(out.saisies[2].bebe, 'Cléa');
  });
  test('ni photo, ni e-mail, ni identifiant de compte', () => {
    const text = JSON.stringify(out);
    assert.doesNotMatch(text, /photo|@example|u-maman|u-papi/);
    assert.deepEqual(out.membres, [{ nom: 'Maman', role: 'parent' }, { nom: 'Papi & Mamie', role: 'garde' }]);
    assert.deepEqual(out.bebes, [{ prenom: 'Cléa', naissance: BABY.birth_at, poids_naissance_g: 3250, taille_naissance_cm: 49.5 }]);
    assert.equal(out.saisies[2].data.texte, 'Premier sourire');
    assert.equal('photo_path' in out.saisies[2].data, false);
  });
  test('en-tête, foyer, rappels, nom du fichier', () => {
    assert.equal(out.application, 'Clea & Nous');
    assert.equal(out.format, EXPORT_VERSION);
    assert.equal(out.exporte_le, iso(NOW));
    assert.deepEqual(out.foyer, { nom: 'Famille', nuit_debut: '20:00:00', nuit_fin: '07:00:00', rappel_repas_heures: 3 });
    assert.deepEqual(out.rappels, [{ id: 'r1', bebe: 'Cléa', libelle: 'Vitamine D', dose: '1 goutte', heure: '09:00:00', repetition_heures: 2, heure_fin: '22:00', actif: true }]);
    assert.equal(exportFileName(NOW), 'clea-et-nous-2026-12-10.json');
    assert.equal(exportFileName(at(1, 0, 30, 1)), 'clea-et-nous-2026-01-01.json', 'jour de Paris, pas UTC');
  });
  test('la saisie d\'origine n\'est pas modifiée (photo retirée d\'une copie)', () => {
    assert.equal(note.data.photo_path, 'hh/notes/x.jpg');
  });
});

describe('semaine pour le pédiatre', () => {
  test('periodEndMs : aujourd\'hui → maintenant ; un jour passé → sa fin ; illisible → null', () => {
    assert.equal(periodEndMs('2026-12-10', NOW), NOW);
    assert.equal(periodEndMs('2026-12-31', NOW), NOW, 'jamais dans le futur');
    assert.equal(periodEndMs('2026-12-06', NOW), at(7, 0) - 1);
    assert.equal(periodEndMs('', NOW), null);
  });

  const events = [
    ev('biberon', at(10, 8), { ml: 90, lait: 'infantile' }),
    ev('biberon', at(9, 8), { ml: 120, lait: 'infantile' }),
    ev('couche', at(9, 9), { pipi: true, caca: true }),
    ev('biberon', at(3, 8), { ml: 60, lait: 'infantile' }), // hors période (7 jours : du 4 au 10)
    ev('temperature', at(8, 18), { celsius: 38.2 }),
    ev('temperature', at(2, 18), { celsius: 37 }), // hors période
    ev('medicament', at(9, 9), { nom: 'Vitamine D', dose: '1 goutte', reminder_id: 'r1' }),
    ev('croissance', at(9, 12), { poids_g: 3980 }),
    ev('rdv', at(12, 10, 30), { categorie: 'pediatre' }), // à venir (dans les 14 jours) : inclus
    ev('rdv', at(30, 10, 30), { categorie: 'vaccin' }), // trop loin : non
    ev('soin', at(7, 20), { soin: 'bain' }),
    ev('biberon', at(9, 20), { ml: 30, lait: 'infantile' }, { deleted_at: iso(NOW) }),
  ];
  const note = ev('note', at(9, 21), { texte: 'Très calme', premiere_fois: false });
  const rep = ev('reponse', at(9, 22), { cible: note.id, texte: 'Super' });
  const reac = ev('reaction', at(9, 22), { cible: note.id, emoji: '👍' });
  const commentee = ev('couche', at(8, 7), { pipi: true, commentaire: 'irritée' });
  const all = [...events, note, rep, reac, commentee];
  const r = weekReport(all, { endMs: NOW, nightStart: '20:00', nightEnd: '07:00', baby: BABY });

  test('7 jours calendaires se terminant aujourd\'hui ; totaux par jour (supprimées exclues)', () => {
    assert.equal(r.days.length, 7);
    assert.deepEqual(r.days[0].day, { y: 2026, mo: 12, d: 4 });
    assert.deepEqual(r.days[6].day, parisDay(NOW));
    assert.equal(r.days[5].biberonMl, 120);
    assert.equal(r.days[5].pipis, 1);
    assert.equal(r.days[5].cacas, 1);
    assert.equal(r.days[6].repas, 1);
    assert.equal(r.semaine.repas, 2);
    assert.equal(r.semaine.biberonMl, 210);
  });
  test('détail de la période : températures, prises, mesures, RDV (et à venir), soins', () => {
    assert.deepEqual(r.temperatures.map((e) => e.data.celsius), [38.2]);
    assert.equal(r.medicaments.length, 1);
    assert.equal(r.mesures.length, 1);
    assert.equal(r.croissance[0].last.value, 3980);
    assert.deepEqual(r.rdvs.map((e) => e.data.categorie), ['pediatre']);
    assert.equal(r.soins.length, 1);
  });
  test('notes et commentaires avec leurs réponses ; jamais de réaction', () => {
    assert.equal(r.notes.length, 1);
    assert.deepEqual(r.notes[0].reponses.map((e) => e.data.texte), ['Super']);
    assert.deepEqual(r.commentaires.map((c) => c.event.data.commentaire), ['irritée']);
    assert.equal(JSON.stringify(r).includes('👍'), false);
  });
  test('une semaine passée : 7 jours finissant le jour choisi', () => {
    const past = weekReport(all, { endMs: periodEndMs('2026-12-06', NOW), baby: BABY });
    assert.deepEqual(past.days[0].day, { y: 2026, mo: 11, d: 30 });
    assert.deepEqual(past.days[6].day, { y: 2026, mo: 12, d: 6 });
    assert.deepEqual(past.temperatures.map((e) => e.data.celsius), [37]);
    assert.equal(past.notes.length, 0);
    assert.equal(past.to - past.from <= 7 * DAY + HOUR, true);
  });
});
