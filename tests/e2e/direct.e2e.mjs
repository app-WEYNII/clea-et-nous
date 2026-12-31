// Clea & Nous — le direct (Realtime) : Supabase annonce l'abonnement (SUBSCRIBED) AVANT d'écouter vraiment
// la base, puis le confirme par un message « system ». Une saisie faite entre les deux n'est jamais annoncée :
// l'app rattrape une seconde fois à ce signal (sync.js, onListening).
// Rien n'est laissé au hasard : les messages du direct passent par un relais qui les retient, les jette ou
// en ajoute, et chaque rattrapage (GET) est compté et peut être retenu. Le serveur, lui, est le vrai.
// Foyer « TEST e2e » uniquement.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, waitRealtime, waitStatus, waitLocal, localEvent, DORT, TEST_HOUSEHOLD, TIMEOUT,
} from './helpers.mjs';

const MIN = 60_000;
let env, baby, G;
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
async function until(what, ok) {
  const deadline = Date.now() + TIMEOUT;
  while (!ok()) { if (Date.now() > deadline) assert.fail(`jamais arrivé : ${what}`); await sleep(20); }
}

/** Les messages du direct de ce téléphone, dans l'ordre voulu. Format : [join_ref, ref, topic, event, payload]. */
const direct = {
  hold: null,         // 'system' : retenir le signal ; 'join' : retenir aussi la réponse à l'abonnement
  held: [],           // messages retenus, dans l'ordre
  silent: new Set(),  // saisies que Supabase n'annonce jamais : il n'écoutait pas encore
  joins: [],          // abonnements acceptés : { joinRef, topic }
  signals: 0,         // signaux « ok » du serveur (retenus compris)
  ws: null,
  install(ctx) {
    return ctx.routeWebSocket(/\/realtime\/v1\//, (ws) => {
      const server = ws.connectToServer();
      this.ws = ws;
      server.onMessage((raw) => {
        const [joinRef, ref, topic, event, payload] = JSON.parse(raw);
        const isJoin = event === 'phx_reply' && ref === joinRef && payload.status === 'ok' && topic.startsWith('realtime:');
        const isSignal = event === 'system' && payload.extension === 'postgres_changes';
        if (isJoin) this.joins.push({ joinRef, topic });
        if (isSignal && payload.status === 'ok') this.signals++;
        if (event === 'postgres_changes' && this.silent.has(payload.data?.record?.id)) return;
        if ((isSignal && this.hold) || (isJoin && this.hold === 'join')) this.held.push(raw);
        else ws.send(raw);
      });
    });
  },
  release() { this.hold = null; for (const raw of this.held.splice(0)) this.ws.send(raw); },
  /** Un signal fabriqué, pour l'abonnement en cours (ou un autre). */
  signal({ status = 'ok', extension = 'postgres_changes', message = 'texte libre', join = this.joins.at(-1) } = {}) {
    this.ws.send(JSON.stringify([join.joinRef, null, join.topic, 'system', { message, status, extension, channel: join.topic.slice(9) }]));
  },
};

/** Les rattrapages (GET triés par updated_at) : comptés ; `gate` retient la réponse, déjà lue sur le serveur. */
const pulls = {
  started: 0, read: 0, active: 0, most: 0, gate: null, open: null,
  install(ctx) {
    return ctx.route((u) => u.pathname.endsWith('/rest/v1/events') && (u.searchParams.get('order') || '').startsWith('updated_at'), async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      this.started++;
      this.most = Math.max(this.most, ++this.active);
      try {
        const response = await route.fetch();
        this.read++;
        await this.gate;
        await route.fulfill({ response });
      } catch { await route.abort().catch(() => {}); } finally { this.active--; }
    });
  },
  close() { this.gate = new Promise((r) => { this.open = () => { this.gate = null; r(); }; }); },
  /** Plus aucun rattrapage depuis `ms`. */
  async quiet(ms = 600) {
    for (let seen = -1, since = Date.now(); Date.now() - since < ms;) {
      if (this.started !== seen || this.active) { seen = this.started; since = Date.now(); }
      await sleep(20);
    }
    return this.started;
  },
};

/** Une saisie faite par un autre téléphone, que Supabase n'annonce pas à celui-ci (sauf `live`). */
async function elsewhere(type, data, { live = false, start = Date.now() } = {}) {
  const id = randomUUID();
  if (!live) direct.silent.add(id);
  await restWrite(env.parent, 'POST', 'events', { id, household_id: TEST_HOUSEHOLD, baby_id: baby, type, started_at: new Date(start).toISOString(), ended_at: null, data });
  return id;
}
const has = async (id) => Boolean(await localEvent(G.page, id));
const received = (id) => waitLocal(G.page, id);

before(async () => {
  env = await setup();
  await cleanTestHousehold(env.parent, env.garde);
  [{ id: baby }] = await rest(env.parent, `babies?household_id=eq.${TEST_HOUSEHOLD}&select=id&order=created_at&limit=1`);
  direct.hold = 'system';
  G = await openApp(env, env.garde, 'G', { device: devices['Pixel 7'], prepare: async (ctx) => { await direct.install(ctx); await pulls.install(ctx); } });
  // Un retour au premier plan rattraperait tout, et cacherait le trou : le compter.
  await G.page.evaluate(() => { window.__retours = 0; document.addEventListener('visibilitychange', () => { window.__retours++; }); });
});

after(async () => {
  pulls.open?.();
  if (env?.parent) await cleanTestHousehold(env.parent, env.garde).catch(() => {});
  await env?.browser?.close();
  await env?.server?.close();
});

test('saisie faite entre SUBSCRIBED et le signal : elle arrive au signal, sans retour au premier plan', async () => {
  await waitRealtime(G.page);                                       // SUBSCRIBED, et son rattrapage
  await until('le signal (retenu)', () => direct.held.length === 1);
  const before = await pulls.quiet();
  const id = await elsewhere('sommeil', { kind: 'sieste', kind_manuel: false }, { start: Date.now() - 5 * MIN });
  await sleep(700);
  assert.equal(await has(id), false, 'pas encore : Supabase n\'écoutait pas');
  assert.equal(pulls.started, before);

  direct.release();
  await received(id);
  await G.page.waitForSelector(`${DORT}[data-id="${id}"]`, { timeout: TIMEOUT });
  assert.equal(await pulls.quiet(), before + 1, 'un seul rattrapage de plus');
  assert.equal(await G.page.evaluate(() => window.__retours), 0, 'sans retour au premier plan');
});

test('signal reçu pendant un rattrapage : un second part juste après la fin du premier, un seul', async () => {
  const before = await pulls.quiet();
  const signals = direct.signals;
  pulls.close();
  const readBefore = pulls.read;
  pulls.most = 0;
  await G.page.reload();                                            // rattrapage de l'ouverture : lu sur le serveur, réponse retenue
  await until('le premier rattrapage lu', () => pulls.read === readBefore + 1);
  const id = await elsewhere('note', { texte: 'pendant le rattrapage', premiere_fois: false }); // trop tard pour lui
  await waitRealtime(G.page);
  await until('le vrai signal', () => direct.signals === signals + 1);
  direct.signal();
  direct.signal();                                                  // trois signaux en tout
  await sleep(500);
  assert.equal(pulls.started, before + 1, 'rien ne part tant que le premier n\'est pas fini');
  assert.equal(await has(id), false);

  pulls.open();
  await received(id);
  assert.equal(await pulls.quiet(1500), before + 2, 'un seul de plus, même pour trois signaux');
  assert.equal(pulls.most, 1, 'jamais deux à la fois');
});

test('jamais de boucle : au repos, puis après une coupure du réseau', async () => {
  const before = await pulls.quiet();
  assert.equal(await pulls.quiet(3000), before, 'au repos : aucun rattrapage');

  const { signals, joins: { length: joins } } = direct;
  await G.ctx.setOffline(true);
  await direct.ws.close();
  await waitStatus(G.page, 'Hors ligne');
  const id = await elsewhere('note', { texte: 'pendant la coupure', premiere_fois: false });
  await sleep(1500);                                                // le téléphone essaie de se reconnecter
  await G.ctx.setOffline(false);
  await until('le réabonnement et son signal', () => direct.signals === signals + 1);
  await received(id);
  const after = await pulls.quiet();
  // Retour du réseau, SUBSCRIBED, signal : une cause, un rattrapage au plus.
  assert.ok(after > before && after <= before + 3, `${after - before} rattrapages`);
  assert.equal(await pulls.quiet(4000), after, 'puis plus rien');
  assert.deepEqual([direct.joins.length, direct.signals], [joins + 1, signals + 1], 'un seul réabonnement');
  const live = await elsewhere('note', { texte: 'le direct marche toujours', premiere_fois: false }, { live: true });
  await received(live);
  assert.equal(await pulls.quiet(), after, 'reçue en direct, sans rattrapage');
});

test('statut « error », ou autre extension : aucun rattrapage ; un avertissement sans donnée personnelle', async () => {
  const before = await pulls.quiet();
  const warnings = [];
  const listen = (m) => { if (m.type() === 'warning') warnings.push(m.text()); };
  G.page.on('console', listen);
  direct.signal({ extension: 'system' });
  direct.signal({ status: 'error', message: `filters: [household_id, eq, ${TEST_HOUSEHOLD}]` }); // le vrai texte contient le foyer
  await until('l\'avertissement', () => warnings.length > 0);
  assert.equal(await pulls.quiet(1000), before);
  assert.equal(warnings.length, 1, warnings.join(' | '));
  assert.match(warnings[0], /^Direct indisponible.*error$/);
  assert.doesNotMatch(warnings[0], new RegExp(`${TEST_HOUSEHOLD}|household|filters`));
  await waitStatus(G.page, 'Synchronisé');                          // l'app ne change rien d'autre
  G.page.off('console', listen);

  // Supabase réessaie de lui-même : quand il y arrive, ce qui manquait est rattrapé.
  const id = await elsewhere('note', { texte: 'pendant l\'erreur', premiere_fois: false });
  direct.signal();
  await received(id);
  assert.equal(await pulls.quiet(), before + 1);
});

test('signal d\'un ancien canal : ignoré après un réabonnement, puis après la déconnexion', async () => {
  // Réponse à l'abonnement retenue : le canal n'est pas « joined », un retour au premier plan en ouvre un autre.
  const joins = direct.joins.length;
  direct.hold = 'join';
  await G.page.reload();
  await until('le premier abonnement et son signal', () => direct.held.length === 2);
  await G.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await until('le second abonnement et son signal', () => direct.held.length === 4);
  const [old, current] = direct.joins.slice(joins);
  assert.notEqual(old.joinRef, current.joinRef);
  const before = await pulls.quiet();

  const [oldJoin, oldSignal, ...rest4] = direct.held.splice(0);
  direct.ws.send(oldJoin);
  direct.ws.send(oldSignal);
  assert.equal(await pulls.quiet(800), before, 'ancien canal : rien');
  assert.equal(await G.page.getAttribute('#sync-status', 'data-realtime'), 'off');

  direct.held.push(...rest4);
  direct.release();
  await waitRealtime(G.page);
  const after = await pulls.quiet();
  assert.ok(after > before && after <= before + 2, `SUBSCRIBED et signal : ${after - before} rattrapages`);
  direct.signal();
  assert.equal(await pulls.quiet(), after + 1, 'une seule écoute du signal après le réabonnement');

  await G.page.evaluate(async () => { const sync = await import(new URL('js/sync.js', document.baseURI).href); await sync.stop(); });
  const errors = [];
  G.page.on('pageerror', (e) => errors.push(e.message));
  direct.signal({ join: current });
  assert.equal(await pulls.quiet(800), after + 1, 'déconnecté : rien');
  assert.deepEqual(errors, []);
});
