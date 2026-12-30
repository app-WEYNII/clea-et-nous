// Clea & Nous — stockage local IndexedDB.
// C'est la SOURCE DE VÉRITÉ DE L'AFFICHAGE : l'interface ne lit que d'ici.
//
// Magasins :
//   events : copie locale des events du foyer (clé : id). Champ local `_pending`
//            = modification pas encore confirmée par le serveur.
//   outbox : une entrée par event à envoyer { id, row, rev, queued_at, isNew, touched }.
//            `rev` augmente à chaque modification locale : un envoi ne retire
//            l'entrée que si elle n'a pas changé pendant le trajet.
//            `isNew` : création (pas encore connue du serveur) ; `touched` : colonnes et
//            clés de data réellement modifiées (« ended_at », « data.kind »…), pour
//            repérer ce que le serveur aurait neutralisé.
//   meta   : { key, value } (contexte du foyer, dernier sync…).

import { isStaleServerRow } from './calc.js';

const DB_NAME = 'clea-et-nous';
const DB_VERSION = 1;

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('events')) {
        const events = db.createObjectStore('events', { keyPath: 'id' });
        events.createIndex('household_id', 'household_id');
      }
      if (!db.objectStoreNames.contains('outbox')) {
        db.createObjectStore('outbox', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // Une autre version de l'app demande une mise à jour du schéma : on libère.
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  return dbPromise;
}

const reqP = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

// Exécute fn(stores) dans une transaction ; résout avec le retour de fn une fois la transaction validée.
async function withTx(names, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, mode);
    const stores = Object.fromEntries(names.map((n) => [n, tx.objectStore(n)]));
    let result;
    Promise.resolve(fn(stores)).then((r) => { result = r; }, (err) => { reject(err); try { tx.abort(); } catch {} });
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction annulée'));
  });
}

// ---------- events ----------

export function getEvent(id) {
  return withTx(['events'], 'readonly', ({ events }) => reqP(events.get(id)));
}

export function listEvents(householdId) {
  return withTx(['events'], 'readonly', ({ events }) =>
    reqP(events.index('household_id').getAll(householdId)));
}

/**
 * Saisie locale : écrit l'event (marqué _pending) et l'ajoute à l'outbox, atomiquement.
 * queued_at donne l'ordre d'envoi : toujours plus grand que ceux déjà en file, même si l'horloge du
 * téléphone recule ou si deux saisies tombent à la même milliseconde. La fin d'un dodo part ainsi
 * toujours avant le suivant (un seul sommeil ouvert par bébé). Modifier une saisie encore en file ne
 * change pas sa place.
 * @param {object} row ligne complète au format serveur (sans updated_at / created_*)
 * @param {string[]} [touched] colonnes / clés de data modifiées par cette saisie
 */
export function enqueue(row, touched = []) {
  return withTx(['events', 'outbox'], 'readwrite', async ({ events, outbox }) => {
    const prev = await reqP(outbox.get(row.id));
    const local = await reqP(events.get(row.id));
    const last = Math.max(0, ...(await reqP(outbox.getAll())).map((x) => x.queued_at));
    outbox.put({
      id: row.id,
      row,
      rev: (prev?.rev || 0) + 1,
      queued_at: prev?.queued_at ?? Math.max(Date.now(), last + 1),
      isNew: prev ? Boolean(prev.isNew) : !local,
      touched: [...new Set([...(prev?.touched || []), ...touched])],
    });
    events.put({ ...local, ...row, _pending: true });
  });
}

/**
 * Envoi confirmé par le serveur. Retire l'entrée d'outbox et remplace la copie
 * locale par la ligne serveur, sauf si l'event a été modifié pendant l'envoi.
 * @returns {Promise<boolean>} true si la ligne locale a été remplacée
 */
export function completeOutbox(id, rev, serverRow) {
  return withTx(['events', 'outbox'], 'readwrite', async ({ events, outbox }) => {
    const entry = await reqP(outbox.get(id));
    if (entry && entry.rev !== rev) return false; // modifié entre-temps : le prochain envoi s'en charge
    outbox.delete(id);
    events.put(serverRow);
    return true;
  });
}

/**
 * Lignes venues du serveur (sync delta ou Realtime).
 * Ignore les events ayant une modification locale en attente : elle sera envoyée
 * et son retour du serveur arrivera ensuite. Ignore aussi une ligne plus ancienne que la
 * copie locale (updated_at) : un écho Realtime arrivé en retard ne revient pas en arrière.
 * @returns {Promise<number>} nombre de lignes réellement modifiées en local
 */
export function applyRemote(rows) {
  return withTx(['events', 'outbox'], 'readwrite', async ({ events, outbox }) => {
    let changed = 0;
    for (const row of rows) {
      if (await reqP(outbox.get(row.id))) continue;
      const local = await reqP(events.get(row.id));
      if (local && isStaleServerRow(row, local)) continue;
      if (local && !local._pending && local.updated_at === row.updated_at
          && local.deleted_at === row.deleted_at) continue;
      events.put(row);
      changed++;
    }
    return changed;
  });
}

/**
 * Retire un event de la copie locale ET de l'outbox (rejet définitif par le serveur), sauf s'il a
 * été modifié pendant l'envoi (un dodo refusé parce qu'ouvert, terminé entre-temps) : la nouvelle
 * version n'a pas été refusée, elle reste en file.
 * @returns {Promise<boolean>} true si l'event a été retiré
 */
export function dropLocal(id, rev) {
  return withTx(['events', 'outbox'], 'readwrite', async ({ events, outbox }) => {
    const entry = await reqP(outbox.get(id));
    if (entry && entry.rev !== rev) return false;
    events.delete(id);
    outbox.delete(id);
    return true;
  });
}

// ---------- outbox ----------

export async function outboxList() {
  const all = await withTx(['outbox'], 'readonly', ({ outbox }) => reqP(outbox.getAll()));
  return all.sort((a, b) => a.queued_at - b.queued_at);
}

/** L'entrée d'outbox d'un event, s'il attend encore d'être envoyé (sinon undefined). */
export function outboxGet(id) {
  return withTx(['outbox'], 'readonly', ({ outbox }) => reqP(outbox.get(id)));
}

export function outboxCount() {
  return withTx(['outbox'], 'readonly', ({ outbox }) => reqP(outbox.count()));
}

// ---------- meta ----------

export async function metaGet(key) {
  const rec = await withTx(['meta'], 'readonly', ({ meta }) => reqP(meta.get(key)));
  return rec?.value;
}

export function metaSet(key, value) {
  return withTx(['meta'], 'readwrite', ({ meta }) => { meta.put({ key, value }); });
}

export function metaDelete(key) {
  return withTx(['meta'], 'readwrite', ({ meta }) => { meta.delete(key); });
}

// ---------- déconnexion ----------

/** Efface toutes les données locales (changement de compte, déconnexion). */
export function clearAll() {
  return withTx(['events', 'outbox', 'meta'], 'readwrite', ({ events, outbox, meta }) => {
    events.clear();
    outbox.clear();
    meta.clear();
  });
}
