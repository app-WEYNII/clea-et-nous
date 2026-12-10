// Clea & Nous — photo de Cléa (Storage privé, Realtime, droits par rôle) et échanges :
// lecture d'une note, réactions (appui long, compteurs, qui a réagi), fil de réponses.
// Foyer « TEST e2e » uniquement. Parent sur iPhone 13 (jour), garde sur Pixel 7 (nuit).

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, checkLayout, checkNoWhite,
  localEvents, TEST_HOUSEHOLD, TIMEOUT, SHOTS,
} from './helpers.mjs';
import { SUPABASE_URL, SUPABASE_KEY } from '../../config.js';

let env;
let P;
let G;
let babyId;
const ids = {};
const MIN = 60_000;
const iso = (ms) => new Date(ms).toISOString();
const LONG_NOTE = 'Premier vrai sourire ce matin, en regardant Papi. '
  + 'Elle a gazouillé longtemps ensuite, puis bâillé, puis encore souri. '
  + 'On a essayé de le filmer mais trop tard, elle s\'est endormie juste après.';

before(async () => {
  env = await setup();
  await cleanTestHousehold(env.parent, env.garde);
  [{ id: babyId }] = await rest(env.parent, `babies?select=id&household_id=eq.${TEST_HOUSEHOLD}`);
  // Pas de photo au départ : l'initiale s'affiche.
  await restWrite(env.parent, 'PATCH', `babies?id=eq.${babyId}`, { photo_path: null, photo_updated_at: null });

  const now = Date.now();
  const ev = async (session, key, type, start, data) => {
    ids[key] = crypto.randomUUID();
    await restWrite(session, 'POST', 'events', {
      id: ids[key], household_id: TEST_HOUSEHOLD, baby_id: babyId, type, started_at: iso(start), data,
    });
  };
  await ev(env.garde, 'noteGarde', 'note', now - 50 * MIN, { texte: LONG_NOTE, premiere_fois: false });
  await ev(env.parent, 'noteParent', 'note', now - 40 * MIN, { texte: 'Rendez-vous PMI jeudi', premiere_fois: false });
  await ev(env.parent, 'couche', 'couche', now - 30 * MIN, { pipi: true, caca: false, commentaire: 'Un peu irritée' });
  await ev(env.parent, 'biberon', 'biberon', now - 20 * MIN, { ml: 90, lait: 'infantile' });

  P = await openApp(env, env.parent, 'P', { device: devices['iPhone 13'] });
  G = await openApp(env, env.garde, 'G', { device: devices['Pixel 7'], theme: 'nuit' });
});

after(async () => {
  if (env?.parent) await cleanTestHousehold(env.parent, env.garde).catch(() => {});
  await env?.browser?.close();
  await env?.server?.close();
});

const text = (page, sel) => page.textContent(sel).then((t) => t.replace(/\s+/g, ' ').trim());
const item = (id) => `[data-testid=tl-item][data-id="${id}"]`;
const back = async (page) => {
  await page.click('[data-testid=screen-back]');
  await page.waitForSelector('.screen', { state: 'detached' });
};
const closeSheet = async (page) => {
  await page.click('.sheet-close');
  await page.waitForSelector('.sheet', { state: 'detached' });
};
async function longPress(page, sel) {
  const box = await page.locator(sel).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
}
async function waitServer(fn, what) {
  const deadline = Date.now() + TIMEOUT;
  let last;
  while (Date.now() < deadline) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.fail(`${what} : pas sur le serveur après ${TIMEOUT} ms`);
}
const storage = (session, method, path, body, headers = {}) => fetch(`${SUPABASE_URL}/storage/v1/object/${path}`, {
  method, body, headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.access_token}`, ...headers },
});

/** Largeur × hauteur d'un JPEG (marqueur SOF). */
function jpegSize(buf) {
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xFF) { i++; continue; }
    const m = buf[i + 1];
    if (m >= 0xC0 && m <= 0xC3) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}

// ---------- photo ----------

test('photo : un parent l\'ajoute (carré 512 px, JPEG < 100 Ko), la garde la voit via le Realtime', async () => {
  const [{ first_name: prenom }] = await rest(env.parent, `babies?select=first_name&id=eq.${babyId}`);
  assert.equal(await text(P.page, '[data-testid=avatar]'), prenom.charAt(0).toUpperCase(), 'initiale tant qu\'il n\'y a pas de photo');
  assert.equal(await P.page.locator('[data-testid=avatar] img').count(), 0);

  await P.page.click('[data-testid=open-reglages]');
  await P.page.waitForSelector('[data-testid=reg-photo]');
  assert.equal(await text(P.page, '[data-testid=reg-photo]'), 'Ajouter une photo');
  // Photo « d'appareil » : 3000 × 2000, paysage, pleine de bruit (difficile à compresser).
  await P.page.evaluate(async () => {
    const c = Object.assign(document.createElement('canvas'), { width: 3000, height: 2000 });
    const g = c.getContext('2d');
    const img = g.createImageData(3000, 2000);
    for (let i = 0; i < img.data.length; i += 4) {
      const x = (i / 4) % 3000;
      img.data[i] = (x / 12) % 256; img.data[i + 1] = Math.random() * 255; img.data[i + 2] = 140; img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    const dt = new DataTransfer();
    dt.items.add(new File([blob], 'IMG_0001.png', { type: 'image/png' }));
    const input = document.querySelector('[data-testid=reg-photo-fichier]');
    input.files = dt.files;
    input.dispatchEvent(new Event('change'));
  });
  await P.page.waitForSelector('[data-testid=reg-photo-apercu] img', { timeout: TIMEOUT });
  assert.match(await text(P.page, '[data-testid=reg-photo-statut]'), /^Aperçu : carré centré, \d+ Ko\.$/);
  await P.page.screenshot({ path: `${SHOTS}iphone-13-jour-reglages-photo.png`, animations: 'disabled' });
  await checkLayout(P.page, 'réglages photo');
  await P.page.click('[data-testid=reg-photo-enregistrer]');
  await P.page.waitForSelector('[data-testid=reg-photo-statut]:has-text("Photo enregistrée.")', { timeout: TIMEOUT });
  assert.equal(await text(P.page, '[data-testid=reg-photo]'), 'Changer la photo');

  // Sur le serveur : chemin imposé, fichier JPEG carré de 512 px, moins de 100 Ko.
  const path = `${TEST_HOUSEHOLD}/${babyId}.jpg`;
  const [baby] = await rest(env.parent, `babies?select=photo_path,photo_updated_at&id=eq.${babyId}`);
  assert.equal(baby.photo_path, path);
  assert.ok(baby.photo_updated_at);
  const res = await storage(env.garde, 'GET', `authenticated/avatars/${path}`); // lecture par la garde
  assert.equal(res.status, 200, 'la garde lit la photo');
  const buf = Buffer.from(await res.arrayBuffer());
  assert.ok(buf.length < 100 * 1024, `photo de ${buf.length} octets`);
  assert.deepEqual(jpegSize(buf), { w: 512, h: 512 });

  // Chez la garde, sans rechargement : la photo remplace l'initiale (Realtime sur babies).
  await G.page.waitForSelector('[data-testid=avatar] img', { timeout: TIMEOUT });
  await back(P.page);
  await P.page.waitForSelector('[data-testid=avatar] img');
  await P.page.screenshot({ path: `${SHOTS}iphone-13-jour-accueil-photo.png`, animations: 'disabled' });
  await G.page.screenshot({ path: `${SHOTS}pixel-7-nuit-accueil-photo.png`, animations: 'disabled' });
  await checkNoWhite(G.page, 'accueil photo nuit');

  // Copie locale pour le hors-ligne, à la clé de la photo actuelle.
  const cached = await G.page.evaluate(async (id) => {
    const db = await new Promise((r) => { const q = indexedDB.open('clea-et-nous'); q.onsuccess = () => r(q.result); });
    return new Promise((r) => { const q = db.transaction('meta').objectStore('meta').get(`photo:${id}`); q.onsuccess = () => r(q.result?.value && { stamp: q.result.value.stamp, n: q.result.value.buf.byteLength }); });
  }, babyId);
  assert.equal(cached.stamp, baby.photo_updated_at);
  assert.equal(cached.n, buf.length);
});

test('photo : la garde ne peut pas la changer (ni bouton, ni Storage, ni babies)', async () => {
  await G.page.click('[data-testid=open-reglages]');
  await G.page.waitForSelector('[data-testid=screen-reglages]');
  assert.equal(await G.page.locator('[data-testid=reg-photo]').count(), 0, 'pas de bouton photo');
  await back(G.page);

  const path = `${TEST_HOUSEHOLD}/${babyId}.jpg`;
  const up = await storage(env.garde, 'POST', `avatars/${path}`, new Blob([Buffer.from([0xFF, 0xD8, 0xFF, 0xD9])]), {
    'Content-Type': 'image/jpeg', 'x-upsert': 'true',
  });
  assert.ok(!up.ok, `envoi par la garde refusé (obtenu ${up.status})`);
  const patch = await fetch(`${SUPABASE_URL}/rest/v1/babies?id=eq.${babyId}`, {
    method: 'PATCH',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${env.garde.access_token}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: JSON.stringify({ photo_updated_at: new Date().toISOString() }),
  });
  assert.deepEqual(await patch.json(), [], 'babies : aucune ligne modifiée par la garde');
  // Sans connexion : aucune lecture possible (bucket privé).
  const anon = await fetch(`${SUPABASE_URL}/storage/v1/object/public/avatars/${path}`);
  assert.ok(!anon.ok, `lecture publique refusée (obtenu ${anon.status})`);
});

// ---------- lire une note ----------

test('note : un tap l\'ouvre en entier (auteur, heure) ; Modifier / Supprimer selon les droits', async () => {
  await G.page.click('[data-testid=open-historique]');
  await G.page.waitForSelector(item(ids.noteParent));
  // Note d'un parent, côté garde : lecture seule.
  await G.page.click(`${item(ids.noteParent)} .tl-btn`);
  await G.page.waitForSelector('[data-testid=sheet-fil] [data-testid=note-complete]');
  assert.equal(await text(G.page, '[data-testid=note-complete]'), 'Rendez-vous PMI jeudi');
  assert.match(await text(G.page, '[data-testid=sheet-fil] .sheet-sub'), /^par Parent test · \d\d:\d\d$/);
  assert.equal(await G.page.locator('[data-testid=note-modifier], [data-testid=note-supprimer]').count(), 0);
  await closeSheet(G.page);

  // Sa propre note, longue : coupée dans la journée, complète dans la feuille.
  await G.page.click(`${item(ids.noteGarde)} .tl-btn`);
  assert.equal(await text(G.page, '[data-testid=note-complete]'), LONG_NOTE.replace(/\s+/g, ' '));
  assert.doesNotMatch(await text(G.page, '[data-testid=sheet-fil]'), /null|undefined/);
  await G.page.waitForSelector('[data-testid=note-modifier]');
  await G.page.waitForSelector('[data-testid=note-supprimer]');
  await G.page.screenshot({ path: `${SHOTS}pixel-7-nuit-note-lecture.png`, animations: 'disabled' });
  await checkNoWhite(G.page, 'note nuit');
  await checkLayout(G.page, 'note');
  // Modifier mène à la feuille de modification
  await G.page.click('[data-testid=note-modifier]');
  await G.page.waitForSelector('[data-testid=edit-note-texte]');
  await closeSheet(G.page);
});

// ---------- réactions et réponses ----------

test('réactions : appui long, compteurs, qui a réagi, un nouveau tap la retire', async () => {
  // Parent : ❤️ sur la note de la garde, depuis la feuille de lecture.
  await P.page.click('[data-testid=open-historique]');
  await P.page.click(`${item(ids.noteGarde)} .tl-btn`);
  await P.page.click('[data-testid=sheet-fil] [data-testid=react-pick][data-emoji="❤️"]');
  await P.page.waitForSelector('[data-testid=sheet-fil] [data-testid=react-pick][data-emoji="❤️"][aria-pressed=true]');
  await closeSheet(P.page);
  await P.page.waitForSelector(`${item(ids.noteGarde)} [data-testid=react-count][data-emoji="❤️"][aria-pressed=true]`);

  // Garde : la voit arriver, puis 👍 par appui long sur le biberon (saisie sans échange).
  const heart = `${item(ids.noteGarde)} [data-testid=react-count][data-emoji="❤️"]`;
  await G.page.waitForSelector(heart, { timeout: TIMEOUT });
  assert.equal(await text(G.page, heart), '❤️1');
  assert.equal(await G.page.getAttribute(heart, 'aria-pressed'), 'false');
  assert.equal(await G.page.locator(`${item(ids.biberon)} [data-testid=social]`).count(), 0, 'rien sous une saisie sans échange');
  await longPress(G.page, `${item(ids.biberon)} .tl-btn`);
  await G.page.waitForSelector('[data-testid=sheet-reagir]');
  assert.equal(await G.page.locator('[data-testid=sheet-edit]').count(), 0, "l'appui long n'ouvre pas la saisie");
  await checkLayout(G.page, 'réagir');
  await G.page.click('[data-testid=sheet-reagir] [data-testid=react-pick][data-emoji="👍"]');
  await G.page.waitForSelector('[data-testid=sheet-reagir]', { state: 'detached' });
  const thumb = `${item(ids.biberon)} [data-testid=react-count][data-emoji="👍"]`;
  await G.page.waitForSelector(`${thumb}[aria-pressed=true]`);

  // Garde : qui a réagi ❤️ ?
  await G.page.click(heart);
  await G.page.waitForSelector('[data-testid=sheet-reactions]');
  assert.equal(await text(G.page, '[data-testid=qui-a-reagi]'), '❤️cœur : Parent test');
  await closeSheet(G.page);

  // Sur le serveur, la réaction de la garde ; puis elle la retire et la remet : même ligne.
  const own = await waitServer(async () => (await rest(env.garde,
    `events?select=id,created_by,deleted_at,data&type=eq.reaction&data->>cible=eq.${ids.biberon}`))[0], 'réaction 👍');
  assert.equal(own.created_by, env.garde.user.id);
  await P.page.waitForSelector(`${thumb}:not([aria-pressed=true])`, { timeout: TIMEOUT });
  await G.page.click(`${item(ids.biberon)} [data-testid=reagir]`);
  await G.page.click('[data-testid=sheet-reagir] [data-testid=react-pick][data-emoji="👍"][aria-pressed=true]');
  await G.page.waitForSelector(thumb, { state: 'detached' });
  await P.page.waitForSelector(thumb, { state: 'detached', timeout: TIMEOUT });
  await longPress(G.page, `${item(ids.biberon)} .tl-btn`);
  await G.page.click('[data-testid=sheet-reagir] [data-testid=react-pick][data-emoji="👍"]');
  await P.page.waitForSelector(thumb, { timeout: TIMEOUT });
  const rows = await waitServer(async () => {
    const r = await rest(env.garde, `events?select=id,deleted_at&type=eq.reaction&data->>cible=eq.${ids.biberon}`);
    return r.length === 1 && !r[0].deleted_at ? r : null;
  }, 'réaction réactivée');
  assert.equal(rows[0].id, own.id, 'la même ligne est réactivée');

  // Le parent ne peut pas retirer la réaction de la garde (refus du serveur).
  const patch = await fetch(`${SUPABASE_URL}/rest/v1/events?id=eq.${own.id}`, {
    method: 'PATCH',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${env.parent.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ deleted_at: new Date().toISOString() }),
  });
  assert.equal(patch.status, 403, 'parent : retirer la réaction d\'un autre');
});

test('réponses : fil chronologique avec auteur et heure ; chacun ne modifie que les siennes', async () => {
  // La saisie commentée du parent propose « Répondre » ; la garde répond.
  const couche = item(ids.couche);
  await G.page.waitForSelector(`${couche} [data-testid=repondre]`);
  await G.page.click(`${couche} [data-testid=repondre]`);
  await G.page.waitForSelector('[data-testid=sheet-fil] [data-testid=fil-commentaire]');
  assert.equal(await G.page.isDisabled('[data-testid=reponse-envoyer]'), true, 'réponse vide');
  await G.page.fill('[data-testid=reponse-texte]', 'Crème mise à 14 h');
  await G.page.click('[data-testid=reponse-envoyer]');
  await G.page.waitForSelector('[data-testid=sheet-fil] [data-testid=reponse]');
  await closeSheet(G.page);

  // Le parent la voit sous la saisie, puis répond à son tour.
  const fil = `${couche} [data-testid=fil] [data-testid=reponse]`;
  await P.page.waitForSelector(fil, { timeout: TIMEOUT });
  assert.match(await text(P.page, fil), /^Garde test · \d\d:\d\d ?Crème mise à 14 h$/);
  assert.equal(await P.page.getAttribute(fil, 'data-mine'), 'false');
  assert.equal(await P.page.locator(`${fil} button`).count(), 0, 'pas de modification de la réponse d\'un autre');
  await P.page.click(`${couche} [data-testid=repondre]`);
  await P.page.fill('[data-testid=reponse-texte]', 'Merci !');
  await P.page.click('[data-testid=reponse-envoyer]');
  await closeSheet(P.page);
  await G.page.waitForFunction((sel) => document.querySelectorAll(sel).length === 2, fil, { timeout: TIMEOUT });
  const thread = await G.page.$$eval(fil, (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
  assert.match(thread[0], /^Garde test · \d\d:\d\d ?Crème mise à 14 h$/);
  assert.match(thread[1], /^Parent test · \d\d:\d\d ?Merci !$/, 'ordre chronologique');
  await G.page.screenshot({ path: `${SHOTS}pixel-7-nuit-journee-echanges.png`, animations: 'disabled' });
  await checkNoWhite(G.page, 'journée échanges nuit');
  await checkLayout(G.page, 'journée échanges');
  await P.page.screenshot({ path: `${SHOTS}iphone-13-jour-journee-echanges.png`, animations: 'disabled' });

  // Le parent modifie sa propre réponse.
  await P.page.click(`${fil}[data-mine=true] button`);
  await P.page.fill('[data-testid=reponse-modifier-texte]', 'Merci beaucoup !');
  await P.page.click('[data-testid=reponse-enregistrer]');
  await G.page.waitForSelector(`${fil}:has-text("Merci beaucoup !")`, { timeout: TIMEOUT });

  // Côté serveur, le parent ne peut pas modifier la réponse de la garde.
  const [gr] = await rest(env.parent, `events?select=id&type=eq.reponse&data->>cible=eq.${ids.couche}&created_by=eq.${env.garde.user.id}`);
  const patch = await fetch(`${SUPABASE_URL}/rest/v1/events?id=eq.${gr.id}`, {
    method: 'PATCH',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${env.parent.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: { cible: ids.couche, texte: 'modifié' } }),
  });
  assert.equal(patch.status, 403);

  // La garde retire sa réponse (avec confirmation) : elle disparaît chez le parent.
  await G.page.click(`${fil}[data-mine=true] button`);
  await G.page.click('[data-testid=reponse-supprimer]');
  await P.page.waitForFunction((sel) => document.querySelectorAll(sel).length === 1, fil, { timeout: TIMEOUT });
});

test('les échanges ne comptent nulle part (accueil, journée, stats)', async () => {
  // Échanges locaux présents…
  const local = await localEvents(P.page);
  assert.ok(local.some((e) => e.type === 'reaction' && !e.deleted_at));
  assert.ok(local.some((e) => e.type === 'reponse' && !e.deleted_at));
  // … mais la journée n'en fait pas des éléments, et les totaux sont ceux des saisies.
  assert.equal(await P.page.locator('[data-testid=tl-item][data-type=reponse], [data-testid=tl-item][data-type=reaction]').count(), 0);
  assert.equal(await P.page.locator('[data-testid=tl-item]').count(), 4);
  assert.match(await text(P.page, '[data-testid=jour-resume]'), /^1 repas ?1 pipi ?0 caca/);
  await back(P.page);
  assert.match(await text(P.page, '[data-testid=stat-repas]'), /^1\s*repas$/);
  const recent = await P.page.$$eval('[data-testid=recent]', (els) => els.map((e) => e.dataset.type));
  assert.deepEqual(recent, ['biberon', 'couche']);

  await P.page.click('[data-testid=open-stats]');
  await P.page.waitForSelector('[data-testid=qui-ligne]', { timeout: TIMEOUT });
  const who = await P.page.$$eval('[data-testid=qui-ligne]', (trs) => trs.map((tr) => [...tr.children].map((c) => c.textContent.trim())));
  assert.deepEqual(who, [['Parent test', '1', '1', '0']], 'la garde n\'a fait que réagir et répondre : absente');
  await back(P.page);

  // Une note supprimée par son auteur (confirmation) disparaît de la journée.
  await P.page.click('[data-testid=open-historique]');
  await P.page.click(`${item(ids.noteParent)} .tl-btn`);
  await P.page.click('[data-testid=note-supprimer]');
  await P.page.waitForSelector('[data-testid=sheet-fil]', { state: 'detached' });
  await G.page.waitForSelector(item(ids.noteParent), { state: 'detached', timeout: TIMEOUT });
  await back(P.page);
});
