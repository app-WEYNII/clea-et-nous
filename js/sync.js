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
const PAGE_SIZE = 1000;
const RETRY_DELAYS = [2000, 5000, 15000, 30000, 60000];
// Colonnes envoyées : updated_at, created_by et created_at sont posés par le serveur.
const COLUMNS = ['id', 'household_id', 'baby_id', 'type', 'started_at', 'ended_at', 'data', 'deleted_at'];

let sb = null;
let householdId = null;
let channel = null;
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

// ---------- abonnements de l'interface ----------

/** Appelé quand les events locaux ont changé. */
export function onChange(cb) { changeListeners.add(cb); return () => changeListeners.delete(cb); }
/** Appelé quand le statut change : { state: 'ok'|'pending'|'offline', pending, label, realtime: 'on'|'off' }. */
export function onStatus(cb) { statusListeners.add(cb); cb(getStatus()); return () => statusListeners.delete(cb); }
/** Appelé quand le foyer ou un bébé a changé côté serveur. */
export function onContextChange(cb) { contextListeners.add(cb); return () => contextListeners.delete(cb); }

const emitChange = () => changeListeners.forEach((cb) => cb());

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
  await store.enqueue(row);
  await refreshStatus();
  emitChange();
  flush();
  return row;
}

/** Suppression douce (jamais de DELETE). */
export function softDelete(id) {
  return save({ id, deleted_at: new Date().toISOString() });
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
    return 'ok';
  }

  if (isTransient(error, status)) {
    if (!status) setNetwork(false);
    return 'retry';
  }
  setNetwork(true);

  // Une tétée / un sommeil est déjà en cours (index unique partiel) : on adopte
  // l'event existant, sans afficher d'erreur.
  if (error.code === '23505' && (row.type === 'tetee' || row.type === 'sommeil') && !row.ended_at) {
    const cur = await sb.from('events').select('*')
      .eq('baby_id', row.baby_id).eq('type', row.type)
      .is('ended_at', null).is('deleted_at', null).maybeSingle();
    if (cur.error && isTransient(cur.error, cur.status)) return 'retry';
    await store.dropLocal(row.id);
    if (cur.data) await store.applyRemote([cur.data]);
    emitChange();
    return 'ok';
  }

  // Refus définitif (droits, contrainte…) : on revient à l'état du serveur.
  console.warn('Saisie refusée par le serveur', error.code, error.message, row);
  const srv = await sb.from('events').select('*').eq('id', row.id).maybeSingle();
  if (srv.error && isTransient(srv.error, srv.status)) return 'retry';
  await store.dropLocal(row.id);
  if (srv.data) await store.applyRemote([srv.data]);
  emitChange();
  return 'ok';
}

// ---------- sync delta ----------

// Horodatage Postgres (microsecondes) → millisecondes, de façon fiable sur Safari.
const toMs = (ts) => Date.parse(String(ts).replace(/(\.\d{3})\d+/, '$1'));

let pulling = null;

/** Récupère les events modifiés depuis le dernier sync (supprimés inclus). */
export function pullDelta() {
  if (!sb || !navigator.onLine) return Promise.resolve();
  if (!pulling) pulling = doPull().finally(() => { pulling = null; });
  return pulling;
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
      return;
    }
    setNetwork(true);
    if (hh !== householdId) return; // déconnexion pendant le chargement
    changed += await store.applyRemote(data);
    for (const r of data) if (!max || toMs(r.updated_at) > toMs(max)) max = r.updated_at;
    if (data.length < PAGE_SIZE) break;
  }

  if (max) await store.metaSet(key, max);
  if (changed) emitChange();
}

// ---------- Realtime ----------

function subscribe() {
  if (channel) sb.removeChannel(channel);
  const hh = householdId;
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
    .subscribe((status) => {
      realtime = status === 'SUBSCRIBED' ? 'on' : 'off';
      refreshStatus();
      // À chaque (ré)abonnement, on rattrape ce qui a pu être manqué entre-temps.
      if (status === 'SUBSCRIBED') pullDelta();
    });
}
