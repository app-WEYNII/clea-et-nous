// Clea & Nous — « Sommeil en cours : elle est réveillée ? » après une saisie pendant un sommeil.
// A : parent (iPhone 13) ; G : garde (Pixel 7). Foyer « TEST e2e » uniquement.
// Toast de 10 s ; sans réponse, la question prend la place de la ligne de sommeil sur le téléphone
// qui a fait la saisie, jusqu'à une réponse ou la fin du sommeil.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup, openApp, cleanTestHousehold, rest, devices, waitStatus, waitRealtime, recordPipi, recordBiberon,
  checkLayout, checkNoWhite, TEST_HOUSEHOLD, TIMEOUT, SHOTS,
} from './helpers.mjs';

let env, A, G;
const BANNER = '[data-testid=sleep-banner]';
const ASK = '[data-testid=toast-wake]';
const PROMPT = '[data-testid=sleep-prompt]';

before(async () => {
  env = await setup();
  await cleanTestHousehold(env.parent, env.garde);
  A = await openApp(env, env.parent, 'A', { device: devices['iPhone 13'] });
  G = await openApp(env, env.garde, 'G', { device: devices['Pixel 7'] });
  for (const x of [A, G]) await waitRealtime(x.page);
});

after(async () => {
  if (env?.parent) await cleanTestHousehold(env.parent, env.garde).catch(() => {});
  await env?.browser?.close();
  await env?.server?.close();
});

const onServer = (q) => rest(env.parent, `events?household_id=eq.${TEST_HOUSEHOLD}&${q}`);
async function untilServer(q, ok) {
  const deadline = Date.now() + TIMEOUT;
  let rows;
  while (Date.now() < deadline) {
    rows = await onServer(q);
    if (ok(rows)) return rows;
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.fail(`état serveur inattendu pour ${q} : ${JSON.stringify(rows)}`);
}
const bannerState = (page) => page.getAttribute(BANNER, 'data-state');
const waitBannerState = (page, state) => page.waitForSelector(`${BANNER}[data-state="${state}"]`, { timeout: TIMEOUT });
const promptVisible = (page) => page.locator(`${PROMPT}:not([hidden])`).count();
const openWakings = (sleepId) => onServer(`type=eq.reveil&data->>cible=eq.${sleepId}&ended_at=is.null&deleted_at=is.null&select=id,started_at,created_by`);

let sleepId;

test('couche pendant le sommeil : « Noter un réveil » ouvre un réveil à l\'heure de la couche, chez tous', async () => {
  await A.page.click('[data-testid=action-dodo]');
  await A.page.waitForSelector(BANNER);
  sleepId = await A.page.getAttribute(BANNER, 'data-id');
  await G.page.waitForSelector(`${BANNER}[data-id="${sleepId}"]`, { timeout: TIMEOUT });
  await waitStatus(A.page, 'Synchronisé');

  const coucheId = await recordPipi(A.page);
  await A.page.waitForSelector(ASK);
  assert.match(await A.page.textContent(ASK), /Sommeil en cours : elle est réveillée \?/);
  await checkLayout(A.page, 'toast réveillée ? (iPhone 13, jour)');
  await A.page.screenshot({ path: `${SHOTS}iphone-13-jour-toast-reveillee.png`, animations: 'disabled' });
  assert.equal(await G.page.locator(ASK).count(), 0, 'la question ne se pose que sur le téléphone de la saisie');

  await A.page.click('[data-testid=toast-wake-yes]');
  await A.page.waitForFunction(() => /Réveil noté à \d{1,2}:\d{2}/.test(document.querySelector('[data-testid=toast-text]')?.textContent || ''));
  await waitBannerState(A.page, 'reveillee');
  await waitBannerState(G.page, 'reveillee');
  const [couche] = await untilServer(`id=eq.${coucheId}&select=started_at`, (r) => r.length === 1);
  const [w] = await untilServer('type=eq.reveil&deleted_at=is.null&ended_at=is.null&select=started_at', (r) => r.length === 1);
  assert.equal(Date.parse(w.started_at), Date.parse(couche.started_at), 'le réveil commence à l\'heure de la couche');

  // Rendormie : le sommeil continue.
  await A.page.click('[data-testid=sleep-waking]');
  await waitBannerState(A.page, 'dort');
  await waitStatus(A.page, 'Synchronisé');
});

test('« Non, elle dort » : rien n\'est noté, ni question dans le bandeau', async () => {
  await recordPipi(A.page);
  await A.page.waitForSelector(ASK);
  await A.page.click('[data-testid=toast-wake-no]');
  assert.equal(await A.page.locator(ASK).count(), 0);
  await waitStatus(A.page, 'Synchronisé');
  assert.equal((await openWakings(sleepId)).length, 0);
  assert.equal(await bannerState(A.page), 'dort');
  assert.equal(await promptVisible(A.page), 0);
});

test('sans réponse : la question reste dans le bandeau de CE téléphone ; « Oui » note le réveil', async () => {
  const coucheId = await recordPipi(A.page);
  await A.page.waitForSelector(ASK);
  // Le toast se ferme seul au bout de 10 s : la question passe dans le bandeau.
  await A.page.waitForSelector('[data-testid=toast]', { state: 'detached', timeout: 15_000 });
  await A.page.waitForSelector(`${PROMPT}:not([hidden])`);
  assert.match(await A.page.textContent(PROMPT), /Elle est réveillée \?saisie à \d{1,2}:\d{2}/);
  assert.equal(await A.page.isVisible('[data-testid=sleep-waking]'), false, 'à la place de la ligne, pas en plus');
  assert.equal(await promptVisible(G.page), 0, 'invisible sur les autres téléphones');
  await checkLayout(A.page, 'bandeau avec question (iPhone 13, jour)');
  await A.page.screenshot({ path: `${SHOTS}iphone-13-jour-bandeau-question.png`, animations: 'disabled' });

  // Toujours là après un rechargement (mémorisée sur l'appareil).
  await A.page.reload();
  await A.page.waitForSelector(`${PROMPT}:not([hidden])`, { timeout: TIMEOUT });

  await A.page.click('[data-testid=sleep-prompt-yes]');
  await waitBannerState(A.page, 'reveillee');
  await A.page.waitForSelector(`${PROMPT}[hidden]`, { state: 'attached' });
  assert.equal((await A.page.textContent('[data-testid=sleep-waking]')).trim(), 'Rendormie');
  assert.equal(await A.page.isVisible('[data-testid=sleep-waking]'), true, 'la ligne est revenue');
  const [couche] = await untilServer(`id=eq.${coucheId}&select=started_at`, (r) => r.length === 1);
  const [w] = await untilServer(`type=eq.reveil&data->>cible=eq.${sleepId}&ended_at=is.null&deleted_at=is.null&select=started_at`, (r) => r.length === 1);
  assert.equal(Date.parse(w.started_at), Date.parse(couche.started_at));
});

test('réveil déjà ouvert : aucune question', async () => {
  assert.equal(await bannerState(A.page), 'reveillee');
  await recordPipi(A.page);
  await A.page.waitForTimeout(400);
  assert.equal(await A.page.locator(ASK).count(), 0);
  await A.page.click('[data-testid=sleep-waking]'); // Rendormie
  await waitBannerState(A.page, 'dort');
  await waitBannerState(G.page, 'dort');
  await waitStatus(A.page, 'Synchronisé');
});

test('garde : biberon pendant le sommeil du parent → « Noter un réveil » (droits du bloc 0)', async () => {
  await G.page.evaluate(() => localStorage.setItem('clea-et-nous-theme', 'nuit'));
  await G.page.reload();
  await G.page.waitForSelector(`${BANNER}[data-state="dort"]`, { timeout: TIMEOUT });
  await recordBiberon(G.page, 60);
  await G.page.waitForSelector(ASK);
  await checkNoWhite(G.page, 'toast réveillée ? (Pixel 7, nuit)');
  await checkLayout(G.page, 'toast réveillée ? (Pixel 7, nuit)');
  await G.page.screenshot({ path: `${SHOTS}pixel-7-nuit-toast-reveillee.png`, animations: 'disabled' });
  await G.page.click('[data-testid=toast-wake-yes]');
  await waitBannerState(G.page, 'reveillee');
  await waitBannerState(A.page, 'reveillee');
  const [w] = await untilServer(`type=eq.reveil&data->>cible=eq.${sleepId}&ended_at=is.null&deleted_at=is.null&select=created_by`, (r) => r.length === 1);
  assert.equal(w.created_by, env.garde.user.id);
  await G.page.click('[data-testid=sleep-waking]'); // Rendormie
  await waitBannerState(G.page, 'dort');
  await waitStatus(G.page, 'Synchronisé');
});

test('question en attente : disparaît à la fin du sommeil ; annuler la saisie l\'efface aussi', async () => {
  await waitBannerState(A.page, 'dort');
  // Annuler la saisie depuis son toast : plus de question.
  await recordPipi(A.page);
  await A.page.waitForSelector(ASK);
  await A.page.click('[data-testid=toast-undo]');
  await A.page.waitForSelector('[data-testid=toast]', { state: 'detached', timeout: 15_000 });
  assert.equal(await promptVisible(A.page), 0);

  // Sans réponse puis fin du sommeil : la question s'en va avec le bandeau.
  await recordPipi(A.page);
  await A.page.waitForSelector('[data-testid=toast]', { state: 'detached', timeout: 15_000 });
  await A.page.waitForSelector(`${PROMPT}:not([hidden])`);
  await G.page.click('[data-testid=action-dodo]'); // « Fin dodo » : la garde termine le sommeil
  await A.page.waitForSelector(BANNER, { state: 'detached', timeout: TIMEOUT });
  assert.equal(await A.page.evaluate(() => localStorage.getItem('clea-et-nous-wake-prompt')), null);
  await G.page.evaluate(() => localStorage.removeItem('clea-et-nous-theme'));
});
