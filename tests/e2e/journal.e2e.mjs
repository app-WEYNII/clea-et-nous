// Clea & Nous — V3, bloc E : souvenirs. A : parent (iPhone 13) ; G : garde (Pixel 7).
// Foyer « TEST e2e » uniquement. La date de naissance du bébé de test est réglée au début
// (il y a 22 jours : « 3 semaines ») puis remise dans son état d'origine.
// - « + › Souvenir » : première fois en un tap, texte, photo compressée ; toast ; le souvenir
//   et sa photo arrivent sur le serveur, l'autre téléphone les voit (photo comprise) ;
// - la garde lit, répond et réagit ; elle ne modifie pas le souvenir d'un parent ;
// - hors ligne : souvenir et photo partent au retour du réseau, dans cet ordre ;
// - plusieurs photos : 3 photos légendées choisies ensemble hors ligne, envoyées au retour du
//   réseau, vues par la garde (grille, plein écran, balayage) ; ajout, légende et retrait en
//   modifiant ; 20 au plus ; une photo refusée n'arrête pas les autres ;
// - photos rangées au doigt (vrais événements tactiles) et couverture choisie : vues par la garde
//   dans la grille, le plein écran et le fil ; « Monter / Descendre », clavier ; défilement
//   automatique avec 20 photos ; souvenir modifié ailleurs pendant la saisie ;
// - ancien format (photo_path) : une photo déjà en attente part, le souvenir se lit et se
//   modifie sans que ses données soient réécrites ; elle se déplace et devient couverture aussi ;
// - un souvenir daté d'avant, dans le fil (ordre, âge) ; rien dans les totaux ; étoile dans la
//   journée ; repère dans le calendrier ;
// - captures iPhone 13 et Pixel 7, jour et nuit.
// Les photos de test restent dans le bucket (aucune suppression permise) : quelques Ko par passage.
// Les vidéos ont leur propre fichier : videos.e2e.mjs.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, waitStatus, waitRealtime, waitSettled,
  checkLayout, checkNoWhite, waitLocal, localEvent, finger, TEST_HOUSEHOLD, TIMEOUT, SHOTS,
} from './helpers.mjs';
import { photoStorage } from './storage-simule.mjs';

let env, A, G, baby, fiche;
const photos = photoStorage();
const onServer = (q) => rest(env.parent, `events?household_id=eq.${TEST_HOUSEHOLD}&type=eq.souvenir&deleted_at=is.null&${q}`);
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
const waitText = (page, sel, re) => page.waitForFunction(
  ([s, src]) => [...document.querySelectorAll(s)].some((el) => new RegExp(src).test((el.textContent || '').replace(/\u00a0/g, ' '))),
  [sel, re.source], { timeout: TIMEOUT });
const parisDate = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(Date.now() + n * 86_400_000));
const openPlus = async (page) => { await page.click('[data-testid=action-plus]'); await page.waitForSelector('[data-testid=sheet-plus]'); };

/** Photo de test (JPEG fabriqué par le navigateur, ~1200 × 800 ou 800 × 1200) : une silhouette. */
async function testPhoto(page, hue, portrait = false) {
  const b64 = await page.evaluate(([h, p]) => {
    const c = document.createElement('canvas');
    c.width = p ? 800 : 1200; c.height = p ? 1200 : 800;
    const g = c.getContext('2d');
    const bg = g.createLinearGradient(0, 0, 0, c.height);
    bg.addColorStop(0, `hsl(${h} 45% 78%)`); bg.addColorStop(1, `hsl(${h} 45% 58%)`);
    g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height);
    const x = c.width / 2; const y = c.height * 0.42;
    g.fillStyle = `hsl(${(h + 180) % 360} 35% 38%)`; g.beginPath(); g.ellipse(x, c.height, 300, c.height - y - 120, 0, Math.PI, 0); g.fill();
    g.fillStyle = 'hsl(26 45% 72%)'; g.beginPath(); g.arc(x, y, 150, 0, Math.PI * 2); g.fill();
    return c.toDataURL('image/jpeg', 0.9).split(',')[1];
  }, [hue, portrait]);
  return { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(b64, 'base64') };
}

/** Choisit des photos dans la saisie ouverte et remplit leurs légendes (à la suite de celles déjà là). */
async function pickPhotos(page, files, legendes = []) {
  const before = await page.locator('[data-testid=souvenir-photo-ligne]').count();
  await page.setInputFiles('[data-testid=souvenir-photo-input]', files);
  await page.waitForFunction((n) => document.querySelectorAll('[data-testid=souvenir-photo-ligne]').length === n
    && !document.querySelector('[data-testid=souvenir-save]').disabled, before + files.length, { timeout: TIMEOUT });
  for (const [i, l] of legendes.entries()) if (l) await page.locator('[data-testid=souvenir-legende]').nth(before + i).fill(l);
}

/** Glisse le doigt depuis le milieu de la photo en plein écran. */
async function swipe(page, dx, dy = 0) {
  const { width, height } = page.viewportSize();
  await page.mouse.move(width / 2, height / 2);
  await page.mouse.down();
  await page.mouse.move(width / 2 + dx / 2, height / 2 + dy / 2, { steps: 4 });
  await page.mouse.move(width / 2 + dx, height / 2 + dy, { steps: 4 });
  await page.mouse.up();
}
// ---------- ranger les photos dans la saisie ----------
const LIGNE = '[data-testid=souvenir-photo-ligne]';
/** Les photos à l'écran, dans l'ordre : leurs légendes, la couverture marquée d'une étoile. */
const rangees = (page) => page.evaluate((sel) => [...document.querySelectorAll(sel)].map((r) => r.querySelector('[data-testid=souvenir-legende]').value
  + (r.querySelector('[data-testid=souvenir-couverture]').getAttribute('aria-pressed') === 'true' ? ' ★' : '')), LIGNE);
/** Milieu de la poignée de la ligne n. */
const poignee = async (page, n) => {
  const b = await page.locator('[data-testid=souvenir-poignee]').nth(n).boundingBox();
  return [b.x + b.width / 2, b.y + b.height / 2];
};
/** Glisse au doigt la ligne `from` sur la place `to` (les deux visibles à l'écran). */
async function ranger(page, from, to) {
  const f = await finger(page);
  const [x, y] = await poignee(page, from);
  const [, y2] = await poignee(page, to);
  await f.down(x, y);
  await f.to(x, y2 + Math.sign(to - from) * 6, 12);
  await f.up();
}
const modifierSouvenir = async (page, titre) => {
  await openSouvenirs(page);
  await card(page, titre).click();
  await page.click('[data-testid=souvenir-modifier]');
  await page.waitForSelector('[data-testid=sheet-souvenir]');
  await page.waitForTimeout(250); // fin de l'animation d'ouverture : les poignées sont à leur place
};
/** Photo de couverture affichée dans le fil (id, ou « photo_path » pour l'ancien format). */
const couvertureDuFil = (page, titre) => card(page, titre).locator('[data-testid=souvenir-vignette]').getAttribute('data-photo');
const legendesLues = (page) => page.waitForFunction((n) => document.querySelectorAll('[data-testid=souvenir-photo]').length === n, 3, { timeout: TIMEOUT })
  .then(() => page.locator('[data-testid=souvenir-legende-lue]').allTextContents());

const viewer = '[data-testid=photo-plein-ecran]';
const waitViewer = (page, compteur, legende) => page.waitForFunction(
  ([c, l]) => document.querySelector('[data-testid=photo-compteur]')?.textContent === c && document.querySelector('[data-testid=photo-legende]')?.textContent === l
    && document.querySelector('[data-testid=photo-grande]')?.naturalWidth > 0,
  [compteur, legende], { timeout: TIMEOUT });

/** Photos de souvenirs qui attendent encore sur un téléphone. */
const pendingPhotos = (page) => page.evaluate(async () => {
  const db = await new Promise((r) => { const q = indexedDB.open('clea-et-nous'); q.onsuccess = () => r(q.result); });
  return new Promise((r) => { const q = db.transaction('meta').objectStore('meta').get('souvenirs:envoi'); q.onsuccess = () => { db.close(); r(q.result?.value || []); }; });
});
async function waitPhotosSent(page) {
  const deadline = Date.now() + TIMEOUT * 2;
  while ((await pendingPhotos(page)).length) {
    assert.ok(Date.now() < deadline, 'des photos attendent toujours');
    await new Promise((r) => setTimeout(r, 150));
  }
}

/** « + » › Souvenir, remplit et enregistre. */
async function addSouvenir(page, { suggestion = null, titre = null, texte = '', date = null, photos: files = [], legendes = [] }) {
  await openPlus(page);
  await page.click('[data-testid=plus-souvenir]');
  await page.waitForSelector('[data-testid=sheet-souvenir]');
  if (suggestion) await page.locator('[data-testid=souvenir-suggestion]', { hasText: suggestion }).click();
  if (titre != null) await page.fill('[data-testid=souvenir-titre]', titre);
  if (texte) await page.fill('[data-testid=souvenir-texte]', texte);
  if (date) await page.fill('[data-testid=souvenir-date]', date);
  if (files.length) await pickPhotos(page, files, legendes);
  await page.click('[data-testid=souvenir-save]');
}

const openSouvenirs = async (page) => {
  await page.click('[data-testid=action-souvenirs]');
  await page.waitForSelector('[data-testid=screen-souvenirs]');
};
const card = (page, titre) => page.locator('[data-testid=souvenir]', { hasText: titre });

before(async () => {
  env = await setup();
  await cleanTestHousehold(env.parent, env.garde);
  [baby] = await rest(env.parent, `babies?household_id=eq.${TEST_HOUSEHOLD}&select=id,birth_at&order=created_at`);
  fiche = { birth_at: baby.birth_at };
  await restWrite(env.parent, 'PATCH', `babies?id=eq.${baby.id}`, { birth_at: new Date(Date.now() - 22 * 86_400_000).toISOString() });
  A = await openApp(env, env.parent, 'A', { device: devices['iPhone 13'], prepare: photos.install });
  G = await openApp(env, env.garde, 'G', { device: devices['Pixel 7'], prepare: photos.install });
  for (const x of [A, G]) await waitRealtime(x.page);
});

after(async () => {
  if (env?.parent) {
    await cleanTestHousehold(env.parent, env.garde).catch(() => {});
    if (baby) await restWrite(env.parent, 'PATCH', `babies?id=eq.${baby.id}`, fiche).catch(() => {});
  }
  await env?.browser?.close();
  await env?.server?.close();
});

test('titre obligatoire ; rien n\'est enregistré sans titre', async () => {
  await addSouvenir(A.page, { titre: '   ' });
  await waitText(A.page, '[data-testid=souvenir-erreur]', /Donne un titre/);
  await A.page.keyboard.press('Escape');
  assert.equal((await onServer('select=id')).length, 0);
});

test('le parent note un premier sourire avec photo ; la garde le voit, photo comprise', async () => {
  await addSouvenir(A.page, { suggestion: 'Premier sourire', texte: 'Au réveil, en regardant Papa.', photos: [await testPhoto(A.page, 30)] });
  await waitText(A.page, '[data-testid=toast-text]', /Souvenir enregistré · Premier sourire/);
  const [row] = await untilServer('select=id,data,created_by', (r) => r.length === 1);
  assert.equal(row.data.titre, 'Premier sourire');
  assert.equal(row.data.texte, 'Au réveil, en regardant Papa.');
  assert.equal(row.data.photos.length, 1);
  assert.deepEqual(Object.keys(row.data.photos[0]).sort(), ['id', 'v']); // sans légende, pas de clé
  assert.equal(row.data.photo_path, undefined);

  // Chez la garde : dans la liste, l'âge, et la vignette téléchargée (photo bien envoyée).
  await openSouvenirs(G.page);
  await waitText(G.page, '[data-testid=souvenir-age]', /^\S.* a 3 semaines$/); // d'aujourd'hui
  await G.page.waitForSelector(`[data-testid=souvenir][data-id="${row.id}"] [data-testid=souvenir-vignette][data-state=ok]`, { timeout: TIMEOUT * 2 });
  // Taille réelle des fichiers envoyés : sous les plafonds (vignette 40 Ko, photo 300 Ko).
  const sizes = await G.page.evaluate(async (id) => {
    const db = await new Promise((r) => { const q = indexedDB.open('clea-et-nous'); q.onsuccess = () => r(q.result); });
    const all = await new Promise((r) => { const q = db.transaction('meta').objectStore('meta').getAll(); q.onsuccess = () => r(q.result); });
    return all.filter((x) => x.key.startsWith(`souvenir:${id}_`)).map((x) => [x.key.split(':').pop(), x.value.buf.byteLength]);
  }, row.id);
  assert.ok(sizes.length > 0);
  for (const [kind, n] of sizes) assert.ok(n <= (kind === 'mini' ? 40 : 300) * 1024, `${kind} : ${n} octets`);

  // Ouvert : grande photo, texte complet ; pas de « Modifier » pour la garde ; elle répond et réagit.
  await card(G.page, 'Premier sourire').click();
  await G.page.waitForSelector('[data-testid=sheet-fil]');
  await G.page.waitForSelector('[data-testid=souvenir-photo][data-state=ok]', { timeout: TIMEOUT * 2 });
  await waitText(G.page, '[data-testid=souvenir-texte-complet]', /Au réveil, en regardant Papa\./);
  assert.equal(await G.page.locator('[data-testid=souvenir-modifier]').count(), 0);
  await G.page.fill('[data-testid=reponse-texte]', 'Quel bonheur !');
  await G.page.click('[data-testid=reponse-envoyer]');
  await G.page.locator('[data-testid=react-pick][data-emoji="❤️"]').click();
  await waitSettled(G.page, (events, id) => events.some((e) => e.type === 'reponse' && e.data?.cible === id), row.id);
  await G.page.keyboard.press('Escape');

  // Chez le parent : la réponse et la réaction dans le fil du journal.
  await openSouvenirs(A.page);
  await waitText(A.page, `[data-testid=souvenir][data-id="${row.id}"]`, /❤️ 1 · 1 réponse/);
  await A.page.click('[data-testid=screen-back]');
});

test('la garde, hors ligne : souvenir et photo partent au retour du réseau', async () => {
  await G.page.click('[data-testid=screen-back]');
  await G.ctx.setOffline(true);
  await addSouvenir(G.page, { titre: 'Premier bain chez Papi', photos: [await testPhoto(G.page, 200)] });
  await waitText(G.page, '[data-testid=toast-text]', /Souvenir enregistré · Premier bain chez Papi/);
  // Hors ligne, ce téléphone l'affiche déjà avec sa photo (copie locale).
  await openSouvenirs(G.page);
  await G.page.waitForSelector('[data-testid=souvenir] [data-testid=souvenir-vignette][data-state=ok]');
  assert.equal((await onServer(`created_by=eq.${env.garde.user.id}&select=id`)).length, 0);

  await G.ctx.setOffline(false);
  const [row] = await untilServer(`created_by=eq.${env.garde.user.id}&select=id,data`, (r) => r.length === 1);
  assert.equal(row.data.photos.length, 1);
  // Le parent finit par recevoir la photo (envoyée après la ligne).
  await openSouvenirs(A.page);
  await A.page.waitForSelector(`[data-testid=souvenir][data-id="${row.id}"] [data-testid=souvenir-vignette][data-state=ok]`, { timeout: TIMEOUT * 3 });
  await A.page.click('[data-testid=screen-back]');
  await G.page.click('[data-testid=screen-back]');
});

test('Premier Noël : 3 photos légendées, hors ligne puis retour du réseau, vues par la garde', async () => {
  await A.ctx.setOffline(true);
  // Les étapes de la préparation (« 1 sur 3 »…), relevées au passage.
  await A.page.evaluate(() => {
    window.__etapes = [];
    new MutationObserver(() => {
      const s = document.querySelector('[data-testid=souvenir-photo-preparation]:not([hidden])')?.textContent;
      if (s && window.__etapes.at(-1) !== s) window.__etapes.push(s);
    }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
  });
  await addSouvenir(A.page, {
    suggestion: 'Premier Noël', texte: 'Toute la famille autour du sapin.',
    photos: [await testPhoto(A.page, 10, true), await testPhoto(A.page, 130), await testPhoto(A.page, 260, true)],
    legendes: ['Grand-père', 'Tata', 'Mamie et Cléa'],
  });
  await waitText(A.page, '[data-testid=toast-text]', /Souvenir enregistré · Premier Noël/);
  assert.deepEqual(await A.page.evaluate(() => window.__etapes), [1, 2, 3].map((n) => `Préparation des photos : ${n} sur 3`));

  // Hors ligne : ce téléphone a tout ; rien n'est parti.
  await openSouvenirs(A.page);
  await card(A.page, 'Premier Noël').locator('[data-testid=souvenir-vignette][data-state=ok]').waitFor({ timeout: TIMEOUT });
  assert.equal((await card(A.page, 'Premier Noël').locator('[data-testid=souvenir-nb-photos]').textContent()).replace(/\u00a0/g, ' '), '3 photos');
  await A.page.click('[data-testid=screen-back]');
  assert.equal((await pendingPhotos(A.page)).length, 3);
  assert.equal((await onServer('data->>titre=eq.Premier Noël&select=id')).length, 0);

  await A.ctx.setOffline(false);
  const [row] = await untilServer('data->>titre=eq.Premier Noël&select=id,data', (r) => r.length === 1);
  assert.deepEqual(row.data.photos.map((p) => p.legende), ['Grand-père', 'Tata', 'Mamie et Cléa']);
  assert.equal(row.data.photo_path, undefined);
  await waitPhotosSent(A.page);
  const mine = photos.sent.filter((p) => p.includes(row.id));
  assert.deepEqual(mine, row.data.photos.flatMap((p) => ['_mini', ''].map((m) => `${TEST_HOUSEHOLD}/${row.id}_${p.id}${m}.jpg`))); // une fois chacune, dans l'ordre

  // La garde : couverture et « 3 photos », puis la grille et ses légendes.
  await openSouvenirs(G.page);
  const c = card(G.page, 'Premier Noël');
  await c.locator('[data-testid=souvenir-vignette][data-state=ok]').waitFor({ timeout: TIMEOUT * 3 });
  await c.click();
  await G.page.waitForFunction(() => document.querySelectorAll('[data-testid=souvenir-photo][data-state=ok]').length === 3, null, { timeout: TIMEOUT * 2 });
  assert.deepEqual(await G.page.locator('[data-testid=souvenir-legende-lue]').allTextContents(), ['Grand-père', 'Tata', 'Mamie et Cléa']);
  assert.equal(await G.page.locator('[data-testid=souvenir-modifier]').count(), 0);

  // Plein écran : légende, balayage, bouts de la série, boutons, clavier.
  await G.page.locator('[data-testid=souvenir-photo]').nth(1).click();
  await waitViewer(G.page, '2 / 3', 'Tata');
  await swipe(G.page, -160);
  await waitViewer(G.page, '3 / 3', 'Mamie et Cléa');
  await swipe(G.page, -160); // déjà la dernière : on y reste
  await waitViewer(G.page, '3 / 3', 'Mamie et Cléa');
  assert.ok(await G.page.locator('[data-testid=photo-suivante]').isDisabled());
  await swipe(G.page, 160);
  await waitViewer(G.page, '2 / 3', 'Tata');
  await swipe(G.page, 30); // trop court : rien
  await waitViewer(G.page, '2 / 3', 'Tata');
  await G.page.click('[data-testid=photo-precedente]');
  await waitViewer(G.page, '1 / 3', 'Grand-père');
  await G.page.keyboard.press('ArrowRight');
  await waitViewer(G.page, '2 / 3', 'Tata');
  await swipe(G.page, 0, 200); // vers le bas : on ferme
  await G.page.waitForSelector(viewer, { state: 'detached' });
  await G.page.locator('[data-testid=souvenir-photo]').first().click();
  await waitViewer(G.page, '1 / 3', 'Grand-père');
  await G.page.keyboard.press('Escape'); // ferme la photo, pas le souvenir dessous
  await G.page.waitForSelector(viewer, { state: 'detached' });
  assert.ok(await G.page.isVisible('[data-testid=sheet-fil]'));
  await G.page.keyboard.press('Escape');
  await G.page.click('[data-testid=screen-back]');
});

test('modifier un souvenir : une photo ajoutée, une légende changée, une photo retirée', async () => {
  const [avant] = await onServer('data->>titre=eq.Premier Noël&select=id,data');
  await openSouvenirs(A.page);
  await card(A.page, 'Premier Noël').click();
  await A.page.click('[data-testid=souvenir-modifier]');
  await A.page.waitForSelector('[data-testid=sheet-souvenir]');
  assert.deepEqual(await A.page.locator('[data-testid=souvenir-legende]').evaluateAll((els) => els.map((e) => e.value)), ['Grand-père', 'Tata', 'Mamie et Cléa']);
  await A.page.locator('[data-testid=souvenir-legende]').nth(1).fill('Tata Julie');
  await A.page.locator('[data-testid=souvenir-photo-retirer]').nth(2).click();
  await pickPhotos(A.page, [await testPhoto(A.page, 50)], ['Le sapin']);
  await A.page.click('[data-testid=souvenir-save]');
  const [row] = await untilServer(`id=eq.${avant.id}&select=data`, (r) => r[0]?.data.photos.at(-1).legende === 'Le sapin');
  assert.deepEqual(row.data.photos.map((p) => p.legende), ['Grand-père', 'Tata Julie', 'Le sapin']);
  assert.deepEqual(row.data.photos.slice(0, 2).map((p) => [p.id, p.v]), avant.data.photos.slice(0, 2).map((p) => [p.id, p.v])); // photos gardées : ni renvoyées ni renommées
  await waitPhotosSent(A.page);
  assert.equal(photos.sent.filter((p) => p.includes(avant.data.photos[0].id)).length, 2);
  await A.page.click('[data-testid=screen-back]');
  // Un souvenir ouvert ne se redessine pas : la garde doit avoir reçu le changement AVANT de l'ouvrir.
  await waitSettled(G.page, (events, i) => events.some((e) => e.id === i && e.data.photos?.at(-1)?.legende === 'Le sapin'), avant.id);
  await openSouvenirs(G.page);
  await card(G.page, 'Premier Noël').click();
  await G.page.waitForFunction(() => [...document.querySelectorAll('[data-testid=souvenir-legende-lue]')].map((e) => e.textContent).join() === 'Grand-père,Tata Julie,Le sapin', null, { timeout: TIMEOUT });
  await G.page.waitForFunction(() => document.querySelectorAll('[data-testid=souvenir-photo][data-state=ok]').length === 3, null, { timeout: TIMEOUT * 2 });
  await G.page.keyboard.press('Escape');
  await G.page.click('[data-testid=screen-back]');
});

test('photos rangées au doigt et couverture choisie, vues par la garde', async () => {
  const [avant] = await onServer('data->>titre=eq.Premier Noël&select=id,data');
  const [pere, tata, sapin] = avant.data.photos;
  const envois = photos.sent.length;
  await modifierSouvenir(A.page, 'Premier Noël');
  assert.deepEqual(await rangees(A.page), ['Grand-père ★', 'Tata Julie', 'Le sapin']); // par défaut, la première
  await A.page.locator(LIGNE).nth(2).scrollIntoViewIfNeeded();
  await A.page.locator('[data-testid=souvenir-couverture]').nth(2).tap();
  assert.deepEqual(await rangees(A.page), ['Grand-père', 'Tata Julie', 'Le sapin ★']);
  const defile = () => A.page.evaluate(() => document.querySelector('.sheet').scrollTop);
  const y0 = await defile();
  await ranger(A.page, 0, 2);
  assert.deepEqual(await rangees(A.page), ['Tata Julie', 'Le sapin ★', 'Grand-père']); // la couverture suit sa photo
  assert.ok(Math.abs(await defile() - y0) <= 60, 'la feuille ne défile pas avec le doigt');
  assert.equal(await A.page.locator('[data-testid=souvenir-monter]').first().isVisible(), false); // un glissement n'est pas un tap
  await A.page.click('[data-testid=souvenir-save]');
  const [row] = await untilServer(`id=eq.${avant.id}&select=data`, (r) => r[0]?.data.couverture);
  assert.deepEqual(row.data, { ...avant.data, photos: [tata, sapin, pere], couverture: sapin.id });
  await waitPhotosSent(A.page);
  assert.equal(photos.sent.length, envois); // rien n'est renvoyé
  await A.page.click('[data-testid=screen-back]');

  // La garde : la couverture dans le fil, l'ordre dans la grille et en plein écran.
  await openSouvenirs(G.page);
  await G.page.waitForFunction((id) => document.querySelector(`[data-testid=souvenir-vignette][data-photo="${id}"][data-state=ok]`), sapin.id, { timeout: TIMEOUT * 2 });
  assert.equal(await couvertureDuFil(G.page, 'Premier Noël'), sapin.id);
  await card(G.page, 'Premier Noël').click();
  assert.deepEqual(await legendesLues(G.page), ['Tata Julie', 'Le sapin', 'Grand-père']);
  await G.page.locator('[data-testid=souvenir-photo][data-state=ok]').first().click();
  await waitViewer(G.page, '1 / 3', 'Tata Julie');
  await swipe(G.page, -160);
  await waitViewer(G.page, '2 / 3', 'Le sapin');
  await G.page.keyboard.press('Escape');
  await G.page.keyboard.press('Escape');
  await G.page.click('[data-testid=screen-back]');
});

test('« Monter / Descendre », clavier, couverture retirée : la première la remplace ; une seule photo, rien à ranger', async () => {
  await openPlus(A.page);
  await A.page.click('[data-testid=plus-souvenir]');
  await A.page.fill('[data-testid=souvenir-titre]', 'Au zoo');
  const legendes = ['Un', 'Deux', 'Trois'];
  await pickPhotos(A.page, [await testPhoto(A.page, 20)], ['Un']);
  for (const id of ['souvenir-poignee', 'souvenir-couverture', 'souvenir-photo-aide']) assert.equal(await A.page.isVisible(`[data-testid=${id}]`), false, id);
  await pickPhotos(A.page, [await testPhoto(A.page, 120), await testPhoto(A.page, 220)], legendes.slice(1));
  assert.deepEqual(await rangees(A.page), ['Un ★', 'Deux', 'Trois']);
  await A.page.waitForTimeout(250);

  // Un tap sur la poignée ouvre les deux boutons, sous cette photo seulement.
  await A.page.locator(LIGNE).nth(2).scrollIntoViewIfNeeded();
  await A.page.locator('[data-testid=souvenir-poignee]').nth(2).tap();
  const visibles = () => A.page.locator('[data-testid=souvenir-monter]').evaluateAll((els) => els.map((e) => e.offsetParent !== null));
  assert.deepEqual(await visibles(), [false, false, true]);
  assert.ok(await A.page.locator('[data-testid=souvenir-descendre]').nth(2).isDisabled());
  await checkLayout(A.page, 'saisie, Monter / Descendre');
  await A.page.locator('[data-testid=souvenir-monter]').nth(2).tap();
  assert.deepEqual(await rangees(A.page), ['Un ★', 'Trois', 'Deux']);
  assert.deepEqual(await visibles(), [false, true, false]); // les boutons suivent la photo
  await A.page.locator('[data-testid=souvenir-monter]').nth(1).tap();
  assert.deepEqual(await rangees(A.page), ['Trois', 'Un ★', 'Deux']);
  await A.page.locator('[data-testid=souvenir-poignee]').nth(0).tap(); // refermés
  assert.deepEqual(await visibles(), [false, false, false]);
  await A.page.locator('[data-testid=souvenir-poignee]').nth(2).focus();
  await A.page.keyboard.press('ArrowUp');
  assert.deepEqual(await rangees(A.page), ['Trois', 'Deux', 'Un ★']);
  assert.equal(await A.page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Déplacer la photo 2 sur 3'); // le focus suit

  await A.page.locator('[data-testid=souvenir-photo-retirer]').nth(2).click(); // la couverture
  assert.deepEqual(await rangees(A.page), ['Trois ★', 'Deux']);
  await A.page.click('[data-testid=souvenir-save]');
  const [row] = await untilServer('data->>titre=eq.Au zoo&select=id,data', (r) => r.length === 1);
  assert.deepEqual(row.data.photos.map((p) => p.legende), ['Trois', 'Deux']);
  assert.equal('couverture' in row.data, false); // la première : rien à écrire
  await waitPhotosSent(A.page);
});

test('modifié ailleurs pendant la saisie : l\'ordre et la couverture choisis ici restent, la photo ajoutée ailleurs va à la fin', async () => {
  const [avant] = await onServer('data->>titre=eq.Au zoo&select=id,data');
  const [trois, deux] = avant.data.photos;
  await modifierSouvenir(A.page, 'Au zoo');
  await A.page.locator(LIGNE).nth(1).scrollIntoViewIfNeeded();
  await A.page.locator('[data-testid=souvenir-couverture]').nth(1).tap();
  await ranger(A.page, 1, 0);
  assert.deepEqual(await rangees(A.page), ['Deux ★', 'Trois']);
  // Pendant ce temps, une photo est ajoutée depuis un autre téléphone, et choisie en couverture.
  const autre = { id: crypto.randomUUID(), legende: 'Ailleurs', v: new Date().toISOString() };
  await restWrite(env.parent, 'PATCH', `events?id=eq.${avant.id}`, { data: { ...avant.data, texte: 'Avec les girafes.', photos: [trois, deux, autre], couverture: autre.id } });
  const deadline = Date.now() + TIMEOUT;
  while ((await localEvent(A.page, avant.id))?.data.photos.length !== 3) { assert.ok(Date.now() < deadline); await A.page.waitForTimeout(100); }
  await A.page.click('[data-testid=souvenir-save]');
  const [row] = await untilServer(`id=eq.${avant.id}&select=data`, (r) => r[0]?.data.photos[0].id === deux.id);
  assert.deepEqual(row.data.photos.map((p) => p.legende), ['Deux', 'Trois', 'Ailleurs']);
  assert.equal(row.data.couverture, undefined); // « Deux », choisie ici et en tête, l'emporte sur « Ailleurs »
  await A.page.click('[data-testid=screen-back]');
  await restWrite(env.parent, 'PATCH', `events?id=eq.${avant.id}`, { deleted_at: new Date().toISOString() });
});

test('une photo refusée par le serveur : un avis, et les autres partent', async () => {
  let refusee = null;
  photos.refuse((path) => { // la 2e photo de ce souvenir : la 1re à arriver après une photo complète
    const id = path.match(/_([0-9a-f-]{36})(_mini)?\.jpg$/)?.[1];
    const vues = [...new Set(photos.sent.slice(debut).map((p) => p.match(/_([0-9a-f-]{36})/)?.[1]))];
    if (!refusee && vues.length === 2) refusee = id;
    return id === refusee;
  });
  const debut = photos.sent.length;
  await addSouvenir(A.page, { titre: 'Au parc', photos: [await testPhoto(A.page, 90), await testPhoto(A.page, 190), await testPhoto(A.page, 290)], legendes: ['Un', 'Deux', 'Trois'] });
  await waitText(A.page, '[data-testid=notice-text]', /^Photo du souvenir non envoyée$/);
  await waitPhotosSent(A.page);
  photos.refuse(null);
  const [row] = await onServer('data->>titre=eq.Au parc&select=id,data');
  assert.equal(refusee, row.data.photos[1].id);
  const envoyees = photos.sent.slice(debut);
  assert.ok(envoyees.includes(`${TEST_HOUSEHOLD}/${row.id}_${row.data.photos[2].id}.jpg`)); // la 3e est bien partie
  await openSouvenirs(G.page);
  await card(G.page, 'Au parc').click();
  await G.page.waitForFunction(() => document.querySelectorAll('[data-testid=souvenir-photo][data-state=ok]').length === 2
    && document.querySelectorAll('[data-testid=souvenir-photo][data-state=attente]').length === 1, null, { timeout: TIMEOUT * 2 });
  await G.page.keyboard.press('Escape');
  await G.page.click('[data-testid=screen-back]');
});

test('20 photos au plus : la 21e est laissée de côté, et l\'app le dit', async () => {
  await openPlus(A.page);
  await A.page.click('[data-testid=plus-souvenir]');
  const p = await testPhoto(A.page, 0);
  await A.page.setInputFiles('[data-testid=souvenir-photo-input]', Array.from({ length: 21 }, (_, i) => ({ ...p, name: `p${i}.jpg` })));
  await waitText(A.page, '[data-testid=souvenir-erreur]', /^20 photos au plus : 1 photo laissée de côté\.$/);
  assert.equal(await A.page.locator('[data-testid=souvenir-photo-ligne]').count(), 20);
  assert.equal(await A.page.isVisible('[data-testid=souvenir-photo-choisir]'), false);
  await A.page.locator('[data-testid=souvenir-photo-retirer]').first().click();
  assert.ok(await A.page.isVisible('[data-testid=souvenir-photo-choisir]')); // il reste une place

  // 19 photos, bien plus hautes que l'écran : tenue près d'un bord, la feuille défile toute seule.
  const lignes = A.page.locator(LIGNE);
  await A.page.locator('[data-testid=souvenir-legende]').first().fill('Moi');
  await A.page.evaluate(() => { document.activeElement.blur(); document.querySelector('[data-testid=souvenir-photo-ligne]').scrollIntoView({ block: 'center' }); });
  const place = () => A.page.evaluate((sel) => [...document.querySelectorAll(sel)].findIndex((r) => r.querySelector('[data-testid=souvenir-legende]').value === 'Moi'), LIGNE);
  const attendre = (n) => A.page.waitForFunction(([sel, i]) => document.querySelectorAll(sel)[i].querySelector('[data-testid=souvenir-legende]').value === 'Moi', [LIGNE, n], { timeout: TIMEOUT });
  const { height } = A.page.viewportSize();
  const f = await finger(A.page);
  const [x, y] = await poignee(A.page, 0);
  await f.down(x, y);
  await f.to(x, height - 20);
  await attendre(18); // le doigt ne bouge plus : c'est la feuille qui défile
  // La photo reste sous le doigt pendant tout le trajet.
  const b = await lignes.nth(18).boundingBox();
  assert.ok(b.y < height && b.y + b.height > height - 160, `photo tenue à ${Math.round(b.y)} px, doigt à ${height - 20}`);
  await f.to(x, 90);
  await attendre(0);
  await f.to(x, height / 2); // on s'éloigne du bord : le défilement s'arrête
  await f.up();
  const n = await place();
  assert.ok(n > 0 && n < 6, `lâchée au milieu : place ${n}`);
  assert.equal(await lignes.count(), 19);
  await A.page.keyboard.press('Escape');
});

test('ancien format : la photo en attente part, le souvenir se modifie sans être réécrit', async () => {
  // Comme le laisse la version précédente de l'app : la ligne (photo_path), les copies locales
  // et l'élément de file { id, path, v }. L'ancien nom de fichier va au vrai Storage.
  const id = crypto.randomUUID();
  const path = `${TEST_HOUSEHOLD}/${id}.jpg`;
  const v = new Date().toISOString();
  await restWrite(env.parent, 'POST', 'events', {
    id, household_id: TEST_HOUSEHOLD, baby_id: baby.id, type: 'souvenir', started_at: v, data: { titre: 'Première sortie', texte: 'Au marché.', photo_path: path, photo_v: v },
  });
  await waitLocal(A.page, id);
  const { buffer } = await testPhoto(A.page, 340);
  await A.page.evaluate(async ([ev, p, ver, b64]) => {
    const buf = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;
    const db = await new Promise((r) => { const q = indexedDB.open('clea-et-nous'); q.onsuccess = () => r(q.result); });
    const tx = db.transaction('meta', 'readwrite');
    for (const kind of ['mini', 'full']) tx.objectStore('meta').put({ key: `souvenir:${ev}:${ver}:${kind}`, value: { type: 'image/jpeg', buf } });
    tx.objectStore('meta').put({ key: 'souvenirs:envoi', value: [{ id: ev, path: p, v: ver }] });
    await new Promise((r) => { tx.oncomplete = r; });
    db.close();
  }, [id, path, v, buffer.toString('base64')]);
  await A.page.reload();
  await A.page.waitForSelector('[data-testid=home]', { timeout: TIMEOUT });
  await waitPhotosSent(A.page);
  assert.ok(photos.sent.includes(path));

  await openSouvenirs(G.page);
  await card(G.page, 'Première sortie').click();
  await G.page.waitForSelector('[data-testid=souvenir-photo][data-state=ok]', { timeout: TIMEOUT * 2 });
  assert.equal(await G.page.locator('[data-testid=souvenir-photo]').count(), 1);
  await G.page.keyboard.press('Escape');
  await G.page.click('[data-testid=screen-back]');

  // Le parent change le texte seul : photo_path et photo_v tels quels, rien d'ajouté.
  const modifier = async () => {
    await openSouvenirs(A.page);
    await card(A.page, 'Première sortie').click();
    await A.page.click('[data-testid=souvenir-modifier]');
    await A.page.waitForSelector('[data-testid=sheet-souvenir]');
  };
  await modifier();
  await A.page.fill('[data-testid=souvenir-texte]', 'Au marché, sous la pluie.');
  await A.page.click('[data-testid=souvenir-save]');
  let [row] = await untilServer(`id=eq.${id}&select=data`, (r) => r[0]?.data.texte === 'Au marché, sous la pluie.');
  assert.deepEqual(row.data, { titre: 'Première sortie', texte: 'Au marché, sous la pluie.', photo_path: path, photo_v: v });
  await A.page.click('[data-testid=screen-back]');

  // Puis une légende et une 2e photo : l'ancienne reste la couverture, à sa place.
  await modifier();
  await A.page.locator('[data-testid=souvenir-legende]').first().fill('Dans la poussette');
  await pickPhotos(A.page, [await testPhoto(A.page, 70)], ['Le marché']);
  await A.page.click('[data-testid=souvenir-save]');
  [row] = await untilServer(`id=eq.${id}&select=data`, (r) => r[0]?.data.photos?.length === 1);
  assert.equal(row.data.photo_path, path);
  assert.equal(row.data.photo_v, v);
  assert.equal(row.data.photo_legende, 'Dans la poussette');
  assert.equal(row.data.photos[0].legende, 'Le marché');
  await waitPhotosSent(A.page);
  assert.equal(photos.sent.filter((p) => p === path).length, 1); // l'ancienne photo n'est pas renvoyée
  await A.page.click('[data-testid=screen-back]');
  // Un souvenir ouvert ne se redessine pas : la garde doit avoir reçu le changement AVANT de l'ouvrir.
  await waitSettled(G.page, (events, i) => events.some((e) => e.id === i && e.data.photos?.length === 1), id);
  await openSouvenirs(G.page);
  await card(G.page, 'Première sortie').click();
  await G.page.waitForFunction(() => document.querySelectorAll('[data-testid=souvenir-photo][data-state=ok]').length === 2
    && [...document.querySelectorAll('[data-testid=souvenir-legende-lue]')].map((e) => e.textContent).join() === 'Dans la poussette,Le marché', null, { timeout: TIMEOUT * 2 });
  await G.page.keyboard.press('Escape');
  await G.page.click('[data-testid=screen-back]');

  // L'ancienne photo se déplace, et reste la couverture : deux clés en plus, le reste intact.
  const avant = row.data;
  await modifierSouvenir(A.page, 'Première sortie');
  assert.deepEqual(await rangees(A.page), ['Dans la poussette ★', 'Le marché']);
  await A.page.locator(LIGNE).nth(1).scrollIntoViewIfNeeded();
  await ranger(A.page, 0, 1);
  assert.deepEqual(await rangees(A.page), ['Le marché', 'Dans la poussette ★']);
  await A.page.click('[data-testid=souvenir-save]');
  [row] = await untilServer(`id=eq.${id}&select=data`, (r) => r[0]?.data.photo_rang === 1);
  assert.deepEqual(row.data, { ...avant, photo_rang: 1, couverture: 'photo_path' });
  await A.page.click('[data-testid=screen-back]');
  await waitSettled(G.page, (events, i) => events.some((e) => e.id === i && e.data.photo_rang === 1), id);
  await openSouvenirs(G.page);
  await card(G.page, 'Première sortie').locator('[data-photo=photo_path][data-state=ok]').waitFor({ timeout: TIMEOUT * 2 });
  await card(G.page, 'Première sortie').click();
  await G.page.waitForFunction(() => [...document.querySelectorAll('[data-testid=souvenir-legende-lue]')].map((e) => e.textContent).join() === 'Le marché,Dans la poussette', null, { timeout: TIMEOUT });
  await G.page.keyboard.press('Escape');
  await G.page.click('[data-testid=screen-back]');
  assert.equal(photos.sent.filter((p) => p === path).length, 1); // toujours pas renvoyée
});

test('souvenir daté d\'avant : à sa place dans le fil ; le parent le modifie ; rien dans les totaux', async () => {
  await addSouvenir(A.page, { titre: 'Premier bain', date: parisDate(-15) });
  const [row] = await untilServer('data->>titre=eq.Premier bain&select=id,started_at', (r) => r.length === 1);
  await openSouvenirs(A.page);
  await A.page.waitForSelector(`[data-testid=souvenir][data-id="${row.id}"]`, { timeout: TIMEOUT }); // fil affiché
  const titres = await A.page.locator('[data-testid=souvenir-titre-affiche]').allTextContents();
  assert.equal(titres.at(-1), 'Premier bain'); // le plus ancien, en bas (7 jours : moins de 14, on compte en jours)
  await waitText(A.page, `[data-testid=souvenir][data-id="${row.id}"] [data-testid=souvenir-age]`, /^\S.* avait 7 jours$/);

  // Le parent modifie (texte) ; la date reste.
  await A.page.locator(`[data-testid=souvenir][data-id="${row.id}"]`).click();
  await A.page.waitForSelector('[data-testid=souvenir-modifier]');
  await A.page.click('[data-testid=souvenir-modifier]');
  await A.page.fill('[data-testid=souvenir-texte]', 'Il a adoré.');
  await A.page.click('[data-testid=souvenir-save]');
  await untilServer(`id=eq.${row.id}&select=data,started_at`, (r) => r[0]?.data?.texte === 'Il a adoré.' && r[0].started_at.slice(0, 16) === row.started_at.slice(0, 16));
  await A.page.click('[data-testid=screen-back]');

  // Rien dans les totaux de l'accueil.
  assert.match(await A.page.textContent('[data-testid=stat-repas]'), /^\s*0/);
});

test('journée : une étoile ; calendrier : un repère', async () => {
  await A.page.click('[data-testid=open-historique]');
  await A.page.waitForSelector('[data-testid=screen-historique]');
  await A.page.waitForSelector('[data-testid=tl-item][data-type=souvenir] .tl-star');
  await A.page.click('[data-testid=screen-back]');
  await A.page.click('[data-testid=open-calendrier]');
  await A.page.waitForSelector('[data-testid=screen-calendrier]');
  await A.page.waitForSelector(`[data-testid=cal-day][data-day="${parisDate(0)}"] .d-souvenir`);
  await A.page.waitForSelector('[data-testid=cal-item][data-type=souvenir]');
  await A.page.click('[data-testid=screen-back]');
});

test('captures des souvenirs : iPhone 13 et Pixel 7, jour et nuit', async () => {
  for (const [x, dev] of [[A, 'iphone-13'], [G, 'pixel-7']]) {
    for (const theme of ['jour', 'nuit']) {
      await x.page.evaluate((t) => localStorage.setItem('clea-et-nous-theme', t), theme);
      await x.page.reload();
      await x.page.waitForSelector('[data-testid=home]', { timeout: TIMEOUT });
      await openSouvenirs(x.page);
      await x.page.waitForSelector('[data-testid=souvenir-vignette][data-state=ok]', { timeout: TIMEOUT * 2 });
      await checkLayout(x.page, `souvenirs ${dev} ${theme}`);
      if (theme === 'nuit') await checkNoWhite(x.page, `souvenirs ${dev} nuit`);
      await x.page.screenshot({ path: `${SHOTS}${dev}-${theme}-souvenirs.png`, animations: 'disabled', fullPage: true });
      await card(x.page, 'Premier sourire').click();
      await x.page.waitForSelector('[data-testid=souvenir-photo][data-state=ok]', { timeout: TIMEOUT * 2 });
      await x.page.waitForTimeout(350); // fin de l'animation d'ouverture (capture seulement)
      await x.page.screenshot({ path: `${SHOTS}${dev}-${theme}-souvenir.png`, animations: 'disabled' });
      await x.page.keyboard.press('Escape');
      await card(x.page, 'Premier Noël').click();
      await x.page.waitForFunction(() => document.querySelectorAll('[data-testid=souvenir-photo][data-state=ok]').length === 3, null, { timeout: TIMEOUT * 2 });
      await checkLayout(x.page, `souvenir à 3 photos ${dev} ${theme}`);
      if (theme === 'nuit') await checkNoWhite(x.page, `souvenir à 3 photos ${dev} nuit`);
      await x.page.waitForTimeout(350);
      await x.page.screenshot({ path: `${SHOTS}${dev}-${theme}-souvenir-photos.png`, animations: 'disabled' });
      await x.page.locator('[data-testid=souvenir-photo]').first().click();
      await waitViewer(x.page, '1 / 3', 'Tata Julie');
      await checkLayout(x.page, `photo en plein écran ${dev} ${theme}`);
      await x.page.waitForTimeout(350);
      await x.page.screenshot({ path: `${SHOTS}${dev}-${theme}-souvenir-plein-ecran.png`, animations: 'disabled' });
      await x.page.keyboard.press('Escape');
      await x.page.keyboard.press('Escape');
      await x.page.click('[data-testid=screen-back]');
      await openPlus(x.page);
      await x.page.click('[data-testid=plus-souvenir]');
      await x.page.waitForSelector('[data-testid=sheet-souvenir]');
      await checkLayout(x.page, `saisie souvenir ${dev} ${theme}`);
      await x.page.waitForTimeout(350);
      await x.page.screenshot({ path: `${SHOTS}${dev}-${theme}-souvenir-saisie.png`, animations: 'disabled' });
      await pickPhotos(x.page, [await testPhoto(x.page, 10, true), await testPhoto(x.page, 130), await testPhoto(x.page, 260, true)], ['Grand-père', 'Tata']);
      await checkLayout(x.page, `saisie souvenir avec photos ${dev} ${theme}`);
      if (theme === 'nuit') await checkNoWhite(x.page, `saisie souvenir avec photos ${dev} nuit`);
      await x.page.locator('[data-testid=souvenir-save]').scrollIntoViewIfNeeded();
      await x.page.screenshot({ path: `${SHOTS}${dev}-${theme}-souvenir-saisie-photos.png`, animations: 'disabled' });
      // Une photo tenue par sa poignée, puis « Monter / Descendre ».
      const f = await finger(x.page);
      const [px, py] = await poignee(x.page, 0);
      await f.down(px, py);
      await f.to(px, py + 75);
      await x.page.waitForTimeout(200);
      await x.page.screenshot({ path: `${SHOTS}${dev}-${theme}-souvenir-ranger.png` });
      await f.up();
      await x.page.locator('[data-testid=souvenir-poignee]').nth(1).tap();
      await x.page.locator('[data-testid=souvenir-couverture]').nth(2).tap();
      await checkLayout(x.page, `saisie, Monter / Descendre ${dev} ${theme}`);
      if (theme === 'nuit') await checkNoWhite(x.page, `saisie, Monter / Descendre ${dev} nuit`);
      await x.page.waitForTimeout(200);
      await x.page.screenshot({ path: `${SHOTS}${dev}-${theme}-souvenir-monter.png`, animations: 'disabled' });
      await x.page.keyboard.press('Escape');
    }
    await x.page.evaluate(() => localStorage.removeItem('clea-et-nous-theme'));
  }
});
