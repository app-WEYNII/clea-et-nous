// Clea & Nous — « Sommeil en cours : elle est réveillée ? » après une saisie pendant un dodo.
// Oui (v39) : le dodo se termine à l'heure de la saisie, chez tous ; aucun « reveil » n'est créé.
// A : parent (iPhone 13) ; G : garde (Pixel 7). Foyer « TEST e2e » uniquement.
// Toast de 10 s ; sans réponse, la question passe dans le bloc du bas du téléphone qui a fait la saisie,
// jusqu'à une réponse ou la fin du sommeil. La grande carte du dodo (v40) ne change pas.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, waitStatus, waitSettled, waitRealtime, recordPipi, recordBiberon,
  checkLayout, checkNoWhite, DORT, TEST_HOUSEHOLD, TIMEOUT, SHOTS,
} from './helpers.mjs';

let env, A, G;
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
const awake = (page) => page.waitForSelector('[data-testid=sleep][data-state=eveillee]', { timeout: TIMEOUT });
/** Un nouveau dodo depuis A, reçu par G. */
async function dodo() {
  await A.page.click('[data-testid=action-dodo]');
  await A.page.waitForSelector(DORT);
  const id = await A.page.getAttribute(DORT, 'data-id');
  await G.page.waitForSelector(`${DORT}[data-id="${id}"]`, { timeout: TIMEOUT });
  await waitStatus(A.page, 'Synchronisé');
  return id;
}
/** Le dodo se termine à l'heure de la saisie, sur le serveur et sur les deux téléphones. */
async function endedAt(sleepId, entryId) {
  for (const x of [A, G]) await awake(x.page);
  const [entry] = await untilServer(`id=eq.${entryId}&select=started_at`, (r) => r.length === 1);
  const [s] = await untilServer(`id=eq.${sleepId}&select=ended_at`, (r) => r[0]?.ended_at);
  assert.equal(Date.parse(s.ended_at), Date.parse(entry.started_at), 'fin du dodo = heure de la saisie');
  assert.equal((await onServer('type=eq.reveil&deleted_at=is.null&select=id')).length, 0, 'aucun réveil créé');
}
const promptVisible = (page) => page.locator(`${PROMPT}:not([hidden])`).count();

let sleepId;

test('couche pendant le dodo : « Oui, réveillée » le termine à l\'heure de la couche, chez tous', async () => {
  sleepId = await dodo();
  const coucheId = await recordPipi(A.page);
  await A.page.waitForSelector(ASK);
  assert.match(await A.page.textContent(ASK), /Sommeil en cours : elle est réveillée \?/);
  assert.equal(await A.page.textContent('[data-testid=toast-wake-yes]'), 'Oui, réveillée');
  await checkLayout(A.page, 'toast réveillée ? (iPhone 13, jour)');
  await A.page.screenshot({ path: `${SHOTS}iphone-13-jour-toast-reveillee.png`, animations: 'disabled' });
  assert.equal(await G.page.locator(ASK).count(), 0, 'la question ne se pose que sur le téléphone de la saisie');

  await A.page.click('[data-testid=toast-wake-yes]');
  await A.page.waitForFunction(() => / réveillée à \d{1,2}:\d{2}/.test(document.querySelector('[data-testid=toast-text]')?.textContent || ''));
  await endedAt(sleepId, coucheId);

  // « Annuler » dans ce toast : elle dort toujours, la couche reste.
  await A.page.click('[data-testid=toast-undo]');
  for (const x of [A, G]) await x.page.waitForSelector(`${DORT}[data-id="${sleepId}"]`, { timeout: TIMEOUT });
  await waitStatus(A.page, 'Synchronisé');
  assert.equal((await onServer(`id=eq.${coucheId}&select=deleted_at`))[0].deleted_at, null);
});

test('« Non, elle dort » : le dodo continue, plus de question', async () => {
  await recordPipi(A.page);
  await A.page.waitForSelector(ASK);
  await A.page.click('[data-testid=toast-wake-no]');
  assert.equal(await A.page.locator(ASK).count(), 0);
  await waitStatus(A.page, 'Synchronisé');
  assert.equal((await onServer(`id=eq.${sleepId}&select=ended_at`))[0].ended_at, null);
  assert.equal(await A.page.locator(`${DORT}[data-id="${sleepId}"]`).count(), 1);
  assert.equal(await promptVisible(A.page), 0);
});

test('sans réponse : la question reste dans le bloc du bas de CE téléphone ; « Oui » termine le dodo', async () => {
  const coucheId = await recordPipi(A.page);
  await A.page.waitForSelector(ASK);
  // Le toast se ferme seul au bout de 10 s : la question passe dans le bloc du bas.
  await A.page.waitForSelector('[data-testid=toast]', { state: 'detached', timeout: 15_000 });
  await A.page.waitForSelector(`${PROMPT}:not([hidden])`);
  assert.match(await A.page.textContent(PROMPT), /Elle est réveillée \?saisie à \d{1,2}:\d{2}/);
  assert.equal(await A.page.locator(`[data-testid=dock] ${PROMPT}`).count(), 1, 'dans le bloc du bas, au-dessus de la barre');
  assert.equal(await A.page.isVisible(`${DORT}[data-id="${sleepId}"]`), true, 'la grande carte reste');
  assert.equal(await promptVisible(G.page), 0, 'invisible sur les autres téléphones');
  await checkLayout(A.page, 'bloc du bas avec question (iPhone 13, jour)');
  await A.page.screenshot({ path: `${SHOTS}iphone-13-jour-bandeau-question.png`, animations: 'disabled' });

  // Toujours là après un rechargement (mémorisée sur l'appareil).
  await A.page.reload();
  await A.page.waitForSelector(`${PROMPT}:not([hidden])`, { timeout: TIMEOUT });

  await A.page.click('[data-testid=sleep-prompt-yes]');
  await A.page.waitForSelector(DORT, { state: 'detached', timeout: TIMEOUT });
  await endedAt(sleepId, coucheId);
});

test('éveillée : aucune question, même avec un réveil resté ouvert de la v38', async () => {
  await recordPipi(A.page);
  await A.page.waitForTimeout(400);
  assert.equal(await A.page.locator(ASK).count(), 0);

  // Un téléphone resté en v38 : sommeil en cours, réveil ouvert. Elle est éveillée.
  const [{ baby_id: baby }] = await onServer(`id=eq.${sleepId}&select=baby_id`);
  const old = crypto.randomUUID();
  const w = crypto.randomUUID();
  const row = (id, type, min, data) => restWrite(env.parent, 'POST', 'events', {
    id, household_id: TEST_HOUSEHOLD, baby_id: baby, type, started_at: new Date(Date.now() - min * 60_000).toISOString(), ended_at: null, data,
  });
  await row(old, 'sommeil', 30, { kind: 'sieste', kind_manuel: false });
  await row(w, 'reveil', 10, { cible: old });
  await waitSettled(A.page, (events, id) => events.some((e) => e.id === id), w);
  await recordPipi(A.page);
  await A.page.waitForTimeout(400);
  assert.equal(await A.page.locator(ASK).count(), 0);
  await waitStatus(A.page, 'Synchronisé');
  await cleanTestHousehold(env.parent, env.garde);
  for (const x of [A, G]) await waitSettled(x.page, (events) => events.every((e) => e.deleted_at));
});

test('garde : biberon pendant le dodo du parent → « Oui, réveillée » le termine', async () => {
  sleepId = await dodo();
  await G.page.evaluate(() => localStorage.setItem('clea-et-nous-theme', 'nuit'));
  await G.page.reload();
  await G.page.waitForSelector(DORT, { timeout: TIMEOUT });
  const biberonId = await recordBiberon(G.page, 60);
  await G.page.waitForSelector(ASK);
  await checkNoWhite(G.page, 'toast réveillée ? (Pixel 7, nuit)');
  await checkLayout(G.page, 'toast réveillée ? (Pixel 7, nuit)');
  await G.page.screenshot({ path: `${SHOTS}pixel-7-nuit-toast-reveillee.png`, animations: 'disabled' });
  await G.page.click('[data-testid=toast-wake-yes]');
  await endedAt(sleepId, biberonId);
  await waitStatus(G.page, 'Synchronisé');
  assert.equal(await G.page.locator('[data-testid=notice][data-tone=error]').count(), 0);
});

test('garde : biberon sans réponse, puis « Non » dans le bloc du bas : elle dort toujours, plus de question', async () => {
  sleepId = await dodo();
  await recordBiberon(G.page, 60);
  await G.page.waitForSelector('[data-testid=toast]', { state: 'detached', timeout: 15_000 });
  await G.page.waitForSelector(PROMPT);
  assert.equal(await promptVisible(A.page), 0, 'pas chez le parent');
  await G.page.click('[data-testid=sleep-prompt-no]');
  await G.page.waitForSelector(PROMPT, { state: 'detached', timeout: TIMEOUT });
  await waitStatus(G.page, 'Synchronisé');
  assert.equal((await onServer(`id=eq.${sleepId}&select=ended_at`))[0].ended_at, null);
  for (const x of [A, G]) assert.equal(await x.page.locator(`${DORT}[data-id="${sleepId}"]`).count(), 1);
  await A.page.click('[data-testid=action-dodo]');
  for (const x of [A, G]) await awake(x.page);
  await waitStatus(A.page, 'Synchronisé');
});

test('question en attente : disparaît à la fin du sommeil ; annuler la saisie l\'efface aussi', async () => {
  sleepId = await dodo();
  // Annuler la saisie depuis son toast : plus de question.
  await recordPipi(A.page);
  await A.page.waitForSelector(ASK);
  await A.page.click('[data-testid=toast-undo]');
  await A.page.waitForSelector('[data-testid=toast]', { state: 'detached', timeout: 15_000 });
  assert.equal(await promptVisible(A.page), 0);

  // Sans réponse puis fin du sommeil : la question s'en va avec la grande carte.
  await recordPipi(A.page);
  await A.page.waitForSelector('[data-testid=toast]', { state: 'detached', timeout: 15_000 });
  await A.page.waitForSelector(`${PROMPT}:not([hidden])`);
  await G.page.click('[data-testid=action-dodo]'); // « Réveillée » : la garde termine le dodo
  await A.page.waitForSelector(DORT, { state: 'detached', timeout: TIMEOUT });
  assert.equal(await A.page.evaluate(() => localStorage.getItem('clea-et-nous-wake-prompt')), null);
  await G.page.evaluate(() => localStorage.removeItem('clea-et-nous-theme'));
});
