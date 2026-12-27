// Clea & Nous — V3, bloc E : ajouter une courte vidéo à un souvenir, dans GOOGLE CHROME (compression
// réelle, H.264 + AAC). G : garde (Pixel 7), qui ajoute ; A : parent (iPhone 13), qui regarde.
// Foyer « TEST e2e » uniquement. Vidéos fabriquées par le test (video-test.mjs).
// - vidéo tenue debout, avec position GPS : 720 × 1280, dans le bon sens, sans GPS, couleurs en plage
//   limitée, son gardé ; vue par le parent ;
// - plus de 10 s : l'extrait choisi, image et son ;
// - hors ligne : les photos partent avant les vidéos ; une vidéo refusée n'arrête pas les autres ;
// - téléphone qui ne sait pas compresser : dit dès le tap, avant tout choix ; les photos restent ;
// - pas d'encodeur de son : son recopié s'il est en AAC, sinon « Ajouter sans le son » ou « Annuler » ;
// - fichier illisible, annulation, saisie fermée pendant la compression : rien n'est ajouté ;
// - 5 vidéos au plus.
// Avant la migration des vidéos : E2E_STORAGE=simule (voir storage-simule.mjs).

import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, waitRealtime, checkLayout, checkNoWhite,
  TEST_HOUSEHOLD, TIMEOUT, SHOTS,
} from './helpers.mjs';
import { photoStorage, SIMULE } from './storage-simule.mjs';
import { testVideo, examiner, couleur } from './video-test.mjs';

let env, A, G, baby, courte;
const fichiers = photoStorage();
const LIGNE = '[data-testid=souvenir-photo-ligne]';
const viewer = '[data-testid=photo-plein-ecran]';
const sp = (t) => (t || '').replace(/\u00a0/g, ' ');

async function ouvrirSaisie(page, titre) {
  await page.click('[data-testid=action-plus]');
  await page.click('[data-testid=plus-souvenir]');
  await page.waitForSelector('[data-testid=sheet-souvenir]');
  await page.fill('[data-testid=souvenir-titre]', titre);
  await page.waitForTimeout(300); // la vérification de l'encodeur, faite à l'ouverture
}
const choisir = (page, file) => page.setInputFiles('[data-testid=souvenir-video-input]', file);
/** Attend que la saisie compte n photos et vidéos, prête à être enregistrée. */
const prete = (page, n) => page.waitForFunction(([sel, k]) => document.querySelectorAll(sel).length === k
  && !document.querySelector('[data-testid=souvenir-save]').disabled, [LIGNE, n], { timeout: TIMEOUT * 3 });
const waitText = (page, sel, re) => page.waitForFunction(
  ([s, src]) => [...document.querySelectorAll(s)].some((el) => new RegExp(src).test((el.textContent || '').replace(/\u00a0/g, ' '))),
  [sel, re.source], { timeout: TIMEOUT });
async function surLeServeur(titre) {
  for (const fin = Date.now() + TIMEOUT; Date.now() < fin; await new Promise((r) => setTimeout(r, 200))) {
    const [row] = await rest(env.parent, `events?household_id=eq.${TEST_HOUSEHOLD}&type=eq.souvenir&deleted_at=is.null&data->>titre=eq.${encodeURIComponent(titre)}&select=id,data`);
    if (row) return row;
  }
  return assert.fail(`« ${titre} » n'est pas arrivé`);
}
const enAttente = (page) => page.evaluate(async () => {
  const db = await new Promise((r) => { const q = indexedDB.open('clea-et-nous'); q.onsuccess = () => r(q.result); });
  return new Promise((r) => { const q = db.transaction('meta').objectStore('meta').get('souvenirs:envoi'); q.onsuccess = () => { db.close(); r((q.result?.value || []).length); }; });
});
async function toutParti(page) {
  for (const fin = Date.now() + TIMEOUT * 2; await enAttente(page); await new Promise((r) => setTimeout(r, 150))) assert.ok(Date.now() < fin, 'des fichiers attendent toujours');
}
const chemin = (row, p, fin) => `${TEST_HOUSEHOLD}/${row.id}_${p.id}${fin}`;
const photoTest = async (page, couleurFond) => ({ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(await page.evaluate((c) => {
  const k = document.createElement('canvas'); k.width = 600; k.height = 400;
  const g = k.getContext('2d'); g.fillStyle = c; g.fillRect(0, 0, 600, 400);
  return k.toDataURL('image/jpeg').split(',')[1];
}, couleurFond), 'base64') });
/** Un téléphone de plus, auquel il manque quelque chose. */
const autreTelephone = (nom, manque) => openApp(env, env.garde, nom, {
  device: devices['Pixel 7'], prepare: async (ctx) => { await fichiers.install(ctx); await ctx.addInitScript(manque); },
});

before(async () => {
  env = await setup('chrome');
  await cleanTestHousehold(env.parent, env.garde);
  [baby] = await rest(env.parent, `babies?household_id=eq.${TEST_HOUSEHOLD}&select=id&order=created_at`);
  A = await openApp(env, env.parent, 'A', { device: devices['iPhone 13'], prepare: fichiers.install });
  G = await openApp(env, env.garde, 'G', { device: devices['Pixel 7'], prepare: fichiers.install });
  if (SIMULE) console.log('Bucket des vidéos SIMULÉ (E2E_STORAGE=simule)');
  for (const x of [A, G]) { await waitRealtime(x.page); x.page.setDefaultTimeout(TIMEOUT); }
  courte = await testVideo(A.page, { W: 640, H: 368, duree: 2, bitrate: 1e6 });
});

afterEach(async () => {
  for (const x of [A, G]) {
    if (!x) continue;
    await x.ctx.setOffline(false);
    for (let i = 0; i < 4 && await x.page.locator(`${viewer}, .sheet`).count(); i++) await x.page.keyboard.press('Escape');
    if (await x.page.isVisible('[data-testid=screen-back]')) await x.page.click('[data-testid=screen-back]');
  }
});

after(async () => {
  if (env?.parent) await cleanTestHousehold(env.parent, env.garde).catch(() => {});
  await env?.browser?.close();
  await env?.server?.close();
});

test('la garde ajoute une photo et une vidéo tenue debout ; le parent la voit et l\'entend', async () => {
  const brute = await testVideo(G.page, { W: 1920, H: 1080, rotation: 90, duree: 4, gps: true, mov: true, bitrate: 8e6 });
  assert.match(brute.buffer.toString('latin1'), /48\.8566/); // l'original porte bien une position
  await ouvrirSaisie(G.page, 'Premiers pas');
  await G.page.setInputFiles('[data-testid=souvenir-photo-input]', await photoTest(G.page, '#c96'));
  await prete(G.page, 1);
  // Le tap ouvre le sélecteur du téléphone, limité aux vidéos ; « Filmer » demande la caméra.
  const ouvert = G.page.waitForEvent('filechooser');
  await G.page.click('[data-testid=souvenir-video-choisir]');
  assert.equal(await (await ouvert).element().getAttribute('accept'), 'video/*');
  assert.equal(await G.page.getAttribute('[data-testid=souvenir-video-camera]', 'capture'), 'environment');
  await choisir(G.page, brute);
  await G.page.waitForSelector('[data-testid=souvenir-video-avance]');
  assert.ok(await G.page.isDisabled('[data-testid=souvenir-save]')); // pas d'enregistrement avant la fin
  await prete(G.page, 2);
  assert.equal(await G.page.locator(`${LIGNE} [data-testid=video-duree]`).textContent(), '0:04');
  await G.page.locator('[data-testid=souvenir-legende]').nth(1).fill('Trois pas !');
  await G.page.screenshot({ path: `${SHOTS}video-saisie-pixel7-jour.png` });
  await G.page.click('[data-testid=souvenir-save]');

  const row = await surLeServeur('Premiers pas');
  const [photo, v] = row.data.photos;
  assert.deepEqual(v, { id: v.id, type: 'video', duree: 4, legende: 'Trois pas !', v: v.v });
  assert.equal(photo.type, undefined);
  await toutParti(G.page);
  assert.deepEqual(fichiers.sent.filter((p) => p.includes(row.id)), [chemin(row, photo, '_mini.jpg'), chemin(row, photo, '.jpg'), chemin(row, v, '_mini.jpg'), chemin(row, v, '.mp4')]);
  const envoyee = await fichiers.get(env.parent, chemin(row, v, '.mp4'));
  assert.ok(envoyee.length < 3.3 * 1048576, `${envoyee.length} octets`);
  assert.doesNotMatch(envoyee.toString('latin1'), /48\.8566|iPhone|Apple|secret|©xyz/);
  const r = await examiner(G.page, envoyee);
  assert.deepEqual([r.codec, r.w, r.h, r.rotation, r.plage, r.son.codec], ['avc', 720, 1280, 0, 'limitée', 'aac']);
  assert.ok(Math.abs(r.duree - 4) < 0.1, `${r.duree} s`);
  assert.ok((await fichiers.get(env.parent, chemin(row, v, '_mini.jpg'))).length <= 40 * 1024);

  await A.page.click('[data-testid=action-plus]');
  await A.page.click('[data-testid=plus-journal]');
  const carte = A.page.locator('[data-testid=souvenir]', { hasText: 'Premiers pas' });
  await carte.waitFor();
  assert.equal(sp(await carte.locator('[data-testid=souvenir-nb-photos]').textContent()), '1 photo · 1 vidéo');
  await carte.click();
  await A.page.waitForFunction(() => document.querySelectorAll('[data-testid=souvenir-photo][data-state=ok]').length === 2, null, { timeout: TIMEOUT * 2 });
  await A.page.locator('[data-testid=souvenir-photo]').nth(1).click();
  await A.page.waitForFunction(() => document.querySelector('.viewer-stage')?.dataset.image === 'oui', null, { timeout: TIMEOUT });
  assert.deepEqual([await couleur(A.page, 0.25, 0.2), await couleur(A.page, 0.75, 0.2), await couleur(A.page, 0.25, 0.8), await couleur(A.page, 0.75, 0.8)], ['rouge', 'vert', 'bleu', 'jaune']);
});

test('plus de 10 secondes : l\'extrait choisi, image et son', async () => {
  const longue = await testVideo(G.page, { W: 960, H: 544, duree: 14, bitrate: 2e6 });
  await ouvrirSaisie(G.page, 'Le grand rire');
  await choisir(G.page, longue);
  await G.page.waitForSelector('[data-testid=souvenir-video-extrait]');
  assert.equal(await G.page.textContent('[data-testid=souvenir-video-extrait]'), 'De 0:00,0 à 0:10,0');
  assert.equal(await G.page.getAttribute('[data-testid=souvenir-video-debut]', 'max'), '4');
  await G.page.waitForFunction(() => { const b = document.querySelector('[data-testid=souvenir-video-garder]').getBoundingClientRect(); return b.bottom <= innerHeight && b.top > 0; }); // sans avoir à défiler
  await G.page.fill('[data-testid=souvenir-video-debut]', '3');
  assert.equal(await G.page.textContent('[data-testid=souvenir-video-extrait]'), 'De 0:03,0 à 0:13,0');
  await G.page.waitForFunction(() => Math.abs(document.querySelector('[data-testid=souvenir-video-apercu]').currentTime - 3) < 0.1);
  await G.page.click('[data-testid=souvenir-video-revoir]');
  await G.page.waitForFunction(() => document.querySelector('[data-testid=souvenir-video-apercu]').currentTime > 3.2);
  for (const theme of ['nuit', 'jour']) {
    await G.page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await checkLayout(G.page, `choix de l'extrait ${theme}`);
    if (theme === 'nuit') await checkNoWhite(G.page, "choix de l'extrait");
    await G.page.screenshot({ path: `${SHOTS}video-extrait-pixel7-${theme}.png` });
  }
  await G.page.click('[data-testid=souvenir-video-garder]');
  await G.page.waitForFunction(() => /^[1-9]\d? %$/.test(document.querySelector('[data-testid=souvenir-video-avance]')?.textContent));
  await G.page.screenshot({ path: `${SHOTS}video-compression-pixel7-jour.png` });
  await prete(G.page, 1);
  await G.page.click('[data-testid=souvenir-save]');
  const row = await surLeServeur('Le grand rire');
  assert.equal(row.data.photos[0].duree, 10);
  await toutParti(G.page);
  const r = await examiner(G.page, await fichiers.get(env.parent, chemin(row, row.data.photos[0], '.mp4')));
  assert.ok(Math.abs(r.duree - 10) < 0.1, `${r.duree} s`);
  assert.ok(Math.abs(r.son.note - 560) < 12, `note ${r.son.note} Hz`); // 440 + 3 × 40 : le son de la 4e seconde
  // La barre du temps, à la première image : 3 s sur 20.
  await G.page.click('[data-testid=action-plus]');
  await G.page.click('[data-testid=plus-journal]');
  await G.page.locator('[data-testid=souvenir]', { hasText: 'Le grand rire' }).click();
  await G.page.click('[data-testid=souvenir-photo][data-state=ok]');
  await G.page.waitForFunction(() => document.querySelector('.viewer-stage')?.dataset.image === 'oui');
  await G.page.evaluate(async () => { const v = document.querySelector('[data-testid=video-grande]'); v.pause(); const ok = new Promise((r) => { v.onseeked = r; }); v.currentTime = 0; await ok; });
  assert.deepEqual([await couleur(G.page, 0.13, 0.5), await couleur(G.page, 0.18, 0.5)], ['blanc', 'noir']);
});

test('hors ligne : les photos partent d\'abord ; une vidéo refusée n\'arrête pas la suivante, et l\'app le dit', async () => {
  await G.ctx.setOffline(true);
  await ouvrirSaisie(G.page, 'Chez Papi');
  for (const n of [1, 2]) { await choisir(G.page, courte); await prete(G.page, n); }
  await G.page.setInputFiles('[data-testid=souvenir-photo-input]', await photoTest(G.page, '#69c'));
  await prete(G.page, 3);
  await G.page.click('[data-testid=souvenir-save]');
  await G.page.waitForSelector('[data-testid=sheet-souvenir]', { state: 'detached' });
  assert.equal(await enAttente(G.page), 3);
  const debut = fichiers.sent.length;
  let refusee = null;
  fichiers.refuse((p) => { if (p.endsWith('.mp4')) refusee ??= p; return p === refusee; });
  await G.ctx.setOffline(false);
  const row = await surLeServeur('Chez Papi');
  await toutParti(G.page);
  fichiers.refuse(null);
  const [v1, v2, photo] = row.data.photos;
  assert.deepEqual(fichiers.sent.slice(debut).filter((p) => p.includes(row.id)),
    [[photo, '_mini.jpg'], [photo, '.jpg'], [v1, '_mini.jpg'], [v1, '.mp4'], [v2, '_mini.jpg'], [v2, '.mp4']].map(([p, fin]) => chemin(row, p, fin)));
  await waitText(G.page, '.toast, .notice, [data-testid=toast-text]', /Vidéo du souvenir non envoyée/);
  assert.ok((await fichiers.get(env.parent, chemin(row, v2, '.mp4'))).length > 1000);
});

test('téléphone qui ne sait pas compresser : dit dès le tap, avant tout choix ; photos et lecture restent', async () => {
  const cas = {
    'sans encodeur': () => { delete window.VideoEncoder; },
    'encodeur annoncé, mais en panne': () => { VideoEncoder.prototype.encode = () => { throw new DOMException('en panne', 'EncodingError'); }; },
  };
  for (const [nom, manque] of Object.entries(cas)) {
    const T = await autreTelephone(nom, manque);
    try {
      await ouvrirSaisie(T.page, 'Sans vidéo');
      let ouvert = false;
      T.page.on('filechooser', () => { ouvert = true; });
      await T.page.click('[data-testid=souvenir-video-choisir]');
      await waitText(T.page, '[data-testid=souvenir-video-erreur]', /^Ce téléphone ne peut pas ajouter de vidéo, tu peux ajouter des photos\.$/);
      assert.equal(ouvert, false, nom);
      assert.equal(await T.page.isVisible('[data-testid=souvenir-video-choisir]'), false);
      if (nom === 'sans encodeur') await T.page.screenshot({ path: `${SHOTS}video-refusee-pixel7-jour.png` });
      await T.page.setInputFiles('[data-testid=souvenir-photo-input]', await photoTest(T.page, '#9c6'));
      await prete(T.page, 1);
      await T.page.keyboard.press('Escape');
      // Lire reste possible : la vidéo du premier test.
      await T.page.click('[data-testid=action-plus]');
      await T.page.click('[data-testid=plus-journal]');
      await T.page.locator('[data-testid=souvenir]', { hasText: 'Premiers pas' }).click();
      await T.page.locator('[data-testid=souvenir-photo][data-state=ok]').nth(1).click();
      await T.page.waitForFunction(() => document.querySelector('.viewer-stage')?.dataset.image === 'oui', null, { timeout: TIMEOUT });
    } finally {
      await T.ctx.close();
    }
  }
});

test('pas d\'encodeur de son : recopié s\'il est en AAC ; sinon « Ajouter sans le son » ou « Annuler »', async () => {
  const opus = await testVideo(A.page, { W: 640, H: 368, duree: 2, bitrate: 1e6, son: { hz: 48000, ch: 2, codec: 'opus' } });
  const T = await autreTelephone('sans encodeur de son', () => { delete window.AudioEncoder; });
  try {
    await ouvrirSaisie(T.page, 'Sans encodeur de son');
    await choisir(T.page, courte);
    await prete(T.page, 1);
    await choisir(T.page, opus);
    await waitText(T.page, '[data-testid=souvenir-video-son]', /^Le son n’a pas pu être gardé\.$/);
    await T.page.screenshot({ path: `${SHOTS}video-sans-son-pixel7-jour.png` });
    await T.page.click('[data-testid=souvenir-video-annuler]');
    await prete(T.page, 1); // rien n'est ajouté
    await choisir(T.page, opus);
    await T.page.click('[data-testid=souvenir-video-sans-son]');
    await prete(T.page, 2);
    await T.page.click('[data-testid=souvenir-save]');
    const row = await surLeServeur('Sans encodeur de son');
    await toutParti(T.page);
    const [recopie, muette] = await Promise.all(row.data.photos.map(async (p) => examiner(A.page, await fichiers.get(env.parent, chemin(row, p, '.mp4')))));
    assert.equal(recopie.son.codec, 'aac');
    assert.ok(Math.abs(recopie.son.note - 440) < 12, `note ${recopie.son.note} Hz`);
    assert.deepEqual([muette.son, muette.w], [null, 640]);
  } finally {
    await T.ctx.close();
  }
});

test('fichier illisible, annulation, saisie fermée pendant la compression : rien n\'est ajouté', async () => {
  const longue = await testVideo(G.page, { W: 1280, H: 720, duree: 9, bitrate: 2e6 });
  await ouvrirSaisie(G.page, 'Rien du tout');
  await choisir(G.page, { name: 'faux.mp4', mimeType: 'video/mp4', buffer: Buffer.from("ceci n'est pas une vidéo") });
  await waitText(G.page, '[data-testid=souvenir-video-erreur]', /n'a pas pu être lu comme une vidéo/);
  await prete(G.page, 0);
  await choisir(G.page, longue);
  await G.page.waitForFunction(() => /^[1-9]\d? %$/.test(document.querySelector('[data-testid=souvenir-video-avance]')?.textContent));
  await G.page.click('[data-testid=souvenir-video-annuler]');
  await prete(G.page, 0);
  assert.equal(await G.page.textContent('[data-testid=souvenir-video-erreur]'), '');
  // Fermée en pleine compression : pas d'erreur, et la saisie suivante repart de zéro.
  await choisir(G.page, longue);
  await G.page.waitForFunction(() => /^[1-9]\d? %$/.test(document.querySelector('[data-testid=souvenir-video-avance]')?.textContent));
  await G.page.keyboard.press('Escape');
  await G.page.waitForSelector('[data-testid=sheet-souvenir]', { state: 'detached' });
  await ouvrirSaisie(G.page, 'Rien du tout');
  await choisir(G.page, courte);
  await prete(G.page, 1);
});

test('5 vidéos au plus : les boutons disparaissent, les photos restent possibles', async () => {
  const id = randomUUID();
  await restWrite(env.parent, 'POST', 'events', {
    id, household_id: TEST_HOUSEHOLD, baby_id: baby.id, type: 'souvenir', started_at: new Date().toISOString(),
    data: { titre: 'Cinq vidéos', photos: Array.from({ length: 5 }, () => ({ id: randomUUID(), type: 'video', duree: 2, v: 'v1' })) },
  });
  await A.page.click('[data-testid=action-plus]');
  await A.page.click('[data-testid=plus-journal]');
  await A.page.locator('[data-testid=souvenir]', { hasText: 'Cinq vidéos' }).click();
  await A.page.click('[data-testid=souvenir-modifier]');
  await A.page.waitForSelector('[data-testid=sheet-souvenir]');
  assert.equal(await A.page.isVisible('[data-testid=souvenir-video-choisir]'), false);
  assert.equal(sp(await A.page.textContent('[data-testid=souvenir-video-aide]')), '5 vidéos au plus par souvenir.');
  assert.ok(await A.page.isVisible('[data-testid=souvenir-photo-choisir]'));
  await A.page.locator('[data-testid=souvenir-photo-retirer]').first().click();
  assert.ok(await A.page.isVisible('[data-testid=souvenir-video-choisir]'));
  await A.page.locator('[data-testid=souvenir-save]').scrollIntoViewIfNeeded();
  for (const theme of ['nuit', 'jour']) {
    await A.page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await checkLayout(A.page, `ajout de vidéo ${theme}`);
    if (theme === 'nuit') await checkNoWhite(A.page, 'ajout de vidéo');
    await A.page.screenshot({ path: `${SHOTS}video-boutons-iphone13-${theme}.png` });
  }
});
