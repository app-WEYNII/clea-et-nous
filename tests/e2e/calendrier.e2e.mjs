// Clea & Nous — bloc D3 : calendrier. A : parent (iPhone 13) ; G : garde (Pixel 7).
// Foyer « TEST e2e » uniquement.
// - accès : carte Santé → écran Santé → « Voir le calendrier » ;
// - « Prochains RDV » liste un RDV dans 19 jours ; un tap le sélectionne dans la grille ;
// - repères : fièvre passée ; pas de repère pour un soin ;
// - jour vide : « Ajouter un RDV le … » pré-remplit la date ; le repère apparaît chez l'autre ;
// - la garde crée un RDV depuis le calendrier (droits inchangés).

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, waitStatus, waitRealtime,
  checkLayout, TEST_HOUSEHOLD, TIMEOUT,
} from './helpers.mjs';

let env, A, G, babyId;
const DAYMS = 86_400_000;
const parisKey = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(ms));
const NOW = Date.now();
const RDV_KEY = parisKey(NOW + 19 * DAYMS);
const FIEVRE_KEY = parisKey(NOW - 2 * DAYMS);
const SOIN_KEY = parisKey(NOW - 3 * DAYMS);
const VIDE_KEY = parisKey(NOW + 2 * DAYMS);
const GARDE_KEY = parisKey(NOW + 4 * DAYMS);
const RDV_ID = randomUUID();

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
const ev = (type, startedAt, data) => restWrite(env.parent, 'POST', 'events', {
  id: type === 'rdv' ? RDV_ID : randomUUID(), household_id: TEST_HOUSEHOLD, baby_id: babyId, type, started_at: startedAt, data,
});

async function openCal(page, via = 'entete') {
  if (via === 'entete') {
    // Bouton rond de l'en-tête (bloc D5), pour tous les rôles ; la garde n'en a que deux (v37).
    const order = await page.$$eval('.head-btns > button', (b) => b.map((x) => x.dataset.testid));
    assert.deepEqual(order, await page.isVisible('[data-testid=action-repas]')
      ? ['open-historique', 'open-stats', 'open-calendrier', 'open-reglages'] : ['open-calendrier', 'open-reglages']);
    await checkLayout(page, 'en-tête');
    await page.click('[data-testid=open-calendrier]');
  } else {
    await page.click('[data-testid=hc-med]'); // médicament → écran Santé
    await page.click('[data-testid=sante-calendrier]');
  }
  await page.waitForSelector('[data-testid=screen-calendrier] [data-testid=cal-mois]');
}
/** Mois suivant / précédent jusqu'à voir le jour demandé. */
async function showDay(page, key) {
  for (let i = 0; i < 3; i++) {
    if (await page.locator(`[data-testid=cal-day][data-day="${key}"]`).count()) return;
    const shown = await page.getAttribute('[data-testid=cal-day]', 'data-day');
    await page.click(key < shown ? '[data-testid=cal-prev]' : '[data-testid=cal-next]');
    // Le rendu est asynchrone : attendre le nouveau mois avant de relire la grille (sinon un
    // 2e clic part sur l'ancienne et saute un mois, ce qui arrive dès que le RDV « dans 19 jours »
    // tombe le mois suivant).
    await page.waitForFunction((d) => document.querySelector('[data-testid=cal-day]')?.dataset.day !== d, shown, { timeout: TIMEOUT });
  }
  await page.waitForSelector(`[data-testid=cal-day][data-day="${key}"]`);
}
const day = (key) => `[data-testid=cal-day][data-day="${key}"]`;

before(async () => {
  env = await setup();
  await cleanTestHousehold(env.parent, env.garde);
  [{ id: babyId }] = await rest(env.parent, `babies?household_id=eq.${TEST_HOUSEHOLD}&select=id&order=created_at`);
  await ev('rdv', `${RDV_KEY}T17:15:00+01:00`, { categorie: 'pediatre', notes: 'Vaccins des 2 mois' });
  await ev('temperature', `${FIEVRE_KEY}T08:10:00+01:00`, { celsius: 38.4 });
  await ev('soin', `${SOIN_KEY}T18:00:00+01:00`, { soin: 'bain' });
  A = await openApp(env, env.parent, 'A', { device: devices['iPhone 13'] });
  G = await openApp(env, env.garde, 'G', { device: devices['Pixel 7'] });
  for (const x of [A, G]) await waitRealtime(x.page);
});

after(async () => {
  if (env?.parent) await cleanTestHousehold(env.parent, env.garde).catch(() => {});
  await env?.browser?.close();
  await env?.server?.close();
});

test('accès depuis Santé ; aujourd\'hui sélectionné ; « Prochains RDV » sélectionne le jour du RDV', async () => {
  const p = A.page;
  await p.waitForFunction(() => /Pédiatre/.test(document.querySelector('[data-testid=hc-rdv]')?.ariaLabel || ''), null, { timeout: TIMEOUT });
  await openCal(p, 'sante');
  const today = parisKey(Date.now());
  assert.equal(await p.getAttribute(`${day(today)}`, 'data-today'), '');
  assert.equal(await p.getAttribute('[data-testid=cal-jour]', 'data-day'), today);
  await checkLayout(p, 'calendrier (iPhone 13)');

  const next = p.locator(`[data-testid=cal-prochain][data-id="${RDV_ID}"]`);
  assert.match((await next.textContent()).replace(/\u00a0/g, ' '), /Pédiatre · .*17:15.*dans 19 jours · Vaccins des 2 mois/);
  await next.locator('button').click();
  await p.waitForSelector(`[data-testid=cal-jour][data-day="${RDV_KEY}"]`);
  assert.equal(await p.getAttribute(day(RDV_KEY), 'data-sel'), '');
  assert.equal(await p.getAttribute(day(RDV_KEY), 'data-rdv'), '');
  assert.match(await p.getAttribute(day(RDV_KEY), 'aria-label'), /1 RDV/);
  assert.match(await p.textContent(`[data-testid=cal-rdv][data-id="${RDV_ID}"]`), /RDV pédiatre · 17:15/);
  assert.match(await p.textContent('[data-testid=cal-ajouter-rdv]'), /Autre RDV ce jour/);
});

test('repères : la fièvre passée, pas les soins (gardés dans le détail du jour)', async () => {
  const p = A.page;
  await showDay(p, FIEVRE_KEY);
  assert.equal(await p.locator(`${day(FIEVRE_KEY)} .d-fievre`).count(), 1);
  assert.match(await p.getAttribute(day(FIEVRE_KEY), 'aria-label'), /fièvre/);
  await p.click(day(FIEVRE_KEY));
  await p.waitForSelector('[data-testid=cal-item][data-type=temperature].cal-row-alert');
  await showDay(p, SOIN_KEY);
  assert.equal(await p.locator(`${day(SOIN_KEY)} .cal-dot`).count(), 0, 'aucun repère pour un soin');
  await p.click(day(SOIN_KEY));
  await p.waitForSelector('[data-testid=cal-item][data-type=soin]');
  assert.equal(await p.locator('[data-testid=cal-vide]').count(), 1);
});

test('jour vide : « Ajouter un RDV le … », date pré-remplie ; le repère arrive chez la garde', async () => {
  const p = A.page;
  await showDay(p, VIDE_KEY);
  await p.click(day(VIDE_KEY));
  await p.waitForSelector(`[data-testid=cal-jour][data-day="${VIDE_KEY}"] [data-testid=cal-vide]`);
  assert.match(await p.textContent('[data-testid=cal-ajouter-rdv]'), /Ajouter un RDV le \d{1,2} \p{L}+/u);
  await p.click('[data-testid=cal-ajouter-rdv]');
  await p.waitForSelector('[data-testid=sheet-rdv]');
  assert.equal(await p.inputValue('[data-testid=rdv-date]'), VIDE_KEY);
  await p.click('[data-testid=rdv-cat-pmi]');
  await p.fill('[data-testid=rdv-heure]', '09:15');
  await p.click('[data-testid=rdv-save]');
  await p.waitForSelector(`${day(VIDE_KEY)}[data-rdv]`, { timeout: TIMEOUT });
  await p.waitForSelector(`[data-testid=cal-jour][data-day="${VIDE_KEY}"] [data-testid=cal-rdv]`);
  await waitStatus(p, 'Synchronisé');
  const rows = await untilServer(`type=eq.rdv&deleted_at=is.null&select=created_by,started_at`, (r) => r.length === 2);
  assert.ok(rows.some((r) => r.created_by === env.parent.user.id && parisKey(Date.parse(r.started_at)) === VIDE_KEY));

  const g = G.page;
  await openCal(g);
  await showDay(g, VIDE_KEY);
  await g.waitForSelector(`${day(VIDE_KEY)}[data-rdv]`, { timeout: TIMEOUT });
  await checkLayout(g, 'calendrier (Pixel 7, garde)');
});

test('la garde crée un RDV depuis le calendrier', async () => {
  const g = G.page;
  await showDay(g, GARDE_KEY);
  await g.click(day(GARDE_KEY));
  await g.click('[data-testid=cal-ajouter-rdv]');
  assert.equal(await g.inputValue('[data-testid=rdv-date]'), GARDE_KEY);
  await g.fill('[data-testid=rdv-heure]', '14:00');
  await g.click('[data-testid=rdv-save]');
  await g.waitForSelector(`[data-testid=cal-jour][data-day="${GARDE_KEY}"] [data-testid=cal-rdv]`, { timeout: TIMEOUT });
  await waitStatus(g, 'Synchronisé');
  await untilServer(`type=eq.rdv&deleted_at=is.null&created_by=eq.${env.garde.user.id}&select=id`, (r) => r.length === 1);
  // Chez le parent : dans « Prochains RDV ».
  await A.page.waitForFunction((n) => document.querySelectorAll('[data-testid=cal-prochain]').length === n, 3, { timeout: TIMEOUT });
});

test('« Ajouter à mon agenda » : options iPhone (parent), Android (garde), fichier .ics, lien Google', async () => {
  // Parent (iPhone 13) : Calendrier et partage du fichier.
  const p = A.page;
  await p.click(`[data-testid=cal-prochain][data-id="${RDV_ID}"] button`);
  await p.click(`[data-testid=cal-rdv][data-id="${RDV_ID}"] [data-testid=agenda-ajouter]`);
  await p.waitForSelector('[data-testid=sheet-agenda]');
  assert.match(await p.textContent('[data-testid=sheet-agenda] .sheet-sub'), /Bébé test · RDV pédiatre · .*17:15/);
  assert.equal(await p.locator('[data-testid=agenda-ios]').count(), 1);
  assert.equal(await p.locator('[data-testid=agenda-android]').count(), 0);
  await checkLayout(p, 'agenda (iPhone 13)');
  // Fichier : sans feuille de partage (Chromium de test), il est téléchargé.
  await p.evaluate(() => { navigator.canShare = undefined; });
  const [download] = await Promise.all([p.waitForEvent('download'), p.click('[data-testid=agenda-fichier]')]);
  assert.match(download.suggestedFilename(), new RegExp(`^rdv-pediatre-${RDV_KEY}\\.ics$`));
  const ics = (await import('node:fs')).readFileSync(await download.path(), 'utf8');
  assert.match(ics, new RegExp(`UID:${RDV_ID}@clea-et-nous\\r\\n`));
  assert.match(ics, /SUMMARY:Bébé test · RDV pédiatre\r\n/);
  assert.match(ics, /DESCRIPTION:Vaccins des 2 mois\r\n/);
  await p.waitForSelector('[data-testid=sheet-agenda]', { state: 'detached' });

  // Garde (Pixel 7) : sur le RDV du parent, agenda du téléphone, Google Agenda, fichier.
  const g = G.page;
  await g.click(`[data-testid=cal-prochain][data-id="${RDV_ID}"] button`);
  await g.click(`[data-testid=cal-rdv][data-id="${RDV_ID}"] [data-testid=agenda-ajouter]`);
  await g.waitForSelector('[data-testid=sheet-agenda]');
  for (const id of ['agenda-android', 'agenda-google', 'agenda-fichier']) assert.equal(await g.locator(`[data-testid=${id}]`).count(), 1, id);
  assert.equal(await g.locator('[data-testid=agenda-ios]').count(), 0);
  await checkLayout(g, 'agenda (Pixel 7, garde)');
  await g.evaluate(() => { window.__opened = []; window.open = (u) => { window.__opened.push(u); return null; }; });
  await g.click('[data-testid=agenda-google]');
  const [url] = await g.evaluate(() => window.__opened);
  const u = new URL(url);
  assert.equal(u.hostname, 'calendar.google.com');
  assert.equal(u.searchParams.get('text'), 'Bébé test · RDV pédiatre');
});
