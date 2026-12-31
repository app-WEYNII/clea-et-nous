// Clea & Nous — synchronisation entre deux appareils (phase 2), via la vraie interface.
// A = compte parent de test, B = compte garde de test, foyer « TEST e2e ».
// Lancement : npm run e2e   (nécessite .env.test, voir supabase/test_fixture.sql)

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup, openApp, cleanTestHousehold, rest, waitStatus, waitRealtime, waitLocal,
  localEvents, localEvent, recordPipi, notReloaded, restWrite, waitSettled, TEST_HOUSEHOLD, TIMEOUT,
} from './helpers.mjs';

let env, A, B;

before(async () => {
  env = await setup();
  await cleanTestHousehold(env.parent);
  A = await openApp(env, env.parent, 'A');
  B = await openApp(env, env.garde, 'B');
});

after(async () => {
  if (env?.parent) await cleanTestHousehold(env.parent).catch(() => {});
  await env?.browser?.close();
  await env?.server?.close();
});

/** Attend un état du test (jamais un délai fixe). */
async function until(ok, what) {
  const deadline = Date.now() + TIMEOUT;
  while (!ok()) { assert.ok(Date.now() < deadline, `jamais arrivé : ${what}`); await new Promise((r) => { setTimeout(r, 50); }); }
}
const pipis = (page) => page.textContent('[data-testid=stat-pipis] .stat-n').then(Number);

test('1. une saisie dans A apparaît dans B sans recharger (Realtime)', async () => {
  await waitRealtime(B.page);
  const before = await pipis(B.page);
  const id = await recordPipi(A.page);

  await waitStatus(A.page, 'Synchronisé');
  await waitLocal(B.page, id);
  await B.page.waitForFunction((n) => Number(document.querySelector('[data-testid=stat-pipis] .stat-n').textContent) === n,
    before + 1, { timeout: TIMEOUT });
  assert.match(await B.page.textContent('[data-testid=last-couche]'), /0\smin/);
  assert.ok(await notReloaded(B.page), 'B n\'a pas été rechargé');
});

test('2. A hors ligne note 3 couches → « 3 en attente » → retour en ligne → elles arrivent dans B', async () => {
  await A.ctx.setOffline(true);
  await waitStatus(A.page, 'Hors ligne');

  const ids = [];
  for (let i = 0; i < 3; i++) ids.push(await recordPipi(A.page));
  await waitStatus(A.page, '3 en attente');
  console.log(`   statut A hors ligne : « ${await A.page.textContent('#sync-status')} »`);

  await B.page.waitForTimeout(1500);
  const inB = (await localEvents(B.page)).map((e) => e.id);
  for (const id of ids) assert.ok(!inB.includes(id), 'B ne doit pas encore les voir');
  assert.equal((await rest(env.parent, `events?select=id&id=in.(${ids.join(',')})`)).length, 0,
    'le serveur ne doit pas encore les avoir');

  await A.ctx.setOffline(false);
  await waitStatus(A.page, 'Synchronisé');
  for (const id of ids) await waitLocal(B.page, id);
  assert.ok(await notReloaded(B.page));
});

test('3. rejouer un envoi (réponse perdue) ne crée aucun doublon', async () => {
  let posts = 0;
  let firstStatus = null;
  const handler = async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    posts++;
    if (posts === 1) {
      // Le serveur enregistre l'upsert… mais la réponse n'arrive jamais à l'app.
      const resp = await route.fetch();
      firstStatus = resp.status();
      return route.abort('failed');
    }
    return route.continue();
  };
  await A.page.route('**/rest/v1/events*', handler);
  const id = await recordPipi(A.page);
  await waitStatus(A.page, 'Synchronisé'); // nouvel essai automatique
  await A.page.unroute('**/rest/v1/events*', handler);

  assert.equal(firstStatus, 201, 'le 1er envoi a bien été enregistré par le serveur');
  assert.ok(posts >= 2, `l'app a renvoyé la saisie (${posts} envois)`);
  assert.equal((await rest(env.parent, `events?select=id&id=eq.${id}`)).length, 1, 'une seule ligne côté serveur');
  await waitLocal(B.page, id);

  const server = (await rest(env.parent, `events?select=id&household_id=eq.${TEST_HOUSEHOLD}&deleted_at=is.null`))
    .map((r) => r.id).sort();
  const idsA = (await localEvents(A.page)).map((e) => e.id).sort();
  const idsB = (await localEvents(B.page)).map((e) => e.id).sort();
  assert.deepEqual(idsA, server, 'A = serveur');
  assert.deepEqual(idsB, server, 'B = serveur');
  console.log(`   ${posts} envois pour 1 saisie ; A, B et le serveur ont ${server.length} events identiques`);
});

test('4. « Annuler » dans A (suppression douce) fait disparaître la saisie dans B', async () => {
  const id = await recordPipi(A.page);
  await waitLocal(B.page, id);
  await A.page.click('[data-testid=toast-undo]');

  await waitLocal(A.page, id, false);
  await waitLocal(B.page, id, false);
  await waitStatus(A.page, 'Synchronisé');

  const [row] = await rest(env.parent, `events?select=id,deleted_at&id=eq.${id}`);
  assert.ok(row, 'la ligne existe toujours côté serveur (aucun DELETE)');
  assert.ok(row.deleted_at, 'deleted_at est renseigné');
  assert.ok(await notReloaded(B.page));
});

test('5. un écho du serveur arrivé en retard n\'écrase pas une version plus récente', async () => {
  // Rejoue, dans B, la 1re version d'une couche après qu'il a reçu la 2e : c'est ce que fait un
  // écho Realtime retardé (téléphone chargé, réseau lent). Avant le correctif, B revenait en arrière.
  const r = await B.page.evaluate(async () => {
    const store = await import('./js/store.js');
    const sync = await import('./js/sync.js');
    const settled = async () => {
      for (let i = 0; i < 150 && (await store.outboxCount()); i++) await new Promise((ok) => setTimeout(ok, 100));
      return (await store.outboxCount()) === 0;
    };
    const ctx = await store.metaGet('context');
    const babyId = ctx?.babies?.[0]?.id ?? ctx?.babyId
      ?? (await store.listEvents(ctx.householdId)).find((e) => e.baby_id)?.baby_id;
    const row = await sync.save({ type: 'couche', baby_id: babyId, started_at: new Date().toISOString(), data: { pipi: true, caca: false } });
    const ok1 = await settled();
    const v1 = await store.getEvent(row.id);
    await sync.save({ id: row.id, data: { pipi: true, caca: true } });
    const ok2 = await settled();
    const v2 = await store.getEvent(row.id);
    const changed = await store.applyRemote([v1]);
    const after = await store.getEvent(row.id);
    return { ok1, ok2, newer: v2.updated_at > v1.updated_at || v2.updated_at !== v1.updated_at, changed, caca: after.data.caca, same: after.updated_at === v2.updated_at };
  });
  assert.ok(r.ok1 && r.ok2, `envois confirmés : ${JSON.stringify(r)}`);
  assert.ok(r.newer, 'la 2e version a un autre updated_at');
  assert.equal(r.changed, 0, 'la ligne périmée est ignorée');
  assert.equal(r.caca, true, 'B garde la version la plus récente');
  assert.ok(r.same);
});

test('6. une modification locale pas encore envoyée n\'est ni écrasée ni perdue par un écho du serveur', async () => {
  // B (hors ligne) modifie sa couche ; pendant ce temps A la modifie sur le serveur. L'écho de A
  // est PLUS RÉCENT que la copie locale de B (qui garde l'ancien updated_at) : seule l'outbox protège.
  const { id } = await B.page.evaluate(async () => {
    const store = await import('./js/store.js');
    const sync = await import('./js/sync.js');
    const ctx = await store.metaGet('context');
    const babyId = ctx?.babies?.[0]?.id ?? ctx?.babyId
      ?? (await store.listEvents(ctx.householdId)).find((e) => e.baby_id)?.baby_id;
    const row = await sync.save({ type: 'couche', baby_id: babyId, started_at: new Date().toISOString(), data: { pipi: true, caca: false } });
    return { id: row.id };
  });
  await waitSettled(B.page, (events, id) => events.some((e) => e.id === id && !e._pending), id);

  await B.ctx.setOffline(true);
  await waitStatus(B.page, 'Hors ligne');
  await B.page.evaluate(async (id) => {
    const sync = await import('./js/sync.js');
    await sync.save({ id, data: { pipi: true, caca: true } });
  }, id);

  await restWrite(env.parent, 'PATCH', `events?id=eq.${id}`, { data: { pipi: true, caca: false, commentaire: 'modifié par A' } });
  const [echo] = await rest(env.parent, `events?select=*&id=eq.${id}`);

  const r = await B.page.evaluate(async ([echo]) => {
    const store = await import('./js/store.js');
    const before = await store.getEvent(echo.id);
    const changed = await store.applyRemote([echo]);
    const after = await store.getEvent(echo.id);
    const queued = (await store.outboxList()).find((e) => e.id === echo.id);
    return { echoNewer: echo.updated_at > before.updated_at, changed, caca: after.data.caca, pending: after._pending, queuedCaca: queued?.row?.data?.caca };
  }, [echo]);
  assert.ok(r.echoNewer, `l'écho est plus récent que la copie locale : ${JSON.stringify(r)}`);
  assert.equal(r.changed, 0, 'l\'écho est ignoré tant que la modification attend dans l\'outbox');
  assert.equal(r.caca, true, 'la copie locale garde la modification de B');
  assert.equal(r.pending, true);
  assert.equal(r.queuedCaca, true, 'la modification est toujours dans l\'outbox');

  await B.ctx.setOffline(false);
  await waitSettled(B.page, (events, id) => events.some((e) => e.id === id && !e._pending && e.data.caca === true), id);
  const [server] = await rest(env.parent, `events?select=data&id=eq.${id}`);
  assert.equal(server.data.caca, true, 'la modification de B est arrivée au serveur (dernière écriture gagne)');
  await waitSettled(A.page, (events, id) => events.some((e) => e.id === id && e.data.caca === true), id);
});

test('7. le serveur annule l\'écriture (500, « statement timeout ») : la saisie reste, même app rouverte, puis repart seule', async () => {
  // Réponse simulée, la même que celle vue le 30 déc. 2026 à 23:29 : rien n'est écrit sur le serveur.
  const bodies = [];
  let down = true;
  const handler = async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    bodies.push(route.request().postDataJSON());
    if (!down) return route.continue();
    return route.fulfill({
      status: 500, contentType: 'application/json',
      body: JSON.stringify({ code: '57014', details: null, hint: null, message: 'canceling statement due to statement timeout' }),
    });
  };
  await A.page.route('**/rest/v1/events*', handler);
  const onServer = (id) => rest(env.parent, `events?select=id,data&id=eq.${id}`);
  const refused = () => A.page.locator('[data-testid=notice]').count();
  try {
    const id = await recordPipi(A.page);
    await waitStatus(A.page, '1 en attente');
    const n = bodies.length;
    assert.ok(n >= 1, 'un premier envoi est parti');
    await until(() => bodies.length > n, 'nouvel essai, sans rien toucher');
    assert.equal((await localEvent(A.page, id)).data.pipi, true, 'toujours affichée ici');
    assert.deepEqual(await onServer(id), [], 'rien sur le serveur');
    assert.equal(await refused(), 0, 'pas de « Saisie non enregistrée »');

    // L'app est fermée puis rouverte pendant la panne : la saisie attend toujours.
    await A.page.reload();
    await waitStatus(A.page, '1 en attente');
    assert.equal((await localEvent(A.page, id)).data.pipi, true);

    down = false;
    await waitSettled(A.page, (events, i) => events.some((e) => e.id === i && !e._pending), id);
    await waitStatus(A.page, 'Synchronisé');
    assert.deepEqual(await onServer(id), [{ id, data: { pipi: true, caca: false } }], 'une seule ligne, intacte');
    assert.deepEqual([...new Set(bodies.map((b) => [b].flat()[0].id))], [id], 'toujours la même saisie');
    assert.equal(await refused(), 0);
    await waitLocal(B.page, id);
  } finally { await A.page.unroute('**/rest/v1/events*', handler); }
});
