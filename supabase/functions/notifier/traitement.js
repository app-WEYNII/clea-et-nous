// Clea & Nous — ce que fait l'Edge Function « notifier ». Deux appels seulement :
// 1. pg_cron (en-tête x-appel-secret) : prendre ce qui est à envoyer, l'envoyer, rendre compte ;
// 2. l'app, bouton « Envoyer un essai » (jeton du compte connecté) : une notification, vers l'abonnement
//    de CE téléphone et de CE compte. La base le vérifie (RLS), pas la fonction.
// verify_jwt est désactivé : pg_cron n'a pas de jeton, et chaque appel est vérifié ici ou par la base.
// Rien de personnel dans les journaux : ni titre, ni adresse d'abonnement.

import { send } from './webpush.js';

const APP = 'https://app-weynii.github.io/clea-et-nous/';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-supabase-api-version',
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Message envoyé au téléphone. Forme « déclarative » (web_push 8030) : l'iPhone sait l'afficher seul si le
 * service worker échoue ; ailleurs, c'est sw.js qui lit exactement le même contenu.
 */
export function message({ titre, texte = '', tag, ouvrir = '' }) {
  return {
    web_push: 8030,
    mutable: true,
    notification: {
      title: titre,
      ...(texte ? { body: texte } : {}),
      lang: 'fr',
      tag,
      navigate: ouvrir ? `${APP}?ouvrir=${encodeURIComponent(ouvrir)}` : APP,
      data: { ouvrir },
    },
  };
}

/** Topic : 32 caractères au plus, base64url. L'id du rappel ou du RDV, sans tirets, en fait 32. */
export const topicOf = (tag) => String(tag).replace(/[^A-Za-z0-9]/g, '').slice(-32);

/** VAPID_KEYS = « <publique>.<privée> », en un seul secret : les deux ne peuvent pas être dépareillées. */
export function readKeys(value) {
  const [publicKey, privateKey] = String(value || '').trim().split('.');
  if (!/^[A-Za-z0-9_-]{87}$/.test(publicKey || '') || !/^[A-Za-z0-9_-]{43}$/.test(privateKey || '')) return null;
  return { publicKey, privateKey, subject: APP };
}

/** Clé du serveur : la nouvelle (sb_secret_…, en-tête apikey seul) ou l'ancienne (JWT, les deux en-têtes). */
function serviceHeaders(env) {
  try {
    const key = JSON.parse(env('SUPABASE_SECRET_KEYS') || '{}').default;
    if (key) return { apikey: key };
  } catch { /* format inattendu : on prend l'ancienne */ }
  const legacy = env('SUPABASE_SERVICE_ROLE_KEY');
  return { apikey: legacy, Authorization: `Bearer ${legacy}` };
}

/**
 * @param {{ env: (name: string) => string|undefined, fetch: typeof fetch }} deps
 * @returns {(req: Request) => Promise<Response>}
 */
export function createHandler({ env, fetch: call }) {
  const json = (status, body) => new Response(JSON.stringify(body), {
    status, headers: { ...CORS, 'Content-Type': 'application/json' },
  });
  const rest = (path, { headers, ...init } = {}) => call(`${env('SUPABASE_URL')}/rest/v1/${path}`, {
    ...init, headers: { 'Content-Type': 'application/json', ...headers },
  });
  const rpc = (name, body) => rest(`rpc/${name}`, { method: 'POST', headers: serviceHeaders(env), body: JSON.stringify(body) });

  /** Passage de pg_cron. */
  async function pass(secret, keys) {
    const taken = await rpc('push_prendre', { p_secret: secret });
    if (!taken.ok) {
      const refused = taken.status === 401 || taken.status === 403;
      return json(refused ? 401 : 502, { erreur: refused ? 'appel refusé' : `base : ${taken.status}` });
    }
    const rows = await taken.json();
    const results = await Promise.all(rows.map(async (r) => {
      // Une ligne qui fait échouer l'envoi (clé illisible) ne doit pas empêcher les autres.
      const out = await send(r, message(r), { ttl: r.ttl, topic: topicOf(r.tag), keys, fetch: call })
        .catch((err) => ({ statut: null, detail: String(err?.message || err) }));
      if (!(out.statut >= 200 && out.statut < 300)) console.warn('envoi', r.envoi, out.statut, out.detail);
      return { envoi: r.envoi, statut: out.statut, endpoint: r.endpoint };
    }));
    if (results.length) {
      const done = await rpc('push_resultats', { p_secret: secret, p_resultats: results });
      if (!done.ok) console.error('résultats non enregistrés', done.status);
    }
    return json(200, { envois: results.length, recus: results.filter((r) => r.statut >= 200 && r.statut < 300).length });
  }

  /** « Envoyer un essai ». */
  async function trial(req, keys) {
    const { appareil } = await req.json().catch(() => ({}));
    const authorization = req.headers.get('authorization') || '';
    if (!UUID.test(appareil || '') || !/^Bearer .+/.test(authorization)) return json(400, { erreur: 'demande' });
    const headers = { Authorization: authorization, apikey: req.headers.get('apikey') || '' };
    const found = await rest(`push_subscriptions?device_id=eq.${appareil}&select=endpoint,p256dh,auth`, { headers });
    if (!found.ok) return json(found.status === 401 ? 401 : 502, { erreur: 'compte' });
    const [sub] = await found.json();
    if (!sub) return json(404, { erreur: 'abonnement' });
    const out = await send(sub, message({
      titre: 'Les notifications marchent', texte: 'Essai envoyé depuis ce téléphone', tag: 'essai',
    }), { ttl: 60, topic: 'essai', keys, fetch: call });
    if (out.statut === 404 || out.statut === 410) {
      await rest(`push_subscriptions?device_id=eq.${appareil}`, { method: 'DELETE', headers });
      return json(200, { ok: false, erreur: 'expire' });
    }
    const ok = out.statut >= 200 && out.statut < 300;
    if (!ok) console.warn('essai', out.statut, out.detail);
    return json(200, ok ? { ok } : { ok, erreur: 'service', statut: out.statut });
  }

  return async (req) => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (req.method !== 'POST') return json(405, { erreur: 'méthode' });
    try {
      const keys = readKeys(env('VAPID_KEYS'));
      const secret = req.headers.get('x-appel-secret');
      if (secret !== null && !/^[0-9a-f]{64}$/.test(secret)) return json(401, { erreur: 'appel refusé' });
      // Avant toute réservation : sans clés, rien ne partirait et les créneaux seraient perdus.
      if (!keys) { console.error('VAPID_KEYS absent ou illisible'); return json(500, { erreur: 'cles' }); }
      return secret !== null ? await pass(secret, keys) : await trial(req, keys);
    } catch (err) {
      console.error('notifier', err?.message || err);
      return json(500, { erreur: 'interne' });
    }
  };
}
