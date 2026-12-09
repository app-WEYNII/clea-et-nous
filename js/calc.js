// Clea & Nous — calculs.
// Fonctions PURES uniquement : aucun accès au DOM ni au réseau.
// L'heure « courante » est toujours passée en paramètre (nowMs) : rien ne lit l'horloge ici.
// Testées par tests/calc.test.js (node --test).

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

const NBSP = ' ';
const TZ = 'Europe/Paris';

// ---------- horodatages ----------

/** Horodatage (ISO, éventuellement en microsecondes Postgres) → millisecondes. Fiable sur Safari. */
export const toMs = (iso) => Date.parse(String(iso).replace(/(\.\d{3})\d+/, '$1'));

const isLive = (e) => !e.deleted_at;

// ---------- sélection d'events ----------

/**
 * Event le plus récent (par started_at) parmi les types demandés, hors supprimés.
 * @param {object[]} events
 * @param {string|string[]} types
 * @returns {object|null}
 */
export function lastEvent(events, types) {
  const wanted = new Set([].concat(types));
  let best = null;
  for (const e of events) {
    if (!isLive(e) || !wanted.has(e.type)) continue;
    if (!best || toMs(e.started_at) > toMs(best.started_at)) best = e;
  }
  return best;
}

// ---------- résumé des 24 h glissantes (accueil) ----------

/**
 * Résumé des 24 dernières heures, glissantes : ]now - 24 h ; now].
 * Le sommeil compte au prorata de la partie comprise dans la fenêtre ; un sommeil
 * en cours (ended_at null) compte jusqu'à maintenant.
 * @returns {{ repas: number, tetees: number, biberons: number, biberonMl: number,
 *             pipis: number, cacas: number, tirages: number, tirageMl: number, sommeilMs: number }}
 */
export function summary24h(events, nowMs) {
  const from = nowMs - DAY;
  const s = { repas: 0, tetees: 0, biberons: 0, biberonMl: 0, pipis: 0, cacas: 0, tirages: 0, tirageMl: 0, sommeilMs: 0 };

  for (const e of events) {
    if (!isLive(e)) continue;
    const start = toMs(e.started_at);

    if (e.type === 'sommeil') {
      const end = e.ended_at ? toMs(e.ended_at) : nowMs;
      const overlap = Math.min(end, nowMs) - Math.max(start, from);
      if (overlap > 0) s.sommeilMs += overlap;
      continue;
    }

    if (start <= from || start > nowMs) continue;
    const d = e.data || {};
    switch (e.type) {
      case 'tetee': s.tetees++; break;
      case 'biberon': s.biberons++; s.biberonMl += Number(d.ml) || 0; break;
      case 'tirage': s.tirages++; s.tirageMl += Number(d.ml) || 0; break;
      case 'couche':
        if (d.pipi) s.pipis++;
        if (d.caca) s.cacas++;
        break;
      default: break;
    }
  }
  s.repas = s.tetees + s.biberons;
  return s;
}

// ---------- durées écoulées ----------

/**
 * Durée découpée pour l'affichage en gros chiffres.
 * 0–59 s → [] ; 12 min → [{n:'12',u:'min'}] ; 2 h 05 → [{n:'2',u:'h'},{n:'05',u:''}] ;
 * 27 h → [{n:'1',u:'j'},{n:'3',u:'h'}].
 * @returns {{ n: string, u: string }[]}
 */
export function elapsedParts(ms) {
  const totalMin = Math.floor(Math.max(0, ms) / MINUTE);
  if (totalMin < 1) return [];
  if (totalMin < 60) return [{ n: String(totalMin), u: 'min' }];
  const totalH = Math.floor(totalMin / 60);
  if (totalH < 24) {
    const m = totalMin % 60;
    return m ? [{ n: String(totalH), u: 'h' }, { n: String(m).padStart(2, '0'), u: '' }] : [{ n: String(totalH), u: 'h' }];
  }
  const days = Math.floor(totalH / 24);
  const h = totalH % 24;
  return h ? [{ n: String(days), u: 'j' }, { n: String(h), u: 'h' }] : [{ n: String(days), u: 'j' }];
}

/** « 2 h 05 », « 12 min », « 1 j 3 h » (espaces insécables) ; « moins d'une minute ». */
export function formatElapsed(ms) {
  const parts = elapsedParts(ms);
  if (!parts.length) return "moins d'une minute";
  return parts.map((p) => (p.u ? `${p.n}${NBSP}${p.u}` : p.n)).join(NBSP);
}

/** « à l'instant » ou « il y a 2 h 05 ». */
export function relativeLabel(ms) {
  return ms < MINUTE ? "à l'instant" : `il y a ${formatElapsed(ms)}`;
}

/**
 * Niveau d'alerte du temps depuis le dernier repas.
 * calme → ambre 30 min avant le seuil → rouge à partir du seuil (feeding_alert_hours).
 * @returns {'calm'|'warn'|'alert'}
 */
export function feedingLevel(elapsedMs, alertHours) {
  const alert = Number(alertHours) * HOUR;
  if (!(alert > 0)) return 'calm';
  if (elapsedMs >= alert) return 'alert';
  if (elapsedMs >= Math.max(0, alert - 30 * MINUTE)) return 'warn';
  return 'calm';
}

// ---------- heure de Paris ----------

const partsFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ, hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

/** Composantes de l'heure murale à Paris. */
export function parisParts(ms) {
  const p = Object.fromEntries(partsFmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second };
}

// Décalage de Paris par rapport à UTC à un instant donné (+1 h l'hiver, +2 h l'été).
function parisOffset(ms) {
  const p = parisParts(ms);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
}

/** Heure murale de Paris → instant UTC (ms). Gère les changements d'heure. */
export function parisWallToMs(y, mo, d, h, mi) {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const off = parisOffset(guess);
  let t = guess - off;
  const off2 = parisOffset(t);
  if (off2 !== off) t = guess - off2;
  return t;
}

const clockFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, day: '2-digit', month: '2-digit' });

/** « 23:40 » (heure de Paris). */
export const formatClock = (ms) => clockFmt.format(new Date(ms));

/** « à 23:40 », « hier à 23:40 » ou « le 07/12 à 23:40 », selon le jour calendaire de Paris. */
export function formatWhen(ms, nowMs) {
  const a = parisParts(ms);
  const b = parisParts(nowMs);
  const dayIndex = (p) => Date.UTC(p.y, p.mo - 1, p.d) / DAY;
  const diff = dayIndex(b) - dayIndex(a);
  if (diff === 0) return `à ${formatClock(ms)}`;
  if (diff === 1) return `hier à ${formatClock(ms)}`;
  return `le ${dayFmt.format(new Date(ms))} à ${formatClock(ms)}`;
}

/**
 * Instant correspondant à « HH:MM » le plus récent qui ne soit pas dans le futur
 * (aujourd'hui, ou hier si l'heure n'est pas encore passée). Heure de Paris.
 * @returns {number|null} null si l'heure est mal formée
 */
export function atClockTime(nowMs, hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm).trim());
  if (!m || +m[1] > 23 || +m[2] > 59) return null;
  const p = parisParts(nowMs);
  let t = parisWallToMs(p.y, p.mo, p.d, +m[1], +m[2]);
  if (t > nowMs) {
    const prev = new Date(Date.UTC(p.y, p.mo - 1, p.d - 1));
    t = parisWallToMs(prev.getUTCFullYear(), prev.getUTCMonth() + 1, prev.getUTCDate(), +m[1], +m[2]);
  }
  return t;
}

/**
 * La plage nuit du foyer contient-elle cet instant ? (heure de Paris)
 * @param {string} nightStart « 20:00 » ou « 20:00:00 »
 * @param {string} nightEnd   « 07:00 » ; la plage peut passer minuit
 */
export function isNightTime(nowMs, nightStart, nightEnd) {
  const toMin = (t) => { const [h, mi] = String(t).split(':').map(Number); return h * 60 + mi; };
  const p = parisParts(nowMs);
  const now = p.h * 60 + p.mi;
  const s = toMin(nightStart);
  const e = toMin(nightEnd);
  if (s === e) return false;
  return s < e ? now >= s && now < e : now >= s || now < e;
}

// ---------- libellés ----------

/** « pipi », « caca », « pipi + caca ». */
export function describeCouche(data = {}) {
  if (data.pipi && data.caca) return 'pipi + caca';
  if (data.caca) return 'caca';
  if (data.pipi) return 'pipi';
  return 'couche sèche';
}

/** Sein du tire-lait : « sein gauche », « sein droit », « 2 seins ». */
export function describeSein(sein) {
  return { G: 'sein gauche', D: 'sein droit', 2: '2 seins' }[sein] || '';
}

/** « 1 pipi », « 3 pipis », « 0 pipi » (règle française : singulier pour 0 et 1). */
export function plural(n, singular, pluralForm = `${singular}s`) {
  return `${n}${NBSP}${n >= 2 ? pluralForm : singular}`;
}

/** Durée de sommeil courte : « 7 h 40 », « 45 min », « 0 min ». */
export function formatDuration(ms) {
  const totalMin = Math.round(Math.max(0, ms) / MINUTE);
  if (totalMin < 60) return `${totalMin}${NBSP}min`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m ? `${h}${NBSP}h${NBSP}${String(m).padStart(2, '0')}` : `${h}${NBSP}h`;
}
