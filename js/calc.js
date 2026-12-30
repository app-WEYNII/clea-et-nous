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

/** Réponses et réactions : des échanges, pas des données sur le bébé. */
export const SOCIAL_TYPES = new Set(['reponse', 'reaction']);
export const isSocial = (e) => SOCIAL_TYPES.has(e.type);
/** Réveil pendant un sommeil (type « reveil ») : rattaché à son sommeil, jamais affiché seul. */
export const isWaking = (e) => e.type === 'reveil';
/** Souvenir (V3, bloc E) : un moment à garder, hors de tout total et de la page du pédiatre. */
export const isMemory = (e) => e?.type === 'souvenir';
/** Saisie affichée pour elle-même (ni réponse, ni réaction, ni réveil rattaché à un sommeil). */
export const isEntry = (e) => !isSocial(e) && !isWaking(e);
/** Saisie qui compte (ni supprimée, ni réponse, ni réaction, ni réveil). */
const isData = (e) => isLive(e) && isEntry(e);

// ---------- qui l'a noté, qui l'a fait ----------

/** Saisies où l'on peut dire qui l'a fait (data.fait_par), et comment on le dit. */
export const DOER_LABEL = { couche: 'Changée par', biberon: 'Donné par', sommeil: 'Couchée par' };

/**
 * Qui l'a fait : data.fait_par si c'est un membre du foyer, sinon l'auteur de la saisie
 * (created_by). Une saisie encore sans created_by (en attente d'envoi) revient à fallbackUserId.
 * Pour l'affichage seulement : les droits suivent toujours created_by.
 */
export function doneBy(e, members = [], fallbackUserId = null) {
  const id = e?.data?.fait_par;
  if (id && members?.some((m) => m.user_id === id)) return id;
  return e?.created_by ?? fallbackUserId;
}

/** data qui dit « fait par userId » : la clé n'est écrite que si ce n'est pas l'auteur de la saisie. */
export function withDoer(data, userId, authorId) {
  const { fait_par: _before, ...rest } = data || {};
  return userId && userId !== authorId ? { ...rest, fait_par: userId } : rest;
}

/** Membres dans un ordre fixe (la base n'en garantit aucun) : les parents, puis par nom affiché. */
export const orderedMembers = (members) => [...(members || [])].sort((a, b) =>
  Number(b.role === 'parent') - Number(a.role === 'parent')
  || String(a.display_name || '').localeCompare(String(b.display_name || ''), 'fr')
  || String(a.user_id).localeCompare(String(b.user_id)));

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
    if (!isData(e) || !wanted.has(e.type)) continue;
    if (!best || toMs(e.started_at) > toMs(best.started_at)) best = e;
  }
  return best;
}

/**
 * Fin d'un repas : fin de la tétée (ended_at), heure du biberon (un instant). null si ce n'est
 * pas un repas ou si la tétée est encore en cours.
 */
export function mealEndMs(e) {
  if (e?.type === 'biberon') return toMs(e.started_at);
  if (e?.type === 'tetee' && e.ended_at) return toMs(e.ended_at);
  return null;
}

/**
 * Dernier repas : celui dont la FIN est la plus récente. Un biberon noté pendant une tétée
 * commence après elle mais finit avant : c'est la tétée qui compte. À fins égales, le repas
 * commencé en dernier. Le « il y a » de l'accueil, sa barre et l'alerte partent de endMs.
 * @returns {{ event: object, endMs: number }|null}
 */
export function lastMeal(events) {
  let best = null;
  for (const event of events) {
    if (!isData(event)) continue;
    const endMs = mealEndMs(event);
    if (endMs == null) continue;
    if (!best || endMs > best.endMs
      || (endMs === best.endMs && toMs(event.started_at) > toMs(best.event.started_at))) best = { event, endMs };
  }
  return best;
}

// ---------- résumé des 24 h glissantes (accueil) ----------

/**
 * Résumé des 24 dernières heures, glissantes : ]now - 24 h ; now].
 * Le sommeil (périodes réellement dormies, sleepPeriods) compte au prorata de la partie
 * comprise dans la fenêtre ; un sommeil en cours (ended_at null) compte jusqu'à maintenant.
 * @returns {{ repas: number, tetees: number, biberons: number, biberonMl: number,
 *             pipis: number, cacas: number, tirages: number, tirageMl: number, sommeilMs: number }}
 */
export function summary24h(events, nowMs) {
  const from = nowMs - DAY;
  const s = { repas: 0, tetees: 0, biberons: 0, biberonMl: 0, pipis: 0, cacas: 0, tirages: 0, tirageMl: 0, sommeilMs: 0 };
  s.sommeilMs = sleptBetween(sleepPeriods(events, nowMs), from, nowMs);

  for (const e of events) {
    if (!isData(e) || e.type === 'sommeil') continue;
    const start = toMs(e.started_at);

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
 * Niveau d'alerte du temps depuis (la fin du) dernier repas.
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

// ---------- en cours ----------

/** Event en cours (ended_at null) d'un type donné, ou null. */
export function ongoing(events, type) {
  let best = null;
  for (const e of events) {
    if (!isData(e) || e.type !== type || e.ended_at) continue;
    if (!best || toMs(e.started_at) > toMs(best.started_at)) best = e;
  }
  return best;
}

// ---------- tétée ----------
// data = { segments: [{ sein: 'G'|'D', start: iso, end: iso|null }] }
// Pause = aucun segment ouvert alors que ended_at est null.

const other = (sein) => (sein === 'G' ? 'D' : 'G');
const iso = (ms) => new Date(ms).toISOString();
const segs = (data) => (Array.isArray(data?.segments) ? data.segments : []);

/** Sein du dernier segment d'une tétée, ou null. */
export function lastSein(tetee) {
  const s = segs(tetee?.data);
  return s.length ? s[s.length - 1].sein : null;
}

/** Prochain sein conseillé = opposé du dernier segment de la dernière tétée ; null si aucune. */
export function nextBreast(events) {
  const t = lastEvent(events, 'tetee');
  const sein = t && lastSein(t);
  return sein ? other(sein) : null;
}

/**
 * État d'une tétée à un instant donné.
 * @returns {{ totalMs: number, G: number, D: number, activeSein: 'G'|'D'|null,
 *             paused: boolean, running: boolean, startedMs: number }}
 */
export function teteeState(tetee, nowMs) {
  const st = { totalMs: 0, G: 0, D: 0, activeSein: null, paused: false, running: !tetee.ended_at, startedMs: toMs(tetee.started_at) };
  for (const s of segs(tetee.data)) {
    const end = s.end ? toMs(s.end) : nowMs;
    const d = Math.max(0, end - toMs(s.start));
    if (s.sein === 'G' || s.sein === 'D') st[s.sein] += d;
    st.totalMs += d;
    if (!s.end) st.activeSein = s.sein;
  }
  st.paused = st.running && !st.activeSein;
  return st;
}

/** Données d'une tétée qui commence. */
export function teteeStart(sein, nowMs) {
  return { segments: [{ sein, start: iso(nowMs), end: null }] };
}

const closeOpen = (data, nowMs) => segs(data).map((s) => (s.end ? s : { ...s, end: iso(Math.max(nowMs, toMs(s.start))) }));

/** Changer de sein : ferme le segment ouvert et ouvre l'autre sein (reprend aussi après une pause). */
export function teteeSwitch(data, nowMs) {
  const closed = closeOpen(data, nowMs);
  const last = closed.length ? closed[closed.length - 1].sein : 'D';
  return { ...data, segments: [...closed, { sein: other(last), start: iso(nowMs), end: null }] };
}

/** Pause : ferme le segment ouvert. */
export function teteePause(data, nowMs) {
  return { ...data, segments: closeOpen(data, nowMs) };
}

/** Reprise sur le même sein qu'avant la pause. */
export function teteeResume(data, nowMs) {
  const s = segs(data);
  if (s.some((x) => !x.end)) return data;
  const sein = s.length ? s[s.length - 1].sein : 'G';
  return { ...data, segments: [...s, { sein, start: iso(nowMs), end: null }] };
}

/** Fin de tétée : segments fermés ; ended_at = maintenant (ou fin du dernier segment si en pause). */
export function teteeStop(tetee, nowMs) {
  const wasPaused = !segs(tetee.data).some((s) => !s.end);
  const data = { ...tetee.data, segments: closeOpen(tetee.data, nowMs) };
  const s = data.segments;
  const endMs = wasPaused && s.length ? toMs(s[s.length - 1].end) : nowMs;
  return { ended_at: iso(Math.max(endMs, toMs(tetee.started_at))), data };
}

/**
 * Tétée notée après coup : premier sein pendant minFirst, puis l'autre pendant minSecond.
 * @returns {{ started_at: string, ended_at: string, data: object }}
 */
export function manualTetee(startMs, first, minFirst, minSecond) {
  const segments = [];
  let t = startMs;
  if (minFirst > 0) { segments.push({ sein: first, start: iso(t), end: iso(t + minFirst * MINUTE) }); t += minFirst * MINUTE; }
  if (minSecond > 0) { segments.push({ sein: other(first), start: iso(t), end: iso(t + minSecond * MINUTE) }); t += minSecond * MINUTE; }
  return { started_at: iso(startMs), ended_at: iso(t), data: { segments } };
}

/** Chrono : « 7:05 », « 12:40 », « 1:02:03 ». */
export function formatChrono(ms) {
  const total = Math.floor(Math.max(0, ms) / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

// ---------- sommeil ----------

/** Sieste ou nuit selon l'heure d'endormissement et la plage nuit du foyer. */
export function sleepKind(startMs, nightStart, nightEnd) {
  return isNightTime(startMs, nightStart, nightEnd) ? 'nuit' : 'sieste';
}

const hm = (t) => String(t).split(':').map(Number);
const addDays = (p, n) => { const d = new Date(Date.UTC(p.y, p.mo - 1, p.d + n)); return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate() }; };

/** Plage nuit par défaut (celle de la base). */
export const DEFAULT_NIGHT = { start: '20:00', end: '07:00' };
/** Plage nuit du foyer, pour les calculs : { start: '20:00', end: '07:00' }. */
export const nightOf = (household) => ({
  start: household?.night_start || DEFAULT_NIGHT.start, end: household?.night_end || DEFAULT_NIGHT.end,
});

const overlapMs = (a, b, from, to) => Math.max(0, Math.min(b, to) - Math.max(a, from));

/** Part de [from, to[ qui tombe dans la plage nuit (heure de Paris, changements d'heure compris). */
export function nightMsBetween(from, to, night = DEFAULT_NIGHT) {
  if (clockMin(night.start) === clockMin(night.end)) return 0; // pas de plage nuit (isNightTime)
  let ms = 0;
  // La nuit rangée au lendemain du dernier jour commence peut-être ce soir-là.
  const last = addDays(parisDay(to), 1);
  for (let day = parisDay(from); !sameDay(day, addDays(last, 1)); day = addDays(day, 1)) {
    const n = nightEndingOn(day, night.start, night.end);
    ms += overlapMs(from, to, n.start, n.end);
  }
  return ms;
}

// ---------- périodes dormies : LA base de tous les calculs de sommeil ----------
// Un sommeil enregistré n'est pas forcément un seul dodo : jusqu'à la v38, « Réveillée » notait un
// réveil (type « reveil ») sans clore le sommeil. Réveil = { started_at : réveil, ended_at :
// rendormie (null = réveillée en ce moment), data: { cible: id du sommeil, commentaire? } }.
// Depuis la v39, un réveil termine le dodo ; les anciens réveils et ceux ajoutés à la main dans la
// Journée coupent leur sommeil en plusieurs dodos.

/**
 * Réveils vivants d'un sommeil, triés, bornés au sommeil ([début, fin ou maintenant]).
 * @returns {{ id: string, start: number, end: number|null, event: object }[]}
 *   end null = réveil ouvert (pas encore rendormie)
 */
export function sleepWakings(events, sleep, nowMs) {
  const s0 = toMs(sleep.started_at);
  const s1 = Math.max(s0, sleep.ended_at ? toMs(sleep.ended_at) : nowMs);
  return events
    .filter((e) => isLive(e) && isWaking(e) && e.data?.cible === sleep.id)
    .map((e) => {
      const start = Math.min(Math.max(toMs(e.started_at), s0), s1);
      const end = e.ended_at ? Math.min(Math.max(toMs(e.ended_at), start), s1) : null;
      return { id: e.id, start, end, event: e };
    })
    .sort((a, b) => a.start - b.start || String(a.id).localeCompare(String(b.id)));
}

/** Réveil ouvert (réveillée, pas encore rendormie) d'un sommeil, ou null. */
export function openWaking(events, sleep, nowMs) {
  return sleepWakings(events, sleep, nowMs).find((w) => w.end == null)?.event || null;
}

/**
 * Un sommeil découpé par ses réveils : les moments où elle a vraiment dormi, dans l'ordre. Un
 * réveil ouvert arrête le découpage : elle est réveillée depuis.
 * @returns {{ sleepId: string, startMs: number, endMs: number, ongoing: boolean }[]}
 */
export function sleepPieces(events, sleep, nowMs) {
  const start = toMs(sleep.started_at);
  const end = Math.max(start, sleep.ended_at ? toMs(sleep.ended_at) : nowMs);
  const out = [];
  let from = start;
  for (const w of sleepWakings(events, sleep, nowMs)) {
    if (w.start > from) out.push({ sleepId: sleep.id, startMs: from, endMs: w.start, ongoing: false });
    from = Math.max(from, w.end ?? Infinity);
  }
  // En cours, même à zéro seconde : elle vient de s'endormir (ou l'autre téléphone avance un peu).
  const ongoing = !sleep.ended_at && from <= end;
  if (from < end || ongoing) out.push({ sleepId: sleep.id, startMs: from, endMs: end, ongoing });
  return out;
}

/**
 * Toutes les périodes réellement dormies, de la plus ancienne à la plus récente : chaque sommeil
 * découpé par ses réveils, puis les périodes qui se chevauchent fusionnées (deux sommeils notés en
 * même temps ne comptent qu'une fois). Une période = un dodo. Accueil, anneau, Journée, stats et
 * page du pédiatre partent tous d'ici.
 * @returns {{ startMs: number, endMs: number, ongoing: boolean, sleepIds: string[] }[]}
 *   endMs : maintenant si elle dort encore ; sleepIds : les sommeils d'origine, le premier d'abord
 */
export function sleepPeriods(events, nowMs) {
  const wakings = events.filter((e) => isLive(e) && isWaking(e));
  const pieces = events
    .filter((e) => isLive(e) && e.type === 'sommeil')
    .flatMap((sleep) => sleepPieces(wakings, sleep, nowMs))
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const out = [];
  for (const { sleepId, ...p } of pieces) {
    const last = out[out.length - 1];
    if (last && p.startMs < last.endMs) {
      last.endMs = Math.max(last.endMs, p.endMs);
      last.ongoing ||= p.ongoing;
      if (!last.sleepIds.includes(sleepId)) last.sleepIds.push(sleepId);
    } else out.push({ ...p, sleepIds: [sleepId] });
  }
  return out;
}

/**
 * Nuit ou sieste : là où se trouve la plus grande partie du dodo ; à égalité (ou à zéro), son début.
 * L'ancien data.kind n'est jamais lu : il n'est écrit que pour les téléphones restés en v38.
 */
export function dodoKind({ startMs, endMs }, night = DEFAULT_NIGHT) {
  const nightMs = nightMsBetween(startMs, endMs, night);
  const dayMs = endMs - startMs - nightMs;
  if (nightMs === dayMs) return sleepKind(startMs, night.start, night.end);
  return nightMs > dayMs ? 'nuit' : 'sieste';
}
export const KIND_LABEL = { sieste: 'Sieste', nuit: 'Nuit' };

/** Temps dormi entre deux instants, au prorata. Jamais plus que la durée réelle : rien n'y est compté deux fois. */
export const sleptBetween = (periods, from, to) => periods.reduce((ms, p) => ms + overlapMs(p.startMs, p.endMs, from, to), 0);

/**
 * Dort-elle en ce moment ?
 * @returns {{ current: object|null, last: object|null, sleep: object|null }}
 *   current : le dodo en cours, null si elle est éveillée (un réveil encore ouvert = éveillée) ;
 *   last : le dernier dodo fini, dont endMs est l'heure du réveil ;
 *   sleep : le sommeil encore ouvert en base, même si un réveil est ouvert (à clore avant un nouveau dodo)
 */
export function sleepNow(events, nowMs) {
  const periods = sleepPeriods(events, nowMs);
  const current = periods.findLast((p) => p.ongoing) || null;
  let last = null;
  for (const p of periods) if (!p.ongoing && (!last || p.endMs >= last.endMs)) last = p;
  const sleep = (current && events.find((e) => isLive(e) && !e.ended_at && current.sleepIds.includes(e.id))) || ongoing(events, 'sommeil');
  return { current, last, sleep };
}

/** Réveils de la nuit : fins de période strictement dans la plage nuit ]start, end[. */
export const nightWakings = (periods, start, end) => periods.filter((p) => !p.ongoing && p.endMs > start && p.endMs < end).length;

/** Temps réellement dormi dans un jour calendaire de Paris (00:00–24:00, 23 h ou 25 h aux changements d'heure). */
export function sleepOnDay(events, y, mo, d, nowMs) {
  const { start, end } = dayBounds({ y, mo, d });
  return sleptBetween(sleepPeriods(events, nowMs), start, end);
}

/**
 * Les dodos des 24 dernières heures (glissantes), du plus récent au plus ancien, temps dormi et
 * plus long dodo. Un dodo commencé avant garde ses vraies heures (ms) ; seul ce qui tombe dans ces
 * 24 h (inMs) compte dans le total et pour le plus long : il ne peut pas dépasser le total.
 * @returns {{ dormiMs: number, plusLong: object|null, dodos: object[] }}
 */
export function sleepLast24h(events, nowMs) {
  const from = nowMs - DAY;
  const dodos = sleepPeriods(events, nowMs)
    .filter((p) => (p.endMs > from || p.ongoing) && p.startMs <= nowMs)
    .map((p) => ({ ...p, ms: p.endMs - p.startMs, inMs: overlapMs(p.startMs, p.endMs, from, nowMs) }))
    .reverse();
  return {
    dormiMs: dodos.reduce((ms, p) => ms + p.inMs, 0),
    plusLong: dodos.reduce((best, p) => (p.inMs > (best?.inMs ?? 0) ? p : best), null),
    dodos,
  };
}

// ---------- « elle est réveillée ? » après une saisie pendant un sommeil ----------

/** Saisies qui supposent qu'elle est éveillée : tétée, biberon, couche, bain. */
export function suggestsAwake(e) {
  return ['tetee', 'biberon', 'couche'].includes(e?.type) || (e?.type === 'soin' && e.data?.soin === 'bain');
}

/**
 * Faut-il demander « elle est réveillée ? » pour une saisie faite à atMs ? Renvoie le
 * sommeil concerné, ou null. Oui si : un sommeil est en cours, atMs tombe pendant ce
 * sommeil (ni avant l'endormissement, ni dans le futur), aucun réveil n'est ouvert, et
 * aucun réveil noté ne couvre atMs ni ne commence après (elle a déjà été vue réveillée).
 * sleepId : ne regarder que ce sommeil (question en attente dans le bloc du bas).
 */
export function wakingPrompt(events, atMs, nowMs, sleepId = null) {
  const sleep = sleepId
    ? events.find((e) => e.id === sleepId && isLive(e) && e.type === 'sommeil' && !e.ended_at)
    : ongoing(events, 'sommeil');
  if (!sleep || atMs == null || Number.isNaN(atMs)) return null;
  if (atMs < toMs(sleep.started_at) || atMs > nowMs) return null;
  const answered = sleepWakings(events, sleep, nowMs)
    .some((w) => w.end == null || w.start >= atMs || (w.start <= atMs && atMs <= w.end));
  return answered ? null : sleep;
}

/**
 * Question restée sans réponse (sur le téléphone qui a fait la saisie) : toujours
 * d'actualité ? prompt = { sleepId, eventId }. Suit l'heure de la saisie si elle a été
 * modifiée ; disparaît si la saisie est annulée, si le sommeil se termine, ou si un réveil
 * a été noté entre-temps (ici ou ailleurs). Renvoie { sleep, atMs } ou null.
 */
export function pendingWakingPrompt(events, prompt, nowMs) {
  if (!prompt?.sleepId || !prompt?.eventId) return null;
  const entry = events.find((e) => e.id === prompt.eventId);
  if (!entry || !isLive(entry) || !suggestsAwake(entry)) return null;
  const atMs = toMs(entry.started_at);
  const sleep = wakingPrompt(events, atMs, nowMs, prompt.sleepId);
  return sleep ? { sleep, atMs } : null;
}

/**
 * Terminer un sommeil : à atMs (maintenant, ou l'heure de la saisie qui l'a réveillée), ou, si un
 * réveil est resté ouvert (téléphone en v38), à l'heure de ce réveil, qui est alors retiré.
 * @returns {{ endedMs: number, removeWakingId: string|null }}
 */
export function endSleepPlan(sleep, events, nowMs, atMs = nowMs) {
  const open = openWaking(events, sleep, nowMs);
  if (!open) return { endedMs: Math.max(Math.min(atMs, nowMs), toMs(sleep.started_at)), removeWakingId: null };
  return { endedMs: Math.max(toMs(open.started_at), toMs(sleep.started_at)), removeWakingId: open.id };
}

/**
 * Vérifie un réveil saisi à la main (heures en ms ; end null = pas encore rendormie).
 * @returns {string|null} message d'erreur, ou null si tout va bien
 */
export function wakingError(sleep, startMs, endMs, nowMs) {
  const s0 = toMs(sleep.started_at);
  const s1 = sleep.ended_at ? toMs(sleep.ended_at) : nowMs;
  if (startMs == null || Number.isNaN(startMs)) return 'Heure de réveil invalide.';
  if (startMs > nowMs || (endMs != null && endMs > nowMs)) return "Cette heure n'est pas encore passée.";
  if (startMs < s0) return 'Le réveil doit suivre l\'endormissement.';
  if (startMs > s1) return 'Le réveil doit précéder la fin du sommeil.';
  if (endMs != null && endMs < startMs) return 'Elle se rendort après s\'être réveillée.';
  if (endMs != null && endMs > s1) return 'Le rendormissement doit précéder la fin du sommeil.';
  if (endMs == null && sleep.ended_at) return "Heure de rendormissement manquante.";
  return null;
}

/** Nouvelle heure de début d'une tétée : le premier segment démarre avec elle. */
export function teteeSetStart(tetee, startMs) {
  const s = segs(tetee.data).map((x) => ({ ...x }));
  if (s.length) {
    const firstEnd = s[0].end ? toMs(s[0].end) : Infinity;
    s[0].start = iso(Math.min(startMs, firstEnd));
  }
  return { started_at: iso(s.length ? toMs(s[0].start) : startMs), data: { ...tetee.data, segments: s } };
}

/**
 * Nouvelle heure de fin d'une tétée terminée. Elle finit toujours avec son dernier segment (comme
 * teteeStop) : la durée, qui vient des segments, et ended_at disent la même chose.
 * - fin repoussée : le dernier segment va jusqu'à elle (les minutes vont au dernier sein utilisé) ;
 * - fin avancée : les segments sont raccourcis, ceux d'après disparaissent ; si elle tombe dans une
 *   pause, la tétée finit au début de cette pause. Garder l'heure demandée ferait compter la pause à
 *   l'enregistrement suivant.
 * La même heure de fin répare une tétée d'avant la v40, dont la fin avait été repoussée seule.
 */
export function teteeSetEnd(tetee, endMs) {
  const end = Math.max(endMs, toMs(tetee.started_at));
  const all = segs(tetee.data);
  const last = all[all.length - 1];
  const s = all
    .filter((x, i) => i === 0 || toMs(x.start) < end)
    .map((x) => {
      const stop = x === last || !x.end ? end : Math.min(toMs(x.end), end);
      return { ...x, end: iso(Math.max(stop, toMs(x.start))) };
    });
  return { ended_at: s.length ? s[s.length - 1].end : iso(end), data: { ...tetee.data, segments: s } };
}

/**
 * Heure corrigée à la minute (champ « HH:MM », « −5 min »…) : les secondes d'origine restent, car
 * rien ne les montre. Sans elles, valider une heure inchangée changerait la durée. Elles ne mènent
 * jamais dans le futur ; une minute à venir est rendue telle quelle (à l'appelant de la refuser).
 */
export function keepSeconds(ms, originalMs, nowMs) {
  const minute = ms - (ms % MINUTE);
  return minute > nowMs ? ms : Math.min(minute + (originalMs % MINUTE), nowMs);
}

// ---------- historique (jours calendaires de Paris) ----------

/** Jour calendaire de Paris d'un instant : { y, mo, d }. */
export function parisDay(ms) {
  const p = parisParts(ms);
  return { y: p.y, mo: p.mo, d: p.d };
}

/** Jour décalé de n jours. */
export const shiftDay = (day, n) => addDays(day, n);

/** Bornes [début, fin[ d'un jour calendaire de Paris (23 h ou 25 h aux changements d'heure). */
export function dayBounds(day) {
  const next = addDays(day, 1);
  return { start: parisWallToMs(day.y, day.mo, day.d, 0, 0), end: parisWallToMs(next.y, next.mo, next.d, 0, 0) };
}

const sameDay = (a, b) => a.y === b.y && a.mo === b.mo && a.d === b.d;

/** « Aujourd'hui », « Hier » ou « lundi 7 décembre ». */
export function dayLabel(day, nowMs) {
  const today = parisDay(nowMs);
  if (sameDay(day, today)) return "Aujourd'hui";
  if (sameDay(day, addDays(today, -1))) return 'Hier';
  return new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' })
    .format(new Date(Date.UTC(day.y, day.mo - 1, day.d, 12)));
}

/**
 * Les lignes d'une période [start, end[, de la plus récente à la plus ancienne : une par saisie
 * (hors supprimées, échanges et réveils), sauf le sommeil : une par dodo commencé dans la période. Un
 * ancien sommeil avec réveils donne donc plusieurs lignes, qui renvoient toutes à lui (event). Ce qui
 * n'a pas encore eu lieu (RDV futur) est écarté : il apparaît une fois passé.
 * dodo.first : la première ligne de ce sommeil, la seule qui porte son commentaire et ses échanges ;
 * dodo.also : les autres sommeils notés pendant ce dodo et qui n'ont pas de ligne à eux (sinon on ne
 * pourrait plus les corriger) ; dodo.notes : les réveils commentés qui suivent ce dodo.
 * @returns {{ event: object, startMs: number, dodo: object|null }[]}
 */
export function dayLines(events, { start, end }, nowMs) {
  const inside = (ms) => ms >= start && ms < end && ms <= nowMs;
  const lines = events
    .filter((e) => isData(e) && e.type !== 'sommeil' && inside(toMs(e.started_at)))
    .map((event) => ({ event, startMs: toMs(event.started_at), dodo: null }));

  const sleeps = new Map(events.filter((e) => isLive(e) && e.type === 'sommeil').map((e) => [e.id, e]));
  const periods = sleepPeriods(events, nowMs);
  const notes = new Map(); // dodo → les réveils commentés qui le suivent
  for (const w of events) {
    if (!isLive(w) || !isWaking(w) || !String(w.data?.commentaire || '').trim()) continue;
    const own = periods.filter((p) => p.sleepIds.includes(w.data.cible));
    const p = own.findLast((x) => x.startMs <= toMs(w.started_at)) || own[0];
    if (p) notes.set(p, [...(notes.get(p) || []), w]);
  }
  const owners = new Set(periods.map((p) => p.sleepIds[0]));
  const shown = new Set();
  for (const p of periods) {
    const [owner] = p.sleepIds;
    const fresh = p.sleepIds.filter((id) => !shown.has(id) && (id === owner || !owners.has(id)));
    fresh.forEach((id) => shown.add(id));
    if (!inside(p.startMs)) continue;
    lines.push({
      event: sleeps.get(owner),
      startMs: p.startMs,
      dodo: {
        ...p,
        first: fresh.includes(owner),
        also: fresh.filter((id) => id !== owner).map((id) => sleeps.get(id)),
        notes: notes.get(p) || [],
      },
    });
  }
  // Un sommeil de zéro minute n'est pas un dodo, mais sa ligne reste : c'est là qu'on le corrige.
  for (const [id, event] of sleeps) {
    const ms = toMs(event.started_at);
    if (shown.has(id) || !inside(ms)) continue;
    lines.push({ event, startMs: ms, dodo: { startMs: ms, endMs: ms, ongoing: false, sleepIds: [id], first: true, also: [], notes: [] } });
  }
  return lines.sort((a, b) => b.startMs - a.startMs);
}

/** Titre et détail d'un dodo : « Sieste », « 1 h 20, réveil à 14:00 » ou « dort encore ». */
export function describeDodo(p, night = DEFAULT_NIGHT) {
  return {
    title: KIND_LABEL[dodoKind(p, night)],
    detail: p.ongoing ? 'dort encore' : `${formatDuration(p.endMs - p.startMs)}, réveil à ${formatClock(p.endMs)}`,
  };
}

/**
 * Totaux d'une période [start, end[ : repas, pipis, cacas, temps dormi (au prorata de la période).
 * @param {{ start: number, end: number }} period par exemple un jour (dayBounds)
 */
export function periodSummary(events, { start, end }, nowMs) {
  const s = { repas: 0, tetees: 0, biberons: 0, biberonMl: 0, pipis: 0, cacas: 0, sommeilMs: 0 };
  for (const e of events) {
    if (!isData(e)) continue;
    const t = toMs(e.started_at);
    if (t < start || t >= end) continue;
    const d = e.data || {};
    if (e.type === 'tetee') s.tetees++;
    if (e.type === 'biberon') { s.biberons++; s.biberonMl += Number(d.ml) || 0; }
    if (e.type === 'couche') { if (d.pipi) s.pipis++; if (d.caca) s.cacas++; }
  }
  s.repas = s.tetees + s.biberons;
  s.sommeilMs = sleptBetween(sleepPeriods(events, nowMs), start, end);
  return s;
}

/** Totaux d'un jour calendaire de Paris. */
export const daySummary = (events, day, nowMs) => periodSummary(events, dayBounds(day), nowMs);

// ---------- anneau de la journée ----------
// Un jour de Paris posé sur un anneau : 0 = minuit, 1 = le minuit suivant, à toute heure. La
// position suit le temps ÉCOULÉ et les repères d'heure sont calculés : les jours de 23 h ou de
// 25 h, 12h reste à sa vraie place et un sommeil n'est ni étiré, ni dessiné à l'envers.

/**
 * Repères d'heure du jour : 0h, 6h, 12h, 18h, 24h.
 * @returns {{ at: number, label: string }[]}
 */
export function ringTicks({ start, end }) {
  const { y, mo, d } = parisDay(start);
  return [0, 6, 12, 18, 24].map((hour) => ({
    at: hour === 24 ? 1 : (parisWallToMs(y, mo, d, hour, 0) - start) / (end - start), label: `${hour}h`,
  }));
}

/**
 * Graduations : chaque heure ronde du jour, bouts compris ; strong toutes les 3 h (0h, 3h,
 * 6h…). On avance d'une heure écoulée à la fois : 23 ou 25 intervalles aux changements d'heure.
 * @returns {{ at: number, strong: boolean }[]}
 */
export function ringHours({ start, end }) {
  const out = [];
  for (let ms = Math.ceil(start / HOUR) * HOUR; ms <= end; ms += HOUR) {
    out.push({ at: (ms - start) / (end - start), strong: parisParts(ms).h % 3 === 0 });
  }
  return out;
}

/**
 * Contenu de l'anneau pour un jour.
 * - sleeps : les dodos (sleepPeriods), bornés au jour ; en cours : jusqu'à maintenant ;
 * - meals, pipis, cacas : un repère à l'heure de début ; une couche mixte est dans les deux ;
 * - now : maintenant, ou null si le jour est passé ; last : la dernière ligne du jour (dayLines) ;
 * - feeds, wakings : tétées et réveils avec leur durée, pour la lecture au doigt (ringRead).
 * @param {{ start: number, end: number }} period un jour (dayBounds)
 */
export function ringData(events, { start, end }, nowMs, night = DEFAULT_NIGHT) {
  const at = (ms) => (ms - start) / (end - start);
  const sleeps = sleepPeriods(events, nowMs)
    .map((dodo) => ({ dodo, startMs: Math.max(dodo.startMs, start), endMs: Math.min(dodo.endMs, end) }))
    .filter((p) => p.endMs > p.startMs)
    .map((p) => ({ ...p, from: at(p.startMs), to: at(p.endMs), ongoing: p.dodo.ongoing && p.endMs === nowMs }));
  const wakings = events
    .filter((e) => isLive(e) && e.type === 'sommeil')
    .flatMap((sleep) => {
      const sleepEnd = sleep.ended_at ? toMs(sleep.ended_at) : nowMs;
      if (sleepEnd <= start || toMs(sleep.started_at) >= end) return [];
      return sleepWakings(events, sleep, nowMs).map((w) => ({ startMs: w.start, endMs: w.end ?? sleepEnd, event: w.event }));
    });

  const entries = events
    .filter((e) => isData(e) && toMs(e.started_at) >= start && toMs(e.started_at) < end)
    .sort((a, b) => toMs(a.started_at) - toMs(b.started_at));
  const marks = (keep) => entries.filter(keep).map((event) => ({ at: at(toMs(event.started_at)), ms: toMs(event.started_at), event }));
  return {
    start,
    end,
    ticks: ringTicks({ start, end }),
    hours: ringHours({ start, end }),
    night,
    now: nowMs >= start && nowMs < end ? at(nowMs) : null,
    sleeps,
    wakings,
    feeds: events
      .filter((e) => isData(e) && e.type === 'tetee')
      .map((event) => ({ startMs: toMs(event.started_at), endMs: event.ended_at ? toMs(event.ended_at) : nowMs, event }))
      .filter((f) => f.endMs > start && f.startMs < end),
    meals: marks((e) => e.type === 'tetee' || e.type === 'biberon'),
    pipis: marks((e) => e.type === 'couche' && e.data?.pipi),
    cacas: marks((e) => e.type === 'couche' && e.data?.caca),
    last: dayLines(events, { start, end }, nowMs)[0] || null,
  };
}

const RING_NAMES = { sommeil: 'Dodo', temperature: 'Temp.', medicament: 'Médic.', croissance: 'Mesure', rdv: 'RDV', rappel_saute: 'Rappel' };
/** Une saisie en un mot court, pour le centre de l'anneau : « Couche », « Tétée », « Dodo »… */
export function ringName(e) {
  if (e?.type === 'soin') return SOIN_LABEL[e.data?.soin] || 'Soin';
  return RING_NAMES[e?.type] || TITLES[e?.type] || '';
}

// ---------- lire l'anneau au doigt ----------

/** Ouverture de l'anneau : 270° parcourus dans le sens horaire, 90° ouverts en bas. */
export const RING_SWEEP = 270;

/**
 * Position sur l'anneau (0 à 1) d'un doigt posé en (x, y), mesuré depuis le centre, y vers le bas.
 * Dans l'ouverture du bas : le bout d'où l'on vient (previous), sinon le plus proche ; on ne saute
 * donc pas de 24h à 0h en débordant. Tout près du centre, où l'angle ne veut plus rien dire, la
 * position ne bouge pas.
 */
export function ringAt(x, y, previous = null) {
  if (previous != null && Math.hypot(x, y) < 12) return previous;
  const deg = (Math.atan2(x, -y) * 180) / Math.PI; // 0 = en haut
  if (Math.abs(deg) > RING_SWEEP / 2) return (previous == null ? deg > 0 : previous >= 0.5) ? 1 : 0;
  return (deg + RING_SWEEP / 2) / RING_SWEEP;
}

const RING_STEP = 5 * MINUTE; // un pixel vaut 3 à 5 min : l'heure lue avance de 5 en 5

/** Un dodo de l'anneau en détail : { when: '14:05 → 15:25', title: 'Sieste', detail: '1 h 20' }. */
function ringDodo(p, night) {
  const { title, detail } = describeDodo(p, night);
  return {
    when: `${formatClock(p.startMs)} → ${p.ongoing ? 'en cours' : formatClock(p.endMs)}`,
    title,
    detail: p.ongoing ? detail : formatDuration(p.endMs - p.startMs), // l'heure du réveil est déjà dans « when »
  };
}

/** Une saisie de l'anneau en détail : { when: '14:05 → 14:27', title: 'Tétée', detail: '22 min, gauche…' }. */
function ringLine(e, nowMs, events) {
  const startMs = toMs(e.started_at);
  const range = `${formatClock(startMs)} → ${e.ended_at ? formatClock(toMs(e.ended_at)) : 'en cours'}`;
  const { title, detail } = describeEvent(e, nowMs, events);
  if (e.type === 'tetee') return { when: range, title, detail };
  if (e.type === 'reveil') return { when: range, title, detail: e.ended_at ? formatDuration(toMs(e.ended_at) - startMs) : detail };
  return { when: formatClock(startMs), title, detail };
}

/** Le détail court d'une saisie, sous son nom au centre : « 22 min », « 90 ml », « pipi + caca ». */
function ringSub(e, nowMs) {
  if (e.type === 'tetee') {
    const st = teteeState(e, nowMs);
    return st.running ? (st.paused ? 'en pause' : 'en cours') : formatDuration(st.totalMs);
  }
  if (e.type === 'biberon') return `${e.data?.ml}${NBSP}ml`;
  return e.type === 'couche' ? describeCouche(e.data) : '';
}

/**
 * Ce que dit l'anneau sous le doigt : à moins de snap d'un repère (repas, pipi, caca), ce repère ;
 * sinon l'heure, et ce qui s'y passe (tétée, sommeil, réveil, rien de noté, à venir).
 * Deux saisies à la même minute se lisent ensemble : le doigt ne pourrait pas les séparer.
 * @param {object} ring résultat de ringData
 * @param {number} at position du doigt, de 0 à 1 (ringAt)
 * @param {object[]} events les mêmes events que ringData
 * @param {number} nowMs le même « maintenant » que ringData
 * @param {number} [snap] distance d'accroche, en fraction de l'anneau
 * @returns {{ at: number, ms: number, clock: string, name: string, sub: string, ids: string[],
 *             lines: { when: string, title: string, detail: string }[] }}
 *   at : où placer le curseur ; clock, name, sub : le centre ; ids : repères accrochés ; lines : le détail
 */
export function ringRead(ring, at, events, nowMs, snap = 0) {
  const { start, end } = ring;
  const marks = [...ring.meals, ...ring.pipis, ...ring.cacas];
  let near = null;
  for (const m of marks) {
    const d = Math.abs(m.at - at);
    if (d <= snap && (!near || d < Math.abs(near.at - at))) near = m;
  }
  if (near) {
    const minute = (ms) => Math.floor(ms / MINUTE);
    const same = [...new Set(marks.filter((m) => minute(m.ms) === minute(near.ms)).map((m) => m.event))];
    const [first, ...others] = same;
    return {
      at: near.at, ms: near.ms, clock: formatClock(near.ms), name: ringName(first),
      sub: !others.length ? ringSub(first, nowMs) : others.length === 1 ? `+ ${ringName(others[0])}` : `+ ${others.length} autres`,
      ids: same.map((e) => e.id), lines: same.map((e) => ringLine(e, nowMs, events)),
    };
  }

  const raw = start + at * (end - start);
  const future = raw > nowMs;
  let ms = Math.round(raw / RING_STEP) * RING_STEP;
  ms = future ? Math.max(ms, Math.ceil(nowMs / RING_STEP) * RING_STEP) : Math.min(ms, nowMs);
  ms = Math.min(Math.max(ms, start), end - MINUTE); // le bout du jour se lit 23:59, pas 00:00
  const clock = formatClock(ms);
  const say = (name, sub, line) => ({ at: (ms - start) / (end - start), ms, clock, name, sub, ids: [], lines: [line] });
  if (future) return say('À venir', '', { when: clock, title: 'À venir', detail: '' });
  // Une fin est exclue (à 14:27 pile, la tétée de 14:05 à 14:27 est finie), sauf « jusqu'à maintenant ».
  const during = (x) => x.startMs <= ms && (ms < x.endMs || (ms === nowMs && x.endMs === nowMs));
  const feed = ring.feeds.find(during);
  if (feed) return say('Tétée', ringSub(feed.event, nowMs), ringLine(feed.event, nowMs, events));
  const sleep = ring.sleeps.find(during);
  if (sleep) return say('Dodo', '', ringDodo(sleep.dodo, ring.night));
  const waking = ring.wakings.find(during);
  if (waking) return say('Réveillée', '', ringLine(waking.event, nowMs, events));
  return say('Rien', 'de noté', { when: clock, title: 'Rien de noté', detail: '' });
}

// ---------- modification neutralisée par le serveur ----------

/**
 * Champs que le trigger fige pour TOUT LE MONDE, parents et auteur compris : le type
 * (réponses, réactions, « Pas aujourd'hui »), la saisie visée (réveil, réponse, réaction),
 * le message cité et le rappel visé d'un « Pas aujourd'hui ».
 */
const FROZEN = {
  type: "Le type d'une saisie ne change pas après coup.",
  'data.cible': 'La saisie visée ne change pas après coup.',
  'data.reponse_a': 'Le message cité ne change pas après coup.',
  'data.reminder_id': "Le rappel visé par « Pas aujourd'hui » ne change pas après coup.",
};

/**
 * Explication d'une modification que le serveur a remise à l'état d'origine (jamais de
 * retour silencieux). keys : clés perdues (« type », « data.reminder_id »…) ; allowed :
 * la personne avait-elle le droit de modifier cette saisie (parent ou auteur) ?
 * - pas le droit → la règle des droits (garde sur la saisie d'un autre) ;
 * - le droit, mais un champ figé → ce champ ;
 * - sinon → message général (cas imprévu : on le dit quand même).
 */
export function neutralizedDetail({ keys = [], allowed, by, type }) {
  if (!allowed) {
    const pilotable = type === 'sommeil' || type === 'reveil';
    return `Saisie ${by ? `de ${by}` : "d'un autre membre"} : seuls les parents${by ? ` ou ${by}` : ''} peuvent la changer.`
      + (pilotable ? " Un sommeil ou un réveil reste arrêtable par tous tant qu'il est en cours, et 15 min après." : '');
  }
  const frozen = keys.find((k) => FROZEN[k]);
  return frozen ? FROZEN[frozen] : 'Le serveur a gardé la version précédente de cette saisie.';
}

const TITLES = {
  couche: 'Couche', tetee: 'Tétée', biberon: 'Biberon', tirage: 'Tire-lait', sommeil: 'Sommeil',
  croissance: 'Croissance', temperature: 'Température', medicament: 'Médicament', rdv: 'Rendez-vous',
  soin: 'Soin', note: 'Note', reveil: 'Réveil', rappel_saute: "Pas aujourd'hui", souvenir: 'Souvenir',
};
const LAIT = { maternel: 'lait maternel', infantile: 'lait infantile' };

/**
 * Titre et détail d'une saisie, pour l'historique (reminders : libellé d'un « Pas aujourd'hui »).
 * Un sommeil est décrit en entier ; pour un seul de ses dodos : describeDodo.
 */
export function describeEvent(e, nowMs, events = [], reminders = []) {
  const d = e.data || {};
  switch (e.type) {
    case 'couche':
      return { title: 'Couche', detail: [describeCouche(d), d.couleur, d.consistance].filter(Boolean).join(', ') };
    case 'biberon':
      return { title: 'Biberon', detail: [`${d.ml} ml`, LAIT[d.lait]].filter(Boolean).join(', ') };
    case 'tirage':
      return { title: 'Tire-lait', detail: [`${d.ml} ml`, describeSein(d.sein)].filter(Boolean).join(', ') };
    case 'tetee': {
      const st = teteeState(e, nowMs);
      if (!e.ended_at) return { title: 'Tétée', detail: st.paused ? 'en pause' : `en cours, sein ${st.activeSein === 'G' ? 'gauche' : 'droit'}` };
      const sides = [st.G ? `gauche ${formatDuration(st.G)}` : null, st.D ? `droit ${formatDuration(st.D)}` : null].filter(Boolean);
      return { title: 'Tétée', detail: [formatDuration(st.totalMs), ...sides].join(', ') };
    }
    case 'sommeil': {
      const dodos = sleepPieces(events, e, nowMs);
      const slept = formatDuration(dodos.reduce((ms, p) => ms + p.endMs - p.startMs, 0));
      const asleep = Boolean(dodos.at(-1)?.ongoing);
      const total = dodos.length > 1 ? `${slept} en ${plural(dodos.length, 'dodo')}` : asleep ? null : slept;
      const state = asleep ? 'dort encore' : e.ended_at ? `réveil à ${formatClock(toMs(e.ended_at))}` : 'réveillée';
      return { title: 'Dodo', detail: [total, state].filter(Boolean).join(', ') };
    }
    case 'reveil':
      return { title: 'Réveil', detail: e.ended_at ? `rendormie à ${formatClock(toMs(e.ended_at))}` : 'pas encore rendormie' };
    case 'note':
      return { title: 'Note', detail: String(d.texte || '').trim() };
    case 'souvenir':
      return { title: 'Souvenir', detail: String(d.titre || '').trim() };
    case 'temperature':
      return { title: 'Température', detail: formatCelsius(d.celsius) };
    case 'croissance':
      return { title: d.poids_g != null && d.taille_cm == null && d.perimetre_cm == null ? 'Pesée' : 'Mesure', detail: describeGrowth(d) };
    case 'medicament':
      return { title: String(d.nom || 'Médicament').trim(), detail: String(d.dose || '').trim() };
    case 'soin':
      return { title: SOIN_LABEL[d.soin] || 'Soin', detail: '' };
    case 'rdv':
      return { title: rdvTitle(d), detail: String(d.notes || '').trim() };
    case 'rappel_saute':
      return { title: `${reminders.find((r) => r.id === d.reminder_id)?.label || 'Rappel'} : pas aujourd'hui`, detail: '' };
    default:
      return { title: TITLES[e.type] || e.type, detail: '' };
  }
}

/** Heure murale « HH:MM » d'un jour donné → instant ; si after est fourni et dépassé, le lendemain. */
export function wallTimeOnDay(day, hhmm, afterMs = null) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm).trim());
  if (!m || +m[1] > 23 || +m[2] > 59) return null;
  let t = parisWallToMs(day.y, day.mo, day.d, +m[1], +m[2]);
  if (afterMs != null && t <= afterMs) {
    const n = addDays(day, 1);
    t = parisWallToMs(n.y, n.mo, n.d, +m[1], +m[2]);
  }
  return t;
}

// ---------- statistiques : 7 jours calendaires de Paris ----------

/** Les n derniers jours calendaires de Paris, du plus ancien à aujourd'hui. */
export function lastDays(nowMs, n = 7) {
  const today = parisDay(nowMs);
  return Array.from({ length: n }, (_, i) => addDays(today, i - n + 1));
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/**
 * Instant de la toute première saisie (hors supprimées), ou null. Ni un « Pas aujourd'hui »
 * (pas une donnée sur le bébé), ni ce qui n'a pas encore eu lieu (RDV futur) ne comptent.
 */
export function firstEventMs(events, nowMs = Infinity) {
  let first = null;
  for (const e of events) {
    // « Pas aujourd'hui », mesures de croissance (souvent notées après coup, à la date de
    // la pesée : à la naissance, chez le pédiatre…) et souvenirs (datés après coup, V3) ne
    // font pas démarrer les moyennes.
    if (!isData(e) || e.type === 'rappel_saute' || e.type === 'croissance' || isMemory(e)) continue;
    const t = toMs(e.started_at);
    if (t > nowMs) continue;
    if (first == null || t < first) first = t;
  }
  return first;
}

/**
 * Moyenne par jour d'une valeur, sur les jours COMPLETS (aujourd'hui exclu) qui suivent la
 * première saisie : la journée en cours et les jours d'avant l'app ne tirent pas la moyenne
 * vers le bas. Aucun jour complet : la valeur d'aujourd'hui. Valeurs null ignorées.
 */
export function dailyAverage(rows, key, firstMs) {
  if (!rows.length || firstMs == null) return null;
  const full = rows.slice(0, -1)
    .filter((r) => dayBounds(r.day).end > firstMs && r[key] != null)
    .map((r) => r[key]);
  return full.length ? mean(full) : rows[rows.length - 1][key];
}

const inWindow = (e, from, to) => { const t = toMs(e.started_at); return t >= from && t <= to; };

/**
 * Repas sur 7 jours : par jour, intervalle moyen (de DÉBUT à DÉBUT, contrairement au « dernier
 * repas » de l'accueil, compté depuis la fin), durée moyenne des tétées, temps et nombre de
 * tétées par sein (une tétée des deux côtés compte pour chacun). Tétées terminées seulement.
 */
export function mealStats(events, nowMs) {
  const days = lastDays(nowMs);
  const from = dayBounds(days[0]).start;
  const rows = days.map((day) => {
    const s = daySummary(events, day, nowMs);
    return { day, repas: s.repas, tetees: s.tetees, biberons: s.biberons, biberonMl: s.biberonMl };
  });
  const meals = events
    .filter((e) => isLive(e) && (e.type === 'tetee' || e.type === 'biberon') && inWindow(e, from, nowMs))
    .map((e) => toMs(e.started_at))
    .sort((a, b) => a - b);
  const gaps = meals.slice(1).map((t, i) => t - meals[i]);
  const seins = { G: 0, D: 0 };
  const teteesParSein = { G: 0, D: 0 };
  const durations = [];
  for (const e of events) {
    if (!isLive(e) || e.type !== 'tetee' || !e.ended_at || !inWindow(e, from, nowMs)) continue;
    const st = teteeState(e, nowMs);
    seins.G += st.G;
    seins.D += st.D;
    if (st.G > 0) teteesParSein.G++;
    if (st.D > 0) teteesParSein.D++;
    durations.push(st.totalMs);
  }
  return {
    rows,
    intervalMoyenMs: mean(gaps),
    teteeMoyenneMs: mean(durations),
    tetees: durations.length,
    seins,
    teteesParSein,
    firstMs: firstEventMs(events, nowMs),
  };
}

/**
 * Balance gauche / droite, sur le temps. Le verdict suit les pourcentages arrondis, ceux qui
 * sont affichés : « Équilibré » de 45 à 55 %. null sans aucun temps de tétée.
 * @param {{ G: number, D: number }} seins temps par sein (ms)
 * @returns {{ pctG: number, pctD: number, verdict: string }|null}
 */
export function breastBalance({ G = 0, D = 0 } = {}) {
  if (!(G + D > 0)) return null;
  const pctG = Math.round((G / (G + D)) * 100);
  const pctD = 100 - pctG;
  const top = Math.max(pctG, pctD);
  const verdict = top <= 55 ? 'Équilibré' : `Le ${pctG > pctD ? 'gauche' : 'droit'} prédomine (${top}${NBSP}%)`;
  return { pctG, pctD, verdict };
}

/** « 9 repas (7 tétées, 2 biberons) » ; ce qui est à zéro n'est pas cité. */
export function describeMeals({ repas = 0, tetees = 0, biberons = 0 } = {}) {
  const parts = [tetees ? plural(tetees, 'tétée') : null, biberons ? plural(biberons, 'biberon') : null].filter(Boolean);
  return `${plural(repas, 'repas', 'repas')}${parts.length ? ` (${parts.join(', ')})` : ''}`;
}

/** Jour suivi ? Faux avant la première saisie : le jour n'a alors pas de valeur, et non zéro. */
const knownDay = (firstMs) => (r) => firstMs != null && dayBounds(r.day).end > firstMs;

/**
 * Courbe « Repas par jour ». Un jour d'avant la première saisie n'a pas de valeur (null, et
 * non zéro) ; le dernier jour est « en cours ». La moyenne porte sur les jours complets : null
 * s'il n'y en a pas encore (la valeur partielle du jour n'est pas une moyenne).
 * @param {{ rows: object[], firstMs: number|null }} stats résultat de mealStats
 */
export function mealCurve({ rows, firstMs }) {
  const known = knownDay(firstMs);
  return {
    points: rows.map((r, i) => ({
      day: r.day, value: known(r) ? r.repas : null, detail: describeMeals(r), ongoing: i === rows.length - 1,
    })),
    average: rows.slice(0, -1).some(known) ? dailyAverage(rows, 'repas', firstMs) : null,
  };
}

/** Nuit qui se termine le matin du jour donné (plage du foyer, changements d'heure compris). */
export function nightEndingOn(day, nightStart, nightEnd) {
  const [sh, sm] = hm(nightStart);
  const [eh, em] = hm(nightEnd);
  const crosses = sh * 60 + sm >= eh * 60 + em;
  const startDay = crosses ? addDays(day, -1) : day;
  return {
    start: parisWallToMs(startDay.y, startDay.mo, startDay.d, sh, sm),
    end: parisWallToMs(day.y, day.mo, day.d, eh, em),
  };
}

/**
 * Sommeil sur 7 jours, à partir des périodes dormies : temps dormi par jour (nuitMs : dans la plage
 * nuit ; siesteMs : le reste), réveils par nuit, plus long dodo, siestes (par leur libellé).
 */
export function sleepStats(events, nowMs, nightStart, nightEnd) {
  const night = { start: nightStart, end: nightEnd };
  const days = lastDays(nowMs);
  const from = dayBounds(days[0]).start;
  const periods = sleepPeriods(events, nowMs).filter((p) => p.startMs <= nowMs);
  const recent = periods.filter((p) => p.endMs > from);

  const rows = days.map((day) => {
    const { start, end } = dayBounds(day);
    const r = { day, siesteMs: 0, nuitMs: 0, totalMs: sleptBetween(recent, start, end) };
    for (const p of recent) {
      const [a, b] = [Math.max(p.startMs, start), Math.min(p.endMs, end)];
      if (b > a) r.nuitMs += nightMsBetween(a, b, night);
    }
    r.siesteMs = r.totalMs - r.nuitMs;
    return r;
  });

  let plusLongue = null;
  for (const p of recent) {
    const ms = p.endMs - p.startMs;
    if (ms > 0 && (!plusLongue || ms > plusLongue.ms)) plusLongue = { ms, startMs: p.startMs, ongoing: p.ongoing };
  }

  const nights = days.map((day) => {
    const { start, end } = nightEndingOn(day, nightStart, nightEnd);
    if (start > nowMs) return { day, reveils: null, current: false };
    return { day, reveils: nightWakings(periods, start, end), current: nowMs < end };
  });
  const firstMs = firstEventMs(events, nowMs);
  const finished = nights.filter((n) => n.reveils != null && !n.current
    && firstMs != null && nightEndingOn(n.day, nightStart, nightEnd).end > firstMs);

  const siestes = recent.filter((p) => p.startMs >= from && dodoKind(p, night) === 'sieste');
  return {
    rows,
    nights,
    plusLongue,
    reveilsMoyen: mean(finished.map((n) => n.reveils)),
    siestes: siestes.length,
    siesteMoyenneMs: mean(siestes.filter((p) => !p.ongoing).map((p) => p.endMs - p.startMs)),
    firstMs,
  };
}

/** Tranches de la journée, en heure de Paris : [début, fin[. */
export const DAY_SLOTS = [[0, 6], [6, 12], [12, 18], [18, 24]];

/**
 * Plus long moment entre deux instants qui se suivent, ou depuis le dernier jusqu'à maintenant
 * (ongoing). Il touche la période mais a pu commencer avant elle, comme une nuit. null sans aucun
 * instant connu.
 * @param {number[]} times instants triés
 */
function longestGap(times, from, nowMs) {
  let best = null;
  times.forEach((startMs, i) => {
    const ongoing = i === times.length - 1;
    const endMs = ongoing ? nowMs : times[i + 1];
    const ms = endMs - startMs;
    if (endMs > from && (!best || ms > best.ms)) best = { ms, startMs, ongoing };
  });
  return best;
}

/**
 * Couches sur 7 jours. Une couche pipi + caca compte pour un pipi, un caca, mais UNE couche.
 * - rows : pipis, cacas et couches par jour ; couches, cacas : leur nombre sur les 7 jours ;
 * - intervalMoyenMs : entre deux couches qui se suivent (null avec moins de deux) ;
 * - sansPipi, sansCaca : plus long moment (voir longestGap) ;
 * - tranches : couches par tranche de 6 h, en heure de Paris ;
 * - couleurs, consistances : nombre de cacas pour chaque valeur notée.
 */
export function diaperStats(events, nowMs) {
  const days = lastDays(nowMs);
  const from = dayBounds(days[0]).start;
  const all = events
    .filter((e) => isLive(e) && e.type === 'couche' && toMs(e.started_at) <= nowMs)
    .map((e) => ({ ms: toMs(e.started_at), data: e.data || {} }))
    .sort((a, b) => a.ms - b.ms);
  const recent = all.filter((c) => c.ms >= from);
  const having = (list, kind) => list.filter((c) => c.data[kind]);
  const gap = (kind) => longestGap(having(all, kind).map((c) => c.ms), from, nowMs);
  const cacas = having(recent, 'caca');
  const tally = (key) => {
    const counts = {};
    for (const { data } of having(cacas, key)) counts[data[key]] = (counts[data[key]] || 0) + 1;
    return counts;
  };
  return {
    rows: days.map((day) => {
      const { start, end } = dayBounds(day);
      const own = recent.filter((c) => c.ms >= start && c.ms < end);
      return { day, pipis: having(own, 'pipi').length, cacas: having(own, 'caca').length, couches: own.length };
    }),
    couches: recent.length,
    cacas: cacas.length,
    intervalMoyenMs: mean(recent.slice(1).map((c, i) => c.ms - recent[i].ms)),
    sansPipi: gap('pipi'),
    sansCaca: gap('caca'),
    tranches: DAY_SLOTS.map(([de, a]) => ({
      de, a, couches: recent.filter((c) => { const { h } = parisParts(c.ms); return h >= de && h < a; }).length,
    })),
    couleurs: tally('couleur'),
    consistances: tally('consistance'),
    firstMs: firstEventMs(events, nowMs),
  };
}

/** « 6 pipis, 4 cacas, 7 couches ». */
export const describeDiapers = ({ pipis = 0, cacas = 0, couches = 0 } = {}) =>
  [plural(pipis, 'pipi'), plural(cacas, 'caca'), plural(couches, 'couche')].join(', ');

/**
 * Courbe « Pipis et cacas par jour » : mêmes règles que mealCurve (pas de valeur avant la
 * première saisie, dernier jour « en cours », moyennes sur les jours complets seulement).
 * @param {{ rows: object[], firstMs: number|null }} stats résultat de diaperStats
 */
export function diaperCurve({ rows, firstMs }) {
  const known = knownDay(firstMs);
  const average = (key) => (rows.slice(0, -1).some(known) ? dailyAverage(rows, key, firstMs) : null);
  return {
    points: rows.map((r, i) => ({
      day: r.day, pipis: known(r) ? r.pipis : null, cacas: known(r) ? r.cacas : null, detail: describeDiapers(r), ongoing: i === rows.length - 1,
    })),
    averages: { pipis: average('pipis'), cacas: average('cacas') },
  };
}

/**
 * « Qui a fait quoi » sur 7 jours : couches, biberons et couchers (sommeils commencés), à celui
 * qui l'a fait (doneBy : data.fait_par, sinon l'auteur de la saisie).
 * @returns {{ userId: string, couches: number, biberons: number, couchers: number, total: number }[]}
 */
export function whoDidWhat(events, nowMs, fallbackUserId = null, members = []) {
  const from = dayBounds(lastDays(nowMs)[0]).start;
  const key = { couche: 'couches', biberon: 'biberons', sommeil: 'couchers' };
  const by = new Map();
  for (const e of events) {
    if (!isLive(e) || !key[e.type] || !inWindow(e, from, nowMs)) continue;
    const userId = doneBy(e, members, fallbackUserId);
    if (!userId) continue;
    if (!by.has(userId)) by.set(userId, { userId, couches: 0, biberons: 0, couchers: 0, total: 0 });
    const row = by.get(userId);
    row[key[e.type]]++;
    row.total++;
  }
  return [...by.values()].sort((a, b) => b.total - a.total || a.userId.localeCompare(b.userId));
}

// ---------- réponses et réactions (types « reponse » et « reaction ») ----------

/** Les 6 réactions possibles, dans l'ordre d'affichage (même liste que la contrainte en base). */
export const REACTIONS = ['❤️', '😂', '😮', '😢', '👍', '🙏'];

/** On peut répondre sous une note, un souvenir ou une saisie commentée. */
export const canReply = (e) => e?.type === 'note' || e?.type === 'souvenir' || Boolean(e?.data?.commentaire);

const authorOrMe = (e, me) => e.created_by ?? me;
const byTime = (a, b) => toMs(a.started_at) - toMs(b.started_at) || String(a.id).localeCompare(String(b.id));

/** Fil des réponses à une saisie, dans l'ordre chronologique. */
export function repliesOf(events, cibleId) {
  return events.filter((e) => isLive(e) && e.type === 'reponse' && e.data?.cible === cibleId).sort(byTime);
}

/**
 * Réactions à une saisie : une entrée par émoji présent, dans l'ordre de REACTIONS.
 * Une réaction encore sans created_by (en attente d'envoi) vient de « me ».
 * @returns {{ emoji: string, count: number, users: string[], mine: boolean }[]}
 */
export function reactionsOf(events, cibleId, me) {
  const by = new Map(REACTIONS.map((emoji) => [emoji, new Set()]));
  for (const e of events) {
    if (!isLive(e) || e.type !== 'reaction' || e.data?.cible !== cibleId || !by.has(e.data.emoji)) continue;
    by.get(e.data.emoji).add(authorOrMe(e, me));
  }
  return REACTIONS
    .map((emoji) => { const users = [...by.get(emoji)]; return { emoji, count: users.length, users, mine: users.includes(me) }; })
    .filter((r) => r.count > 0);
}

/**
 * Réaction de « me » à retirer ou à réactiver : la vivante si elle existe, sinon la plus
 * récente supprimée (on la réactive plutôt que d'en créer une nouvelle), sinon null.
 */
export function ownReaction(events, cibleId, emoji, me) {
  const mine = events.filter((e) => e.type === 'reaction' && e.data?.cible === cibleId
    && e.data?.emoji === emoji && authorOrMe(e, me) === me);
  return mine.find(isLive) || mine.sort(byTime).at(-1) || null;
}

/** Nombre de réponses à une saisie. */
export const replyCount = (events, cibleId) => repliesOf(events, cibleId).length;

// ---------- photo de profil ----------

/**
 * Recadrage carré centré d'une image w × h, réduite à max px de côté au plus (jamais agrandie).
 * @returns {{ sx: number, sy: number, side: number, out: number }} zone source et côté de sortie
 */
export function squareCrop(w, h, max = 512) {
  const side = Math.min(w, h);
  return {
    sx: Math.round((w - side) / 2),
    sy: Math.round((h - side) / 2),
    side,
    out: Math.min(side, max),
  };
}

// ---------- poids : saisi et affiché en kilos (virgule française), stocké en grammes ----------

/** 3250 → « 3,250 kg » ; null / vide → ''. */
export function formatKg(grams) {
  if (grams == null || grams === '' || !Number.isFinite(Number(grams))) return '';
  return `${kgInput(grams)} kg`;
}

/** 3250 → « 3,250 » (valeur d'un champ de saisie) ; null → ''. */
export function kgInput(grams) {
  if (grams == null || grams === '' || !Number.isFinite(Number(grams))) return '';
  return (Number(grams) / 1000).toFixed(3).replace('.', ',');
}

/**
 * Saisie en kilos → grammes entiers. Accepte « 3,25 », « 3.250 », « 3,250 kg ».
 * Un nombre ≥ 100 est compris comme des grammes (« 3250 »).
 * @returns {number|null} null si vide ; NaN si illisible
 */
export function parseKg(text) {
  const t = String(text ?? '').trim().toLowerCase().replace(/\s+/g, '').replace(/kg$/, '').replace(',', '.');
  if (!t) return null;
  if (!/^\d+(\.\d+)?$/.test(t)) return NaN;
  const n = Number(t);
  return Math.round(n >= 100 ? n : n * 1000);
}

// ---------- réponse à une réponse ----------

/** Message cité par une réponse (data.reponse_a), même supprimé ; null s'il n'y en a pas. */
export function quotedReply(events, reply) {
  const id = reply?.data?.reponse_a;
  if (!id) return null;
  return events.find((e) => e.id === id && e.type === 'reponse') || null;
}

// ---------- limites de saisie (poids et taille) ----------

/** Bornes acceptées, en grammes et en centimètres. */
export const LIMITS = {
  poidsNaissance: { min: 300, max: 7000 },   // 0,300 – 7,000 kg
  poidsPesee: { min: 300, max: 30000 },      // 0,300 – 30,000 kg
  tailleNaissance: { min: 35, max: 65 },     // cm
  taille: { min: 30, max: 130 },             // cm (mesures de croissance)
  perimetre: { min: 25, max: 60 },           // cm (périmètre crânien, V2 bloc B)
};

/**
 * Vérifie un poids (grammes, null = non renseigné).
 * @param {'naissance'|'pesee'} kind
 * @returns {string|null} message d'erreur, ou null si valable
 */
export function weightError(grams, kind = 'pesee') {
  if (grams === null) return null;
  const { min, max } = kind === 'naissance' ? LIMITS.poidsNaissance : LIMITS.poidsPesee;
  if (Number.isFinite(grams) && grams >= min && grams <= max) return null;
  const label = kind === 'naissance' ? 'Poids de naissance' : 'Poids';
  return `${label} : entre ${kgInput(min)} et ${kgInput(max)} kg (par exemple 3,250).`;
}

/** Saisie de taille (« 49,5 », « 49.5 ») → centimètres ; null si vide, NaN si illisible. */
export function parseCm(text) {
  const t = String(text ?? '').trim().toLowerCase().replace(/\s+/g, '').replace(/cm$/, '').replace(',', '.');
  if (!t) return null;
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}

/**
 * Vérifie une taille (cm, null = non renseignée).
 * @param {'naissance'|'mesure'} kind
 * @returns {string|null} message d'erreur, ou null si valable
 */
export function lengthError(cm, kind = 'mesure') {
  if (cm === null) return null;
  const { min, max } = kind === 'naissance' ? LIMITS.tailleNaissance : LIMITS.taille;
  if (Number.isFinite(cm) && cm >= min && cm <= max) return null;
  return `${kind === 'naissance' ? 'Taille de naissance' : 'Taille'} : entre ${min} et ${max} cm.`;
}

// ---------- santé (V2, bloc A) : température, médicaments et rappels, RDV, soins ----------

export const SOIN_LABEL = { bain: 'Bain', cordon: 'Cordon', ongles: 'Ongles' };
const RDV_LABEL = { pediatre: 'pédiatre', pmi: 'PMI', vaccin: 'vaccin' };
export const RDV_PRECISION_MAX = 60;

/** Texte de « Quel rendez-vous ? » tel qu'on l'enregistre : une seule ligne, sans espaces en trop. */
export const cleanPrecision = (s) => Array.from(String(s ?? '').replace(/[\s\p{Cc}]+/gu, ' ').trim()).slice(0, RDV_PRECISION_MAX).join('').trim();

/**
 * Nom court d'un RDV, d'après ses données : « pédiatre », « PMI », « ostéopathe » (precision, pour
 * « autre » seulement), sans le « RDV » ou « rendez-vous » que la personne aurait écrit devant.
 * '' pour un « autre » sans précision.
 */
export function rdvName(d) {
  if (d?.categorie !== 'autre') return RDV_LABEL[d?.categorie] || '';
  return cleanPrecision(d.precision).replace(/^(rdv|rendez[- ]vous)([ :-]+|$)/i, '').trim();
}

/** « RDV pédiatre », « RDV ostéopathe », « Rendez-vous ». La même règle que private.rdv_titre (schema.sql) et que la fonction calendrier. */
export const rdvTitle = (d) => (rdvName(d) ? `RDV ${rdvName(d)}` : 'Rendez-vous');
/** Limites de saisie de la température (l'app ; la base accepte 30 à 45 °C). */
export const TEMP_MIN = 34;
export const TEMP_MAX = 43;
export const FEVER = 38;

/** « 37,8 » ou « 37.8 » → 37.8 (une décimale) ; null si ce n'est pas un nombre. */
export function parseCelsius(text) {
  const t = String(text ?? '').trim().replace(/\s*°?\s*c?$/i, '').replace(',', '.');
  if (!/^\d{2}(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 10) / 10;
}

/** Message d'erreur d'une température saisie, ou null. */
export function temperatureError(c) {
  if (c == null || Number.isNaN(c)) return 'Indique la température, par exemple 37,5.';
  if (c < TEMP_MIN || c > TEMP_MAX) return `La température doit être entre ${TEMP_MIN} et ${TEMP_MAX} °C.`;
  return null;
}

/** 38 °C et plus : mise en évidence (sans commentaire). */
export const isFever = (c) => Number(c) >= FEVER;

/** 37.8 → « 37,8 °C ». */
export function formatCelsius(c) {
  const n = Number(c);
  if (!Number.isFinite(n)) return '';
  return `${n.toFixed(1).replace('.', ',')}${NBSP}°C`;
}

/** Nom de médicament comparable : sans majuscules, accents ni espaces (« Vitamine D » = « vitamined »). */
export function normName(text) {
  return String(text ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/\s+/g, '');
}

/** Index d'un jour de Paris (pour comparer deux jours). */
const dayNumber = (ms) => { const p = parisParts(ms); return Date.UTC(p.y, p.mo - 1, p.d) / DAY; };
/** Même jour calendaire de Paris ? */
export const sameParisDay = (a, b) => dayNumber(a) === dayNumber(b);

/**
 * Cette prise correspond-elle à ce médicament ? Le rappel d'abord (reminder_id), sinon le
 * nom sans majuscules, accents ni espaces.
 * @param {object} e event
 * @param {{ reminderId?: string|null, nom: string }} med
 */
export function isTakeOf(e, med) {
  if (e?.type !== 'medicament' || e.deleted_at) return false;
  if (med.reminderId && e.data?.reminder_id === med.reminderId) return true;
  return normName(e.data?.nom) !== '' && normName(e.data?.nom) === normName(med.nom);
}

/** Prises de ce médicament le même jour de Paris que atMs (déjà passées), de la plus ancienne à la plus récente. */
export function takesOnDay(events, med, atMs, nowMs = Infinity, exceptId = null) {
  return events
    .filter((e) => e.id !== exceptId && isTakeOf(e, med) && toMs(e.started_at) <= nowMs && sameParisDay(toMs(e.started_at), atMs))
    .sort((a, b) => toMs(a.started_at) - toMs(b.started_at));
}

/** Rappels actifs de ce bébé, rangés par heure. */
export function activeReminders(reminders = [], babyId = null) {
  return reminders
    .filter((r) => r.active && (!babyId || r.baby_id === babyId))
    .sort((a, b) => String(a.time_of_day || '').localeCompare(String(b.time_of_day || '')) || String(a.label).localeCompare(String(b.label)));
}

/** Instant de l'heure du rappel le jour de Paris de nowMs (00:00 si pas d'heure). */
export function reminderDueMs(reminder, nowMs) {
  const p = parisParts(nowMs);
  const [h = 0, mi = 0] = String(reminder.time_of_day || '00:00').split(':').map(Number);
  return parisWallToMs(p.y, p.mo, p.d, h, mi);
}

// Notifications d'un rappel (bloc F). L'envoi est calculé par la base (private.push_dues) ; ici, seulement
// ce que montrent les Réglages. Mêmes règles : première à time_of_day, puis toutes les repeat_hours
// jusqu'à end_time compris ; 0 = une seule.
export const REPEAT_DEFAULT = 2;
export const REMINDER_END_DEFAULT = '22:00';

const clockMin = (t) => { const [h, mi] = String(t).split(':').map(Number); return h * 60 + mi; };

/** Heures des notifications d'un rappel : ['08:00', '10:00', … '22:00']. */
export function reminderSlots({ time_of_day, repeat_hours = REPEAT_DEFAULT, end_time = REMINDER_END_DEFAULT }) {
  if (!time_of_day) return [];
  const start = clockMin(time_of_day);
  const out = [start];
  if (repeat_hours > 0) for (let m = start + repeat_hours * 60; m <= clockMin(end_time); m += repeat_hours * 60) out.push(m);
  return out.map((m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
}

/** « chaque jour à 08:00, puis toutes les 2 h jusqu'à 22:00 », « chaque jour à 08:00 ». */
export function reminderHours(r) {
  const slots = reminderSlots(r);
  const first = `chaque jour à ${slots[0] || '00:00'}`;
  if (slots.length < 2) return first;
  return `${first}, puis toutes les ${r.repeat_hours ?? REPEAT_DEFAULT}${NBSP}h jusqu'à ${String(r.end_time ?? REMINDER_END_DEFAULT).slice(0, 5)}`;
}

/** Endroit où un tap sur une notification ouvre l'app : « rappel:<id> » ou « rdv:<id> » ; sinon null. */
export function parseTarget(text) {
  const m = /^(rappel|rdv):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.exec(String(text ?? ''));
  return m ? { kind: m[1], id: m[2] } : null;
}

/** Prochain créneau d'un rappel, strictement après nowMs : aujourd'hui, sinon le premier de demain (Paris). */
export function nextSlotMs(reminder, nowMs) {
  const slots = reminderSlots(reminder);
  const today = parisDay(nowMs);
  for (const day of [today, addDays(today, 1)]) {
    for (const slot of slots.length ? slots : ['00:00']) {
      const [h, mi] = slot.split(':').map(Number);
      const ms = parisWallToMs(day.y, day.mo, day.d, h, mi);
      if (ms > nowMs) return ms;
    }
  }
  return dayBounds(addDays(today, 1)).end;
}

/** « Pas encore » touché à atMs : la ligne reste repliée jusqu'au créneau suivant du rappel. */
export const laterHides = (reminder, atMs, nowMs) =>
  Number.isFinite(atMs) && atMs <= nowMs && nowMs < nextSlotMs(reminder, atMs);

/**
 * La ligne de rappel de l'accueil : une seule, même si plusieurs rappels sont dus.
 * @param {object[]} due dueReminders()
 * @param {Object<string, number>} later rappels repliés sur ce téléphone : { [id]: instant du tap }
 * @param {string|null} frontId rappel redemandé : il passe devant
 * @returns {{ shown: object|null, waiting: object[] }} shown : la ligne ; waiting : ceux de la
 *   pastille, en commençant par celui qu'un tap doit montrer
 */
export function reminderLine(due, later, frontId, nowMs) {
  const open = due.filter((st) => !laterHides(st.reminder, later[st.reminder.id], nowMs));
  const shown = open.find((st) => st.reminder.id === frontId) || open[0] || null;
  const at = due.indexOf(shown); // −1 : aucune ligne, la pastille commence par le premier
  return { shown, waiting: [...due.slice(at + 1), ...due.slice(0, Math.max(at, 0))] };
}

/** « Pas aujourd'hui » de ce rappel pour le jour de Paris de nowMs, ou null. */
export function skipOfDay(events, reminderId, nowMs) {
  return events.find((e) => e.type === 'rappel_saute' && !e.deleted_at && e.data?.reminder_id === reminderId
    && sameParisDay(toMs(e.started_at), nowMs)) || null;
}

/**
 * État d'un rappel aujourd'hui (jour de Paris) :
 * - 'donne' : au moins une prise aujourd'hui (takes) ;
 * - 'saute' : « Pas aujourd'hui » noté (skip) ;
 * - 'du' : heure passée, rien de noté → ligne de rappel ;
 * - 'a-venir' : heure pas encore passée.
 */
export function reminderStatus(reminder, events, nowMs) {
  const med = { reminderId: reminder.id, nom: reminder.label };
  const takes = takesOnDay(events, med, nowMs, nowMs);
  const skip = skipOfDay(events, reminder.id, nowMs);
  const dueMs = reminderDueMs(reminder, nowMs);
  const state = takes.length ? 'donne' : skip ? 'saute' : nowMs >= dueMs ? 'du' : 'a-venir';
  return { reminder, state, dueMs, takes, skip };
}

/** Rappels à donner maintenant (heure passée, ni donné, ni « pas aujourd'hui »). */
export function dueReminders(reminders, events, nowMs, babyId = null) {
  return activeReminders(reminders, babyId)
    .map((r) => reminderStatus(r, events, nowMs))
    .filter((st) => st.state === 'du');
}

/**
 * Dernière prise de chaque médicament. Un médicament = un rappel (prises rattachées par
 * reminder_id ou par nom) ou, sans rappel, un nom normalisé. sinceMs : prises à partir de
 * cet instant (24 h sur l'accueil, 7 jours dans Santé) ; withReminders : les rappels actifs
 * figurent même sans prise récente.
 * @returns {{ key: string, nom: string, dose: string, reminder: object|null, last: object|null, today: number }[]}
 */
export function medicationSummary(events, reminders, nowMs, { sinceMs = -Infinity, withReminders = true, babyId = null } = {}) {
  const active = activeReminders(reminders, babyId);
  const groups = new Map();
  const group = (key, init) => { if (!groups.has(key)) groups.set(key, { key, last: null, today: 0, ...init }); return groups.get(key); };
  if (withReminders) for (const r of active) group(`r:${r.id}`, { nom: r.label, dose: r.dose || '', reminder: r });

  const takes = events
    .filter((e) => e.type === 'medicament' && !e.deleted_at && toMs(e.started_at) <= nowMs)
    .sort((a, b) => toMs(a.started_at) - toMs(b.started_at));
  for (const e of takes) {
    const t = toMs(e.started_at);
    const r = active.find((x) => isTakeOf(e, { reminderId: x.id, nom: x.label }));
    if (!r && t < sinceMs) continue;
    const g = r
      ? group(`r:${r.id}`, { nom: r.label, dose: r.dose || '', reminder: r })
      : group(`n:${normName(e.data?.nom)}`, { nom: String(e.data?.nom || '').trim(), dose: String(e.data?.dose || '').trim(), reminder: null });
    if (r && t < sinceMs && !withReminders) continue;
    g.last = e;
    if (!r) { g.nom = String(e.data?.nom || '').trim() || g.nom; g.dose = String(e.data?.dose || '').trim(); }
    if (sameParisDay(t, nowMs)) g.today++;
  }
  return [...groups.values()]
    .filter((g) => g.reminder || (g.last && toMs(g.last.started_at) >= sinceMs))
    .sort((a, b) => (b.last ? toMs(b.last.started_at) : -Infinity) - (a.last ? toMs(a.last.started_at) : -Infinity)
      || a.nom.localeCompare(b.nom));
}

/** Médicaments récents sans rappel (pour la saisie en un tap), du plus récent au plus ancien. */
export function recentMedications(events, reminders, nowMs, days = 7, babyId = null) {
  return medicationSummary(events, reminders, nowMs, { sinceMs: nowMs - days * DAY, withReminders: false, babyId })
    .filter((g) => !g.reminder);
}

/** Prochain RDV dans les withinMs à venir (7 jours par défaut), ou null. */
export function nextRdv(events, nowMs, withinMs = 7 * DAY) {
  let best = null;
  for (const e of events) {
    if (e.type !== 'rdv' || e.deleted_at) continue;
    const t = toMs(e.started_at);
    if (t <= nowMs || t > nowMs + withinMs) continue;
    if (!best || t < toMs(best.started_at)) best = e;
  }
  return best;
}

/** RDV à venir (tous), du plus proche au plus lointain. */
export function upcomingRdvs(events, nowMs) {
  return events
    .filter((e) => e.type === 'rdv' && !e.deleted_at && toMs(e.started_at) > nowMs)
    .sort((a, b) => toMs(a.started_at) - toMs(b.started_at));
}

const weekdayFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, weekday: 'long' });
const longDayFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'short' });

/** RDV : « aujourd'hui 10:30 », « demain 10:30 », « jeudi 10:30 » (< 7 jours), « jeudi 18 déc. 10:30 » ; passé : formatWhen. */
export function formatRdvWhen(ms, nowMs) {
  if (ms <= nowMs) return formatWhen(ms, nowMs);
  const diff = dayNumber(ms) - dayNumber(nowMs);
  const clock = formatClock(ms);
  if (diff === 0) return `aujourd'hui ${clock}`;
  if (diff === 1) return `demain ${clock}`;
  if (diff < 7) return `${weekdayFmt.format(new Date(ms))} ${clock}`;
  return `${longDayFmt.format(new Date(ms))} ${clock}`;
}

const weekdayShortFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, weekday: 'short' });
const dayMonthShortFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, day: 'numeric', month: 'short' });

/**
 * RDV à venir en deux lignes courtes (une case de la carte Santé, 95 px sur un écran de 375) :
 * « 13:00 / aujourd'hui », « 13:00 / demain », « sam. 13:00 / dans 4 jours », « 30 déc. / à 17:15 ».
 */
export function rdvCell(ms, nowMs) {
  const diff = dayNumber(ms) - dayNumber(nowMs);
  const clock = formatClock(ms);
  if (diff >= 7) return { v: dayMonthShortFmt.format(new Date(ms)), s: `à ${clock}` };
  return { v: diff < 2 ? clock : `${weekdayShortFmt.format(new Date(ms))} ${clock}`, s: daysUntilLabel(ms, nowMs) };
}

/** Nom d'un RDV en début de ligne, là où « RDV » est déjà dit : « Pédiatre », « PMI », « Ostéopathe », « Rendez-vous ». */
export const rdvHeading = (d) => cap1(rdvName(d) || 'rendez-vous');

/**
 * Carte Santé de l'accueil (bloc D2, v34) : dernière température des 24 h ou, sans elle, dernier
 * poids ; médicament du jour ; prochain RDV (sans limite de date). Données brutes ; healthCardText
 * les met en mots.
 * med.kind :
 * - 'double' : un médicament pris 2 fois ou plus aujourd'hui (prioritaire : couleur d'alerte) ;
 * - 'rappel' : un seul rappel actif (state : donne, saute, du, a-venir) ;
 * - 'rappels' : plusieurs rappels actifs (done / total, premier restant) ;
 * - 'prise' : pas de rappel, dernière prise des 24 h ; 'aucun' : rien.
 */
export function healthCard(events, reminders, nowMs, baby = null) {
  const babyId = baby?.id ?? null;
  const live = events.filter((e) => !e.deleted_at && (!babyId || !e.baby_id || e.baby_id === babyId));
  const temp = lastTemperature(live, nowMs);
  const poids = temp ? null : growthSeries(live, baby, 'poids', nowMs).at(-1) || null;
  const rdv = upcomingRdvs(live, nowMs)[0] || null;

  const active = activeReminders(reminders, babyId);
  const groups = medicationSummary(live, reminders, nowMs, { sinceMs: nowMs - DAY, babyId });
  const double = groups.find((g) => g.today >= 2);
  let med;
  if (double) {
    med = { kind: 'double', nom: double.nom, count: double.today };
  } else if (active.length === 1) {
    const st = reminderStatus(active[0], live, nowMs);
    const nextMs = nextSlotMs(active[0], nowMs); // le créneau d'aujourd'hui où la ligne et la notification reviennent
    med = {
      kind: 'rappel', nom: active[0].label, state: st.state, nextMs: sameParisDay(nextMs, nowMs) ? nextMs : null,
      take: st.takes.at(-1) || null, skip: st.skip,
    };
  } else if (active.length > 1) {
    const sts = active.map((r) => reminderStatus(r, live, nowMs));
    const left = sts.filter((s) => s.state === 'du' || s.state === 'a-venir');
    med = {
      kind: 'rappels', done: sts.length - left.length, total: sts.length, next: left[0]?.reminder.label || null,
      due: sts.some((s) => s.state === 'du'),
    };
  } else {
    const g = groups.find((x) => !x.reminder && x.last);
    med = g ? { kind: 'prise', nom: g.nom, take: g.last } : { kind: 'aucun' };
  }
  return { temp, poids, med, rdv };
}

/**
 * Textes des trois cases de la carte Santé : { k (libellé), v (valeur), s (détail), alert, ok, due }.
 * La première est « temp » ou, sans température de moins de 24 h, « poids » (l'autre est null).
 * nameOf(e) : nom affiché de l'auteur d'une saisie (« Maman »), ou ''.
 */
export function healthCardText(card, nowMs, nameOf = () => '') {
  const by = (e) => { const n = nameOf(e); return n ? ` · ${n}` : ''; };
  const temp = card.temp
    ? { k: 'Température', v: formatCelsius(card.temp.data?.celsius), s: formatWhen(toMs(card.temp.started_at), nowMs), alert: isFever(card.temp.data?.celsius) }
    : null;
  const poids = card.temp ? null : card.poids
    ? { k: 'Poids', v: formatKg(card.poids.value), s: 'voir la courbe' }
    : { k: 'Poids', v: '—', s: 'pas encore noté' };

  const m = card.med;
  let med;
  switch (m.kind) {
    case 'double': med = { k: m.nom, v: `${m.count} prises`, s: "aujourd'hui", alert: true }; break;
    case 'rappel':
      if (m.state === 'donne') med = { k: m.nom, v: 'Donnée ✓', s: `${formatClock(toMs(m.take.started_at))}${by(m.take)}`, ok: true };
      else if (m.state === 'saute') med = { k: m.nom, v: "Pas aujourd'hui", s: nameOf(m.skip) ? `par ${nameOf(m.skip)}` : '' };
      else med = { k: m.nom, v: 'À donner', s: m.nextMs ? `rappel à ${formatClock(m.nextMs)}` : 'pas encore notée', due: m.state === 'du' };
      break;
    case 'rappels':
      med = { k: 'Rappels', v: `${m.done}/${m.total} faits`, s: m.next ? `${m.next} à donner` : 'tout est fait', ok: !m.next, due: m.due };
      break;
    case 'prise': med = { k: 'Médicament', v: m.nom, s: `${formatClock(toMs(m.take.started_at))}${by(m.take)}` }; break;
    default: med = { k: 'Médicament', v: '—', s: 'rien en 24 h' };
  }

  const rdv = card.rdv
    ? { k: 'Prochain RDV', ...rdvCell(toMs(card.rdv.started_at), nowMs) }
    : { k: 'Prochain RDV', v: '—', s: 'aucun prévu' };
  return { temp, poids, med, rdv };
}

/** Dernier soin de ce genre (bain, cordon, ongles), déjà passé, ou null. */
export function lastSoin(events, soin, nowMs = Infinity) {
  let best = null;
  for (const e of events) {
    if (e.type !== 'soin' || e.deleted_at || e.data?.soin !== soin) continue;
    const t = toMs(e.started_at);
    if (t > nowMs) continue;
    if (!best || t > toMs(best.started_at)) best = e;
  }
  return best;
}

/** En jours de Paris : « aujourd'hui », « hier », « il y a 2 j ». */
export function daysAgoLabel(ms, nowMs) {
  const diff = dayNumber(nowMs) - dayNumber(ms);
  if (diff <= 0) return "aujourd'hui";
  if (diff === 1) return 'hier';
  return `il y a ${diff}${NBSP}j`;
}

/** Dernière température des withinMs passées (24 h par défaut), ou null. */
export function lastTemperature(events, nowMs, withinMs = DAY) {
  let best = null;
  for (const e of events) {
    if (e.type !== 'temperature' || e.deleted_at) continue;
    const t = toMs(e.started_at);
    if (t > nowMs || t < nowMs - withinMs) continue;
    if (!best || t > toMs(best.started_at)) best = e;
  }
  return best;
}

// ---------- croissance (V2, bloc B) : poids, taille, périmètre crânien ----------
// Une mesure = une saisie « croissance » : { poids_g?, taille_cm?, perimetre_cm? } (au moins
// une). Le poids et la taille de naissance de la fiche servent de premier point. Aucune
// courbe de référence, aucun commentaire : les mesures de Cléa, telles quelles.

/** Clés de mesure : poids (grammes), taille et périmètre crânien (cm). */
export const GROWTH = {
  poids: { key: 'poids_g', label: 'Poids', unit: 'kg' },
  taille: { key: 'taille_cm', label: 'Taille', unit: 'cm' },
  perimetre: { key: 'perimetre_cm', label: 'Périmètre crânien', unit: 'cm' },
};

/** Vérifie un périmètre crânien (cm, null = non renseigné) ; message d'erreur ou null. */
export function headError(cm) {
  if (cm === null) return null;
  const { min, max } = LIMITS.perimetre;
  if (Number.isFinite(cm) && cm >= min && cm <= max) return null;
  return `Périmètre crânien : entre ${min} et ${max} cm.`;
}

/** 49.5 → « 49,5 cm » ; 52 → « 52 cm » ; null → ''. */
export function formatCm(cm) {
  const n = Number(cm);
  if (cm == null || cm === '' || !Number.isFinite(n)) return '';
  return `${String(Math.round(n * 10) / 10).replace('.', ',')}${NBSP}cm`;
}

/** Valeur lisible d'une mesure : « 3,450 kg », « 52 cm ». */
export const formatGrowth = (kind, v) => (kind === 'poids' ? formatKg(v) : formatCm(v));

/** « 3,450 kg, taille 52 cm, PC 36 cm » (détail d'une saisie de croissance). */
export function describeGrowth(data = {}) {
  return [
    data.poids_g != null ? formatKg(data.poids_g) : null,
    data.taille_cm != null ? `taille ${formatCm(data.taille_cm)}` : null,
    data.perimetre_cm != null ? `PC ${formatCm(data.perimetre_cm)}` : null,
  ].filter(Boolean).join(', ');
}

/**
 * Série d'une mesure, de la plus ancienne à la plus récente : les saisies « croissance »
 * déjà passées (hors supprimées, de ce bébé) qui la renseignent, précédées du point de
 * naissance de la fiche (poids et taille, s'il y a une date de naissance).
 * @param {'poids'|'taille'|'perimetre'} kind
 * @returns {{ ms: number, value: number, event: object|null, birth: boolean }[]}
 */
export function growthSeries(events, baby, kind, nowMs = Infinity) {
  const { key } = GROWTH[kind];
  const pts = [];
  for (const e of events) {
    if (e.type !== 'croissance' || e.deleted_at) continue;
    if (baby?.id && e.baby_id && e.baby_id !== baby.id) continue;
    const v = Number(e.data?.[key]);
    const t = toMs(e.started_at);
    if (e.data?.[key] == null || !Number.isFinite(v) || t > nowMs) continue;
    pts.push({ ms: t, value: v, event: e, birth: false });
  }
  const birthKey = { poids: 'birth_weight_g', taille: 'birth_length_cm' }[kind];
  const birthMs = baby?.birth_at ? toMs(baby.birth_at) : null;
  const birthV = birthKey ? Number(baby?.[birthKey]) : NaN;
  if (birthMs != null && baby?.[birthKey] != null && Number.isFinite(birthV) && birthMs <= nowMs) {
    pts.push({ ms: birthMs, value: birthV, event: null, birth: true });
  }
  // À instant égal, la saisie passe après la fiche (elle est plus récente).
  return pts.sort((a, b) => a.ms - b.ms || Number(a.event != null) - Number(b.event != null));
}

/**
 * Écart entre les deux derniers points d'une série : { delta, days, from, to }, ou null
 * s'il y a moins de deux points. days : jours calendaires de Paris entre les deux.
 */
export function growthGain(series) {
  if (!series || series.length < 2) return null;
  const from = series[series.length - 2];
  const to = series[series.length - 1];
  return { delta: to.value - from.value, days: dayNumber(to.ms) - dayNumber(from.ms), from, to };
}

/** « +180 g en 7 j », « −50 g en 2 j », « +1,5 cm en 14 j », « +20 g le même jour ». */
export function formatGain(kind, gain) {
  if (!gain) return '';
  const sign = gain.delta > 0 ? '+' : gain.delta < 0 ? '−' : '±';
  const abs = Math.abs(gain.delta);
  const amount = kind === 'poids'
    ? `${sign}${String(Math.round(abs)).replace(/(?=\d{3}$)\B/, NBSP)}${NBSP}g`
    : `${sign}${String(Math.round(abs * 10) / 10).replace('.', ',')}${NBSP}cm`;
  return `${amount} ${gain.days > 0 ? `en ${gain.days}${NBSP}j` : 'le même jour'}`;
}

// ---------- repères de l'OMS (v35) ----------
// Les tables sont dans js/oms-filles.js (produit par outils/oms.mjs), passées en argument : elles ne
// sont chargées qu'avec l'écran Croissance.

/** Lignes des repères, de la plus basse à la plus haute. */
export const OMS_LINES = ['-2', '-1', 'M', '+1', '+2'];
/** « −2 » avec le vrai signe moins ; « M », « +1 » tels quels. */
export const omsLineName = (line) => line.replace('-', '−');

/** Périodes de la courbe ; days : dernier jour (mois de l'OMS : 30,4375 jours). */
export const GROWTH_PERIODS = [
  { id: '3', label: '3\u00a0mois', days: 91, minor: 0.25, major: 1, named: 1 },
  { id: '6', label: '6\u00a0mois', days: 183, minor: 0.5, major: 1, named: 2 },
  { id: '12', label: '1\u00a0an', days: 365, minor: 1, major: 3, named: 3 },
  { id: '24', label: '2\u00a0ans', days: 730, minor: 1, major: 6, named: 6 },
];
const OMS_MONTH = 30.4375;

/** Période choisie selon l'âge : la plus courte qui le contient ; 2 ans au-delà. */
export const growthPeriodFor = (ageDays) =>
  (GROWTH_PERIODS.find((p) => (ageDays ?? 0) <= p.days) || GROWTH_PERIODS.at(-1)).id;

/** Valeurs des lignes un jour donné, dans l'unité de la saisie (g ou cm) ; null hors de la table. */
export function omsAt(table, kind, day) {
  const lines = table[kind];
  if (!Number.isInteger(day) || day < 0 || day >= lines.M.length) return null;
  const k = kind === 'poids' ? 1 : 1000;
  return Object.fromEntries(OMS_LINES.map((l) => [l, lines[l][day] / k]));
}

/**
 * Place d'une mesure parmi les repères de son jour : « entre −1 et M », « sur M », « sous −2 »,
 * « au-dessus de +2 ». Un constat, jamais un jugement. « sur » : la même valeur, à la précision de
 * la saisie (1 g ; 0,1 cm). null hors de la table (après 2 ans).
 */
export function omsPlace(table, kind, day, value) {
  const at = omsAt(table, kind, day);
  if (!at) return null;
  const same = kind === 'poids' ? 0.5 : 0.05;
  const on = OMS_LINES.find((l) => Math.abs(at[l] - value) < same);
  if (on) return `sur ${omsLineName(on)}`;
  const above = OMS_LINES.findIndex((l) => value < at[l]);
  if (above === 0) return 'sous −2';
  if (above < 0) return 'au-dessus de +2';
  return `entre ${omsLineName(OMS_LINES[above - 1])} et ${omsLineName(OMS_LINES[above])}`;
}

/** Axe vertical : bornes sur le quadrillage, traits fins et traits chiffrés (4 à 8 chiffres environ). */
export function growthAxis(kind, min, max) {
  const steps = kind === 'poids' ? [[1000, 500], [2000, 1000], [5000, 1000]] : [[1, 0.5], [2, 1], [5, 1], [10, 5]];
  const [major, minor] = steps.find(([step]) => (max - min) / step <= 7) || steps[steps.length - 1];
  const lo = Math.floor(min / minor) * minor;
  const hi = Math.ceil(max / minor) * minor;
  const grid = [];
  for (let k = 0; lo + k * minor <= hi + 1e-9; k++) {
    const v = lo + k * minor;
    grid.push({ v, major: Math.abs(v / major - Math.round(v / major)) < 1e-9 });
  }
  return { lo, hi, grid };
}

/**
 * Tout ce qu'il faut pour dessiner une courbe : lignes de l'OMS, mesures à leur âge, quadrillage.
 * @param {{ ms, value, event, birth }[]} series growthSeries()
 * @param {string} periodId GROWTH_PERIODS
 * @returns {{ days: number, lines: Object<string, {day, v}[]>, points: object[], y: object, x: object[] }}
 *   points : mesures de la période, avec day et place
 */
export function growthChart(series, birthMs, table, kind, periodId) {
  const period = GROWTH_PERIODS.find((p) => p.id === periodId);
  const { days } = period;
  const step = Math.max(1, Math.floor(days / 120)); // un point tous les 3 à 6 px suffit à une ligne lisse
  const sampled = [];
  for (let d = 0; d < days; d += step) sampled.push(d);
  sampled.push(days);
  const rows = sampled.map((day) => ({ day, at: omsAt(table, kind, day) }));
  const lines = Object.fromEntries(OMS_LINES.map((l) => [l, rows.map((r) => ({ day: r.day, v: r.at[l] }))]));

  const points = series.map((p) => ({ ...p, day: ageParts(birthMs, p.ms)?.days }))
    .filter((p) => p.day <= days)
    .map((p) => ({ ...p, place: omsPlace(table, kind, p.day, p.value) }));

  const values = [...lines['-2'], ...lines['+2']].map((p) => p.v).concat(points.map((p) => p.value));
  const y = growthAxis(kind, Math.min(...values), Math.max(...values));
  const x = [];
  for (let k = 0; k * period.minor * OMS_MONTH <= days + 1; k++) {
    const months = k * period.minor;
    x.push({
      day: Math.min(days, months * OMS_MONTH),
      major: Number.isInteger(months / period.major),
      name: !Number.isInteger(months / period.named) ? null : months === 0 ? 'naissance'
        : months % 12 ? `${months}${NBSP}mois` : plural(months / 12, 'an'),
    });
  }
  return { days, lines, points, y, x };
}

/**
 * Âge de date à date, en jours calendaires de Paris ; null sans date de naissance ou avant elle.
 * Un mois est complet le même quantième du mois suivant ou, s'il n'existe pas, le 1er d'après
 * (née le 31 janvier : 1 mois le 1er mars). Règle des souvenirs, des courbes et de la page du
 * pédiatre : un souvenir ou une mesure n'a qu'une date. L'en-tête, lui, compte aussi l'heure
 * de naissance (babyAge).
 * @returns {{ days: number, months: number, rest: number }|null}
 *   days : jours en tout ; months : mois complets ; rest : jours depuis le dernier mois complet
 */
export function ageParts(birthMs, ms) {
  return birthMs == null || !Number.isFinite(birthMs) ? null : ageOnDay(birthMs, dayNumber(ms));
}

/** L'âge de date à date un jour donné (numéro de jour, voir dayNumber). */
function ageOnDay(birthMs, today) {
  const days = today - dayNumber(birthMs);
  if (days < 0) return null;
  const b = parisParts(birthMs);
  const p = parisParts(today * DAY); // minuit UTC : le même jour à Paris
  const months = (p.y - b.y) * 12 + (p.mo - b.mo) - (p.d < b.d ? 1 : 0);
  // Jour où le dernier mois s'est complété (jour 0 du mois suivant = dernier jour du mois).
  const lastOfMonth = new Date(Date.UTC(b.y, b.mo + months, 0)).getUTCDate();
  const since = b.d <= lastOfMonth
    ? Date.UTC(b.y, b.mo - 1 + months, b.d)
    : Date.UTC(b.y, b.mo + months, 1);
  return { days, months, rest: today - since / DAY };
}

/** « 1 an », « 2 ans et 3 mois ». */
function yearsAndMonths(months) {
  const years = plural(Math.floor(months / 12), 'an');
  return months % 12 ? `${years} et ${months % 12}${NBSP}mois` : years;
}

/**
 * Âge affiché sous le prénom, sur l'accueil : « premier jour », « 18 jours » (avant 1 mois),
 * « 3 mois et 19 jours », « 1 an et 2 mois ». null sans date de naissance ou avant elle.
 * À l'heure près : un jour (donc un mois, un an) n'est complet qu'à l'heure de naissance, heure
 * de Paris. Avant cette heure, c'est encore l'âge de la veille. L'instant du passage est calculé
 * (et non l'horloge comparée) : la nuit où 2h30 existe deux fois, l'âge ne revient pas en arrière.
 */
export function babyAge(birthMs, nowMs) {
  if (birthMs == null || !(nowMs >= birthMs)) return null;
  const b = parisParts(birthMs);
  const t = parisDay(nowMs);
  const passed = nowMs >= parisWallToMs(t.y, t.mo, t.d, b.h, b.mi);
  const age = ageOnDay(birthMs, Math.max(dayNumber(birthMs), dayNumber(nowMs) - (passed ? 0 : 1)));
  if (age.days === 0) return 'premier jour';
  if (age.months < 1) return plural(age.days, 'jour');
  if (age.months >= 12) return yearsAndMonths(age.months);
  const months = `${age.months}${NBSP}mois`;
  return age.rest ? `${months} et ${plural(age.rest, 'jour')}` : months;
}

/**
 * Âge à un instant, depuis la naissance : « naissance », « 12 j », « 5 sem. », « 4 mois ».
 * Jours calendaires de Paris ; null sans date de naissance.
 */
export function ageAt(birthMs, ms) {
  if (birthMs == null || !Number.isFinite(birthMs)) return null;
  const age = ageParts(birthMs, ms);
  if (!age || age.days === 0) return 'naissance';
  if (age.days < 30) return `${age.days}${NBSP}j`;
  if (age.days < 91) return `${Math.floor(age.days / 7)}${NBSP}sem.`;
  return `${age.months}${NBSP}mois`;
}

/** Dernière mesure de chaque sorte (poids, taille, PC) et son écart avec la précédente. */
export function growthSummary(events, baby, nowMs = Infinity) {
  return Object.keys(GROWTH).map((kind) => {
    const series = growthSeries(events, baby, kind, nowMs);
    return { kind, series, last: series[series.length - 1] || null, gain: growthGain(series) };
  });
}

// ---------- export JSON (V2, bloc C) ----------
// Pour les parents : foyer, membres (nom affiché et rôle, jamais d'e-mail ni d'identifiant
// de compte), bébé (sans photo), rappels et saisies. Arbitrage du 10 déc. 2026 : SANS les
// saisies supprimées, les réactions ni la photo ; AVEC les notes, commentaires et réponses.

export const EXPORT_VERSION = 1;

/** Nom du fichier : « clea-et-nous-2026-12-10.json » (jour de Paris). */
export function exportFileName(nowMs) {
  const p = parisParts(nowMs);
  return `clea-et-nous-${p.y}-${String(p.mo).padStart(2, '0')}-${String(p.d).padStart(2, '0')}.json`;
}

/**
 * Contenu de l'export.
 * @param {{ household: object, members: object[], babies: object[], reminders?: object[], events: object[], nowMs: number }} o
 */
export function buildExport({ household, members = [], babies = [], reminders = [], events = [], nowMs }) {
  const name = (userId) => members.find((m) => m.user_id === userId)?.display_name || null;
  const babyName = (id) => babies.find((b) => b.id === id)?.first_name || null;
  const saisies = events
    .filter((e) => !e.deleted_at && e.type !== 'reaction')
    .sort((a, b) => toMs(a.started_at) - toMs(b.started_at) || String(a.id).localeCompare(String(b.id)))
    .map((e) => {
      // Photos et vidéos d'un souvenir (V3) : leurs légendes seulement (et « video »), jamais de
      // fichier, d'id ni de chemin.
      // fait_par est un identifiant de compte : seul le nom sort, dans « par ».
      const {
        photo_path: _path, photo_v: _v, photo_legende: _legende, photo_rang: _rang, photos: _photos, couverture: _couverture, fait_par: _doer, ...data
      } = e.data || {};
      const doer = doneBy(e, members);
      const photos = souvenirPhotos(e);
      if (isMemory(e) && photos.length) data.photos = photos.map((p) => ({ ...(isVideo(p) ? { type: 'video' } : {}), legende: p.legende || null }));
      return {
        id: e.id,
        type: e.type,
        bebe: babyName(e.baby_id),
        debut: e.started_at,
        fin: e.ended_at ?? null,
        par: name(doer),
        ...(doer !== e.created_by ? { notee_par: name(e.created_by) } : {}),
        data,
      };
    });
  return {
    application: 'Clea & Nous',
    format: EXPORT_VERSION,
    exporte_le: new Date(nowMs).toISOString(),
    fuseau: 'Europe/Paris',
    unites: { poids_g: 'grammes', taille_cm: 'centimètres', perimetre_cm: 'centimètres', ml: 'millilitres', celsius: 'degrés Celsius' },
    foyer: household ? {
      nom: household.name,
      nuit_debut: household.night_start,
      nuit_fin: household.night_end,
      rappel_repas_heures: household.feeding_alert_hours,
    } : null,
    membres: members.map((m) => ({ nom: m.display_name, role: m.role })),
    bebes: babies.map((b) => ({
      prenom: b.first_name,
      naissance: b.birth_at ?? null,
      poids_naissance_g: b.birth_weight_g ?? null,
      taille_naissance_cm: b.birth_length_cm ?? null,
    })),
    rappels: reminders.map((r) => ({
      id: r.id, bebe: babyName(r.baby_id), libelle: r.label, dose: r.dose ?? null, heure: r.time_of_day ?? null,
      repetition_heures: r.repeat_hours ?? REPEAT_DEFAULT, heure_fin: r.end_time ?? REMINDER_END_DEFAULT, actif: Boolean(r.active),
    })),
    saisies,
  };
}

// ---------- semaine pour le pédiatre (V2, bloc C : impression) ----------

/**
 * Fin de la période imprimée : maintenant si le dernier jour choisi est aujourd'hui (ou
 * dans le futur), sinon la fin de ce jour-là (Paris). null si la date est illisible.
 */
export function periodEndMs(dateValue, nowMs) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateValue || ''));
  if (!m) return null;
  const end = dayBounds({ y: +m[1], mo: +m[2], d: +m[3] }).end - 1;
  return Math.min(end, nowMs);
}

/**
 * Contenu de la page « 7 jours pour le pédiatre » : 7 jours calendaires de Paris se
 * terminant à endMs (les calculs des stats, rappelés avec cette fin), puis le détail de la
 * période : températures, médicaments, mesures, RDV (et ceux des 14 jours suivants), soins,
 * notes et commentaires avec leurs réponses. Réactions et saisies supprimées : jamais.
 */
export function weekReport(events, { endMs, nightStart = '20:00', nightEnd = '07:00', baby = null }) {
  // Souvenirs (V3) : pas sur la page du pédiatre (décision du 12 déc. 2026), ni eux ni leurs commentaires.
  const live = events.filter((e) => !e.deleted_at && e.type !== 'reaction' && !isMemory(e) && (!baby?.id || !e.baby_id || e.baby_id === baby.id));
  const meals = mealStats(live, endMs);
  const sleep = sleepStats(live, endMs, nightStart, nightEnd);
  const diapers = diaperStats(live, endMs);
  const days = meals.rows.map((r, i) => ({
    day: r.day,
    repas: r.repas,
    tetees: r.tetees,
    biberons: r.biberons,
    biberonMl: r.biberonMl,
    dormiMs: sleep.rows[i].totalMs,
    nuitMs: sleep.rows[i].nuitMs,
    siesteMs: sleep.rows[i].siesteMs,
    reveils: sleep.nights[i].reveils, // de la nuit qui se termine ce jour-là ; null : pas encore commencée
    pipis: diapers.rows[i].pipis,
    cacas: diapers.rows[i].cacas,
  }));
  const from = dayBounds(days[0].day).start;
  const inPeriod = (e) => { const t = toMs(e.started_at); return t >= from && t <= endMs; };
  const chrono = (a, b) => toMs(a.started_at) - toMs(b.started_at);
  const ofType = (type) => live.filter((e) => e.type === type && inPeriod(e)).sort(chrono);

  const replies = new Map();
  for (const e of live.filter((x) => x.type === 'reponse' && inPeriod(x)).sort(chrono)) {
    const k = e.data?.cible;
    if (!replies.has(k)) replies.set(k, []);
    replies.get(k).push(e);
  }
  const withReplies = (e) => ({ event: e, reponses: replies.get(e.id) || [] });
  const notes = ofType('note').map(withReplies);
  const commentaires = live
    .filter((e) => isEntry(e) && e.type !== 'note' && inPeriod(e) && String(e.data?.commentaire || '').trim())
    .sort(chrono).map(withReplies);

  return {
    from,
    to: endMs,
    days,
    semaine: {
      repas: days.reduce((a, d) => a + d.repas, 0),
      biberonMl: days.reduce((a, d) => a + d.biberonMl, 0),
      teteeMoyenneMs: meals.teteeMoyenneMs,
      intervalMoyenMs: meals.intervalMoyenMs,
      plusLongue: sleep.plusLongue,
    },
    temperatures: ofType('temperature'),
    medicaments: ofType('medicament'),
    mesures: ofType('croissance'),
    croissance: growthSummary(live, baby, endMs),
    rdvs: live.filter((e) => e.type === 'rdv' && toMs(e.started_at) >= from && toMs(e.started_at) <= endMs + 14 * DAY).sort(chrono),
    soins: ofType('soin'),
    notes,
    commentaires,
  };
}

// ---------- calendrier (bloc D3) : mois de Paris, repères, détail d'un jour ----------
// Tout se calcule en dates « murales » de Paris ({ y, mo, d }), jamais en ajoutant 24 h à un
// horodatage : les jours de changement d'heure restent à leur place.

const pad2 = (n) => String(n).padStart(2, '0');

/** Clé d'un jour : « 2026-12-14 ». */
export const dayKey = (day) => `${day.y}-${pad2(day.mo)}-${pad2(day.d)}`;

/** « 2026-12-14 » → { y, mo, d }, ou null. */
export function parseDayKey(key) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
  return m ? { y: +m[1], mo: +m[2], d: +m[3] } : null;
}

/** Mois décalé de n mois : { y, mo }. */
export function shiftMonth({ y, mo }, n) {
  const i = y * 12 + (mo - 1) + n;
  return { y: Math.floor(i / 12), mo: (i % 12) + 1 };
}

/** Comparaison de deux mois (négatif, 0, positif). */
export const compareMonth = (a, b) => (a.y - b.y) * 12 + (a.mo - b.mo);

/**
 * Grille d'un mois, semaines du lundi au dimanche : un tableau de cases, null avant le 1er
 * (et après le dernier jour, pour finir la semaine).
 */
export function monthGrid({ y, mo }) {
  const lead = (new Date(Date.UTC(y, mo - 1, 1)).getUTCDay() + 6) % 7; // lundi = 0
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const cells = Array.from({ length: lead }, () => null);
  for (let d = 1; d <= days; d++) cells.push({ y, mo, d });
  while (cells.length % 7) cells.push(null);
  return cells;
}

/** « décembre 2026 ». */
export function monthLabel({ y, mo }) {
  return new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(Date.UTC(y, mo - 1, 15)));
}

/** « lundi 14 décembre ». */
export function longDayLabel(day) {
  return new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' })
    .format(new Date(Date.UTC(day.y, day.mo - 1, day.d, 12)));
}

/** Mois que l'on peut parcourir : du mois de naissance (sinon un an avant) à un an après aujourd'hui. */
export function calendarRange(birthAt, nowMs) {
  const now = parisDay(nowMs);
  const born = birthAt ? parisDay(toMs(birthAt)) : null;
  const min = born && compareMonth(born, now) <= 0 ? { y: born.y, mo: born.mo } : shiftMonth(now, -12);
  return { min, max: shiftMonth(now, 12) };
}

/**
 * Repères du mois, par clé de jour : { rdv: nombre, fievre, pesee, souvenir }. Les RDV passés et
 * futurs ; la fièvre (≥ 38 °C), les pesées / mesures et les souvenirs (V3), une fois passés. Les rappels, les médicaments
 * et les soins n'ont pas de repère (trop fréquents) : ils sont dans le détail du jour.
 */
export function calendarMarks(events, month, nowMs) {
  const first = { y: month.y, mo: month.mo, d: 1 };
  const next = shiftMonth(month, 1);
  const start = dayBounds(first).start;
  const end = dayBounds({ y: next.y, mo: next.mo, d: 1 }).start;
  const marks = new Map();
  const mark = (e) => {
    const key = dayKey(parisDay(toMs(e.started_at)));
    if (!marks.has(key)) marks.set(key, { rdv: 0, fievre: false, pesee: false, souvenir: false });
    return marks.get(key);
  };
  for (const e of events) {
    if (e.deleted_at) continue;
    const t = toMs(e.started_at);
    if (t < start || t >= end) continue;
    if (e.type === 'rdv') mark(e).rdv++;
    else if (t > nowMs) continue;
    else if (e.type === 'temperature' && isFever(e.data?.celsius)) mark(e).fievre = true;
    else if (e.type === 'croissance') mark(e).pesee = true;
    else if (isMemory(e)) mark(e).souvenir = true;
  }
  return marks;
}

const CAL_TYPES = ['temperature', 'croissance', 'soin', 'medicament', 'rappel_saute', 'souvenir'];

/**
 * Détail d'un jour du calendrier :
 * - rdvs : les RDV de ce jour, par heure ;
 * - reminders : aujourd'hui et les jours à venir, les rappels actifs (aujourd'hui avec leur état :
 *   donne, saute, du, a-venir ; à venir : a-venir) ; les jours passés, aucun (l'historique des
 *   rappels n'est pas gardé : leurs prises et « Pas aujourd'hui » sont dans items) ;
 * - items : ce qui a eu lieu ce jour-là (températures, mesures, soins, médicaments, « Pas
 *   aujourd'hui », souvenirs), par heure. Aujourd'hui, les prises et « Pas aujourd'hui » d'un rappel actif
 *   sont portées par sa ligne de rappel, pas répétées.
 */
export function calendarDay(events, reminders, day, nowMs, babyId = null) {
  const { start, end } = dayBounds(day);
  const today = parisDay(nowMs);
  const cmp = dayKey(day).localeCompare(dayKey(today));
  const live = events.filter((e) => !e.deleted_at && toMs(e.started_at) >= start && toMs(e.started_at) < end);
  const byTime = (a, b) => toMs(a.started_at) - toMs(b.started_at);
  const rdvs = live.filter((e) => e.type === 'rdv').sort(byTime);

  const active = activeReminders(reminders, babyId);
  let list = [];
  if (cmp === 0) list = active.map((r) => reminderStatus(r, events.filter((e) => !e.deleted_at), nowMs));
  else if (cmp > 0) list = active.map((r) => ({ reminder: r, state: 'a-venir', dueMs: reminderDueMs(r, start + 12 * HOUR), takes: [], skip: null }));

  const covered = new Set(list.flatMap((st) => [...st.takes.map((e) => e.id), st.skip?.id].filter(Boolean)));
  const items = live
    .filter((e) => CAL_TYPES.includes(e.type) && toMs(e.started_at) <= nowMs && !covered.has(e.id))
    .sort(byTime);
  return { rdvs, reminders: list, items };
}

/** « aujourd'hui », « demain », « dans 3 jours » (jours de Paris) ; passé : daysAgoLabel. */
export function daysUntilLabel(ms, nowMs) {
  const diff = dayNumber(ms) - dayNumber(nowMs);
  if (diff < 0) return daysAgoLabel(ms, nowMs);
  if (diff === 0) return "aujourd'hui";
  if (diff === 1) return 'demain';
  return `dans ${diff}${NBSP}jours`;
}

// ---------- « Ajouter à mon agenda » (bloc D4) : fichier .ics, lien Android, lien Google ----------
// Un RDV n'a pas de durée en base : 1 h dans l'agenda, avec une alerte 1 h avant.

export const AGENDA_DURATION = HOUR;

/** « Cléa · RDV pédiatre », « Cléa · RDV ostéopathe », « Cléa · rendez-vous » (autre, sans précision). */
export function agendaTitle(rdv, babyName = '') {
  if (!babyName) return rdvTitle(rdv.data);
  return `${babyName} · ${rdvName(rdv.data) ? rdvTitle(rdv.data) : 'rendez-vous'}`;
}
const cap1 = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Horodatage iCalendar en UTC : « 20261230T161500Z ». */
export function icsDate(ms) {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/**
 * Texte iCalendar : barre oblique inverse, point-virgule, virgule et retours à la ligne échappés (tout ce
 * qu'un agenda pourrait prendre pour une fin de ligne) ; les autres caractères de contrôle, interdits, retirés.
 * La même règle que la fonction calendrier.
 */
export function icsText(s) {
  return String(s ?? '').replace(/[\\;,]/g, '\\$&').replace(/\r\n|[\n\v\f\r\u0085\u2028\u2029]/g, '\\n').replace(/\p{Cc}/gu, '');
}

/** Ligne repliée à 75 octets (UTF-8), sans couper un caractère : suite précédée d'une espace. */
export function icsFold(line) {
  const enc = new TextEncoder();
  const out = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    const max = out.length ? 74 : 75; // la suite commence par une espace
    if (bytes + n > max) { out.push(cur); cur = ''; bytes = 0; }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

/**
 * Fichier .ics d'un RDV (un VEVENT, heure en UTC, alerte 1 h avant). UID = id de la saisie :
 * l'ajouter deux fois peut mettre à jour l'événement au lieu de le dupliquer (selon l'agenda).
 */
export function buildIcs(rdv, { babyName = '', nowMs = Date.now() } = {}) {
  const start = toMs(rdv.started_at);
  const title = agendaTitle(rdv, babyName);
  const notes = String(rdv.data?.notes || '').trim();
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Clea et Nous//RDV//FR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${rdv.id}@clea-et-nous`,
    `DTSTAMP:${icsDate(nowMs)}`,
    `DTSTART:${icsDate(start)}`,
    `DTEND:${icsDate(start + AGENDA_DURATION)}`,
    `SUMMARY:${icsText(title)}`,
    notes ? `DESCRIPTION:${icsText(notes)}` : null,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${icsText(title)}`,
    'TRIGGER:-PT1H',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].filter(Boolean);
  return `${lines.map(icsFold).join('\r\n')}\r\n`;
}

/** Nom du fichier : « rdv-pediatre-2026-12-30.ics », « rdv-osteopathe-2026-12-30.ics ». */
export function icsFileName(rdv) {
  const name = rdvName(rdv.data).normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `rdv-${name || 'autre'}-${dayKey(parisDay(toMs(rdv.started_at)))}.ics`;
}

/** Lien Google Agenda (création pré-remplie). Ouvre le site de Google : seulement sur choix explicite. */
export function googleCalendarUrl(rdv, babyName = '') {
  const start = toMs(rdv.started_at);
  const q = new URLSearchParams({
    action: 'TEMPLATE',
    text: agendaTitle(rdv, babyName),
    dates: `${icsDate(start)}/${icsDate(start + AGENDA_DURATION)}`,
    ctz: 'Europe/Paris',
  });
  const notes = String(rdv.data?.notes || '').trim();
  if (notes) q.set('details', notes);
  return `https://calendar.google.com/calendar/render?${q}`;
}

/**
 * Android : « nouvel événement » de l'agenda du téléphone, pré-rempli (Intent ACTION_INSERT,
 * extras beginTime / endTime / title / description). Si aucune app ne répond, Chrome suit
 * browser_fallback_url (le lien Google Agenda).
 */
export function androidCalendarIntent(rdv, babyName = '', fallbackUrl = googleCalendarUrl(rdv, babyName)) {
  const start = toMs(rdv.started_at);
  const enc = encodeURIComponent;
  const notes = String(rdv.data?.notes || '').trim();
  return [
    'intent:#Intent',
    'action=android.intent.action.INSERT',
    'type=vnd.android.cursor.item/event',
    `l.beginTime=${start}`,
    `l.endTime=${start + AGENDA_DURATION}`,
    `S.title=${enc(agendaTitle(rdv, babyName))}`,
    notes ? `S.description=${enc(notes)}` : null,
    `S.browser_fallback_url=${enc(fallbackUrl)}`,
    'end',
  ].filter(Boolean).join(';');
}

// ---------- souvenirs (V3, bloc E) ----------
// Un souvenir (type « souvenir ») : { titre, texte?, photos? }, daté par started_at (maintenant
// si c'est aujourd'hui, sinon midi). Il n'entre dans aucun total, ne fait pas démarrer les
// moyennes et ne va pas sur la page du pédiatre (isMemory).
// photos : [{ id, legende?, v }], dans l'ordre choisi. Les souvenirs d'avant le 26 déc. 2026 ont une
// seule photo, { photo_path, photo_v } : jamais réécrite, elle se lit et se modifie comme les autres
// (souvenirPhotos), sa légende va dans photo_legende.
// Deux clés facultatives, absentes tant qu'on n'a rien changé (aucun souvenir n'est réécrit) :
//   couverture : id de la photo choisie (COUVERTURE_ANCIENNE pour l'ancienne photo, qui n'a pas
//     d'id) ; absente, ou photo retirée depuis : la première ;
//   photo_rang : place de l'ancienne photo parmi les autres (absente : en tête).
// Vidéos : des éléments de photos avec deux clés en plus, { id, type: 'video', duree, legende?, v }.
// Ordre, couverture, légende et fusion entre téléphones sont donc les mêmes que pour une photo.

export const SOUVENIR_TITRE_MAX = 100;   // mêmes bornes que events_souvenir_check
export const SOUVENIR_TEXTE_MAX = 2000;
export const SOUVENIR_PHOTOS_MAX = 20;
export const SOUVENIR_LEGENDE_MAX = 100;
export const SOUVENIR_VIDEOS_MAX = 5;     // parmi les 20 éléments
export const SOUVENIR_VIDEO_SECONDES = 10;

/** Premières fois proposées en un tap (le titre reste libre). */
export const SOUVENIR_SUGGESTIONS = [
  'Premier sourire', 'Premier bain', 'Premier rire', 'Première sortie', 'Première rencontre', 'Premier Noël',
  'Tient sa tête', 'Se retourne', 'Première dent', 'Assise toute seule', 'Premiers pas', 'Premier mot',
];

/** Message d'erreur d'un souvenir, ou null. Mêmes bornes que le serveur. */
export function souvenirError({ titre, texte } = {}) {
  const t = String(titre ?? '').trim();
  if (!t) return 'Donne un titre à ce souvenir.';
  if (t.length > SOUVENIR_TITRE_MAX) return `Titre trop long (${SOUVENIR_TITRE_MAX} caractères au plus).`;
  if (String(texte ?? '').length > SOUVENIR_TEXTE_MAX) return `Texte trop long (${SOUVENIR_TEXTE_MAX} caractères au plus).`;
  return null;
}

/**
 * Chemin Storage d'une photo de souvenir, à plat dans le dossier du foyer :
 * « <household_id>/<event_id>_<photo_id>.jpg », ou « <household_id>/<event_id>.jpg » (ancien format).
 */
export const souvenirPhotoPath = (householdId, eventId, photoId = null) => `${householdId}/${eventId}${photoId ? `_${photoId}` : ''}.jpg`;
/** Chemin d'une vidéo, dans le bucket des vidéos : « <household_id>/<event_id>_<video_id>.mp4 ». */
export const souvenirVideoPath = (householdId, eventId, videoId) => `${householdId}/${eventId}_${videoId}.mp4`;
/** Chemin de la vignette (toujours dans le bucket des photos) : le même, terminé par « _mini.jpg ». */
export const souvenirMiniPath = (path) => String(path).replace(/\.(jpg|mp4)$/, '_mini.jpg');

/** Cet élément d'un souvenir est-il une vidéo ? */
export const isVideo = (p) => p?.type === 'video';

/** Durée affichée sur la vignette : « 0:08 » (au moins 0:01). */
export function videoLength(duree) {
  const s = Math.max(1, Math.round(Number(duree) || 0));
  return `${Math.floor(s / 60)}:${pad2(s % 60)}`;
}

/** « 6 photos », « 1 vidéo », « 5 photos · 1 vidéo ». */
export function mediaCount(list) {
  const videos = list.filter(isVideo).length;
  const photos = list.length - videos;
  return [photos ? plural(photos, 'photo') : null, videos ? plural(videos, 'vidéo') : null].filter(Boolean).join(' · ');
}

/** Valeur de data.couverture quand c'est l'ancienne photo (photo_path), qui n'a pas d'id. */
export const COUVERTURE_ANCIENNE = 'photo_path';

/**
 * Photos d'un souvenir, dans l'ordre et dans les deux formats. L'ancienne photo (photo_path) a un
 * id null ; elle vient à sa place (photo_rang), en tête par défaut. Une vidéo a en plus son type et
 * sa durée en secondes.
 * @returns {{ id: string|null, legende: string, v: string, path: string, type?: 'video', duree?: number }[]}
 */
export function souvenirPhotos(e) {
  const d = e?.data || {};
  const list = [];
  for (const p of Array.isArray(d.photos) ? d.photos : []) {
    if (!p?.id || !p.v) continue;
    list.push(isVideo(p)
      ? { id: p.id, type: 'video', duree: p.duree, legende: p.legende || '', v: p.v, path: souvenirVideoPath(e.household_id, e.id, p.id) }
      : { id: p.id, legende: p.legende || '', v: p.v, path: souvenirPhotoPath(e.household_id, e.id, p.id) });
  }
  if (d.photo_path) {
    const rank = Number.isInteger(d.photo_rang) && d.photo_rang > 0 ? d.photo_rang : 0; // au-delà du bout : à la fin
    list.splice(rank, 0, { id: null, legende: d.photo_legende || '', v: d.photo_v || d.photo_path, path: d.photo_path });
  }
  return list;
}

/** Photo de couverture d'un souvenir : celle choisie, sinon la première ; null sans photo. */
export function souvenirCover(e) {
  const list = souvenirPhotos(e);
  return list.find((p) => (p.id || COUVERTURE_ANCIENNE) === e.data.couverture) || list[0] || null;
}

/**
 * data d'un souvenir avec cette liste de photos et cette couverture (l'inverse de souvenirPhotos et
 * souvenirCover). L'ancienne photo reste où elle est : photo_path et photo_v ne sont retirés que si
 * elle n'est plus dans la liste. couverture et photo_rang ne sont écrits que s'ils disent autre
 * chose que le cas normal (la première photo ; l'ancienne en tête).
 * @param {object[]} list photos dans l'ordre
 * @param {object|null} [cover] photo de couverture (un élément de list)
 */
export function withPhotos(data, list, cover = null) {
  const { photos: _photos, photo_legende: _legende, photo_rang: _rang, couverture: _couverture, ...rest } = data || {};
  // Coupée par caractère entier : un émoji coupé en deux serait refusé par la base.
  const text = (p) => [...String(p.legende || '').trim()].slice(0, SOUVENIR_LEGENDE_MAX).join('');
  const old = list.find((p) => !p.id);
  if (!old) {
    delete rest.photo_path;
    delete rest.photo_v;
  } else {
    if (text(old)) rest.photo_legende = text(old);
    if (list.indexOf(old) > 0) rest.photo_rang = list.indexOf(old);
  }
  if (cover && list.findIndex((p) => p.path === cover.path) > 0) rest.couverture = cover.id || COUVERTURE_ANCIENNE;
  const photos = list.filter((p) => p.id).map((p) => ({
    id: p.id, ...(isVideo(p) ? { type: 'video', duree: p.duree } : {}), ...(text(p) ? { legende: text(p) } : {}), v: p.v,
  }));
  return photos.length ? { ...rest, photos } : rest;
}

/**
 * Photos à enregistrer quand le souvenir a changé ailleurs pendant la saisie : la liste saisie,
 * sans les photos retirées depuis un autre téléphone, et avec celles qui y ont été ajoutées, à la
 * fin. L'ordre choisi ici est gardé ; si on n'y a pas touché ici, c'est celui choisi ailleurs.
 * @param {object[]} edited liste à l'écran
 * @param {object[]} opened liste à l'ouverture de la saisie
 * @param {object[]} latest liste actuelle (dernière synchro)
 */
export function mergePhotos(edited, opened, latest) {
  const rank = (list, p) => list.findIndex((x) => x.path === p.path);
  const has = (list, p) => rank(list, p) >= 0;
  const mine = edited.filter((p) => !has(opened, p) || has(latest, p));
  // Ordre inchangé ici : les photos d'origine dans leur ordre, puis seulement celles ajoutées ici.
  if (opened.filter((p) => has(edited, p)).every((p, i) => edited[i].path === p.path)) {
    const there = (p) => (has(latest, p) ? rank(latest, p) : Infinity);
    mine.sort((a, b) => (there(a) === there(b) ? 0 : there(a) - there(b))); // tri stable
  }
  return [...mine, ...latest.filter((p) => !has(opened, p) && !has(edited, p))];
}

/**
 * Couverture à enregistrer, dans la même situation : celle choisie ici ou, si on n'y a pas touché
 * ici, celle choisie ailleurs. null si cette photo n'est plus là : la première la remplace.
 * @param {object|null} edited couverture à l'écran
 * @param {object|null} opened couverture à l'ouverture de la saisie
 * @param {object|null} latest couverture actuelle (dernière synchro)
 * @param {object[]} list photos à enregistrer (mergePhotos)
 */
export function mergeCover(edited, opened, latest, list) {
  const chosen = edited?.path === opened?.path ? latest : edited;
  return list.find((p) => p.path === chosen?.path) || null;
}

/**
 * Vidéos à effacer du téléphone pour tenir dans la place prévue : les moins récemment vues d'abord,
 * jamais celles de `keep` (pas encore envoyées, ou à l'écran). Elles se retéléchargent au tap.
 * @param {{ key: string, bytes: number, seen: number }[]} list vidéos gardées
 * @param {number} max place prévue, en octets
 * @param {Set<string>} keep clés à ne jamais effacer
 * @returns {string[]} clés à effacer
 */
export function videosToForget(list, max, keep = new Set()) {
  let total = list.reduce((n, x) => n + x.bytes, 0);
  const out = [];
  for (const x of [...list].sort((a, b) => a.seen - b.seen)) {
    if (total <= max) break;
    if (keep.has(x.key)) continue;
    out.push(x.key);
    total -= x.bytes;
  }
  return out;
}

/**
 * Âge écrit en toutes lettres pour les souvenirs, en jours calendaires de Paris :
 * « Jour de sa naissance », « 5 jours » (moins de 2 semaines), « 3 semaines » (moins de
 * 2 mois), « 4 mois », « 1 an », « 1 an et 3 mois ». null sans date de naissance ou avant elle.
 * Les mois se comptent de date à date (ageParts), sans l'heure de naissance : un souvenir n'a pas
 * d'heure (midi par défaut).
 */
export function ageLong(birthMs, ms) {
  const age = ageParts(birthMs, ms);
  if (!age) return null;
  if (age.days === 0) return 'Jour de sa naissance';
  if (age.days < 14) return plural(age.days, 'jour');
  if (age.months < 2) return plural(Math.floor(age.days / 7), 'semaine');
  if (age.months < 12) return `${age.months}${NBSP}mois`;
  return yearsAndMonths(age.months);
}

/**
 * L'âge le jour d'un souvenir, en une phrase : « Cléa avait 8 jours », « Cléa a 8 jours » si c'est
 * aujourd'hui, « Jour de sa naissance ». null sans date de naissance ou avant elle.
 */
export function memoryAge(name, birthMs, ms, nowMs) {
  const age = ageLong(birthMs, ms);
  if (!age || ageParts(birthMs, ms).days === 0) return age;
  return `${name} ${dayNumber(ms) === dayNumber(nowMs) ? 'a' : 'avait'} ${age}`;
}

const memoryDateFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, day: 'numeric', month: 'long', year: 'numeric' });
const memoryDayFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, day: 'numeric', month: 'long' });
/** « 12 décembre 2026 » : le souvenir ouvert. */
export const memoryDateLabel = (ms) => memoryDateFmt.format(new Date(ms));
/** « 12 décembre » : la liste, où le mois et l'année sont déjà le titre du groupe. */
export const memoryDayLabel = (ms) => memoryDayFmt.format(new Date(ms));

/**
 * Liste des souvenirs : ceux qui sont vivants et déjà arrivés (started_at ≤ maintenant), du plus récent
 * au plus ancien, groupés par mois de Paris : [{ key: '2026-12', label: 'décembre 2026', items }].
 */
export function memoryFeed(events, nowMs) {
  const items = events
    .filter((e) => isLive(e) && isMemory(e) && toMs(e.started_at) <= nowMs)
    .sort((a, b) => toMs(b.started_at) - toMs(a.started_at) || String(b.id).localeCompare(String(a.id)));
  const groups = [];
  for (const e of items) {
    const d = parisDay(toMs(e.started_at));
    const key = `${d.y}-${pad2(d.mo)}`;
    if (groups.at(-1)?.key !== key) groups.push({ key, label: monthLabel(d), items: [] });
    groups.at(-1).items.push(e);
  }
  return groups;
}

/** Dimensions d'une image réduite pour tenir dans max × max (jamais agrandie), proportions gardées. */
export function fitWithin(w, h, max) {
  if (!(w > 0) || !(h > 0)) return { w: 0, h: 0 };
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** Taille lisible : « 850 Ko », « 4,1 Mo », « 1,2 Go » (base 1024, virgule française). */
export function formatBytes(n) {
  const v = Math.max(0, Number(n) || 0);
  const fmt = (x) => String(Math.round(x * 10) / 10).replace('.', ',');
  if (v < 1024 * 1024) return `${Math.max(v ? 1 : 0, Math.round(v / 1024))}${NBSP}Ko`;
  if (v < 1024 ** 3) return `${fmt(v / 1024 ** 2)}${NBSP}Mo`;
  return `${fmt(v / 1024 ** 3)}${NBSP}Go`;
}

// ---------- synchro : ordre des lignes du serveur ----------

/**
 * Horodatage serveur (updated_at) en microsecondes. Postgres raccourcit la fraction
 * (« 35.1776 », « 35.17761 ») : ni Date.parse (milliseconde) ni l'ordre des chaînes ne suffisent.
 * @returns {number|null} null si absent ou illisible
 */
export function serverMicros(ts) {
  if (!ts) return null;
  const ms = Date.parse(ts);
  if (Number.isNaN(ms)) return null;
  const frac = /\.(\d+)/.exec(ts)?.[1] ?? '';
  return ms * 1000 + Number(frac.padEnd(6, '0').slice(3, 6));
}

/**
 * Une ligne venue du serveur (Realtime, sync delta) est-elle plus ancienne que la copie locale ?
 * Un écho Realtime en retard ne doit pas écraser une version plus récente déjà reçue.
 */
export function isStaleServerRow(row, local) {
  const a = serverMicros(row?.updated_at);
  const b = serverMicros(local?.updated_at);
  return a != null && b != null && a < b;
}
