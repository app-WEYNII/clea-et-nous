// Clea & Nous — ce que fait l'Edge Function « calendrier » : servir les RDV à venir du foyer à l'app
// Calendrier du téléphone, qui vient les relire toute seule (abonnement).
//   GET …/functions/v1/calendrier/<jeton>.ics
// L'app Calendrier ne sait pas se connecter : le secret est dans l'adresse (verify_jwt désactivé). La base
// ne garde que l'empreinte du jeton. Sans mot de passe, on n'y met que le titre et l'heure : jamais les
// notes, ni le prénom, ni qui l'a noté. Le titre d'un RDV « autre » est un texte écrit dans l'app
// (« ostéopathe ») : échappé et replié, il ne peut pas ajouter de ligne au fichier.
// Journaux : ce code n'y écrit ni l'adresse ni un RDV, mais Supabase y enregistre l'adresse complète de
// chaque appel, jeton compris. Ne jamais les recopier ; pour surveiller, lire status_code, pas l'adresse.

const HOUR = 60 * 60 * 1000;
const TITLES = { pediatre: 'RDV pédiatre', pmi: 'RDV PMI', vaccin: 'RDV vaccin' };

const icsDate = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

// Les heures sont en UTC : ce fuseau ne sert qu'à ce que le fichier reste valable sans aucun RDV
// (RFC 5545 : au moins un composant).
const TIMEZONE = [
  'BEGIN:VTIMEZONE', 'TZID:Europe/Paris',
  'BEGIN:DAYLIGHT', 'DTSTART:19960331T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
  'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'TZNAME:CEST', 'END:DAYLIGHT',
  'BEGIN:STANDARD', 'DTSTART:19961027T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
  'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'TZNAME:CET', 'END:STANDARD',
  'END:VTIMEZONE',
];

/**
 * « RDV pédiatre », « RDV ostéopathe » (« autre » avec precision, sans doubler un « RDV » déjà écrit),
 * « Rendez-vous ». La même règle que private.rdv_titre (schema.sql) et rdvTitle (calc.js).
 */
function rdvTitle(categorie, precision) {
  if (categorie !== 'autre') return TITLES[categorie] || 'Rendez-vous';
  const name = String(precision ?? '').trim().replace(/^(rdv|rendez[- ]vous)([ :-]+|$)/i, '').trim();
  return name ? `RDV ${name}` : 'Rendez-vous';
}

/**
 * Texte échappé (RFC 5545) : barre oblique inverse, point-virgule, virgule, et tout ce qu'un agenda pourrait
 * prendre pour une fin de ligne. Les autres caractères de contrôle, interdits, sont retirés. Comme icsText (calc.js).
 */
const escapeText = (s) => s.replace(/[\\;,]/g, '\\$&').replace(/\r\n|[\n\v\f\r\u0085\u2028\u2029]/g, '\\n').replace(/\p{Cc}/gu, '');

/** Ligne repliée à 75 octets, sans couper un caractère ; la suite commence par une espace. Comme icsFold (calc.js). */
function fold(line) {
  const size = (s) => new TextEncoder().encode(s).length;
  const parts = [''];
  for (const char of line) {
    if (size(parts.at(-1)) + size(char) > (parts.length > 1 ? 74 : 75)) parts.push('');
    parts[parts.length - 1] += char;
  }
  return parts.join('\r\n ');
}

/** Un RDV. Même identifiant que le fichier .ics d'un seul RDV (buildIcs, calc.js), même durée, même alerte. */
function rdvEvent({ id, categorie, precision, debut, modifie }) {
  const start = Date.parse(debut);
  const title = escapeText(rdvTitle(categorie, precision));
  const changed = icsDate(Date.parse(modifie));
  return [
    'BEGIN:VEVENT',
    `UID:${id}@clea-et-nous`,
    `DTSTAMP:${changed}`,
    `LAST-MODIFIED:${changed}`,
    `DTSTART:${icsDate(start)}`,
    `DTEND:${icsDate(start + HOUR)}`,
    `SUMMARY:${title}`,
    // L'iPhone peut retirer les alertes d'un abonnement : ce sont les notifications (v33) qui préviennent.
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${title}`, 'TRIGGER:-PT1H', 'END:VALARM',
    'END:VEVENT',
  ];
}

/** Le calendrier entier. Seul le titre d'un RDV est un texte libre. */
export function feed(rdvs) {
  return `${[
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Clea et Nous//RDV//FR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Clea & Nous',
    // Souhait de mise à jour : le téléphone reste libre de son rythme.
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
    ...TIMEZONE,
    ...rdvs.flatMap(rdvEvent),
    'END:VCALENDAR',
  ].map(fold).join('\r\n')}\r\n`;
}

/** Empreinte gardée en base : SHA-256 du jeton, en hexadécimal (la même que js/abonnement.js). */
async function fingerprint(token) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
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
  const answer = (status, body, headers = {}) => new Response(body, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', ...headers },
  });
  // En cas de panne, jamais un calendrier vide : le téléphone garde les RDV qu'il a, et revient plus tard.
  const later = (why) => { console.error('calendrier', why); return answer(503, 'Indisponible pour le moment.', { 'Retry-After': '600' }); };

  return async (req) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return answer(405, 'Lecture seule.', { Allow: 'GET, HEAD' });
    const token = /\/calendrier\/([0-9a-f]{64})\.ics$/.exec(new URL(req.url).pathname)?.[1];
    // Adresse mal formée, lien inconnu, remplacé, ou d'un compte qui n'est plus parent : la même réponse.
    const unknown = () => answer(404, "Ce lien n'existe pas ou a été remplacé.");
    if (!token) return unknown();
    try {
      const res = await call(`${env('SUPABASE_URL')}/rest/v1/rpc/calendrier_rdv`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...serviceHeaders(env) },
        body: JSON.stringify({ p_empreinte: await fingerprint(token) }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return later(`base : ${res.status}`);
      const rdvs = await res.json();
      if (rdvs === null) return unknown();
      return answer(200, feed(rdvs), {
        'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'inline; filename="clea-et-nous.ics"',
      });
    } catch (err) {
      return later(err?.name || 'erreur');
    }
  };
}
