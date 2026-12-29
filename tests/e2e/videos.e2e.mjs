// Clea & Nous — V3, bloc E : courtes vidéos dans les souvenirs, dans GOOGLE CHROME (le Chromium de
// Playwright n'a ni H.264 ni AAC). A : parent (iPhone 13) ; G : garde (Pixel 7).
// Foyer « TEST e2e » uniquement. Vidéos fabriquées par le test (video-test.mjs).
// - lecture : durée sur la vignette, rien de téléchargé avant le tap, plein écran avec le son, pause
//   au tap, au balayage et à la fermeture ; gardée sur le téléphone (deuxième lecture hors ligne) ;
// - vidéo illisible, sans image, pas encore arrivée, sans réseau : message clair, légende et vignette
//   visibles, jamais un écran noir ; « Réessayer » (copie abîmée sur le téléphone, vidéo arrivée entre-temps) ;
// - envoi par l'app au vrai bucket : enregistrée « video/mp4 » exactement, puis lue par l'autre téléphone ;
// - place sur le téléphone : les moins récemment vues s'effacent ;
// - total du Journal : photos et vidéos ensemble.
// Avant la migration des vidéos : E2E_STORAGE=simule (voir storage-simule.mjs).

import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, waitRealtime, waitStatus,
  checkLayout, checkNoWhite, TEST_HOUSEHOLD, TIMEOUT, SHOTS,
} from './helpers.mjs';
import { SUPABASE_URL, SUPABASE_KEY } from '../../config.js';
import { photoStorage, SIMULE } from './storage-simule.mjs';
import { testVideo, couleur } from './video-test.mjs';

let env, A, G, baby;
const fichiers = photoStorage();
const viewer = '[data-testid=photo-plein-ecran]';
const video = '[data-testid=video-grande]';
const cadre = '.viewer-stage';
const sp = (t) => (t || '').replace(/\u00a0/g, ' ');

/** Vignette JPEG d'une vidéo de test : les mêmes quarts de couleur, en plus pâle. */
const miniTest = async (page, portrait) => Buffer.from(await page.evaluate((p) => {
  const c = document.createElement('canvas');
  c.width = p ? 225 : 400; c.height = p ? 400 : 225;
  const g = c.getContext('2d');
  ['#d88', '#8c8', '#88d', '#dd8'].forEach((col, k) => { g.fillStyle = col; g.fillRect((k % 2) * (c.width / 2), Math.floor(k / 2) * (c.height / 2), c.width / 2, c.height / 2); });
  return c.toDataURL('image/jpeg', 0.7).split(',')[1];
}, portrait), 'base64');

/** Un souvenir déjà sur le serveur, comme enregistré par un autre téléphone. */
async function souvenirServeur(titre, elements, extra = {}) {
  const id = randomUUID();
  const photos = elements.map(({ fichier, mini, absente, ...p }) => ({ id: randomUUID(), v: new Date().toISOString(), ...p }));
  await restWrite(env.parent, 'POST', 'events', {
    id, household_id: TEST_HOUSEHOLD, baby_id: baby.id, type: 'souvenir', started_at: new Date().toISOString(), data: { titre, photos, ...extra },
  });
  for (const [i, e] of elements.entries()) {
    const base = `${TEST_HOUSEHOLD}/${id}_${photos[i].id}`;
    if (e.mini) await fichiers.put(env.parent, `${base}_mini.jpg`, e.mini);
    if (e.fichier) await fichiers.put(env.parent, `${base}.${e.type === 'video' ? 'mp4' : 'jpg'}`, e.fichier);
  }
  return { id, photos, chemin: (i) => `${TEST_HOUSEHOLD}/${id}_${photos[i].id}.${photos[i].type === 'video' ? 'mp4' : 'jpg'}` };
}
const card = (page, titre) => page.locator('[data-testid=souvenir]', { hasText: titre });
async function ouvrirSouvenir(page, titre, n) {
  if (!(await page.isVisible('[data-testid=screen-journal]'))) {
    await page.click('[data-testid=action-plus]');
    await page.click('[data-testid=plus-journal]');
    await page.waitForSelector('[data-testid=screen-journal]');
  }
  await card(page, titre).click({ timeout: TIMEOUT });
  await page.waitForFunction((k) => document.querySelectorAll('[data-testid=souvenir-photo]').length === k, n, { timeout: TIMEOUT });
}
const attendre = (page, etat) => page.waitForFunction(([c, e]) => document.querySelector(c)?.dataset.video === e, [cadre, etat], { timeout: TIMEOUT });
/** La vidéo se lit vraiment : une image est à l'écran, le temps avance, le son est actif. */
async function seLit(page) {
  await page.waitForFunction(([c, v]) => {
    const s = document.querySelector(c); const el = document.querySelector(v);
    return s?.dataset.video === 'lit' && s.dataset.image === 'oui' && el.currentTime > 0.3 && !el.paused;
  }, [cadre, video], { timeout: TIMEOUT });
  assert.deepEqual(await page.evaluate((v) => { const el = document.querySelector(v); return [el.muted, el.volume, getComputedStyle(el).visibility]; }, video), [false, 1, 'visible']);
}
async function balayer(page, dx, dy = 0) {
  const { width, height } = page.viewportSize();
  await page.mouse.move(width / 2, height / 2);
  await page.mouse.down();
  await page.mouse.move(width / 2 + dx, height / 2 + dy, { steps: 6 });
  await page.mouse.up();
}
/** Ce que l'écran montre quand une vidéo ne se lit pas : message, légende, vignette ; pas la vidéo. */
async function verifierProbleme(page, message, legende) {
  await attendre(page, 'probleme');
  assert.match(sp(await page.textContent('[data-testid=video-message]')), message);
  assert.equal(await page.textContent('[data-testid=photo-legende]'), legende);
  assert.ok(await page.isVisible('[data-testid=photo-legende]'));
  await page.waitForFunction(() => { const i = document.querySelector('[data-testid=photo-grande]'); return i.naturalWidth > 0 && getComputedStyle(i).visibility === 'visible'; }, null, { timeout: TIMEOUT });
  assert.equal(await page.evaluate((v) => getComputedStyle(document.querySelector(v)).visibility, video), 'hidden');
}
/** « Réessayer » alors que rien n'a changé : le message part pendant l'essai, puis revient. */
async function reessayerEnVain(page, message, legende) {
  await page.evaluate((c) => {
    window.__etats = [];
    new MutationObserver(() => window.__etats.push(document.querySelector(c)?.dataset.video)).observe(document.querySelector(c), { attributeFilter: ['data-video'] });
  }, cadre);
  await page.click('[data-testid=video-reessayer]');
  await page.waitForFunction(() => window.__etats.length > 1 && window.__etats.at(-1) === 'probleme', null, { timeout: TIMEOUT });
  await verifierProbleme(page, message, legende);
}
/** Remplace la copie d'une vidéo gardée sur un téléphone par des octets illisibles ; rend la taille qu'elle avait. */
const abimerCopie = (page, key) => page.evaluate(async (k) => {
  const db = await new Promise((r) => { const q = indexedDB.open('clea-et-nous'); q.onsuccess = () => r(q.result); });
  const s = db.transaction('meta', 'readwrite').objectStore('meta');
  const taille = await new Promise((r) => { const q = s.get(k); q.onsuccess = () => r(q.result?.value.buf.byteLength ?? 0); });
  if (taille) await new Promise((r) => { s.put({ key: k, value: { type: 'video/mp4', buf: new TextEncoder().encode('copie abîmée').buffer } }).onsuccess = r; });
  db.close();
  return taille;
}, key);
/** Écrit dans le magasin meta d'un téléphone, ou y lit une clé. */
const meta = (page, key, value) => page.evaluate(async ([k, v]) => {
  const db = await new Promise((r) => { const q = indexedDB.open('clea-et-nous'); q.onsuccess = () => r(q.result); });
  const s = db.transaction('meta', v === undefined ? 'readonly' : 'readwrite').objectStore('meta');
  const out = await new Promise((r) => { const q = v === undefined ? s.get(k) : s.put({ key: k, value: v }); q.onsuccess = () => r(q.result?.value ?? null); });
  db.close();
  return out;
}, [key, value]);

let film; // vidéo de 4 s, debout
let mini;

before(async () => {
  env = await setup('chrome');
  await cleanTestHousehold(env.parent, env.garde);
  [baby] = await rest(env.parent, `babies?household_id=eq.${TEST_HOUSEHOLD}&select=id&order=created_at`);
  A = await openApp(env, env.parent, 'A', { device: devices['iPhone 13'], prepare: fichiers.install });
  G = await openApp(env, env.garde, 'G', { device: devices['Pixel 7'], prepare: fichiers.install });
  if (SIMULE) console.log('Bucket des vidéos SIMULÉ (E2E_STORAGE=simule)');
  for (const x of [A, G]) { await waitRealtime(x.page); x.page.setDefaultTimeout(TIMEOUT); }
  film = (await testVideo(A.page, { W: 720, H: 1280, duree: 4, bitrate: 2e6 })).buffer;
  mini = await miniTest(A.page, true);
});

// Un test qui échoue ne bloque pas les suivants : chaque téléphone revient à l'accueil.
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

test('lecture : téléchargée au tap seulement, avec le son ; pause au tap, au balayage, à la fermeture', async () => {
  const photo = await miniTest(A.page, false);
  const s = await souvenirServeur('Premiers pas', [
    { legende: 'Avant', mini: photo, fichier: photo },
    { legende: 'Trois pas !', type: 'video', duree: 4, mini, fichier: film },
    { type: 'video', duree: 8.3, legende: 'Encore', mini, fichier: film },
  ], {});
  await ouvrirSouvenir(G.page, 'Premiers pas', 3);
  assert.equal(sp(await card(G.page, 'Premiers pas').locator('[data-testid=souvenir-nb-photos]').textContent()), '1 photo · 2 vidéos');
  await G.page.waitForFunction(() => document.querySelectorAll('[data-testid=souvenir-photo][data-state=ok]').length === 3, null, { timeout: TIMEOUT });
  assert.deepEqual(await G.page.locator('[data-testid=sheet-fil] [data-testid=video-duree]').allTextContents(), ['0:04', '0:08']);
  assert.deepEqual(fichiers.read.filter((p) => p.endsWith('.mp4')), []); // rien avant le tap
  await G.page.screenshot({ path: `${SHOTS}video-souvenir-pixel7-jour.png` });

  await G.page.locator('[data-testid=souvenir-photo]').nth(1).click();
  await seLit(G.page);
  assert.deepEqual([await couleur(G.page, 0.25, 0.2), await couleur(G.page, 0.75, 0.2), await couleur(G.page, 0.25, 0.8), await couleur(G.page, 0.75, 0.8)], ['rouge', 'vert', 'bleu', 'jaune']);
  assert.equal(await G.page.textContent('[data-testid=photo-legende]'), 'Trois pas !');
  await G.page.screenshot({ path: `${SHOTS}video-lecture-pixel7-jour.png` });
  // Un tap au milieu : pause ; un autre : reprise.
  const { width, height } = G.page.viewportSize();
  await G.page.touchscreen.tap(width / 2, height / 2);
  await attendre(G.page, 'pause');
  await G.page.waitForTimeout(250); // ▶ apparaît en fondu
  assert.ok(await G.page.evaluate((v) => document.querySelector(v).paused, video));
  await G.page.screenshot({ path: `${SHOTS}video-pause-pixel7-jour.png` });
  await G.page.touchscreen.tap(width / 2, height / 2);
  await seLit(G.page);
  // Jusqu'à la fin : ▶ revient, la dernière image reste, et on peut revoir.
  await attendre(G.page, 'prete');
  assert.equal(await G.page.evaluate((c) => document.querySelector(c).dataset.image, cadre), 'oui');
  await G.page.click('[data-testid=video-lire]');
  await seLit(G.page);
  // Balayage : la vidéo s'arrête ; la suivante attend un tap (ni lecture, ni téléchargement).
  await balayer(G.page, -160);
  await attendre(G.page, 'prete');
  assert.equal(await G.page.textContent('[data-testid=photo-compteur]'), '3 / 3');
  await G.page.waitForTimeout(400);
  assert.ok(await G.page.evaluate((v) => { const el = document.querySelector(v); return el.paused && !el.currentSrc.startsWith('blob:x') && !el.hasAttribute('src'); }, video));
  assert.deepEqual(fichiers.read.filter((p) => p.endsWith('.mp4')), [s.chemin(1)]);
  // Une photo au milieu de vidéos : ni ▶, ni croix ; un tap la ferme, comme avant.
  await balayer(G.page, 160);
  await balayer(G.page, 160);
  await G.page.waitForFunction(() => document.querySelector('[data-testid=photo-compteur]').textContent === '1 / 3');
  assert.deepEqual([await G.page.isVisible('[data-testid=video-lire]'), await G.page.isVisible('[data-testid=video-fermer]')], [false, false]);
  await G.page.waitForTimeout(250);
  await G.page.touchscreen.tap(width / 2, height / 2);
  await G.page.waitForSelector(viewer, { state: 'detached' });

  // Fermée pendant la lecture : le son s'arrête (l'élément est en pause et n'a plus de fichier).
  await G.page.locator('[data-testid=souvenir-photo]').nth(1).click();
  await seLit(G.page);
  await G.page.evaluate((v) => { window.__v = document.querySelector(v); }, video);
  await G.page.click('[data-testid=video-fermer]');
  await G.page.waitForSelector(viewer, { state: 'detached' });
  assert.deepEqual(await G.page.evaluate(() => [window.__v.paused, window.__v.hasAttribute('src')]), [true, false]);
  assert.equal(fichiers.read.filter((p) => p === s.chemin(1)).length, 1); // revue depuis la copie du téléphone
  await G.page.keyboard.press('Escape');
});

test('modifier un souvenir qui contient des vidéos : ni leur type, ni leur durée, ni leur fichier ne changent', async () => {
  const lire = async () => (await rest(env.parent, `events?household_id=eq.${TEST_HOUSEHOLD}&type=eq.souvenir&deleted_at=is.null&data->>titre=like.Premiers pas*&select=data`))[0].data;
  const avant = await lire();
  const envois = fichiers.sent.length;
  await ouvrirSouvenir(A.page, 'Premiers pas', 3);
  await A.page.click('[data-testid=souvenir-modifier]');
  await A.page.waitForSelector('[data-testid=sheet-souvenir]');
  // Les vignettes (et leur durée) arrivent une par une : on attend les deux, on ne compte pas tout de suite.
  await A.page.waitForFunction(() => document.querySelectorAll('[data-testid=souvenir-photo-ligne] [data-testid=video-duree]').length === 2, null, { timeout: TIMEOUT });
  await A.page.fill('[data-testid=souvenir-titre]', 'Premiers pas !');
  await A.page.locator('[data-testid=souvenir-legende]').nth(2).fill('Encore une fois');
  await A.page.locator('[data-testid=souvenir-couverture]').nth(1).click();
  await A.page.click('[data-testid=souvenir-save]');
  let apres;
  for (const fin = Date.now() + TIMEOUT; Date.now() < fin; await new Promise((r) => setTimeout(r, 200))) {
    apres = await lire();
    if (apres.titre === 'Premiers pas !') break;
  }
  const [p, v1, v2] = avant.photos;
  assert.deepEqual(apres, { ...avant, titre: 'Premiers pas !', couverture: v1.id, photos: [p, v1, { ...v2, legende: 'Encore une fois' }] });
  assert.equal(fichiers.sent.length, envois); // rien n'est renvoyé
  // La garde : la vidéo en couverture dans le fil, avec sa durée.
  await G.page.click('[data-testid=action-plus]');
  await G.page.click('[data-testid=plus-journal]');
  await card(G.page, 'Premiers pas !').locator(`[data-testid=souvenir-vignette][data-photo="${v1.id}"] [data-testid=video-duree]`).waitFor({ timeout: TIMEOUT });
  await G.page.screenshot({ path: `${SHOTS}video-journal-pixel7-jour.png` });
});

// supabase-js ignore son option contentType pour un Blob : c'est le type du Blob qui part. Le bucket
// n'accepte que « video/mp4 », alors qu'un encodeur peut donner « video/mp4; codecs=… ».
test('envoi réel : enregistrée « video/mp4 » exactement, puis lue par l\'autre téléphone', { skip: SIMULE && 'bucket simulé' }, async () => {
  const chemin = await A.page.evaluate(async ([b64, mini64, hh, bebe]) => {
    const js = (f) => import(new URL(`js/${f}`, document.baseURI).href);
    const [souvenirs, sync, calc] = await Promise.all([js('souvenirs.js'), js('sync.js'), js('calc.js')]);
    const blob = (x, type) => new Blob([Uint8Array.from(atob(x), (c) => c.charCodeAt(0))], { type });
    const id = crypto.randomUUID();
    const p = { id: crypto.randomUUID(), type: 'video', duree: 4, legende: 'Vraiment envoyée', v: new Date().toISOString() };
    p.path = calc.souvenirVideoPath(hh, id, p.id);
    const fichiers = { ...p, full: blob(b64, 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"'), mini: blob(mini64, 'image/jpeg') };
    await souvenirs.saveWithPhotos(id, [fichiers], () => sync.save({ id, baby_id: bebe, type: 'souvenir', started_at: p.v, data: calc.withPhotos({ titre: 'Envoi réel' }, [p]) }));
    return p.path;
  }, [film.toString('base64'), mini.toString('base64'), TEST_HOUSEHOLD, baby.id]);
  const headers = { apikey: SUPABASE_KEY, Authorization: `Bearer ${env.garde.access_token}`, 'Content-Type': 'application/json' };
  const nom = chemin.split('/')[1];
  let fichier;
  for (const fin = Date.now() + TIMEOUT; !fichier && Date.now() < fin; await new Promise((r) => setTimeout(r, 300))) {
    const res = await fetch(`${SUPABASE_URL}/storage/v1/object/list/souvenirs-videos`, { method: 'POST', headers, body: JSON.stringify({ prefix: TEST_HOUSEHOLD, limit: 10, search: nom }) });
    fichier = (await res.json()).find((f) => f.name === nom);
  }
  assert.ok(fichier, 'la vidéo n\'est pas arrivée sur le serveur');
  assert.deepEqual([fichier.metadata.mimetype, fichier.metadata.size], ['video/mp4', film.length]);
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/authenticated/souvenirs-videos/${chemin}`, { headers });
  assert.deepEqual([res.status, res.headers.get('content-type')], [200, 'video/mp4']);
  assert.ok(film.equals(Buffer.from(await res.arrayBuffer())), 'le fichier relu est différent');
  // L'autre téléphone la reçoit et la lit.
  await ouvrirSouvenir(G.page, 'Envoi réel', 1);
  await G.page.waitForSelector('[data-testid=souvenir-photo][data-state=ok]', { timeout: TIMEOUT });
  await G.page.click('[data-testid=souvenir-photo]');
  await seLit(G.page);
  assert.deepEqual([await couleur(G.page, 0.25, 0.2), await couleur(G.page, 0.75, 0.8)], ['rouge', 'jaune']);
  assert.equal(await G.page.textContent('[data-testid=photo-legende]'), 'Vraiment envoyée');
  await G.page.keyboard.press('Escape');
  await G.page.keyboard.press('Escape');
});

test('hors ligne : une vidéo déjà vue se lit ; une autre dit pourquoi, puis se lit au retour du réseau', async () => {
  await ouvrirSouvenir(G.page, 'Premiers pas', 3);
  await G.page.waitForFunction(() => document.querySelectorAll('[data-testid=souvenir-photo][data-state=ok]').length === 3, null, { timeout: TIMEOUT });
  await G.ctx.setOffline(true);
  await G.page.locator('[data-testid=souvenir-photo]').nth(1).click();
  await seLit(G.page);
  await balayer(G.page, -160);
  await attendre(G.page, 'prete');
  await G.page.click('[data-testid=video-lire]');
  await verifierProbleme(G.page, /Pas de réseau/, 'Encore une fois');
  await G.page.screenshot({ path: `${SHOTS}video-sans-reseau-pixel7-jour.png` });
  await G.ctx.setOffline(false);
  await G.page.click('[data-testid=video-reessayer]');
  await seLit(G.page);
  await G.page.keyboard.press('Escape');
  await G.page.keyboard.press('Escape');
  await waitStatus(G.page, 'Synchronisé');
});

test('illisible, sans image, ou pas encore arrivée : message, légende et vignette, jamais un écran noir', async () => {
  const sonSeul = await G.page.evaluate(async () => {
    const M = await import(new URL('vendor/mediabunny.js', document.baseURI).href);
    const target = new M.BufferTarget();
    const out = new M.Output({ format: new M.Mp4OutputFormat(), target });
    const a = new M.AudioBufferSource({ codec: 'aac', quality: new M.Quality({ bitrate: 128000 }) });
    out.addAudioTrack(a);
    await out.start();
    await a.add(new AudioBuffer({ length: 96000, numberOfChannels: 1, sampleRate: 48000 }));
    await out.finalize();
    return btoa(String.fromCharCode(...new Uint8Array(target.buffer)));
  });
  const s = await souvenirServeur('Vidéos difficiles', [
    { type: 'video', duree: 5, legende: 'Abîmée', mini, fichier: Buffer.from("ceci n'est pas une vidéo") },
    { type: 'video', duree: 2, legende: 'Son seul', mini, fichier: Buffer.from(sonSeul, 'base64') },
    { type: 'video', duree: 9, legende: 'En route', mini },
  ]);
  await ouvrirSouvenir(G.page, 'Vidéos difficiles', 3);
  await G.page.waitForFunction(() => document.querySelectorAll('[data-testid=souvenir-photo][data-state=ok]').length === 3, null, { timeout: TIMEOUT });
  await G.page.locator('[data-testid=souvenir-photo]').first().click();
  await verifierProbleme(G.page, /ne se lit pas sur ce téléphone/, 'Abîmée');
  await G.page.screenshot({ path: `${SHOTS}video-illisible-pixel7-jour.png` });
  // Abîmée sur le serveur aussi : « Réessayer » la redemande, et le dit encore.
  await reessayerEnVain(G.page, /ne se lit pas sur ce téléphone/, 'Abîmée');
  assert.equal(fichiers.read.filter((p) => p === s.chemin(0)).length, 2);
  await balayer(G.page, -160);
  await attendre(G.page, 'prete');
  await G.page.click('[data-testid=video-lire]');
  await verifierProbleme(G.page, /ne se lit pas sur ce téléphone/, 'Son seul');
  await balayer(G.page, -160);
  await attendre(G.page, 'prete'); // le message ne suit pas sur la suivante
  await G.page.click('[data-testid=video-lire]');
  await verifierProbleme(G.page, /pas encore arrivée/, 'En route');
  await balayer(G.page, 0, 220); // vers le bas : on ferme, message compris
  await G.page.waitForSelector(viewer, { state: 'detached' });
  await G.page.keyboard.press('Escape');
});

// Jamais de fichier remplacé sur le serveur, l'app ne le fait pas (chaque vidéo a son propre nom) : le
// cache de Supabase servirait l'ancien pendant une minute environ.
test('copie abîmée sur le téléphone : message, puis « Réessayer » la retélécharge et la lit', async () => {
  const s = await souvenirServeur('Copie abîmée', [{ type: 'video', duree: 4, legende: 'Abîmée ici', mini, fichier: film }]);
  const telechargee = () => fichiers.read.filter((p) => p === s.chemin(0)).length;
  await ouvrirSouvenir(G.page, 'Copie abîmée', 1);
  await G.page.waitForSelector('[data-testid=souvenir-photo][data-state=ok]', { timeout: TIMEOUT });
  await G.page.click('[data-testid=souvenir-photo]');
  await seLit(G.page);
  await G.page.keyboard.press('Escape');
  const cle = `souvenir:${s.id}_${s.photos[0].id}:${s.photos[0].v}:full`;
  assert.ok(await abimerCopie(G.page, cle) > 1000, 'la vidéo devait être gardée sur le téléphone');
  await G.page.click('[data-testid=souvenir-photo]');
  await verifierProbleme(G.page, /ne se lit pas sur ce téléphone/, 'Abîmée ici');
  assert.equal(telechargee(), 1); // c'est bien la copie du téléphone qui a été lue
  await G.page.click('[data-testid=video-reessayer]');
  await seLit(G.page);
  assert.equal(telechargee(), 2);
  await G.page.keyboard.press('Escape');
  // La bonne copie a remplacé l'abîmée : relue sans rien retélécharger.
  await G.page.click('[data-testid=souvenir-photo]');
  await seLit(G.page);
  assert.equal(telechargee(), 2);
  await G.page.keyboard.press('Escape');
  await G.page.keyboard.press('Escape');
});

test('pas encore arrivée : message, puis « Réessayer » la lit dès qu\'elle est là', async () => {
  const s = await souvenirServeur('En chemin', [{ type: 'video', duree: 4, legende: 'Bientôt là', mini }]);
  await ouvrirSouvenir(G.page, 'En chemin', 1);
  await G.page.waitForSelector('[data-testid=souvenir-photo][data-state=ok]', { timeout: TIMEOUT });
  await G.page.click('[data-testid=souvenir-photo]');
  await verifierProbleme(G.page, /pas encore arrivée/, 'Bientôt là');
  await reessayerEnVain(G.page, /pas encore arrivée/, 'Bientôt là');
  await fichiers.put(env.parent, s.chemin(0), film);
  await G.page.click('[data-testid=video-reessayer]');
  await seLit(G.page);
  await G.page.keyboard.press('Escape');
  await G.page.keyboard.press('Escape');
});

test('place sur le téléphone : au-delà de 60 Mo, les moins récemment vues s\'effacent', async () => {
  const s = await souvenirServeur('Encore une', [{ type: 'video', duree: 4, legende: '', mini, fichier: film }]);
  const avant = await meta(G.page, 'souvenirs:videos');
  assert.ok(avant.length >= 3);
  // Comme si deux vieilles vidéos occupaient déjà la place.
  const vieilles = [['souvenir:vieille1:v:full', 30], ['souvenir:vieille2:v:full', 31]];
  for (const [key] of vieilles) await meta(G.page, key, { type: 'video/mp4', buf: null });
  await meta(G.page, 'souvenirs:videos', [...vieilles.map(([key, mo], i) => ({ key, bytes: mo * 1048576, seen: i + 1 })), ...avant]);
  await ouvrirSouvenir(G.page, 'Encore une', 1);
  await G.page.waitForSelector('[data-testid=souvenir-photo][data-state=ok]', { timeout: TIMEOUT });
  await G.page.click('[data-testid=souvenir-photo]');
  await seLit(G.page);
  const apres = (await meta(G.page, 'souvenirs:videos')).map((x) => x.key);
  assert.ok(!apres.includes(vieilles[0][0]) && apres.includes(vieilles[1][0]), apres.join('\n'));
  assert.ok(apres.some((k) => k.includes(s.id)));
  assert.equal(await meta(G.page, vieilles[0][0]), null);
  await G.page.keyboard.press('Escape');
  await G.page.keyboard.press('Escape');
  await meta(G.page, 'souvenirs:videos', (await meta(G.page, 'souvenirs:videos')).filter((x) => x.key !== vieilles[1][0]));
});

test('Journal : photos et vidéos comptées ensemble ; iPhone 13 et Pixel 7, jour et nuit', async () => {
  for (const [x, nom] of [[A, 'iphone13'], [G, 'pixel7']]) {
    await ouvrirSouvenir(x.page, 'Premiers pas', 3);
    await x.page.waitForFunction(() => document.querySelectorAll('[data-testid=souvenir-photo][data-state=ok]').length === 3, null, { timeout: TIMEOUT });
    await x.page.waitForFunction(() => /\d+ photos? · \d+ vidéos? · .+ sur 1 Go/.test(document.querySelector('[data-testid=journal-place]')?.textContent.replace(/\u00a0/g, ' ')), null, { timeout: TIMEOUT });
    for (const theme of ['jour', 'nuit']) {
      await x.page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await checkLayout(x.page, `souvenir avec vidéos ${nom} ${theme}`);
      if (theme === 'nuit') await checkNoWhite(x.page, `souvenir avec vidéos ${nom}`);
      await x.page.screenshot({ path: `${SHOTS}video-grille-${nom}-${theme}.png` });
    }
    await x.page.locator('[data-testid=souvenir-photo]').nth(1).click();
    await seLit(x.page);
    await x.page.click('[data-testid=video-lire]', { force: true });
    await attendre(x.page, 'pause');
    await x.page.waitForTimeout(250);
    await x.page.screenshot({ path: `${SHOTS}video-pause-${nom}-nuit.png` });
    await x.page.evaluate(() => { document.documentElement.dataset.theme = 'jour'; });
    await x.page.keyboard.press('Escape');
    await x.page.keyboard.press('Escape');
  }
});
