// Clea & Nous — tests de bout en bout de la synchronisation (phase 2).
// Deux contextes navigateur connectés au foyer de TEST « TEST e2e » :
//   A = compte parent de test, B = compte garde de test.
// Lancement : npm run e2e   (nécessite .env.test, voir supabase/test_fixture.sql)
//
// Sécurité : les comptes de test ne sont membres QUE du foyer de test (vérifié
// avant toute écriture) ; la RLS leur interdit d'écrire ailleurs.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright';
import { loadEnv } from './env.mjs';
import { passwordSession, rest } from './session.mjs';
import { startServer } from './server.mjs';
import { AUTH_STORAGE_KEY, SUPABASE_URL, SUPABASE_KEY } from '../../config.js';

const TEST_HOUSEHOLD = 'e2e00000-0000-4000-8000-000000000001';
const TIMEOUT = 15_000;
const SHOTS = fileURLToPath(new URL('../../test-results/', import.meta.url));

let server, browser, sessA, sessB, A, B;
const created = {};

// ---------- utilitaires ----------

const sel = (id) => `[data-testid=event][data-id="${id}"]`;
const statusText = (page) => page.textContent('#sync-status');

function waitStatus(page, text) {
  return page.waitForFunction(
    (t) => document.getElementById('sync-status').textContent.includes(t),
    text, { timeout: TIMEOUT });
}

function waitRealtime(page) {
  return page.waitForSelector('#sync-status[data-realtime="on"]', { timeout: TIMEOUT });
}

/** Clique sur « Créer un event de test » et renvoie l'id créé. */
async function createEvent(page) {
  const prev = await page.evaluate(() => document.getElementById('app').dataset.lastCreated || '');
  await page.click('[data-testid=create]');
  await page.waitForFunction(
    (p) => { const v = document.getElementById('app').dataset.lastCreated; return v && v !== p; },
    prev, { timeout: TIMEOUT });
  return page.evaluate(() => document.getElementById('app').dataset.lastCreated);
}

/** Suppression douce, côté serveur, de tous les events encore actifs du foyer de test. */
async function cleanTestHousehold() {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/events?household_id=eq.${TEST_HOUSEHOLD}&deleted_at=is.null`, {
      method: 'PATCH',
      headers: {
        apikey: SUPABASE_KEY, Authorization: `Bearer ${sessA.access_token}`,
        'Content-Type': 'application/json', Prefer: 'return=minimal',
      },
      body: JSON.stringify({ deleted_at: new Date().toISOString() }),
    });
  assert.ok(res.ok, `nettoyage du foyer de test : ${res.status}`);
}

/** Ouvre l'app dans un nouveau contexte, avec la session du compte de test injectée. */
async function openApp(session, label) {
  const ctx = await browser.newContext({
    serviceWorkers: 'block',     // le SW (vérifié en phase 0) gênerait l'interception réseau
    locale: 'fr-FR',
    timezoneId: 'Europe/Paris',
  });
  await ctx.addInitScript(([key, value]) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, value);
  }, [AUTH_STORAGE_KEY, JSON.stringify(session)]);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.error(`[${label}] pageerror`, e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.error(`[${label}] console`, m.text()); });
  await page.goto(server.url);
  await page.waitForSelector('[data-testid=debug]', { timeout: TIMEOUT });
  // Garde-fou : l'app doit être sur le foyer de test.
  const who = await page.textContent('[data-testid=whoami]');
  assert.match(who, /« TEST e2e »/, `${label} n'est pas sur le foyer de test : ${who}`);
  await waitStatus(page, 'Synchronisé');
  // Repère : disparaît si la page est rechargée.
  await page.evaluate(() => { window.__sansRechargement = true; });
  return { ctx, page };
}

const notReloaded = (page) => page.evaluate(() => window.__sansRechargement === true);

// ---------- préparation ----------

before(async () => {
  const env = loadEnv();
  sessA = await passwordSession(env.E2E_PARENT_EMAIL, env.E2E_PASSWORD);
  sessB = await passwordSession(env.E2E_GARDE_EMAIL, env.E2E_PASSWORD);

  // Garde-fou : chaque compte de test n'appartient qu'au foyer de test.
  for (const [s, role] of [[sessA, 'parent'], [sessB, 'garde']]) {
    const mine = await rest(s, `household_members?select=household_id,role&user_id=eq.${s.user.id}`);
    assert.deepEqual(mine, [{ household_id: TEST_HOUSEHOLD, role }],
      `le compte ${s.user.email} doit appartenir uniquement au foyer de test`);
  }

  await cleanTestHousehold();
  server = await startServer();
  browser = await chromium.launch();
  A = await openApp(sessA, 'A');
  B = await openApp(sessB, 'B');
});

after(async () => {
  if (sessA) await cleanTestHousehold().catch(() => {});
  await browser?.close();
  await server?.close();
});

// ---------- scénarios ----------

test('1. un event créé dans A apparaît dans B sans recharger (Realtime)', async () => {
  await waitRealtime(B.page);
  const id = await createEvent(A.page);
  created.first = id;

  await waitStatus(A.page, 'Synchronisé');
  await B.page.waitForSelector(sel(id), { timeout: TIMEOUT });

  const line = await B.page.textContent(sel(id));
  assert.match(line, /par Parent test/, 'B affiche l\'auteur de la saisie');
  assert.ok(await notReloaded(B.page), 'B n\'a pas été rechargé');
});

test('2. A hors ligne crée 3 events → « 3 en attente » → retour en ligne → ils arrivent dans B', async () => {
  await A.ctx.setOffline(true);
  await waitStatus(A.page, 'Hors ligne');

  const ids = [];
  for (let i = 0; i < 3; i++) ids.push(await createEvent(A.page));
  created.offline = ids;

  await waitStatus(A.page, '3 en attente');
  console.log(`   statut A hors ligne : « ${await statusText(A.page)} »`);

  // Rien n'est parti : ni chez B, ni sur le serveur.
  await B.page.waitForTimeout(1500);
  for (const id of ids) assert.equal(await B.page.locator(sel(id)).count(), 0, 'B ne doit pas encore les voir');
  const onServer = await rest(sessA, `events?select=id&id=in.(${ids.join(',')})`);
  assert.equal(onServer.length, 0, 'le serveur ne doit pas encore les avoir');

  await A.ctx.setOffline(false);
  await waitStatus(A.page, 'Synchronisé');
  for (const id of ids) await B.page.waitForSelector(sel(id), { timeout: TIMEOUT });
  assert.ok(await notReloaded(B.page));
});

test('3. rejouer un envoi (réponse perdue) ne crée aucun doublon', async () => {
  let posts = 0;
  let firstStatus = null;
  const handler = async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    posts++;
    if (posts === 1) {
      // Le serveur reçoit et enregistre l'upsert… mais la réponse n'arrive jamais à l'app.
      const resp = await route.fetch();
      firstStatus = resp.status();
      return route.abort('failed');
    }
    return route.continue();
  };
  await A.page.route('**/rest/v1/events*', handler);

  const id = await createEvent(A.page);
  await waitStatus(A.page, 'Synchronisé'); // nouvel essai automatique
  await A.page.unroute('**/rest/v1/events*', handler);

  assert.equal(firstStatus, 201, 'le 1er envoi a bien été enregistré par le serveur');
  assert.ok(posts >= 2, `l'app a renvoyé l'event (${posts} envois)`);

  const rows = await rest(sessA, `events?select=id&id=eq.${id}`);
  assert.equal(rows.length, 1, 'une seule ligne côté serveur');
  await B.page.waitForSelector(sel(id), { timeout: TIMEOUT });
  assert.equal(await A.page.locator(sel(id)).count(), 1, 'une seule ligne dans A');
  assert.equal(await B.page.locator(sel(id)).count(), 1, 'une seule ligne dans B');

  // Vue d'ensemble : A, B et le serveur ont exactement les mêmes events actifs.
  const server = await rest(sessA, `events?select=id&household_id=eq.${TEST_HOUSEHOLD}&deleted_at=is.null`);
  const idsA = await A.page.$$eval('[data-testid=event]', (els) => els.map((e) => e.dataset.id).sort());
  const idsB = await B.page.$$eval('[data-testid=event]', (els) => els.map((e) => e.dataset.id).sort());
  const idsS = server.map((r) => r.id).sort();
  assert.deepEqual(idsA, idsS, 'A = serveur');
  assert.deepEqual(idsB, idsS, 'B = serveur');
  console.log(`   ${posts} envois pour 1 event ; A, B et le serveur ont ${idsS.length} events identiques`);
});

test('4. une suppression douce dans A disparaît dans B', async () => {
  const id = created.first;
  await B.page.waitForSelector(sel(id), { timeout: TIMEOUT });
  await A.page.click(`${sel(id)} [data-testid=delete]`);

  await A.page.waitForSelector(sel(id), { state: 'detached', timeout: TIMEOUT });
  await B.page.waitForSelector(sel(id), { state: 'detached', timeout: TIMEOUT });
  await waitStatus(A.page, 'Synchronisé');

  const [row] = await rest(sessA, `events?select=id,deleted_at&id=eq.${id}`);
  assert.ok(row, 'la ligne existe toujours côté serveur (aucun DELETE)');
  assert.ok(row.deleted_at, 'deleted_at est renseigné');
  assert.ok(await notReloaded(B.page));
});

test('5. rendu iPhone 13 et Pixel 7 (connexion + debug)', async () => {
  mkdirSync(SHOTS, { recursive: true });
  for (const name of ['iPhone 13', 'Pixel 7']) {
    const { defaultBrowserType, ...device } = devices[name];
    const file = name.replace(/\s/g, '-').toLowerCase();

    // Écran de connexion (aucune session)
    const ctxLogin = await browser.newContext({ ...device, serviceWorkers: 'block', locale: 'fr-FR' });
    const pLogin = await ctxLogin.newPage();
    await pLogin.goto(server.url);
    await pLogin.waitForSelector('[data-testid=login]', { timeout: TIMEOUT });
    await pLogin.screenshot({ path: SHOTS + `${file}-connexion.png` });
    await checkLayout(pLogin, name);
    await ctxLogin.close();

    // Page de debug (session de test)
    const ctx = await browser.newContext({ ...device, serviceWorkers: 'block', locale: 'fr-FR', timezoneId: 'Europe/Paris' });
    await ctx.addInitScript(([k, v]) => { if (!localStorage.getItem(k)) localStorage.setItem(k, v); },
      [AUTH_STORAGE_KEY, JSON.stringify(sessB)]);
    const p = await ctx.newPage();
    await p.goto(server.url);
    await p.waitForSelector('[data-testid=debug]', { timeout: TIMEOUT });
    await waitStatus(p, 'Synchronisé');
    await p.screenshot({ path: SHOTS + `${file}-debug.png` });
    await checkLayout(p, name);
    await ctx.close();
  }
});

test('6. envoi du code : erreur serveur ≠ coupure réseau', async () => {
  // Aucune requête n'atteint Supabase Auth : elles sont toutes interceptées ici.
  const ctx = await browser.newContext({ ...devices['Pixel 7'], serviceWorkers: 'block', locale: 'fr-FR' });
  const page = await ctx.newPage();
  let mode = 'server';
  await page.route('**/auth/v1/otp*', (route) => (mode === 'server'
    // Réponse réelle de GoTrue quand le SMTP échoue
    ? route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ code: 500, error_code: 'unexpected_failure', msg: 'Error sending magic link email' }),
    })
    : route.abort('internetdisconnected')));

  await page.goto(server.url);
  await page.waitForSelector('[data-testid=login]', { timeout: TIMEOUT });
  await page.fill('#login-email', 'quelquun@clea-test.invalid');

  // a) Erreur 500 du serveur
  await page.click('button[type=submit]');
  await page.waitForSelector('[data-testid=login-error-message]', { timeout: TIMEOUT });
  assert.equal(await page.textContent('[data-testid=login-error-message]'),
    "L'envoi du code a échoué, réessaie dans un instant.");
  assert.equal(await page.textContent('[data-testid=login-error-detail]'),
    'HTTP 500 · Error sending magic link email');
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: SHOTS + 'pixel-7-erreur-serveur.png' });

  // b) Vraie coupure réseau
  mode = 'network';
  await page.click('button[type=submit]');
  await page.waitForFunction(() => document.querySelector('[data-testid=login-error-message]')
    ?.textContent.startsWith('Pas de connexion'), null, { timeout: TIMEOUT });
  assert.equal(await page.locator('[data-testid=login-error-detail]').count(), 0,
    'pas de détail technique pour une coupure réseau');

  await ctx.close();
});

/** Pas de défilement horizontal, boutons d'au moins 56 px. */
async function checkLayout(page, name) {
  const r = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    petits: [...document.querySelectorAll('button')]
      .filter((b) => b.offsetParent)
      .map((b) => [b.textContent, b.getBoundingClientRect().height])
      .filter(([, hgt]) => hgt < 56),
  }));
  assert.ok(r.overflow <= 0, `${name} : défilement horizontal de ${r.overflow} px`);
  assert.deepEqual(r.petits, [], `${name} : boutons de moins de 56 px`);
}
