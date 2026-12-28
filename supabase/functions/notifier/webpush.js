// Clea & Nous — envoi d'une notification Web Push, avec Web Crypto seulement (aucune dépendance).
// Chiffrement « aes128gcm » (RFC 8291 et 8188) : seul le téléphone peut lire le message, ni Apple ni
// Google. Identité du serveur : VAPID (RFC 8292). Tourne dans Deno (Edge Function) et dans Node
// (tests/webpush.test.js, avec le vecteur de test du RFC).

const enc = new TextEncoder();
const P256 = { name: 'ECDH', namedCurve: 'P-256' };

export function b64u(buf) {
  let s = '';
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function unb64u(text) {
  const s = atob(String(text).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/** Clé publique (65 octets, base64url) et privée (32 octets) → JWK, la seule forme que Web Crypto importe. */
export function jwk(publicKey, privateKey) {
  const p = unb64u(publicKey);
  if (p.length !== 65 || p[0] !== 4) throw new Error('Clé publique invalide');
  return { kty: 'EC', crv: 'P-256', x: b64u(p.slice(1, 33)), y: b64u(p.slice(33)), d: privateKey, ext: true };
}

/**
 * Corps chiffré d'un message pour un abonnement.
 * @param {string} text
 * @param {{ p256dh: string, auth: string }} sub clés de l'abonnement (base64url)
 * @param {{ salt?: Uint8Array, keys?: CryptoKeyPair }} [fixed] valeurs imposées, pour les tests
 * @returns {Promise<Uint8Array>}
 */
export async function encrypt(text, { p256dh, auth }, { salt, keys } = {}) {
  salt ??= crypto.getRandomValues(new Uint8Array(16));
  keys ??= await crypto.subtle.generateKey(P256, true, ['deriveBits']);
  const uaPublic = unb64u(p256dh);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, P256, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, keys.privateKey, 256));

  const ikm = await hkdf(unb64u(auth), secret, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  // 0x02 : dernier (et seul) enregistrement, sans bourrage.
  const body = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(enc.encode(text), new Uint8Array([2])));
  // En-tête : sel (16), taille d'enregistrement 4096 (4), longueur de la clé (1), clé publique (65).
  return concat(salt, new Uint8Array([0, 0, 16, 0, asPublic.length]), asPublic, new Uint8Array(body));
}

const tokens = new Map(); // jeton par service de push, gardé une heure (Apple refuse d'en changer trop souvent)

/** En-tête Authorization VAPID pour ce service de push. exp : 12 h (24 h au plus). */
export async function vapid(endpoint, { publicKey, privateKey, subject }, nowMs = Date.now()) {
  const aud = new URL(endpoint).origin;
  const hour = Math.floor(nowMs / 3_600_000);
  const id = `${aud} ${hour} ${publicKey}`;
  if (!tokens.has(id)) {
    const part = (o) => b64u(enc.encode(JSON.stringify(o)));
    const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud, exp: (hour + 12) * 3600, sub: subject })}`;
    const key = await crypto.subtle.importKey('jwk', jwk(publicKey, privateKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(unsigned));
    if (tokens.size > 50) tokens.clear();
    tokens.set(id, `vapid t=${unsigned}.${b64u(sig)}, k=${publicKey}`);
  }
  return tokens.get(id);
}

/**
 * Envoie une notification.
 * TTL : au-delà, une notification pas encore remise est jetée (jamais une vieille nouvelle).
 * Jamais d'en-tête Topic : Apple en refuse (400 BadWebPushTopic, 28 déc. 2026), et il ne servirait à
 * rien, le TTL étant plus court que l'écart entre deux rappels. C'est « tag », dans le message, qui
 * remplace la notification affichée.
 * @param {{ endpoint: string, p256dh: string, auth: string }} sub
 * @param {object} payload
 * @param {{ ttl: number, keys: object, fetch?: typeof fetch }} opts
 * @returns {Promise<{ statut: number|null, detail: string }>} statut null : pas de réponse
 */
export async function send(sub, payload, { ttl, keys, fetch: call = fetch }) {
  const headers = {
    'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
    TTL: String(ttl), Urgency: 'high',
    Authorization: await vapid(sub.endpoint, keys),
  };
  const body = await encrypt(JSON.stringify(payload), sub);
  try {
    const res = await call(sub.endpoint, { method: 'POST', headers, body, redirect: 'manual', signal: AbortSignal.timeout(10_000) });
    const detail = res.ok ? '' : (await res.text().catch(() => '')).slice(0, 200);
    return { statut: res.status, detail };
  } catch (err) {
    return { statut: null, detail: String(err?.message || err).slice(0, 200) };
  }
}
