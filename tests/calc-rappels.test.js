// Clea & Nous — rappels : heures des notifications (Réglages), destination d'un tap. Le calcul des envois
// est en SQL (private.push_dues) : supabase/essais/notifications_essai_a_blanc.sql vérifie les mêmes heures.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reminderSlots, reminderHours, parseTarget, normName } from '../js/calc.js';

const sp = (s) => s.replace(/\u00a0/g, ' ');

describe('heures d\'un rappel', () => {
  test('8 h, 10 h, 12 h… jusqu\'à 22 h compris (réglage par défaut)', () => {
    assert.deepEqual(reminderSlots({ time_of_day: '08:00:00' }), ['08:00', '10:00', '12:00', '14:00', '16:00', '18:00', '20:00', '22:00']);
    assert.deepEqual(reminderSlots({ time_of_day: '08:00:00', repeat_hours: 2, end_time: '21:59:00' }).at(-1), '20:00');
  });
  test('1, 3, 4 h ; jamais ; début au quart d\'heure', () => {
    assert.deepEqual(reminderSlots({ time_of_day: '09:15', repeat_hours: 4, end_time: '19:00' }), ['09:15', '13:15', '17:15']);
    assert.equal(reminderSlots({ time_of_day: '08:00', repeat_hours: 1, end_time: '22:00' }).length, 15);
    assert.deepEqual(reminderSlots({ time_of_day: '08:00', repeat_hours: 0, end_time: '22:00' }), ['08:00']);
  });
  test('fin avant le début (rappel créé par une ancienne version à 23 h) : une seule ; sans heure : aucune', () => {
    assert.deepEqual(reminderSlots({ time_of_day: '23:00', repeat_hours: 2, end_time: '22:00' }), ['23:00']);
    assert.deepEqual(reminderSlots({ time_of_day: null }), []);
  });
  test('en mots', () => {
    assert.equal(sp(reminderHours({ time_of_day: '08:00:00', repeat_hours: 2, end_time: '22:00:00' })), 'chaque jour à 08:00, puis toutes les 2 h jusqu\'à 22:00');
    assert.equal(sp(reminderHours({ time_of_day: '08:00:00', repeat_hours: 0, end_time: '22:00:00' })), 'chaque jour à 08:00');
    assert.equal(sp(reminderHours({ time_of_day: '09:00:00' })), 'chaque jour à 09:00, puis toutes les 2 h jusqu\'à 22:00');
  });
});

test('destination d\'un tap : rappel ou RDV, avec un identifiant ; tout le reste est ignoré', () => {
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
  assert.deepEqual(parseTarget(`rappel:${id}`), { kind: 'rappel', id });
  assert.deepEqual(parseTarget(`rdv:${id}`), { kind: 'rdv', id });
  for (const bad of [null, '', 'rdv:', `autre:${id}`, `rdv:${id}x`, 'https://exemple.invalid/', `rdv:${id.toUpperCase()}`]) assert.equal(parseTarget(bad), null);
});

// La base compare les noms avec private.nom_normalise : ses jeux de caractères doivent rester ceux de JS.
test('nom de médicament : les expressions de schema.sql donnent le même résultat que normName', () => {
  const sql = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
  const [marks, spaces] = [...sql.match(/function private\.nom_normalise[\s\S]*?\$\$;/)[0].matchAll(/'(\[\\u[^']+\])'/g)].map((m) => new RegExp(m[1], 'g'));
  const asSql = (s) => s.normalize('NFD').replace(marks, '').toLowerCase().replace(spaces, '');
  for (const s of ['Vitamine D', '  VITAMINE\u00a0d ', 'Fer (Ferrostrane®)', 'Dolipràne', 'ÉLÉMENT ç Œ ß', 'ZYMAD 10 000', 'a\u202fb\tc', 'l^\u00b4e\u0301', '', '   ', 'Uvéstérol D']) {
    assert.equal(asSql(s), normName(s), JSON.stringify(s));
  }
  // Tout l'alphabet latin, caractère par caractère.
  for (let c = 1; c < 0x590; c++) assert.equal(asSql(`x${String.fromCharCode(c)}y`), normName(`x${String.fromCharCode(c)}y`), `U+${c.toString(16)}`);
});
