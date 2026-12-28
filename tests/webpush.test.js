// Clea & Nous — notifications : chiffrement (vecteur du RFC 8291), jeton VAPID, et toute la fonction
// « notifier » avec une base et des services de push simulés. AUCUN envoi réel.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { b64u, unb64u, jwk, encrypt, vapid, send } from '../supabase/functions/notifier/webpush.js';
import { createHandler, message, readKeys } from '../supabase/functions/notifier/traitement.js';

const P256 = { name: 'ECDH', namedCurve: 'P-256' };
const RFC = {
  text: 'When I grow up, I want to be a watermelon',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  body: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};

/** Un téléphone de test : ses clés, et de quoi déchiffrer ce qu'il reçoit (l'autre moitié du RFC). */
async function phone(host = 'https://fcm.googleapis.com/fcm/send/') {
  const pair = await crypto.subtle.generateKey(P256, true, ['deriveBits']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const hkdf = async (salt, ikm, info, n) => new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info }, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
  const t = (s) => new TextEncoder().encode(s);
  return {
    endpoint: host + crypto.randomUUID(), p256dh: b64u(pub), auth: b64u(auth),
    async read(body) {
      const salt = body.slice(0, 16);
      const as = body.slice(21, 86);
      const secret = await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', as, P256, false, []) }, pair.privateKey, 256);
      const ikm = await hkdf(auth, new Uint8Array(secret), new Uint8Array([...t('WebPush: info\0'), ...pub, ...as]), 32);
      const cek = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, t('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['decrypt']);
      const iv = await hkdf(salt, ikm, t('Content-Encoding: nonce\0'), 12);
      const clear = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, cek, body.slice(86)));
      assert.equal(clear.at(-1), 2, 'fin du dernier enregistrement');
      return JSON.parse(new TextDecoder().decode(clear.slice(0, -1)));
    },
  };
}

async function vapidKeys() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKey = b64u(await crypto.subtle.exportKey('raw', pair.publicKey));
  const { d } = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { publicKey, privateKey: d, subject: 'https://exemple.invalid/', verifyKey: pair.publicKey };
}

describe('Web Push', () => {
  test('RFC 8291, exemple de la section 5 : le même résultat à l\'octet près', async () => {
    const keys = {
      publicKey: await crypto.subtle.importKey('raw', unb64u(RFC.asPublic), P256, true, []),
      privateKey: await crypto.subtle.importKey('jwk', jwk(RFC.asPublic, RFC.asPrivate), P256, true, ['deriveBits']),
    };
    const out = await encrypt(RFC.text, { p256dh: RFC.uaPublic, auth: RFC.auth }, { salt: unb64u(RFC.salt), keys });
    assert.equal(b64u(out), RFC.body);
  });

  test('sel et clés au hasard : deux envois du même texte diffèrent, le téléphone lit les deux (accents compris)', async () => {
    const p = await phone();
    const text = JSON.stringify({ a: "Vitamine D : pas encore notée aujourd'hui" });
    const [x, y] = [await encrypt(text, p), await encrypt(text, p)];
    assert.notEqual(b64u(x), b64u(y));
    assert.deepEqual(await p.read(x), JSON.parse(text));
    assert.deepEqual(await p.read(y), JSON.parse(text));
  });

  test('VAPID : jeton signé, destinataire = origine du service, valable moins de 24 h, gardé une heure', async () => {
    const keys = await vapidKeys();
    const now = Date.parse('2026-12-28T10:59:00Z');
    const header = await vapid('https://web.push.apple.com/abc/def', keys, now);
    const [, jwtText, k] = /^vapid t=([^,]+), k=(.+)$/.exec(header);
    assert.equal(k, keys.publicKey);
    const [h, c, s] = jwtText.split('.');
    assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { typ: 'JWT', alg: 'ES256' });
    const claims = JSON.parse(Buffer.from(c, 'base64url'));
    assert.equal(claims.aud, 'https://web.push.apple.com');
    assert.equal(claims.sub, keys.subject);
    assert.ok(claims.exp * 1000 > now + 10 * 3_600_000 && claims.exp * 1000 <= now + 24 * 3_600_000);
    assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, keys.verifyKey, unb64u(s), new TextEncoder().encode(`${h}.${c}`)));
    assert.equal(await vapid('https://web.push.apple.com/autre', keys, now + 30_000), header, 'même heure : même jeton');
    assert.notEqual(await vapid('https://web.push.apple.com/autre', keys, now + 120_000), header, 'heure suivante : nouveau jeton');
  });

  test('envoi : durée de vie, urgence ; pas de réponse → statut null, sans exception', async () => {
    const keys = await vapidKeys();
    const p = await phone();
    const calls = [];
    const ok = await send(p, { x: 1 }, { ttl: 600, keys, fetch: async (url, init) => { calls.push([url, init]); return new Response(null, { status: 201 }); } });
    assert.deepEqual(ok, { statut: 201, detail: '' });
    const [url, init] = calls[0];
    assert.equal(url, p.endpoint);
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'manual');
    assert.deepEqual([init.headers.TTL, init.headers.Urgency, init.headers['Content-Encoding']], ['600', 'high', 'aes128gcm']);
    const down = await send(p, { x: 1 }, { ttl: 600, keys, fetch: async () => { throw new Error('réseau'); } });
    assert.deepEqual(down, { statut: null, detail: 'réseau' });
  });
});

describe('fonction notifier', () => {
  const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const SECRET = 'ab'.repeat(32);
  const JWT = 'Bearer jeton-du-compte';

  /** Base et services de push simulés. push(endpoint) → code HTTP, ou une exception. */
  async function world({ rows = [], sub = null, push = () => 201, vapidValue, secretKeys = '{"default":"sb_secret_test"}' } = {}) {
    const keys = await vapidKeys();
    const log = { rpc: [], sent: [], deleted: 0, headers: [] };
    const handler = createHandler({
      env: (n) => ({ SUPABASE_URL: 'https://base.invalid', SUPABASE_SECRET_KEYS: secretKeys, SUPABASE_SERVICE_ROLE_KEY: 'ancienne', VAPID_KEYS: vapidValue ?? `${keys.publicKey}.${keys.privateKey}` })[n],
      fetch: async (url, init) => {
        if (url.startsWith('https://base.invalid/rest/v1/rpc/')) {
          const name = url.split('/').pop();
          const body = JSON.parse(init.body);
          log.rpc.push([name, body]);
          log.headers.push(init.headers);
          if (body.p_secret !== SECRET) return new Response('{}', { status: 403 });
          return name === 'push_prendre' ? Response.json(rows) : new Response(null, { status: 204 });
        }
        if (url.startsWith('https://base.invalid/rest/v1/push_subscriptions')) {
          if (init.headers.Authorization !== JWT) return new Response('{}', { status: 401 });
          if (init.method === 'DELETE') { log.deleted++; return new Response(null, { status: 204 }); }
          return Response.json(sub && url.includes(`device_id=eq.${ID}`) ? [sub] : []);
        }
        log.sent.push([url, init]);
        return new Response(null, { status: push(url) });
      },
    });
    const post = (headers, body = {}) => handler(new Request('https://f.invalid/notifier', { method: 'POST', headers, body: JSON.stringify(body) }));
    return { handler, post, log };
  }
  const row = (envoi, p, extra = {}) => ({
    envoi, endpoint: p.endpoint, p256dh: p.p256dh, auth: p.auth, tag: `rappel-${ID}`,
    titre: "Vitamine D : pas encore notée aujourd'hui", texte: 'Rappel de 10:00 · 1 goutte', ouvrir: `rappel:${ID}`, ttl: 600, ...extra,
  });

  test('passage : chaque téléphone reçoit son message ; les codes reviennent à la base', async () => {
    const [a, b, c] = [await phone(), await phone('https://web.push.apple.com/'), await phone()];
    const w = await world({
      rows: [row(1, a), row(2, b), row(3, c)],
      push: (url) => { if (url === b.endpoint) return 410; if (url === c.endpoint) throw new Error('coupé'); return 201; },
    });
    const res = await w.post({ 'x-appel-secret': SECRET });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { envois: 3, recus: 1 });
    const toA = w.log.sent.find(([url]) => url === a.endpoint)[1]; // envois simultanés : ordre quelconque
    assert.equal(toA.headers.TTL, '600');
    const got = await a.read(toA.body);
    assert.equal(got.web_push, 8030);
    assert.deepEqual(got.notification, {
      title: "Vitamine D : pas encore notée aujourd'hui", body: 'Rappel de 10:00 · 1 goutte', lang: 'fr', tag: `rappel-${ID}`,
      navigate: `https://app-weynii.github.io/clea-et-nous/?ouvrir=rappel%3A${ID}`, data: { ouvrir: `rappel:${ID}` },
    });
    assert.deepEqual(w.log.rpc[1], ['push_resultats', {
      p_secret: SECRET,
      p_resultats: [{ envoi: 1, statut: 201, endpoint: a.endpoint }, { envoi: 2, statut: 410, endpoint: b.endpoint }, { envoi: 3, statut: null, endpoint: c.endpoint }],
    }]);
    assert.deepEqual([w.log.headers[0].apikey, w.log.headers[0].Authorization], ['sb_secret_test', undefined]);
  });

  test('passage : une clé illisible n\'empêche pas les autres', async () => {
    const a = await phone();
    const w = await world({ rows: [row(1, { ...a, p256dh: 'illisible' }), row(2, a)] });
    assert.deepEqual(await (await w.post({ 'x-appel-secret': SECRET })).json(), { envois: 2, recus: 1 });
    assert.deepEqual(w.log.rpc[1][1].p_resultats.map((r) => r.statut), [null, 201]);
  });

  test('ancienne clé service_role si la nouvelle n\'existe pas', async () => {
    const w = await world({ secretKeys: '' });
    await w.post({ 'x-appel-secret': SECRET });
    assert.deepEqual([w.log.headers[0].apikey, w.log.headers[0].Authorization], ['ancienne', 'Bearer ancienne']);
  });

  test('mauvais secret, secret mal formé, ni secret ni compte : refusés, rien n\'est envoyé', async () => {
    const w = await world({ rows: [row(1, await phone())] });
    assert.equal((await w.post({ 'x-appel-secret': 'cd'.repeat(32) })).status, 401);
    assert.equal((await w.post({ 'x-appel-secret': 'court' })).status, 401);
    assert.equal((await w.post({ 'x-appel-secret': '' })).status, 401);
    assert.equal((await w.post({}, { appareil: ID })).status, 400);
    assert.equal((await w.post({ authorization: 'Bearer faux' }, { appareil: ID })).status, 401);
    assert.equal((await w.handler(new Request('https://f.invalid/', { method: 'GET' }))).status, 405);
    assert.equal(w.log.sent.length, 0);
  });

  test('clés VAPID absentes : rien n\'est réservé (les créneaux ne sont pas perdus)', async () => {
    for (const vapidValue of ['', 'abc', 'abc.def']) {
      const w = await world({ rows: [row(1, await phone())], vapidValue });
      const res = await w.post({ 'x-appel-secret': SECRET });
      assert.deepEqual([res.status, w.log.rpc.length, w.log.sent.length], [500, 0, 0]);
    }
  });

  test('essai : vers ce téléphone seulement, avec les droits du compte ; expiré → supprimé', async () => {
    const p = await phone();
    const w = await world({ sub: p });
    const res = await w.post({ authorization: JWT, apikey: 'publique' }, { appareil: ID });
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.deepEqual(await res.json(), { ok: true });
    assert.equal(w.log.sent[0][0], p.endpoint);
    assert.equal((await p.read(w.log.sent[0][1].body)).notification.title, 'Les notifications marchent');
    assert.equal(w.log.rpc.length, 0, 'aucun appel avec la clé du serveur');

    const gone = await world({ sub: p, push: () => 410 });
    assert.deepEqual(await (await gone.post({ authorization: JWT }, { appareil: ID })).json(), { ok: false, erreur: 'expire' });
    assert.equal(gone.log.deleted, 1);

    const none = await world();
    assert.equal((await none.post({ authorization: JWT }, { appareil: ID })).status, 404);
    const refused = await world({ sub: p, push: () => 403 });
    assert.deepEqual(await (await refused.post({ authorization: JWT }, { appareil: ID })).json(), { ok: false, erreur: 'service', statut: 403 });
  });

  // Apple refuse des Topic (400 BadWebPushTopic, essai réel du 28 déc. 2026) : on n'en envoie à personne.
  test('jamais d\'en-tête Topic, chez aucun service : essai, rappel, rendez-vous ; le tag reste dans le message', async () => {
    for (const service of ['https://web.push.apple.com/', 'https://fcm.googleapis.com/fcm/send/']) {
      const p = await phone(service);
      const essai = await world({ sub: p });
      await essai.post({ authorization: JWT }, { appareil: ID });
      const passage = await world({ rows: [row(1, p), row(2, p, { tag: `rdv-${ID}`, titre: 'Demain 10:30 · RDV pédiatre', texte: '', ouvrir: `rdv:${ID}`, ttl: 3600 })] });
      await passage.post({ 'x-appel-secret': SECRET });
      const sent = [...essai.log.sent, ...passage.log.sent];
      assert.equal(sent.length, 3);
      for (const [url, init] of sent) {
        assert.ok(url.startsWith(service));
        assert.equal(new Headers(init.headers).has('topic'), false, url);
        assert.ok(new Headers(init.headers).has('ttl'));
      }
      const tags = await Promise.all(sent.map(async ([, init]) => (await p.read(init.body)).notification.tag));
      assert.deepEqual(tags.sort(), ['essai', `rappel-${ID}`, `rdv-${ID}`]);
    }
  });

  test('requête préalable du navigateur (CORS)', async () => {
    const w = await world();
    const res = await w.handler(new Request('https://f.invalid/', { method: 'OPTIONS' }));
    assert.equal(res.status, 204);
    for (const h of ['authorization', 'apikey', 'content-type', 'x-client-info']) assert.ok(res.headers.get('access-control-allow-headers').includes(h));
  });

  test('clés : les deux ou rien ; message sans texte', () => {
    assert.equal(readKeys('x'), null);
    assert.equal('body' in message({ titre: 'Demain 10:30 · RDV pédiatre', tag: 'rdv-1' }).notification, false);
  });
});
