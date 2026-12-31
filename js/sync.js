// Clea & Nous — synchronisation : outbox, sync delta, Realtime, statut.
//
// Principes (voir CLAUDE.md, « Synchronisation ») :
// - toute saisie est écrite en local + outbox, puis envoyée en upsert (onConflict id) :
//   rejouer un envoi ne crée jamais de doublon ;
// - outbox vidée au démarrage, au retour du réseau, au retour au premier plan,
//   après chaque saisie, et par nouvel essai automatique après un échec réseau ;
// - sync delta : updated_at > dernier_sync - 2 min (now() = début de transaction) ;
// - Realtime en complément (iOS coupe le WebSocket en arrière-plan).

import * as store from './store.js';

const OVERLAP_MS = 2 * 60 * 1000;
// Un seul en cours à la fois (index uniques partiels) : en cas de doublon, on adopte l'existant.
const ADOPTABLE = new Set(['tetee', 'sommeil', 'reveil']);
// « Pas aujourd'hui » : un seul par rappel et par jour de Paris (index unique). Noté
// ailleurs entre-temps : on reprend celui-là (même effet), et on le dit.
const PAGE_SIZE = 1000;
const RETRY_DELAYS = [2000, 5000, 15000, 30000, 60000];
// Colonnes envoyées : updated_at, created_by et created_at sont posés par le serveur.
const COLUMNS = ['id', 'household_id', 'baby_id', 'type', 'started_at', 'ended_at', 'data', 'deleted_at'];

let sb = null;
let householdId = null;
let channel = null;
let subscription = 0; // numéro de l'abonnement en cours : le signal d'un ancien canal est ignoré
let flushing = false;
let flushAgain = false;
let retryTimer = null;
let retryIndex = 0;
let networkOk = true;
let pending = 0;
let realtime = 'off'; // 'on' quand le canal Realtime est abonné

const changeListeners = new Set();
const statusListeners = new Set();
const contextListeners = new Set();
const noticeListeners = new Set();

// ---------- abonnements de l'interface ----------

/** Appelé quand les events locaux ont changé. */
export function onChange(cb) { changeListeners.add(cb); return () => changeListeners.delete(cb); }
/** Appelé quand le statut change : { state: 'ok'|'pending'|'offline', pending, label, realtime: 'on'|'off' }. */
export function onStatus(cb) { statusListeners.add(cb); cb(getStatus()); return () => statusListeners.delete(cb); }
/** Appelé quand le foyer ou un bébé a changé côté serveur. */
export function onContextChange(cb) { contextListeners.add(cb); return () => contextListeners.delete(cb); }

/**
 * Appelé quand le serveur n'a pas pris une saisie telle quelle :
 * - { kind: 'adopted', row }      : une tétée / un sommeil / un réveil était déjà en cours
 *                                   (lancé ailleurs) : on affiche celui-là ;
 * - { kind: 'neutralized', row }  : modification acceptée mais remise à l'état d'origine
 *                                   par le trigger (droits) ; row = ligne du serveur ;
 * - { kind: 'refused', row, code }: refus (droits, contrainte) ; on revient à l'état du serveur.
 */
export function onNotice(cb) { noticeListeners.add(cb); return () => noticeListeners.delete(cb); }

const emitChange = () => changeListeners.forEach((cb) => cb());
const emitNotice = (n) => noticeListeners.forEach((cb) => cb(n));

/** Réglages modifiés depuis cet appareil : relire le contexte (les membres ne passent pas par Realtime). */
export function notifyContextChange() { contextListeners.forEach((cb) => cb()); }

export function getStatus() {
  const offline = !navigator.onLine || !networkOk;
  let state = 'ok';
  let label = 'Synchronisé';
  if (pending > 0) {
    state = offline ? 'offline' : 'pending';
    label = `${offline ? 'Hors ligne · ' : ''}${pending} en attente`;
  } else if (offline) {
    state = 'offline';
    label = 'Hors ligne';
  }
  return { state, pending, label, realtime };
}

async function refreshStatus() {
  pending = await store.outboxCount();
  const s = getStatus();
  statusListeners.forEach((cb) => cb(s));
}

function setNetwork(ok) {
  if (networkOk === ok) return;
  networkOk = ok;
  refreshStatus();
}

// ---------- cycle de vie ----------

/**
 * Démarre la synchronisation pour un foyer.
 * @param {object} client client supabase-js
 * @param {string} hh household_id
 */
export async function start(client, hh) {
  sb = client;
  householdId = hh;
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', refreshStatus);
  document.addEventListener('visibilitychange', onVisible);
  await refreshStatus();
  subscribe();
  flush();
  pullDelta();
}

export async function stop() {
  window.removeEventListener('online', onOnline);
  window.removeEventListener('offline', refreshStatus);
  document.removeEventListener('visibilitychange', onVisible);
  clearTimeout(retryTimer);
  subscription++;
  if (channel) await sb.removeChannel(channel);
  channel = null;
  realtime = 'off';
  sb = null;
  householdId = null;
}

function onOnline() {
  networkOk = true;
  retryIndex = 0;
  refreshStatus();
  flush();
  pullDelta();
}

function onVisible() {
  if (document.visibilityState !== 'visible' || !sb) return;
  flush();
  pullDelta();
  // Le WebSocket a pu être coupé en arrière-plan (iOS) : on se réabonne si besoin.
  if (!channel || channel.state !== 'joined') subscribe();
}

// ---------- saisies ----------

/**
 * Enregistre une saisie (création ou modification) : local + outbox, puis envoi.
 * @param {object} fields au minimum { type, started_at } pour une création, { id, … } pour une modification
 * @returns {Promise<object>} la ligne enregistrée localement
 */
export async function save(fields) {
  const existing = fields.id ? await store.getEvent(fields.id) : null;
  const merged = { ended_at: null, data: {}, deleted_at: null, ...existing, ...fields };
  if (!merged.id) merged.id = crypto.randomUUID();
  merged.household_id = merged.household_id || householdId;
  const row = Object.fromEntries(COLUMNS.map((c) => [c, merged[c] ?? null]));
  if (!row.baby_id || !row.type || !row.started_at) throw new Error('Saisie incomplète');
  await store.enqueue(row, existing ? touchedKeys(existing, row) : []);
  await refreshStatus();
  emitChange();
  flush();
  return row;
}

/** Suppression douce (jamais de DELETE). */
export function softDelete(id) {
  return save({ id, deleted_at: new Date().toISOString() });
}

// ---------- comparaison saisie / serveur ----------

const sameTime = (a, b) => (a == null || b == null ? a == b : toMs(a) === toMs(b)); // eslint-disable-line eqeqeq
const TIME_COLUMNS = new Set(['started_at', 'ended_at', 'deleted_at']);
/** JSON stable (clés triées) : deux jsonb égaux s'écrivent pareil. */
const canon = (v) => (v && typeof v === 'object'
  ? (Array.isArray(v) ? `[${v.map(canon).join(',')}]`
    : `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`)
  : JSON.stringify(v ?? null));

function sameColumn(col, a, b) {
  return TIME_COLUMNS.has(col) ? sameTime(a, b) : canon(a) === canon(b);
}

/** Colonnes (et clés de data, « data.kind ») qu'une saisie change par rapport à la copie locale. */
export function touchedKeys(before, after) {
  const out = [];
  for (const c of COLUMNS) {
    if (c === 'id' || c === 'household_id') continue;
    if (c === 'data') {
      const a = before.data || {};
      const b = after.data || {};
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (canon(a[k]) !== canon(b[k])) out.push(`data.${k}`);
      }
    } else if (!sameColumn(c, before[c] ?? null, after[c] ?? null)) out.push(c);
  }
  return out;
}

/** Ce que le serveur n'a pas pris : les clés modifiées dont la valeur renvoyée diffère. */
export function neutralizedKeys(sent, server, touched) {
  return touched.filter((k) => (k.startsWith('data.')
    ? canon(sent.data?.[k.slice(5)]) !== canon(server.data?.[k.slice(5)])
    : !sameColumn(k, sent[k] ?? null, server[k] ?? null)));
}

// ---------- envoi de l'outbox ----------

/** Vide l'outbox, une entrée à la fois, dans l'ordre des saisies. */
export async function flush() {
  if (!sb) return;
  if (flushing) { flushAgain = true; return; }
  if (!navigator.onLine) { refreshStatus(); return; }
  flushing = true;
  try {
    do {
      flushAgain = false;
      for (const entry of await store.outboxList()) {
        const result = await sendOne(entry);
        if (result === 'retry') { scheduleRetry(); return; }
      }
    } while (flushAgain);
    retryIndex = 0;
  } finally {
    flushing = false;
    await refreshStatus();
  }
}

function scheduleRetry() {
  clearTimeout(retryTimer);
  const delay = RETRY_DELAYS[Math.min(retryIndex, RETRY_DELAYS.length - 1)];
  retryIndex++;
  retryTimer = setTimeout(() => { flush(); }, delay);
}

/** Erreur passagère (réseau, serveur, jeton en cours de renouvellement) : on garde et on réessaie. */
function isTransient(error, status) {
  if (!status) return true;                         // requête jamais aboutie (réseau)
  return status >= 500 || status === 401 || status === 408 || status === 429;
}

/** Saisie modifiée pendant que le serveur refusait l'ancienne version : la nouvelle part au tour suivant. */
function sendAgain() {
  flushAgain = true;
  return 'ok';
}

async function sendOne(entry) {
  const { row } = entry;
  let res;
  try {
    res = await sb.from('events').upsert(row, { onConflict: 'id' }).select().single();
  } catch (err) {
    res = { error: err, status: 0 };
  }
  const { data, error, status } = res;

  if (!error) {
    setNetwork(true);
    if (await store.completeOutbox(row.id, entry.rev, data)) emitChange();
    // Le trigger a pu remettre à l'origine une partie de la modification (droits de la
    // garde, fenêtre de 15 min dépassée…) : on le dit au lieu de revenir en silence.
    const lost = entry.isNew ? [] : neutralizedKeys(row, data, entry.touched || []);
    if (lost.length) {
      console.warn('Modification neutralisée par le serveur', lost, row.id);
      emitNotice({ kind: 'neutralized', row: data, keys: lost });
    }
    return 'ok';
  }

  if (isTransient(error, status)) {
    if (!status) setNetwork(false);
    return 'retry';
  }
  setNetwork(true);

  // Création d'une tétée / d'un sommeil / d'un réveil alors qu'un autre est déjà en cours
  // (index unique partiel), lancé sur un autre téléphone : on adopte l'event existant et
  // on le dit (« Cléa dort déjà depuis 21:40 · par Maman »), sans erreur.
  if (error.code === '23505' && entry.isNew && !row.ended_at && ADOPTABLE.has(row.type)) {
    let q = sb.from('events').select('*').eq('type', row.type).is('ended_at', null).is('deleted_at', null);
    q = row.type === 'reveil' ? q.eq('data->>cible', row.data?.cible) : q.eq('baby_id', row.baby_id);
    const cur = await q.maybeSingle();
    if (cur.error && isTransient(cur.error, cur.status)) return 'retry';
    if (!await store.dropLocal(row.id, entry.rev)) return sendAgain();
    if (cur.data) await store.applyRemote([cur.data]);
    emitChange();
    if (cur.data) emitNotice({ kind: 'adopted', row: cur.data });
    return 'ok';
  }

  if (error.code === '23505' && entry.isNew && row.type === 'rappel_saute') {
    const day = new Date(row.started_at);
    const cur = await sb.from('events').select('*').eq('type', 'rappel_saute').is('deleted_at', null)
      .eq('household_id', row.household_id).eq('data->>reminder_id', row.data?.reminder_id)
      .gte('started_at', new Date(day.getTime() - 86_400_000).toISOString())
      .lte('started_at', new Date(day.getTime() + 86_400_000).toISOString());
    if (cur.error && isTransient(cur.error, cur.status)) return 'retry';
    const same = (cur.data || []).find((r) => parisDayKey(r.started_at) === parisDayKey(row.started_at));
    if (!await store.dropLocal(row.id, entry.rev)) return sendAgain();
    if (same) await store.applyRemote([same]);
    emitChange();
    if (same) emitNotice({ kind: 'adopted', row: same });
    return 'ok';
  }

  // Refus définitif (droits, contrainte…) : on revient à l'état du serveur, et on le dit.
  console.warn('Saisie refusée par le serveur', error.code, error.message, row);
  const srv = await sb.from('events').select('*').eq('id', row.id).maybeSingle();
  if (srv.error && isTransient(srv.error, srv.status)) return 'retry';
  if (!await store.dropLocal(row.id, entry.rev)) return sendAgain();
  if (srv.data) await store.applyRemote([srv.data]);
  emitChange();
  emitNotice({ kind: 'refused', row, code: error.code });
  return 'ok';
}

const dayKeyFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
/** Jour de Paris « 2026-12-10 » d'un horodatage. */
const parisDayKey = (ts) => dayKeyFmt.format(new Date(toMs(ts)));

// ---------- sync delta ----------

// Horodatage Postgres (microsecondes) → millisecondes, de façon fiable sur Safari.
const toMs = (ts) => Date.parse(String(ts).replace(/(\.\d{3})\d+/, '$1'));

let pulling = null;
let pullAgain = false; // un rattrapage de plus attend la fin de celui en cours

/**
 * Récupère les events modifiés depuis le dernier sync (supprimés inclus).
 * @returns {Promise<boolean>} true si le serveur a bien répondu jusqu'au bout
 */
export function pullDelta() {
  if (!sb || !navigator.onLine) return Promise.resolve(false);
  if (!pulling) pulling = doPull().finally(() => { pulling = null; });
  return pulling;
}

/**
 * Un rattrapage qui COMMENCE maintenant ou après : celui déjà en cours a pu lire la base trop tôt, et
 * pullDelta() le rendrait tel quel. Un seul de plus, quel que soit le nombre de demandes.
 */
function pullFresh() {
  if (!pulling) { pullDelta(); return; }
  if (pullAgain) return;
  pullAgain = true;
  const next = () => { pullAgain = false; pullDelta(); };
  pulling.then(next, next);
}

async function doPull() {
  const hh = householdId;
  const key = `last_sync:${hh}`;
  const last = await store.metaGet(key);
  const since = last ? new Date(toMs(last) - OVERLAP_MS).toISOString() : null;
  let max = last || null;
  let changed = 0;

  for (let from = 0; ; from += PAGE_SIZE) {
    let q = sb.from('events').select('*').eq('household_id', hh);
    // Premier chargement : inutile de rapatrier les events déjà supprimés.
    q = since ? q.gt('updated_at', since) : q.is('deleted_at', null);
    const { data, error, status } = await q
      .order('updated_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) {
      if (!status) setNetwork(false);
      console.warn('Sync delta interrompue', error.message);
      return false;
    }
    setNetwork(true);
    if (hh !== householdId) return false; // déconnexion pendant le chargement
    changed += await store.applyRemote(data);
    for (const r of data) if (!max || toMs(r.updated_at) > toMs(max)) max = r.updated_at;
    if (data.length < PAGE_SIZE) break;
  }

  if (max) await store.metaSet(key, max);
  if (changed) emitChange();
  return true;
}

// ---------- Realtime ----------

/**
 * Supabase annonce l'abonnement (SUBSCRIBED) AVANT d'écouter vraiment la base : 25 ms d'écart en général,
 * 2,5 s après une longue pause (mesuré le 30 déc. 2026). Une saisie faite entre les deux n'est jamais
 * annoncée, et le rattrapage de SUBSCRIBED est déjà passé : on rattrape encore une fois à ce signal.
 * Erreur : Supabase réessaie le plus souvent de lui-même, puis envoie « ok ». Son texte contient
 * l'identifiant du foyer : ne jamais l'écrire dans la console.
 */
function onListening({ extension, status }) {
  if (extension !== 'postgres_changes') return;
  if (status === 'ok') pullFresh();
  else console.warn('Direct indisponible : Supabase n\'écoute pas la base, statut', status);
}

function subscribe() {
  if (channel) sb.removeChannel(channel);
  const hh = householdId;
  const mine = ++subscription;
  channel = sb.channel(`foyer-${hh}`)
    .on('postgres_changes',
      { event: '*', schema: 'public', table: 'events', filter: `household_id=eq.${hh}` },
      async (payload) => {
        const row = payload.new;
        if (row?.id && await store.applyRemote([row])) emitChange();
      })
    .on('postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'households', filter: `id=eq.${hh}` },
      () => contextListeners.forEach((cb) => cb()))
    .on('postgres_changes',
      { event: '*', schema: 'public', table: 'babies', filter: `household_id=eq.${hh}` },
      () => contextListeners.forEach((cb) => cb()))
    .on('postgres_changes',
      { event: '*', schema: 'public', table: 'reminders', filter: `household_id=eq.${hh}` },
      () => contextListeners.forEach((cb) => cb()))
    .on('system', {}, (msg) => { if (mine === subscription) onListening(msg); })
    .subscribe((status) => {
      realtime = status === 'SUBSCRIBED' ? 'on' : 'off';
      refreshStatus();
      // À chaque (ré)abonnement, on rattrape ce qui a pu être manqué entre-temps.
      if (status === 'SUBSCRIBED') pullDelta();
    });
}
