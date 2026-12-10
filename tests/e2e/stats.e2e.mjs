// Clea & Nous — statistiques (7 jours) : pages de détail ouvertes depuis les cartes de
// l'accueil, onglet Stats avec « Qui a fait quoi », jour et nuit.
// Foyer « TEST e2e » uniquement ; données semées par l'API puis retirées.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, checkLayout, checkNoWhite,
  TEST_HOUSEHOLD, TIMEOUT, SHOTS,
} from './helpers.mjs';

let env;
let P;
let babyId;
const MIN = 60_000;
const HOUR = 60 * MIN;
const iso = (ms) => new Date(ms).toISOString();

before(async () => {
  env = await setup();
  await cleanTestHousehold(env.parent);
  [{ id: babyId }] = await rest(env.parent, `babies?select=id&household_id=eq.${TEST_HOUSEHOLD}`);

  const now = Date.now();
  const ev = (session, type, start, end, data) => restWrite(session, 'POST', 'events', {
    id: crypto.randomUUID(), household_id: TEST_HOUSEHOLD, baby_id: babyId, type,
    started_at: iso(start), ended_at: end == null ? null : iso(end), data,
  });
  const tetee = (start, g, d) => ev(env.parent, 'tetee', start, start + (g + d) * MIN, { segments: [
    { sein: 'G', start: iso(start), end: iso(start + g * MIN) },
    { sein: 'D', start: iso(start + g * MIN), end: iso(start + (g + d) * MIN) },
  ] });
  // Parent : 2 couches, 2 tétées (gauche 16 min, droit 14 min), 1 sieste.
  await ev(env.parent, 'couche', now - 30 * HOUR, null, { pipi: true, caca: true });
  await ev(env.parent, 'couche', now - 1 * HOUR, null, { pipi: true, caca: false });
  await tetee(now - 31 * HOUR, 10, 5);
  await tetee(now - 3 * HOUR, 6, 9);
  await ev(env.parent, 'sommeil', now - 28 * HOUR, now - 26.5 * HOUR, { kind: 'sieste', kind_manuel: false });
  // Garde : 1 biberon, 1 couche.
  await ev(env.garde, 'biberon', now - 2 * HOUR, null, { ml: 90, lait: 'infantile' });
  await ev(env.garde, 'couche', now - 30 * MIN, null, { pipi: false, caca: true });

  P = await openApp(env, env.parent, 'P', { device: devices['iPhone 13'] });
});

after(async () => {
  if (env?.parent) await cleanTestHousehold(env.parent).catch(() => {});
  await env?.browser?.close();
  await env?.server?.close();
});

const text = (page, sel) => page.textContent(sel).then((t) => t.replace(/\s+/g, ' ').trim());
const back = async (page) => {
  await page.click('[data-testid=screen-back]');
  await page.waitForSelector('.screen', { state: 'detached' });
};

test('carte Repas → détail : repas par jour, gauche / droite, biberon, mention', async () => {
  await P.page.click('[data-testid=hero]');
  await P.page.waitForSelector('[data-testid=screen-stats-repas] [data-testid=chart-repas] svg', { timeout: TIMEOUT });
  assert.equal(await P.page.textContent('.screen-title'), 'Repas');
  assert.match(await text(P.page, '[data-testid=chart-seins]'), /Gauche 53 %.*Droit 47 %/);
  assert.match(await text(P.page, '[data-testid=stat-tetee]'), /tétées/);
  await P.page.waitForSelector('[data-testid=chart-ml]');
  assert.equal(await P.page.locator('[data-testid=chart-repas] .chart-col').count(), 7);

  // Valeur au tap : aujourd'hui par défaut, puis le jour touché.
  assert.match(await text(P.page, '[data-testid=chart-repas-valeur]'), /^Aujourd'hui · \d+ repas/i);
  await P.page.click('[data-testid=chart-repas] .chart-col[data-i="0"] .chart-hit');
  assert.doesNotMatch(await text(P.page, '[data-testid=chart-repas-valeur]'), /aujourd'hui/i);
  assert.equal(await P.page.locator('[data-testid=chart-repas] table.sr-only tr').count(), 8, 'tableau équivalent');

  assert.match(await P.page.textContent('[data-testid=disclaimer]'), /Indicateurs informatifs/);
  await P.page.screenshot({ path: `${SHOTS}iphone-13-jour-stats-repas.png`, animations: 'disabled' });
  await checkLayout(P.page, 'stats repas');
  await back(P.page);
});

test('cartes Sommeil et Couche → détail', async () => {
  await P.page.click('[data-testid=sleep]');
  await P.page.waitForSelector('[data-testid=screen-stats-sommeil] [data-testid=chart-sommeil] svg', { timeout: TIMEOUT });
  assert.match(await text(P.page, '[data-testid=chart-sommeil] .chart-legend'), /Nuit.*Siestes/);
  assert.match(await text(P.page, '[data-testid=stat-plus-longue]'), /1 h 30/);
  assert.equal(await text(P.page, '[data-testid=stat-siestes] .stat-value'), '1');
  await P.page.waitForSelector('[data-testid=chart-reveils]');
  assert.match(await P.page.textContent('[data-testid=disclaimer]'), /Indicateurs informatifs/);
  await checkLayout(P.page, 'stats sommeil');
  await back(P.page);

  await P.page.click('[data-testid=last-couche]');
  await P.page.waitForSelector('[data-testid=screen-stats-couches] [data-testid=chart-couches] svg', { timeout: TIMEOUT });
  assert.match(await text(P.page, '[data-testid=chart-couches] .chart-legend'), /Pipis.*Cacas/);
  assert.match(await P.page.textContent('[data-testid=disclaimer]'), /Indicateurs informatifs/);
  await checkLayout(P.page, 'stats couches');
  await back(P.page);
});

test('onglet Stats : la semaine et « Qui a fait quoi »', async () => {
  await P.page.click('[data-testid=open-stats]');
  await P.page.waitForSelector('[data-testid=screen-stats] [data-testid=qui]', { timeout: TIMEOUT });
  const rows = await P.page.$$eval('[data-testid=qui-ligne]', (trs) => trs.map((tr) =>
    [...tr.children].map((c) => c.textContent.trim())));
  assert.deepEqual(rows, [['Parent test', '2', '0', '1'], ['Garde test', '1', '1', '0']]);
  assert.match(await P.page.textContent('[data-testid=disclaimer]'), /Indicateurs informatifs/);
  await P.page.screenshot({ path: `${SHOTS}iphone-13-jour-stats.png`, animations: 'disabled' });
  await checkLayout(P.page, 'stats');

  // Une tuile ouvre le détail correspondant
  await P.page.click('[data-testid=week-couches]');
  await P.page.waitForSelector('[data-testid=screen-stats-couches]');
  await back(P.page);
});

test('garde : accès aux stats ; mode nuit sans blanc (Pixel 7)', async () => {
  const G = await openApp(env, env.garde, 'G', { device: devices['Pixel 7'], theme: 'nuit' });
  await G.page.click('[data-testid=open-stats]');
  await G.page.waitForSelector('[data-testid=screen-stats] [data-testid=qui-ligne]', { timeout: TIMEOUT });
  await checkNoWhite(G.page, 'stats nuit');
  await back(G.page);
  for (const [card, screen] of [['hero', 'stats-repas'], ['sleep', 'stats-sommeil'], ['last-couche', 'stats-couches']]) {
    await G.page.click(`[data-testid=${card}]`);
    await G.page.waitForSelector(`[data-testid=screen-${screen}] svg`, { timeout: TIMEOUT });
    await checkNoWhite(G.page, `${screen} nuit`);
    await checkLayout(G.page, `${screen} nuit`);
    await back(G.page);
  }
  await G.ctx.close();
});
