// Clea & Nous — v34 : la ligne de rappel de l'accueil. « Pas encore » la replie jusqu'au créneau suivant.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { MINUTE, parisWallToMs, nextSlotMs, laterHides, reminderLine, dueReminders, formatClock } from '../js/calc.js';

const at = (mo, d, h, mi = 0) => parisWallToMs(2026, mo, d, h, mi);
const r = (id, time, extra = {}) => ({ id, baby_id: 'b1', label: id, time_of_day: `${time}:00`, active: true, repeat_hours: 2, end_time: '22:00:00', ...extra });
const VITD = r('vitd', '08:00');

describe('créneau suivant (les heures des notifications)', () => {
  test('toutes les 2 h de 8 h à 22 h ; pile sur un créneau : le suivant', () => {
    const next = (h, mi) => nextSlotMs(VITD, at(12, 10, h, mi));
    assert.equal(next(7, 59), at(12, 10, 8));
    assert.equal(next(8, 0), at(12, 10, 10));
    assert.equal(next(13, 12), at(12, 10, 14));
    assert.equal(next(21, 59), at(12, 10, 22));
  });
  test('après le dernier créneau, ou sans répétition : demain matin', () => {
    assert.equal(nextSlotMs(VITD, at(12, 10, 22, 0)), at(12, 11, 8));
    assert.equal(nextSlotMs(r('x', '09:00', { repeat_hours: 0 }), at(12, 10, 9, 1)), at(12, 11, 9));
    assert.equal(nextSlotMs(VITD, at(12, 31, 23)), parisWallToMs(2027, 1, 1, 8, 0));
  });
  test('changements d\'heure : toujours l\'heure de Paris', () => {
    for (const [d, mo] of [[28, 3], [24, 10]]) { // la veille des deux dimanches
      const ms = nextSlotMs(VITD, at(mo, d, 22, 30));
      assert.equal(formatClock(ms), '08:00');
      assert.equal(ms, at(mo, d + 1, 8));
    }
  });
});

describe('« Pas encore »', () => {
  test('replié jusqu\'au créneau suivant, puis la ligne revient', () => {
    const tap = at(12, 10, 8, 20);
    assert.equal(laterHides(VITD, tap, tap), true);
    assert.equal(laterHides(VITD, tap, at(12, 10, 10) - 1), true);
    assert.equal(laterHides(VITD, tap, at(12, 10, 10)), false);
  });
  test('jamais touché, ou horloge du téléphone revenue en arrière : la ligne reste', () => {
    assert.equal(laterHides(VITD, undefined, at(12, 10, 9)), false);
    assert.equal(laterHides(VITD, at(12, 10, 9), at(12, 10, 8, 30)), false);
  });
  test('rappel changé entre-temps : les nouveaux créneaux comptent', () => {
    const tap = at(12, 10, 8, 20);
    assert.equal(laterHides({ ...VITD, repeat_hours: 1 }, tap, at(12, 10, 9)), false);
  });
});

describe('une seule ligne', () => {
  const NOW = at(12, 10, 12, 30);
  const [A, B, C] = [r('a', '08:00'), r('b', '09:00'), r('c', '10:00')];
  const line = (reminders, later = {}, front = null, now = NOW) => {
    const l = reminderLine(dueReminders(reminders, [], now, 'b1'), later, front, now);
    return [l.shown?.reminder.id ?? null, l.waiting.map((st) => st.reminder.id)];
  };
  test('rien de dû : ni ligne ni pastille ; un seul : la ligne', () => {
    assert.deepEqual(line([]), [null, []]);
    assert.deepEqual(line([r('soir', '18:00')]), [null, []]);
    assert.deepEqual(line([A]), ['a', []]);
  });
  test('plusieurs : le premier en ligne, les autres sur la pastille, aucun oublié', () => {
    assert.deepEqual(line([C, A, B]), ['a', ['b', 'c']]);
  });
  test('« Pas encore » ne replie que celui qu\'on voit : le suivant prend la ligne', () => {
    const tap = NOW - 5 * MINUTE;
    assert.deepEqual(line([A, B], { a: tap }), ['b', ['a']]);
    assert.deepEqual(line([A, B], { a: tap, b: tap }), [null, ['a', 'b']]);
  });
  test('un tap sur la pastille montre le premier de sa liste, et on fait le tour', () => {
    assert.deepEqual(line([A, B, C], {}, 'b'), ['b', ['c', 'a']]);
    assert.deepEqual(line([A, B, C], {}, 'c'), ['c', ['a', 'b']]);
  });
  test('celui qu\'on a redemandé est donné ou replié : la ligne passe au suivant', () => {
    assert.deepEqual(line([A], {}, 'b'), ['a', []]);
    assert.deepEqual(line([A, B], { b: NOW - MINUTE }, 'b'), ['a', ['b']]);
  });
});
