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
/** Saisie qui compte (ni supprimée, ni réponse, ni réaction). */
const isData = (e) => isLive(e) && !isSocial(e);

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
    if (!isData(e)) continue;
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

/** Temps d'éveil en cours = maintenant − fin du dernier sommeil ; null si elle dort ou si aucun sommeil. */
export function awakeMs(events, nowMs) {
  if (ongoing(events, 'sommeil')) return null;
  let lastEnd = null;
  for (const e of events) {
    if (!isLive(e) || e.type !== 'sommeil' || !e.ended_at) continue;
    const end = toMs(e.ended_at);
    if (lastEnd == null || end > lastEnd) lastEnd = end;
  }
  return lastEnd == null ? null : Math.max(0, nowMs - lastEnd);
}

const hm = (t) => String(t).split(':').map(Number);
const addDays = (p, n) => { const d = new Date(Date.UTC(p.y, p.mo - 1, p.d + n)); return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate() }; };

/**
 * Nuit de référence (heure de Paris, changements d'heure compris) : la nuit en cours si
 * l'instant est dans la plage, sinon la dernière nuit terminée.
 * @returns {{ start: number, end: number, current: boolean }}
 */
export function nightBounds(nowMs, nightStart, nightEnd) {
  const [sh, sm] = hm(nightStart);
  const [eh, em] = hm(nightEnd);
  const crosses = sh * 60 + sm >= eh * 60 + em; // la plage passe minuit
  const today = parisParts(nowMs);
  for (let back = -1; back <= 2; back++) {
    // Nuits commençant à J+1, J, J-1, J-2 : la plus récente déjà commencée.
    const day = addDays(today, -back);
    const endDay = crosses ? addDays(day, 1) : day;
    const start = parisWallToMs(day.y, day.mo, day.d, sh, sm);
    const end = parisWallToMs(endDay.y, endDay.mo, endDay.d, eh, em);
    if (start <= nowMs) return { start, end, current: nowMs < end };
  }
  return null;
}

/** Réveils nocturnes = fins de sommeil strictement dans la plage nuit [start, end]. */
export function nightWakings(events, start, end) {
  let n = 0;
  for (const e of events) {
    if (!isLive(e) || e.type !== 'sommeil' || !e.ended_at) continue;
    const t = toMs(e.ended_at);
    if (t > start && t < end) n++;
  }
  return n;
}

/**
 * Sommeil compris dans un jour calendaire de Paris (00:00–24:00, 23 h ou 25 h les jours
 * de changement d'heure). Un sommeil à cheval sur minuit est réparti au prorata.
 */
export function sleepOnDay(events, y, mo, d, nowMs) {
  const next = addDays({ y, mo, d }, 1);
  const from = parisWallToMs(y, mo, d, 0, 0);
  const to = parisWallToMs(next.y, next.mo, next.d, 0, 0);
  let total = 0;
  for (const e of events) {
    if (!isLive(e) || e.type !== 'sommeil') continue;
    const start = toMs(e.started_at);
    const end = e.ended_at ? toMs(e.ended_at) : nowMs;
    const overlap = Math.min(end, to) - Math.max(start, from);
    if (overlap > 0) total += overlap;
  }
  return total;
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

/** Nouvelle heure de fin d'une tétée terminée : les segments au-delà sont raccourcis. */
export function teteeSetEnd(tetee, endMs) {
  const end = Math.max(endMs, toMs(tetee.started_at));
  const s = segs(tetee.data)
    .filter((x, i) => i === 0 || toMs(x.start) < end)
    .map((x) => ({ ...x, end: iso(Math.min(x.end ? toMs(x.end) : end, end)) }))
    .map((x) => (toMs(x.end) < toMs(x.start) ? { ...x, end: x.start } : x));
  return { ended_at: iso(end), data: { ...tetee.data, segments: s } };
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

/** Events commencés ce jour-là (hors supprimés), du plus récent au plus ancien. */
export function eventsOnDay(events, day) {
  const { start, end } = dayBounds(day);
  return events
    .filter((e) => isData(e) && toMs(e.started_at) >= start && toMs(e.started_at) < end)
    .sort((a, b) => toMs(b.started_at) - toMs(a.started_at));
}

/** Totaux d'un jour calendaire : repas, pipis, cacas, sommeil (au prorata). */
export function daySummary(events, day, nowMs) {
  const s = { repas: 0, tetees: 0, biberons: 0, biberonMl: 0, pipis: 0, cacas: 0, sommeilMs: 0 };
  for (const e of eventsOnDay(events, day)) {
    const d = e.data || {};
    if (e.type === 'tetee') s.tetees++;
    if (e.type === 'biberon') { s.biberons++; s.biberonMl += Number(d.ml) || 0; }
    if (e.type === 'couche') { if (d.pipi) s.pipis++; if (d.caca) s.cacas++; }
  }
  s.repas = s.tetees + s.biberons;
  s.sommeilMs = sleepOnDay(events, day.y, day.mo, day.d, nowMs);
  return s;
}

const TITLES = {
  couche: 'Couche', tetee: 'Tétée', biberon: 'Biberon', tirage: 'Tire-lait', sommeil: 'Sommeil',
  croissance: 'Croissance', temperature: 'Température', medicament: 'Médicament', rdv: 'Rendez-vous',
  soin: 'Soin', note: 'Note',
};
const LAIT = { maternel: 'lait maternel', infantile: 'lait infantile' };

/** Titre et détail d'une saisie, pour l'historique. */
export function describeEvent(e, nowMs) {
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
      const title = d.kind === 'nuit' ? 'Nuit' : 'Sieste';
      if (!e.ended_at) return { title, detail: 'dort encore' };
      return { title, detail: `${formatDuration(toMs(e.ended_at) - toMs(e.started_at))}, réveil à ${formatClock(toMs(e.ended_at))}` };
    }
    case 'note':
      return { title: 'Note', detail: String(d.texte || '').trim() };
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

/** Instant de la toute première saisie (hors supprimées), ou null. */
export function firstEventMs(events) {
  let first = null;
  for (const e of events) {
    if (!isData(e)) continue;
    const t = toMs(e.started_at);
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

/** Repas sur 7 jours : par jour, intervalle moyen, durée moyenne des tétées, gauche / droite. */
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
  const durations = [];
  for (const e of events) {
    if (!isLive(e) || e.type !== 'tetee' || !e.ended_at || !inWindow(e, from, nowMs)) continue;
    const st = teteeState(e, nowMs);
    seins.G += st.G;
    seins.D += st.D;
    durations.push(st.totalMs);
  }
  return {
    rows,
    intervalMoyenMs: mean(gaps),
    teteeMoyenneMs: mean(durations),
    tetees: durations.length,
    seins,
    firstMs: firstEventMs(events),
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
 * Sommeil sur 7 jours : total par jour (au prorata, réparti en sieste / nuit selon le type de
 * chaque sommeil), plus longue période, réveils nocturnes par nuit, siestes et nuits.
 */
export function sleepStats(events, nowMs, nightStart, nightEnd) {
  const days = lastDays(nowMs);
  const from = dayBounds(days[0]).start;
  const sleeps = events
    .filter((e) => isLive(e) && e.type === 'sommeil')
    .map((e) => ({
      start: toMs(e.started_at),
      end: e.ended_at ? toMs(e.ended_at) : nowMs,
      ongoing: !e.ended_at,
      kind: e.data?.kind === 'nuit' ? 'nuit' : 'sieste',
    }));

  const rows = days.map((day) => {
    const { start, end } = dayBounds(day);
    const r = { day, siesteMs: 0, nuitMs: 0, totalMs: 0 };
    for (const s of sleeps) {
      const overlap = Math.min(s.end, end) - Math.max(s.start, start);
      if (overlap > 0) r[`${s.kind}Ms`] += overlap;
    }
    r.totalMs = r.siesteMs + r.nuitMs;
    return r;
  });

  let plusLongue = null;
  const recent = sleeps.filter((s) => s.end > from);
  for (const s of recent) {
    const ms = s.end - s.start;
    if (!plusLongue || ms > plusLongue.ms) plusLongue = { ms, startMs: s.start, ongoing: s.ongoing };
  }

  const nights = days.map((day) => {
    const { start, end } = nightEndingOn(day, nightStart, nightEnd);
    if (start > nowMs) return { day, reveils: null, current: false };
    return { day, reveils: nightWakings(events, start, end), current: nowMs < end };
  });
  const firstMs = firstEventMs(events);
  const finished = nights.filter((n) => n.reveils != null && !n.current
    && firstMs != null && nightEndingOn(n.day, nightStart, nightEnd).end > firstMs);

  const inWin = recent.filter((s) => s.start >= from);
  const siestes = inWin.filter((s) => s.kind === 'sieste');
  return {
    rows,
    nights,
    plusLongue,
    reveilsMoyen: mean(finished.map((n) => n.reveils)),
    siestes: siestes.length,
    siesteMoyenneMs: mean(siestes.filter((s) => !s.ongoing).map((s) => s.end - s.start)),
    firstMs,
  };
}

/** Couches sur 7 jours : pipis et cacas par jour. */
export function diaperStats(events, nowMs) {
  const rows = lastDays(nowMs).map((day) => {
    const s = daySummary(events, day, nowMs);
    return { day, pipis: s.pipis, cacas: s.cacas };
  });
  return { rows, firstMs: firstEventMs(events) };
}

/**
 * « Qui a fait quoi » sur 7 jours : couches, biberons et couchers (sommeils commencés) par
 * auteur. Une saisie encore sans created_by (en attente d'envoi) revient à fallbackUserId.
 * @returns {{ userId: string, couches: number, biberons: number, couchers: number, total: number }[]}
 */
export function whoDidWhat(events, nowMs, fallbackUserId = null) {
  const from = dayBounds(lastDays(nowMs)[0]).start;
  const key = { couche: 'couches', biberon: 'biberons', sommeil: 'couchers' };
  const by = new Map();
  for (const e of events) {
    if (!isLive(e) || !key[e.type] || !inWindow(e, from, nowMs)) continue;
    const userId = e.created_by ?? fallbackUserId;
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

/** On peut répondre sous une note ou sous une saisie commentée. */
export const canReply = (e) => e?.type === 'note' || Boolean(e?.data?.commentaire);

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
