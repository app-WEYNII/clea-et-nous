// Clea & Nous — v36 : l'abonnement au calendrier. La fonction « calendrier » (fichier servi, réponses) et le
// lien gardé par le téléphone (js/abonnement.js).
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createHandler, feed } from '../supabase/functions/calendrier/traitement.js';
import { buildIcs, agendaTitle, parisWallToMs } from '../js/calc.js';

const ID = '0b7e1c9a-1111-4222-8333-444455556666';
const TOKEN = 'ab'.repeat(32);
const sha = (s) => createHash('sha256').update(s).digest('hex');
const iso = (y, mo, d, h, mi) => new Date(parisWallToMs(y, mo, d, h, mi)).toISOString();
const rdv = (extra = {}) => ({ id: ID, categorie: 'pediatre', debut: iso(2026, 12, 30, 17, 15), modifie: '2026-12-28T10:20:30.123456+00:00', ...extra });
const lines = (ics) => ics.split('\r\n');

describe('fichier servi', () => {
  test('un RDV : titre, heures UTC, durée 1 h, dernière modification, alerte 1 h avant', () => {
    const l = lines(feed([rdv()]));
    for (const x of [`UID:${ID}@clea-et-nous`, 'SUMMARY:RDV pédiatre', 'DTSTART:20261230T161500Z', 'DTEND:20261230T171500Z',
      'DTSTAMP:20261228T102030Z', 'LAST-MODIFIED:20261228T102030Z', 'TRIGGER:-PT1H']) assert.equal(l.filter((y) => y === x).length, 1, x);
  });

  test('heure d\'été : 10:30 le 15 juin 2027 = 08:30 UTC ; les deux côtés du 28 mars 2027', () => {
    assert.match(feed([rdv({ debut: iso(2027, 6, 15, 10, 30) })]), /DTSTART:20270615T083000Z/);
    assert.match(feed([rdv({ debut: iso(2027, 3, 27, 9, 0) })]), /DTSTART:20270327T080000Z/);
    assert.match(feed([rdv({ debut: iso(2027, 3, 28, 9, 0) })]), /DTSTART:20270328T070000Z/);
  });

  test('titre et heure seulement, même si la base rendait autre chose', () => {
    const ics = feed([rdv({ notes: 'SECRET', commentaire: 'SECRET', first_name: 'SECRET', created_by: 'SECRET' })]);
    assert.doesNotMatch(ics, /SECRET/);
    const event = lines(ics).slice(lines(ics).indexOf('BEGIN:VEVENT'), lines(ics).indexOf('END:VEVENT') + 1);
    assert.deepEqual(event.map((l) => l.split(':')[0]), ['BEGIN', 'UID', 'DTSTAMP', 'LAST-MODIFIED', 'DTSTART', 'DTEND', 'SUMMARY',
      'BEGIN', 'ACTION', 'DESCRIPTION', 'TRIGGER', 'END', 'END']);
    assert.equal(event.find((l) => l.startsWith('DESCRIPTION')), 'DESCRIPTION:RDV pédiatre', 'celle de l\'alerte : le titre');
  });

  test('mêmes titres, identifiant, heures et alerte que le fichier d\'un seul RDV (calc.js)', () => {
    const known = ['pediatre', 'pmi', 'vaccin', 'autre'];
    for (const categorie of [...known, 'inconnue', null]) {
      const one = { id: ID, type: 'rdv', started_at: rdv().debut, data: { categorie: known.includes(categorie) ? categorie : 'autre' } };
      const mine = lines(feed([rdv({ categorie })]));
      assert.ok(mine.includes(`SUMMARY:${agendaTitle(one)}`), String(categorie));
      const single = lines(buildIcs(one)).filter((l) => /^(UID|DTSTART|DTEND|SUMMARY|DESCRIPTION|TRIGGER|ACTION|VERSION|PRODID)/.test(l));
      for (const l of single) assert.ok(mine.includes(l), l);
    }
  });

  test('forme : CRLF partout, 75 octets au plus par ligne, blocs bien fermés ; valable sans aucun RDV', () => {
    for (const ics of [feed([]), feed([rdv(), rdv({ id: ID.replace('0b', '1c'), categorie: 'autre' })])]) {
      assert.ok(ics.endsWith('END:VCALENDAR\r\n') && !/[^\r]\n/.test(ics));
      const open = [];
      for (const l of lines(ics).slice(0, -1)) {
        assert.ok(new TextEncoder().encode(l).length <= 75, l);
        if (l.startsWith('BEGIN:')) open.push(l.slice(6));
        if (l.startsWith('END:')) assert.equal(open.pop(), l.slice(4));
      }
      assert.equal(open.length, 0);
      assert.ok(lines(ics).includes('X-WR-CALNAME:Clea & Nous'));
    }
    assert.doesNotMatch(feed([]), /VEVENT/);
  });
});

describe('fonction calendrier', () => {
  const URL_OK = `https://f.invalid/calendrier/${TOKEN}.ics`;
  /** answer(empreinte) → ce que rend la base. */
  function world(answer = () => Response.json([rdv()]), secretKeys = '{"default":"sb_secret_test"}') {
    const calls = [];
    const handler = createHandler({
      env: (n) => ({ SUPABASE_URL: 'https://base.invalid', SUPABASE_SECRET_KEYS: secretKeys, SUPABASE_SERVICE_ROLE_KEY: 'ancienne' })[n],
      fetch: async (url, init) => { calls.push([url, init]); return answer(JSON.parse(init.body).p_empreinte); },
    });
    return { calls, get: (url = URL_OK, method = 'GET') => handler(new Request(url, { method })) };
  }

  test('lien valable : le calendrier ; la base ne reçoit que l\'empreinte, jamais le jeton', async () => {
    const w = world();
    const res = await w.get();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'text/calendar; charset=utf-8');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('access-control-allow-origin'), null, 'aucun site ne peut le lire');
    assert.equal(await res.text(), feed([rdv()]));
    const [[url, init]] = w.calls;
    assert.equal(url, 'https://base.invalid/rest/v1/rpc/calendrier_rdv');
    assert.equal(init.body, JSON.stringify({ p_empreinte: sha(TOKEN) }));
    assert.deepEqual([init.headers.apikey, init.headers.Authorization], ['sb_secret_test', undefined]);
    assert.ok(!JSON.stringify([url, init]).includes(TOKEN));
  });

  test('ancienne clé service_role si la nouvelle n\'existe pas', async () => {
    const w = world(undefined, '');
    await w.get();
    assert.deepEqual([w.calls[0][1].headers.apikey, w.calls[0][1].headers.Authorization], ['ancienne', 'Bearer ancienne']);
  });

  test('HEAD accepté ; le reste refusé, sans toucher à la base', async () => {
    const w = world();
    assert.equal((await w.get(URL_OK, 'HEAD')).status, 200);
    for (const m of ['POST', 'PUT', 'DELETE', 'OPTIONS']) assert.equal((await w.get(URL_OK, m)).status, 405, m);
    assert.equal(w.calls.length, 1);
  });

  test('lien inconnu ou remplacé, adresse mal formée : la même réponse 404 ; la base n\'est pas appelée pour rien', async () => {
    const w = world(() => Response.json(null));
    const unknown = await w.get();
    const said = [unknown.status, await unknown.text()];
    assert.equal(said[0], 404);
    assert.equal(w.calls.length, 1);
    for (const path of ['', '/', '/calendrier', '/calendrier/.ics', `/calendrier/${TOKEN}`, `/calendrier/${TOKEN.slice(1)}.ics`, `/calendrier/${TOKEN}0.ics`,
      `/calendrier/${TOKEN.toUpperCase()}.ics`, `/calendrier/${TOKEN}.ics/x`, `/calendrier/?jeton=${TOKEN}.ics`]) {
      const res = await w.get(`https://f.invalid${path}`);
      assert.deepEqual([res.status, await res.text()], said, path);
    }
    assert.equal(w.calls.length, 1);
  });

  test('base en panne : 503, jamais un calendrier vide qui effacerait les RDV du téléphone ; journal sans l\'adresse', async () => {
    const said = [];
    const { error } = console;
    console.error = (...a) => said.push(a.join(' '));
    try {
      for (const broken of [() => new Response('{}', { status: 500 }), () => new Response('{}', { status: 403 }), () => { throw new TypeError(`réseau ${TOKEN}`); },
        () => new Response('<html>'), () => Response.json({ surprise: true })]) {
        const res = await world(broken).get();
        assert.equal(res.status, 503);
        assert.ok(Number(res.headers.get('retry-after')) > 0);
        assert.doesNotMatch(await res.text(), /VCALENDAR/);
      }
    } finally { console.error = error; }
    assert.equal(said.length, 5);
    assert.ok(!said.join().includes(TOKEN));
  });
});

describe('lien gardé par le téléphone', async () => {
  // Une base minuscule : la ligne du compte, et des pannes à la demande.
  const db = { row: null, fail: null };
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const DOWN = { data: null, error: { message: 'fetch failed' }, status: 0 };
  const from = () => {
    const q = {
      select: () => q, eq: () => q,
      maybeSingle: async () => (db.fail === 'lecture' ? DOWN : { data: db.row, error: null, status: 200 }),
      upsert: async (row) => {
        if (db.fail === 'avant') return DOWN;
        if (db.fail === 'refus') return { data: null, error: { message: 'interdit' }, status: 403 };
        db.row = { token_hash: row.token_hash, created_at: '2026-12-29T10:00:00Z' };
        return db.fail === 'apres' ? DOWN : { data: null, error: null, status: 201 };
      },
    };
    return q;
  };
  globalThis.window = { supabase: { createClient: () => ({ from }) } };
  const { linkState, newLink, forgetLink, feedUrl, webcalUrl } = await import('../js/abonnement.js');
  const ctx = { userId: 'u1', householdId: 'h1' };
  beforeEach(() => { db.row = null; db.fail = null; store.clear(); });

  test('créer : 256 bits au hasard ; le serveur n\'a que l\'empreinte, la même que celle de la fonction', async () => {
    assert.deepEqual(await linkState(ctx), { state: 'aucun' });
    await newLink(ctx);
    const { state, token } = await linkState(ctx);
    assert.equal(state, 'ici');
    assert.match(token, /^[0-9a-f]{64}$/);
    assert.equal(db.row.token_hash, sha(token));
    await newLink(ctx);
    assert.notEqual((await linkState(ctx)).token, token, 'un nouveau à chaque fois');
  });

  test('adresses : la fonction les reconnaît ; webcal: ne change que le début', async () => {
    let asked = 0;
    const handler = createHandler({ env: () => 'x', fetch: async () => { asked++; return Response.json([]); } });
    assert.equal((await handler(new Request(feedUrl(TOKEN)))).status, 200);
    assert.equal(asked, 1);
    assert.equal(webcalUrl(TOKEN), feedUrl(TOKEN).replace('https://', 'webcal://'));
  });

  test('créé ou remplacé sur un autre téléphone, autre compte, déconnexion : « ailleurs », rien n\'est inventé', async () => {
    await newLink(ctx);
    const mine = db.row;
    assert.equal((await linkState({ ...ctx, userId: 'u2' })).state, 'ailleurs');
    assert.equal((await linkState({ ...ctx, householdId: 'h2' })).state, 'ailleurs');
    db.row = { ...mine, token_hash: sha('autre') };
    assert.deepEqual(await linkState(ctx), { state: 'ailleurs', createdAt: mine.created_at });
    db.row = mine;
    assert.equal((await linkState(ctx)).state, 'ici');
    forgetLink();
    assert.equal((await linkState(ctx)).state, 'ailleurs');
  });

  test('réponse perdue après l\'enregistrement : le nouveau lien est retrouvé', async () => {
    await newLink(ctx);
    const old = (await linkState(ctx)).token;
    db.fail = 'apres';
    await assert.rejects(newLink(ctx), /Pas de connexion/);
    db.fail = null;
    const now = await linkState(ctx);
    assert.equal(now.state, 'ici');
    assert.notEqual(now.token, old);
  });

  test('échecs répétés avant l\'enregistrement : l\'ancien lien, toujours valable, n\'est pas perdu', async () => {
    await newLink(ctx);
    const old = (await linkState(ctx)).token;
    for (const fail of ['avant', 'refus', 'avant']) { db.fail = fail; await assert.rejects(newLink(ctx)); }
    db.fail = 'lecture';
    await assert.rejects(linkState(ctx), /Pas de connexion/);
    db.fail = null;
    assert.equal((await linkState(ctx)).token, old);
  });

  test('stockage illisible : aucun plantage', async () => {
    await newLink(ctx);
    store.set('clea-et-nous-calendrier', '{oups');
    assert.equal((await linkState(ctx)).state, 'ailleurs');
  });
});
