// Clea & Nous — bloc D4 : « Ajouter à mon agenda » (.ics, lien Android, lien Google Agenda).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  parisWallToMs, buildIcs, icsFold, icsText, icsDate, icsFileName, agendaTitle, googleCalendarUrl, androidCalendarIntent,
} from '../js/calc.js';

const at = (d, h, mi = 0, mo = 12, y = 2026) => parisWallToMs(y, mo, d, h, mi);
const rdv = (data, ms = at(30, 17, 15)) => ({
  id: '0b7e1c9a-1111-4222-8333-444455556666', type: 'rdv', started_at: new Date(ms).toISOString(), data,
});
const NOW = at(11, 15);
const bytes = (s) => new TextEncoder().encode(s).length;

describe('fichier .ics', () => {
  test('un VEVENT complet : UID, heures UTC, durée 1 h, alerte 1 h avant, CRLF', () => {
    const ics = buildIcs(rdv({ categorie: 'pediatre', notes: 'Vaccins des 2 mois' }), { babyName: 'Cléa', nowMs: NOW });
    const lines = ics.split('\r\n');
    assert.equal(lines.at(-1), '', 'se termine par CRLF');
    assert.ok(!/[^\r]\n/.test(ics), 'aucun LF seul');
    assert.deepEqual(lines.slice(0, 2), ['BEGIN:VCALENDAR', 'VERSION:2.0']);
    assert.ok(lines.includes('UID:0b7e1c9a-1111-4222-8333-444455556666@clea-et-nous'));
    assert.ok(lines.includes('DTSTART:20261230T161500Z'), '17:15 à Paris en hiver = 16:15 UTC');
    assert.ok(lines.includes('DTEND:20261230T171500Z'));
    assert.ok(lines.includes('DTSTAMP:20261211T140000Z'));
    assert.ok(lines.includes('SUMMARY:Cléa · RDV pédiatre'));
    assert.ok(lines.includes('DESCRIPTION:Vaccins des 2 mois'));
    assert.ok(lines.includes('TRIGGER:-PT1H'));
    assert.equal(lines.filter((l) => l === 'BEGIN:VEVENT').length, 1);
  });
  test('heure d\'été : 10:30 le 15 juin 2027 = 08:30 UTC', () => {
    assert.match(buildIcs(rdv({ categorie: 'pmi' }, at(15, 10, 30, 6, 2027)), { nowMs: NOW }), /DTSTART:20270615T083000Z/);
  });
  test('sans notes : pas de DESCRIPTION de l\'événement (seulement celle de l\'alerte)', () => {
    const ics = buildIcs(rdv({ categorie: 'vaccin' }), { babyName: 'Cléa', nowMs: NOW });
    assert.equal(ics.split('\r\n').filter((l) => l.startsWith('DESCRIPTION:')).length, 1);
  });
  test('échappement du texte', () => {
    assert.equal(icsText('a,b;c\\d\nligne 2'), 'a\\,b\\;c\\\\d\\nligne 2');
    const ics = buildIcs(rdv({ categorie: 'autre', notes: 'Apporter carnet, ordonnance; vaccins\nsalle 2' }), { nowMs: NOW });
    assert.match(ics, /DESCRIPTION:Apporter carnet\\, ordonnance\\; vaccins\\nsalle 2/);
  });
  test('lignes repliées à 75 octets, sans couper un caractère accentué', () => {
    const long = `DESCRIPTION:${'é'.repeat(100)}`;
    const folded = icsFold(long);
    const parts = folded.split('\r\n');
    assert.ok(parts.length > 1);
    for (const [i, p] of parts.entries()) {
      assert.ok(bytes(p) <= 75, `ligne ${i} : ${bytes(p)} octets`);
      if (i) assert.equal(p[0], ' ');
    }
    assert.equal(parts.map((p, i) => (i ? p.slice(1) : p)).join(''), long, 'dépliée = identique');
    assert.equal(icsFold('court'), 'court');
  });
  test('titre, date UTC, nom de fichier', () => {
    assert.equal(agendaTitle(rdv({ categorie: 'pmi' }), 'Cléa'), 'Cléa · RDV PMI');
    assert.equal(agendaTitle(rdv({ categorie: 'autre' }), 'Cléa'), 'Cléa · rendez-vous');
    assert.equal(agendaTitle(rdv({ categorie: 'autre' })), 'Rendez-vous');
    assert.equal(icsDate(Date.UTC(2026, 0, 2, 3, 4, 5)), '20260102T030405Z');
    assert.equal(icsFileName(rdv({ categorie: 'pediatre' }, at(1, 0, 30))), 'rdv-pediatre-2026-12-01.ics', 'jour de Paris');
  });
});

describe('liens d\'agenda', () => {
  test('Google Agenda : texte, dates UTC, fuseau, notes', () => {
    const u = new URL(googleCalendarUrl(rdv({ categorie: 'pediatre', notes: 'Vaccins' }), 'Cléa'));
    assert.equal(u.origin + u.pathname, 'https://calendar.google.com/calendar/render');
    assert.equal(u.searchParams.get('action'), 'TEMPLATE');
    assert.equal(u.searchParams.get('text'), 'Cléa · RDV pédiatre');
    assert.equal(u.searchParams.get('dates'), '20261230T161500Z/20261230T171500Z');
    assert.equal(u.searchParams.get('ctz'), 'Europe/Paris');
    assert.equal(u.searchParams.get('details'), 'Vaccins');
  });
  test('Android : intent ACTION_INSERT pré-rempli, repli sur Google Agenda', () => {
    const r = rdv({ categorie: 'pmi', notes: 'Pesée; questions' });
    const s = androidCalendarIntent(r, 'Cléa');
    assert.ok(s.startsWith('intent:#Intent;action=android.intent.action.INSERT;type=vnd.android.cursor.item/event;'));
    assert.ok(s.endsWith(';end'));
    const parts = Object.fromEntries(s.split(';').slice(1, -1).map((p) => { const i = p.indexOf('='); return [p.slice(0, i), p.slice(i + 1)]; }));
    assert.equal(Number(parts['l.beginTime']), at(30, 17, 15));
    assert.equal(Number(parts['l.endTime']), at(30, 18, 15));
    assert.equal(decodeURIComponent(parts['S.title']), 'Cléa · RDV PMI');
    assert.equal(decodeURIComponent(parts['S.description']), 'Pesée; questions', 'le « ; » est encodé : il ne coupe pas l\'intent');
    assert.equal(decodeURIComponent(parts['S.browser_fallback_url']), googleCalendarUrl(r, 'Cléa'));
  });
});
