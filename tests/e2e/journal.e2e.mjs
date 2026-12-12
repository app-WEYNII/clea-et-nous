// Clea & Nous — V3, bloc E : journal et souvenirs. A : parent (iPhone 13) ; G : garde (Pixel 7).
// Foyer « TEST e2e » uniquement. La date de naissance du bébé de test est réglée au début
// (il y a 22 jours : « 3 semaines ») puis remise dans son état d'origine.
// - « + › Souvenir » : première fois en un tap, texte, photo compressée ; toast ; le souvenir
//   et sa photo arrivent sur le serveur, l'autre téléphone les voit (photo comprise) ;
// - la garde lit, répond et réagit ; elle ne modifie pas le souvenir d'un parent ;
// - hors ligne : souvenir et photo partent au retour du réseau, dans cet ordre ;
// - un souvenir daté d'avant, dans le fil (ordre, âge) ; rien dans les totaux ; étoile dans la
//   journée ; repère dans le calendrier ;
// - captures iPhone 13 et Pixel 7, jour et nuit.
// Les photos de test restent dans le bucket (aucune suppression permise) : quelques Ko par passage.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, waitStatus, waitRealtime, waitSettled,
  checkLayout, checkNoWhite, TEST_HOUSEHOLD, TIMEOUT, SHOTS,
} from './helpers.mjs';

let env, A, G, baby, fiche;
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

/** Photo de test (JPEG fabriqué par le navigateur, en paysage, ~1200 × 800). */
async function testPhoto(page, hue) {
  const b64 = await page.evaluate((h) => {
    const c = document.createElement('canvas');
    c.width = 1200; c.height = 800;
    const g = c.getContext('2d');
    g.fillStyle = `hsl(${h} 60% 70%)`; g.fillRect(0, 0, 1200, 800);
    g.fillStyle = `hsl(${h} 60% 35%)`; g.beginPath(); g.arc(600, 400, 260, 0, Math.PI * 2); g.fill();
    return c.toDataURL('image/jpeg', 0.9).split(',')[1];
  }, hue);
  return { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(b64, 'base64') };
}

/** « + » › Souvenir, remplit et enregistre. */
async function addSouvenir(page, { suggestion = null, titre = null, texte = '', date = null, photo = null }) {
  await openPlus(page);
  await page.click('[data-testid=plus-souvenir]');
  await page.waitForSelector('[data-testid=sheet-souvenir]');
  if (suggestion) await page.locator('[data-testid=souvenir-suggestion]', { hasText: suggestion }).click();
  if (titre != null) await page.fill('[data-testid=souvenir-titre]', titre);
  if (texte) await page.fill('[data-testid=souvenir-texte]', texte);
  if (date) await page.fill('[data-testid=souvenir-date]', date);
  if (photo) {
    await page.setInputFiles('[data-testid=souvenir-photo-input]', photo);
    await page.waitForSelector('[data-testid=souvenir-apercu]', { timeout: TIMEOUT });
  }
  await page.click('[data-testid=souvenir-save]');
}

const openJournal = async (page) => {
  await openPlus(page);
  await page.click('[data-testid=plus-journal]');
  await page.waitForSelector('[data-testid=screen-journal]');
};
const card = (page, titre) => page.locator('[data-testid=souvenir]', { hasText: titre });

before(async () => {
  env = await setup();
  await cleanTestHousehold(env.parent, env.garde);
  [baby] = await rest(env.parent, `babies?household_id=eq.${TEST_HOUSEHOLD}&select=id,birth_at&order=created_at`);
  fiche = { birth_at: baby.birth_at };
  await restWrite(env.parent, 'PATCH', `babies?id=eq.${baby.id}`, { birth_at: new Date(Date.now() - 22 * 86_400_000).toISOString() });
  A = await openApp(env, env.parent, 'A', { device: devices['iPhone 13'] });
  G = await openApp(env, env.garde, 'G', { device: devices['Pixel 7'] });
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
  await addSouvenir(A.page, { suggestion: 'Premier sourire', texte: 'Au réveil, en regardant Papa.', photo: await testPhoto(A.page, 30) });
  await waitText(A.page, '[data-testid=toast-text]', /Souvenir enregistré · Premier sourire/);
  const [row] = await untilServer('select=id,data,created_by', (r) => r.length === 1);
  assert.equal(row.data.titre, 'Premier sourire');
  assert.equal(row.data.texte, 'Au réveil, en regardant Papa.');
  assert.equal(row.data.photo_path, `${TEST_HOUSEHOLD}/${row.id}.jpg`);
  assert.ok(row.data.photo_v);

  // Chez la garde : dans le journal, l'âge, et la vignette téléchargée (photo bien envoyée).
  await openJournal(G.page);
  await waitText(G.page, '[data-testid=souvenir-quand]', /^3 semaines · /);
  await G.page.waitForSelector(`[data-testid=souvenir][data-id="${row.id}"] [data-testid=souvenir-vignette][data-state=ok]`, { timeout: TIMEOUT * 2 });
  // Taille réelle des fichiers envoyés : sous les plafonds (vignette 40 Ko, photo 300 Ko).
  const sizes = await G.page.evaluate(async (id) => {
    const db = await new Promise((r) => { const q = indexedDB.open('clea-et-nous'); q.onsuccess = () => r(q.result); });
    const all = await new Promise((r) => { const q = db.transaction('meta').objectStore('meta').getAll(); q.onsuccess = () => r(q.result); });
    return all.filter((x) => x.key.startsWith(`souvenir:${id}:`)).map((x) => [x.key.split(':').pop(), x.value.buf.byteLength]);
  }, row.id);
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
  await openJournal(A.page);
  await waitText(A.page, `[data-testid=souvenir][data-id="${row.id}"]`, /❤️ 1 · 1 réponse/);
  await A.page.click('[data-testid=screen-back]');
});

test('la garde, hors ligne : souvenir et photo partent au retour du réseau', async () => {
  await G.page.click('[data-testid=screen-back]');
  await G.ctx.setOffline(true);
  await addSouvenir(G.page, { titre: 'Premier bain chez Papi', photo: await testPhoto(G.page, 200) });
  await waitText(G.page, '[data-testid=toast-text]', /Souvenir enregistré · Premier bain chez Papi/);
  // Hors ligne, ce téléphone l'affiche déjà avec sa photo (copie locale).
  await openJournal(G.page);
  await G.page.waitForSelector('[data-testid=souvenir] [data-testid=souvenir-vignette][data-state=ok]');
  assert.equal((await onServer(`created_by=eq.${env.garde.user.id}&select=id`)).length, 0);

  await G.ctx.setOffline(false);
  const [row] = await untilServer(`created_by=eq.${env.garde.user.id}&select=id,data`, (r) => r.length === 1);
  assert.equal(row.data.photo_path, `${TEST_HOUSEHOLD}/${row.id}.jpg`);
  // Le parent finit par recevoir la photo (envoyée après la ligne).
  await openJournal(A.page);
  await A.page.waitForSelector(`[data-testid=souvenir][data-id="${row.id}"] [data-testid=souvenir-vignette][data-state=ok]`, { timeout: TIMEOUT * 3 });
  await A.page.click('[data-testid=screen-back]');
  await G.page.click('[data-testid=screen-back]');
});

test('souvenir daté d\'avant : à sa place dans le fil ; le parent le modifie ; rien dans les totaux', async () => {
  await addSouvenir(A.page, { titre: 'Premier bain', date: parisDate(-15) });
  const [row] = await untilServer('data->>titre=eq.Premier bain&select=id,started_at', (r) => r.length === 1);
  await openJournal(A.page);
  await A.page.waitForSelector(`[data-testid=souvenir][data-id="${row.id}"]`, { timeout: TIMEOUT }); // fil affiché
  const titres = await A.page.locator('[data-testid=souvenir-titre-affiche]').allTextContents();
  assert.equal(titres.at(-1), 'Premier bain'); // le plus ancien, en bas (7 jours : moins de 14, on compte en jours)
  await waitText(A.page, `[data-testid=souvenir][data-id="${row.id}"] [data-testid=souvenir-quand]`, /^7 jours · /);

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

test('captures du journal : iPhone 13 et Pixel 7, jour et nuit', async () => {
  for (const [x, dev] of [[A, 'iphone-13'], [G, 'pixel-7']]) {
    for (const theme of ['jour', 'nuit']) {
      await x.page.evaluate((t) => localStorage.setItem('clea-et-nous-theme', t), theme);
      await x.page.reload();
      await x.page.waitForSelector('[data-testid=home]', { timeout: TIMEOUT });
      await openJournal(x.page);
      await x.page.waitForSelector('[data-testid=souvenir-vignette][data-state=ok]', { timeout: TIMEOUT * 2 });
      await checkLayout(x.page, `journal ${dev} ${theme}`);
      if (theme === 'nuit') await checkNoWhite(x.page, `journal ${dev} nuit`);
      await x.page.screenshot({ path: `${SHOTS}${dev}-${theme}-journal.png`, animations: 'disabled', fullPage: true });
      await card(x.page, 'Premier sourire').click();
      await x.page.waitForSelector('[data-testid=souvenir-photo][data-state=ok]', { timeout: TIMEOUT * 2 });
      await x.page.waitForTimeout(350); // fin de l'animation d'ouverture (capture seulement)
      await x.page.screenshot({ path: `${SHOTS}${dev}-${theme}-souvenir.png`, animations: 'disabled' });
      await x.page.keyboard.press('Escape');
      await x.page.click('[data-testid=screen-back]');
      await openPlus(x.page);
      await x.page.click('[data-testid=plus-souvenir]');
      await x.page.waitForSelector('[data-testid=sheet-souvenir]');
      await checkLayout(x.page, `saisie souvenir ${dev} ${theme}`);
      await x.page.waitForTimeout(350);
      await x.page.screenshot({ path: `${SHOTS}${dev}-${theme}-souvenir-saisie.png`, animations: 'disabled' });
      await x.page.keyboard.press('Escape');
    }
    await x.page.evaluate(() => localStorage.removeItem('clea-et-nous-theme'));
  }
});
