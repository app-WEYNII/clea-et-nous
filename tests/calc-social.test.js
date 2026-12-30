// Clea & Nous — réponses et réactions : ignorées par tous les calculs, et leurs fonctions propres.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MINUTE, HOUR, parisWallToMs, parisDay, summary24h, daySummary, dayBounds, dayLines, lastEvent, firstEventMs,
  mealStats, sleepStats, diaperStats, whoDidWhat, nextBreast, ongoing,
  REACTIONS, SOCIAL_TYPES, isSocial, canReply, repliesOf, reactionsOf, ownReaction, replyCount, quotedReply,
} from '../js/calc.js';

const iso = (ms) => new Date(ms).toISOString();
let seq = 0;
const ev = (type, startMs, extra = {}) => ({
  id: `x${++seq}`, type, started_at: iso(startMs), ended_at: null, data: {}, deleted_at: null, ...extra,
});
const at = (d, h, mi = 0) => parisWallToMs(2026, 12, d, h, mi);
const NOW = at(10, 15);
const P = 'parent-1';
const G = 'garde-1';

// Une journée « normale »…
const base = [
  ev('couche', at(9, 8), { data: { pipi: true, caca: true }, created_by: P }),
  ev('biberon', at(10, 9), { data: { ml: 90 }, created_by: G }),
  ev('tetee', at(10, 12), { ended_at: iso(at(10, 12, 15)), created_by: P,
    data: { segments: [{ sein: 'G', start: iso(at(10, 12)), end: iso(at(10, 12, 15)) }] } }),
  ev('sommeil', at(10, 13), { ended_at: iso(at(10, 14)), data: { kind: 'sieste' }, created_by: P }),
];
const note = ev('note', at(10, 10), { data: { texte: 'Premier sourire' }, created_by: G });
// … et beaucoup d'échanges, y compris plus anciens et plus récents que tout le reste.
const social = [
  ev('reponse', at(3, 6), { data: { cible: note.id, texte: 'Trop mignon' }, created_by: P }),
  ev('reponse', at(10, 14, 59), { data: { cible: note.id, texte: 'Oui !' }, created_by: G }),
  ev('reaction', at(10, 14, 58), { data: { cible: note.id, emoji: '❤️' }, created_by: P }),
  ev('reaction', at(10, 14, 58), { data: { cible: base[1].id, emoji: '👍' }, created_by: P }),
  ev('reaction', at(10, 14, 57), { data: { cible: base[0].id, emoji: '😂' }, created_by: G }),
  // Un event social au type « déguisé » dans les champs regardés par les calculs :
  ev('reaction', at(10, 14, 50), { data: { cible: note.id, emoji: '🙏', ml: 500, pipi: true, segments: [] }, created_by: G }),
];
const plain = [...base, note];
const all = [...plain, ...social];

describe('les calculs ignorent les types reponse et reaction', () => {
  const night = ['20:00', '07:00'];

  test('résumé 24 h, journée, liste du jour', () => {
    assert.deepEqual(summary24h(all, NOW), summary24h(plain, NOW));
    const day = parisDay(NOW);
    assert.deepEqual(daySummary(all, day, NOW), daySummary(plain, day, NOW));
    assert.deepEqual(dayLines(all, dayBounds(day), NOW), dayLines(plain, dayBounds(day), NOW));
    assert.ok(dayLines(all, dayBounds(day), NOW).every((l) => !isSocial(l.event)));
  });

  test('dernier event, sein conseillé, en cours, première saisie', () => {
    assert.equal(lastEvent(all, ['reponse', 'reaction']), null, 'même demandé explicitement');
    assert.equal(lastEvent(all, ['couche', 'biberon', 'reaction']).id, base[1].id);
    assert.equal(nextBreast(all), nextBreast(plain));
    assert.equal(ongoing(all, 'reaction'), null);
    assert.equal(firstEventMs(all), firstEventMs(plain), 'la réponse du 3 ne recule pas la première saisie');
  });

  test('stats 7 jours et « Qui a fait quoi »', () => {
    assert.deepEqual(mealStats(all, NOW), mealStats(plain, NOW));
    assert.deepEqual(sleepStats(all, NOW, ...night), sleepStats(plain, NOW, ...night));
    assert.deepEqual(diaperStats(all, NOW), diaperStats(plain, NOW));
    assert.deepEqual(whoDidWhat(all, NOW, P), whoDidWhat(plain, NOW, P));
  });
});

describe('fil et réactions', () => {
  test('canReply : notes et saisies commentées seulement', () => {
    assert.equal(canReply(note), true);
    assert.equal(canReply(base[0]), false);
    assert.equal(canReply({ ...base[0], data: { ...base[0].data, commentaire: 'irritée' } }), true);
    assert.equal(canReply(null), false);
  });

  test('repliesOf : ordre chronologique, supprimées exclues', () => {
    const deleted = ev('reponse', at(10, 14), { data: { cible: note.id, texte: 'x' }, deleted_at: iso(NOW) });
    const other = ev('reponse', at(10, 14), { data: { cible: 'autre', texte: 'y' } });
    const r = repliesOf([...all, deleted, other], note.id);
    assert.deepEqual(r.map((e) => e.data.texte), ['Trop mignon', 'Oui !']);
    assert.equal(replyCount(all, note.id), 2);
  });

  test('reactionsOf : ordre fixe, une par personne et par émoji, les miennes marquées', () => {
    const doublon = ev('reaction', at(10, 14), { data: { cible: note.id, emoji: '❤️' }, created_by: P });
    const enAttente = ev('reaction', at(10, 14), { data: { cible: note.id, emoji: '❤️' } }); // pas encore de created_by
    const inconnue = ev('reaction', at(10, 14), { data: { cible: note.id, emoji: '🔥' }, created_by: G });
    const retiree = ev('reaction', at(10, 14), { data: { cible: note.id, emoji: '😮' }, created_by: G, deleted_at: iso(NOW) });
    const r = reactionsOf([...all, doublon, enAttente, inconnue, retiree], note.id, G);
    assert.deepEqual(r, [
      { emoji: '❤️', count: 2, users: [P, G], mine: true },
      { emoji: '🙏', count: 1, users: [G], mine: true },
    ]);
    assert.deepEqual(reactionsOf(all, 'rien', P), []);
  });

  test('ownReaction : la vivante, sinon la dernière retirée, sinon rien', () => {
    const live = ownReaction(all, note.id, '❤️', P);
    assert.equal(live.created_by, P);
    const gone = ev('reaction', at(10, 11), { data: { cible: note.id, emoji: '😢' }, created_by: P, deleted_at: iso(NOW) });
    assert.equal(ownReaction([...all, gone], note.id, '😢', P).id, gone.id);
    assert.equal(ownReaction(all, note.id, '😢', P), null);
    assert.equal(ownReaction(all, note.id, '❤️', G), null, 'celle d\'un autre ne compte pas');
  });

  test('les 6 émojis sont ceux autorisés par la base (schema.sql)', () => {
    assert.equal(REACTIONS.length, 6);
    assert.deepEqual([...SOCIAL_TYPES], ['reponse', 'reaction']);
    const sql = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
    const m = /data->>'emoji' in \(([^)]*)\)/.exec(sql);
    assert.ok(m, 'contrainte sur les émojis trouvée');
    assert.deepEqual(m[1].split(',').map((x) => x.trim().replace(/'/g, '')), REACTIONS);
  });

  test('quotedReply : le message cité, même supprimé ; rien sinon', () => {
    const [first, second] = repliesOf(all, note.id);
    const answer = ev('reponse', at(10, 15), { data: { cible: note.id, texte: 'Oui', reponse_a: first.id }, created_by: G });
    assert.equal(quotedReply([...all, answer], answer).id, first.id);
    assert.equal(quotedReply(all, second), null, 'pas de citation');
    const gone = { ...first, deleted_at: iso(NOW) };
    assert.equal(quotedReply([gone, answer], answer).id, first.id, 'citation d\'un message supprimé');
    const bad = ev('reponse', at(10, 15), { data: { cible: note.id, texte: 'x', reponse_a: note.id } });
    assert.equal(quotedReply(all, bad), null, 'seule une réponse peut être citée');
    // Une réponse à une réponse reste dans le fil à plat de la saisie
    assert.ok(repliesOf([...all, answer], note.id).some((r) => r.id === answer.id));
  });

  void MINUTE; void HOUR;
});
