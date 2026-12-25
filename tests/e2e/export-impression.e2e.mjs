// Clea & Nous — V2, bloc C : export JSON et « 7 jours pour le pédiatre ».
// A : parent (iPhone 13) ; G : garde (Pixel 7). Foyer « TEST e2e » uniquement ; les saisies
// sont posées par REST (parent et garde), puis retirées.
// - export (parents) : fichier téléchargé, sans supprimées, réactions ni photo, avec notes,
//   commentaires et réponses ; noms affichés, aucun e-mail ;
// - impression (parents) : 7 jours, sections, autre semaine au choix ; rendu « print »
//   (seul le rapport, noir sur blanc) et PDF A4 dans test-results/ ;
// - la garde n'a ni export ni impression ; captures iPhone 13 et Pixel 7, jour et nuit.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, waitStatus, waitRealtime,
  checkLayout, checkNoWhite, TEST_HOUSEHOLD, TIMEOUT, SHOTS,
} from './helpers.mjs';

let env, A, G, babyId;
const ids = { note: randomUUID(), couche: randomUUID() };
const waitText = (page, sel, re) => page.waitForFunction(
  ([s, src]) => [...document.querySelectorAll(s)].some((el) => new RegExp(src).test((el.textContent || '').replace(/ /g, ' '))),
  [sel, re.source], { timeout: TIMEOUT });
const ago = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
const post = (session, type, startedAt, data, extra = {}) => restWrite(session, 'POST', 'events', {
  id: randomUUID(), household_id: TEST_HOUSEHOLD, baby_id: babyId, type, started_at: startedAt, data, ...extra,
});
/** Jour de Paris « AAAA-MM-JJ » dans n jours (n < 0 : passé). */
const parisDate = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(Date.now() + n * 86_400_000));
const openSettings = async (page) => { await page.click('[data-testid=open-reglages]'); await page.waitForSelector('[data-testid=screen-reglages]'); };

before(async () => {
  env = await setup();
  await cleanTestHousehold(env.parent, env.garde);
  [{ id: babyId }] = await rest(env.parent, `babies?household_id=eq.${TEST_HOUSEHOLD}&select=id&order=created_at`);
  // Il y a 1 à 3 h : de quoi remplir aujourd'hui (ou hier juste après minuit), jamais demain.
  await post(env.parent, 'couche', ago(3), { pipi: true, caca: false, commentaire: 'un peu rouge (e2e)' }, { id: ids.couche });
  await post(env.garde, 'note', ago(2.5), { texte: 'Premier sourire (e2e)', premiere_fois: true }, { id: ids.note });
  await post(env.parent, 'reponse', ago(2), { cible: ids.note, texte: 'Trop bien (e2e)' });
  await post(env.parent, 'reaction', ago(2), { cible: ids.note, emoji: '❤️' });
  await post(env.parent, 'biberon', ago(4.5), { ml: 60, lait: 'infantile' }); // un 2e repas : intervalle moyen
  await post(env.parent, 'biberon', ago(1.5), { ml: 90, lait: 'infantile' });
  await post(env.parent, 'biberon', ago(1.2), { ml: 777, lait: 'infantile' }, { deleted_at: new Date().toISOString() });
  await post(env.garde, 'temperature', ago(1), { celsius: 38.4 });
  await post(env.parent, 'croissance', ago(1), { poids_g: 3980 });
  A = await openApp(env, env.parent, 'A', { device: devices['iPhone 13'] });
  G = await openApp(env, env.garde, 'G', { device: devices['Pixel 7'] });
  for (const x of [A, G]) await waitRealtime(x.page);
});

after(async () => {
  if (env?.parent) await cleanTestHousehold(env.parent, env.garde).catch(() => {});
  await env?.browser?.close();
  await env?.server?.close();
});

test('la garde n\'a ni export ni impression', async () => {
  await openSettings(G.page);
  assert.equal(await G.page.locator('[data-testid=reg-export]').count(), 0);
  assert.equal(await G.page.locator('[data-testid=reg-impression]').count(), 0);
  await G.page.click('[data-testid=screen-back]');
});

test('export JSON (parent) : sans supprimées, réactions ni photo ; notes, commentaires et réponses', async () => {
  await openSettings(A.page);
  // Pas de feuille de partage dans le navigateur de test : le téléchargement est vérifié.
  await A.page.evaluate(() => Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true }));
  const [download] = await Promise.all([A.page.waitForEvent('download', { timeout: TIMEOUT }), A.page.click('[data-testid=reg-export]')]);
  assert.equal(download.suggestedFilename(), `clea-et-nous-${parisDate(0)}.json`);
  const text = fs.readFileSync(await download.path(), 'utf8');
  const data = JSON.parse(text);
  await waitText(A.page, '[data-testid=reg-export-statut]', /clea-et-nous-.*\.json : 7 saisies, téléchargé\./);

  assert.equal(data.application, 'Clea & Nous');
  assert.deepEqual(data.saisies.map((s) => s.type).sort(), ['biberon', 'biberon', 'couche', 'croissance', 'note', 'reponse', 'temperature']);
  assert.ok(!data.saisies.some((s) => s.type === 'reaction'), 'aucune réaction');
  assert.ok(!data.saisies.some((s) => s.data?.ml === 777), 'aucune saisie supprimée');
  assert.equal(data.saisies.find((s) => s.id === ids.couche).data.commentaire, 'un peu rouge (e2e)');
  const note = data.saisies.find((s) => s.id === ids.note);
  assert.equal(note.par, 'Garde test');
  assert.equal(data.saisies.find((s) => s.type === 'reponse').data.cible, ids.note);
  assert.deepEqual(data.membres.map((m) => m.nom).sort(), ['Garde test', 'Parent test']);
  assert.doesNotMatch(text, /photo|@|user_id|created_by/);
});

test('impression (parent) : 7 jours, sections, autre semaine ; rendu print et PDF A4', async () => {
  await A.page.click('[data-testid=reg-impression]');
  await A.page.waitForSelector('[data-testid=screen-impression]');
  await waitText(A.page, '[data-testid=impr-periode]', /^Du .* au .*\d{4}$/);
  assert.equal(await A.page.locator('[data-testid=impr-jours] tbody tr').count(), 7);
  await waitText(A.page, '[data-testid=impr-temperatures]', /38,4 °C · .* · Garde test/);
  await waitText(A.page, '[data-testid=impr-semaine]', /entre deux repas en moyenne, de début à début/);
  assert.equal(await A.page.locator('[data-testid=impr-temperatures] strong').count(), 1, 'fièvre mise en évidence');
  await waitText(A.page, '[data-testid=impr-notes]', /Premier sourire \(e2e\)/);
  await waitText(A.page, '[data-testid=impr-notes]', /↳ Parent test, \d{2}:\d{2} : Trop bien \(e2e\)/);
  await waitText(A.page, '[data-testid=impr-notes]', /Couche, .* : un peu rouge \(e2e\)/);
  await waitText(A.page, '[data-testid=impr-croissance]', /Poids : 3,980 kg/);
  assert.doesNotMatch(await A.page.textContent('[data-testid=impr-rapport]'), /777|❤️/);

  // Rendu « print » : seul le rapport, sans en-tête ni commandes, noir sur blanc.
  await A.page.emulateMedia({ media: 'print' });
  const print = await A.page.evaluate(() => ({
    app: getComputedStyle(document.getElementById('app')).display,
    controls: getComputedStyle(document.querySelector('.no-print')).display,
    head: getComputedStyle(document.querySelector('[data-screen=impression] .screen-head')).display,
    color: getComputedStyle(document.querySelector('.pr-h1')).color,
    bg: getComputedStyle(document.querySelector('.print-report')).backgroundColor,
    strip: getComputedStyle(document.getElementById('statusbar-tint')).display, // bande sous la barre d'état
  }));
  assert.deepEqual(print, { app: 'none', controls: 'none', head: 'none', color: 'rgb(0, 0, 0)', bg: 'rgb(255, 255, 255)', strip: 'none' });
  await A.page.pdf({ path: `${SHOTS}semaine-pediatre.pdf`, format: 'A4', printBackground: true });
  await A.page.emulateMedia({ media: 'screen' });

  // Une autre semaine : 7 jours se terminant il y a 8 jours → rien de ces saisies.
  await A.page.fill('[data-testid=impr-jusquau]', parisDate(-8));
  await A.page.dispatchEvent('[data-testid=impr-jusquau]', 'change');
  await waitText(A.page, '[data-testid=impr-notes]', /Rien de noté sur ces 7 jours/);
  await waitText(A.page, '[data-testid=impr-temperatures]', /Rien de noté sur ces 7 jours/);
});

test('captures de la page d\'impression : iPhone 13 et Pixel 7, jour et nuit', async () => {
  // Pixel 7 : le compte parent, pour voir la page (la garde n'y a pas accès).
  const P = await openApp(env, env.parent, 'P', { device: devices['Pixel 7'] });
  for (const [x, dev] of [[A, 'iphone-13'], [P, 'pixel-7']]) {
    for (const theme of ['jour', 'nuit']) {
      await x.page.evaluate((t) => localStorage.setItem('clea-et-nous-theme', t), theme);
      await x.page.reload();
      await x.page.waitForSelector('[data-testid=home]', { timeout: TIMEOUT });
      await waitStatus(x.page, 'Synchronisé');
      await openSettings(x.page);
      await x.page.click('[data-testid=reg-impression]');
      await waitText(x.page, '[data-testid=impr-notes]', /Premier sourire/);
      await checkLayout(x.page, `impression ${dev} ${theme}`);
      if (theme === 'nuit') await checkNoWhite(x.page, `impression ${dev} nuit`);
      await x.page.screenshot({ path: `${SHOTS}${dev}-${theme}-impression.png`, animations: 'disabled' });
    }
    await x.page.evaluate(() => localStorage.removeItem('clea-et-nous-theme'));
  }
  await P.ctx.close();
});
