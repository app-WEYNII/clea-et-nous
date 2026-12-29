// Clea & Nous — v36 : s'abonner au calendrier des RDV. Foyer « TEST e2e » uniquement (calendrier-simule.mjs).
// A et B : le parent, sur iPhone 13 et Pixel 7 (le même compte) ; G : garde, Pixel 7.
// - parents seulement : la garde n'a l'abonnement nulle part, le serveur le lui refuse ; un seul RDV reste pour tous ;
// - Réglages et « Ajouter à mon agenda » ouvrent la même feuille ; le lien est créé une seule fois ;
// - le fichier lu à cette adresse : les RDV à venir, titre et heure seulement ; il suit les changements ;
// - nouveau lien : l'ancien ne donne plus rien ; autre téléphone du même compte ; un lien par compte ;
// - Android : copier le lien ; pas de réseau, réponse perdue ; déconnexion.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, checkLayout, checkNoWhite, waitRealtime, waitSettled,
  TEST_HOUSEHOLD, TIMEOUT, SHOTS,
} from './helpers.mjs';
import { calendarServer, SIMULE } from './calendrier-simule.mjs';

let env, A, B, G, babyId, origin;
const cal = calendarServer(() => env.parent);
const RDV = randomUUID();
const DAY = 86_400_000;
// Dans 6 jours, à la minute près.
const AT = Math.floor((Date.now() + 6 * DAY) / 60_000) * 60_000;
const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const sha = (s) => createHash('sha256').update(s).digest('hex');

const addRdv = (id, at, data) => restWrite(env.parent, 'POST', 'events', {
  id, household_id: TEST_HOUSEHOLD, baby_id: babyId, type: 'rdv', started_at: new Date(at).toISOString(), data,
});
const patch = (id, body) => restWrite(env.parent, 'PATCH', `events?id=eq.${id}`, body);

const SHEET = '[data-testid=sheet-abonnement]';
const waitState = (page, state) => page.waitForSelector(`${SHEET} .sheet-body[data-state=${state}]`, { timeout: TIMEOUT });
const text = async (page, sel = SHEET) => (await page.textContent(sel)).replace(/\u00a0/g, ' ');
const close = async (page) => { await page.click(`${SHEET} .sheet-close`); await page.waitForSelector(SHEET, { state: 'detached' }); };
const openFromSettings = async (page) => {
  await page.click('[data-testid=open-reglages]');
  await page.click('[data-testid=reg-abonnement]');
  await page.waitForSelector(SHEET);
};
/** Accueil → calendrier → « Ajouter à mon agenda » du RDV. */
const openAgenda = async (page) => {
  await page.click('[data-testid=open-calendrier]');
  await page.click(`[data-testid=cal-prochain][data-id="${RDV}"] button`);
  await page.click(`[data-testid=cal-rdv][data-id="${RDV}"] [data-testid=agenda-ajouter]`);
  await page.waitForSelector('[data-testid=sheet-agenda]');
};
/** Adresse https du lien « S'abonner dans Calendrier ». */
const linkOf = async (page) => {
  const href = await page.getAttribute('[data-testid=abo-ouvrir]', 'href');
  assert.match(href, /^webcal:\/\/[a-z]+\.supabase\.co\/functions\/v1\/calendrier\/[0-9a-f]{64}\.ics$/);
  return href.replace('webcal:', 'https:');
};
const tokenOf = (url) => /([0-9a-f]{64})\.ics$/.exec(url)[1];
const events = (ics) => ics.split('BEGIN:VEVENT').slice(1).map((b) => ({ id: /UID:([^@]+)@/.exec(b)[1], titre: /SUMMARY:(.*)\r/.exec(b)[1], debut: /DTSTART:(.*)\r/.exec(b)[1] }));

let link; // le lien du parent, d'un test à l'autre

before(async () => {
  env = await setup();
  origin = new URL(env.server.url).origin;
  await cleanTestHousehold(env.parent, env.garde);
  await cal.clean(env.parent, env.garde);
  [{ id: babyId }] = await rest(env.parent, `babies?household_id=eq.${TEST_HOUSEHOLD}&select=id&order=created_at`);
  await addRdv(RDV, AT, { categorie: 'pediatre', notes: 'NOTES SECRETES' });
  await addRdv(randomUUID(), Date.now() - 2 * DAY, { categorie: 'pmi' });
  const clipboard = async (ctx) => { await cal.prepare(ctx); await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin }); };
  [A, B, G] = await Promise.all([
    openApp(env, env.parent, 'A', { device: devices['iPhone 13'], prepare: cal.prepare }),
    openApp(env, env.parent, 'B', { device: devices['Pixel 7'], prepare: clipboard }),
    openApp(env, env.garde, 'G', { device: devices['Pixel 7'], prepare: clipboard }),
  ]);
  for (const x of [A, B, G]) { x.page.setDefaultTimeout(8000); await waitRealtime(x.page); }
});

after(async () => {
  if (env?.parent) {
    await cleanTestHousehold(env.parent, env.garde).catch(() => {});
    await cal.clean(env.parent, env.garde).catch(() => {});
  }
  await env?.browser?.close();
  await env?.server?.close();
});

test('Réglages (iPhone) : le lien est créé, une seule fois ; le serveur n\'en a que l\'empreinte', async () => {
  const p = A.page;
  await openFromSettings(p);
  await waitState(p, 'ici');
  link = await linkOf(p);
  assert.equal((await cal.link(env.parent)).token_hash, sha(tokenOf(link)));
  const said = await text(p);
  assert.match(said, /S'abonner au calendrier de Bébé test/);
  assert.match(said, /jamais les notes/);
  assert.match(said, /en double/);
  assert.match(said, /Alerte non garantie : garde les notifications/);
  assert.equal(said.includes(tokenOf(link)), false, 'le lien n\'est pas affiché');
  // « S'abonner » et « Copier le lien » côte à côte, de la même taille ; puis les étapes pour le coller.
  const [open, copy] = await p.$$eval('[data-testid=abo-ouvrir], [data-testid=abo-copier]', (els) => els.map((el) => { const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round); }));
  assert.deepEqual([copy[1], copy[2], copy[3]], [open[1], open[2], open[3]]);
  assert.ok(copy[0] >= open[0] + open[2], 'à droite de « S\'abonner »');
  assert.equal(await text(p, '[data-testid=abo-copier] .agenda-label'), 'Copier le lien');
  const etapes = (await p.locator('[data-testid=abo-etapes] li').allTextContents()).map((t) => t.replace(/\u00a0/g, ' '));
  assert.equal(etapes.length, 4);
  for (const [i, mot] of [/Nouv\. calendrier/, /Ajouter un calendrier avec abonnement/, /Colle le lien/, /iCloud/].entries()) assert.match(etapes[i], mot);
  await checkLayout(p, 'abonnement (iPhone 13)');
  await p.screenshot({ path: `${SHOTS}iphone-13-jour-abonnement.png`, animations: 'disabled' });
  const trop = await p.$eval(SHEET, (el) => el.scrollHeight - el.clientHeight);
  assert.ok(trop <= 1, `tout tient sans faire défiler (${trop} px de trop)`);
  // Le lien copié : la même adresse, en https.
  await p.evaluate(() => { window.__copie = null; navigator.clipboard.writeText = async (t) => { window.__copie = t; }; });
  await p.click('[data-testid=abo-copier]');
  await p.waitForSelector('[data-testid=abo-statut][data-kind=ok]');
  assert.equal(await p.evaluate(() => window.__copie), link);
  await close(p);
  await p.click('[data-testid=reg-abonnement]');
  await waitState(p, 'ici');
  assert.equal(await linkOf(p), link, 'rouvrir la feuille ne change pas le lien');
  await close(p);
  await p.click('[data-testid=screen-back]');
});

test('le calendrier : RDV à venir, titre et heure seulement ; il suit un ajout, un déplacement, une suppression', async () => {
  const read = async () => { const r = await cal.read(link); assert.equal(r.status, 200); return r.text; };
  const first = await read();
  assert.deepEqual(events(first), [{ id: RDV, titre: 'RDV pédiatre', debut: stamp(AT) }]);
  assert.doesNotMatch(first, /SECRET|Bébé|test/i);
  const second = randomUUID();
  await addRdv(second, AT + DAY, { categorie: 'vaccin' });
  assert.deepEqual(events(await read()).map((e) => e.titre), ['RDV pédiatre', 'RDV vaccin']);
  await patch(RDV, { started_at: new Date(AT + 2 * DAY).toISOString() });
  assert.deepEqual(events(await read()).map((e) => [e.titre, e.debut]), [['RDV vaccin', stamp(AT + DAY)], ['RDV pédiatre', stamp(AT + 2 * DAY)]]);
  await patch(second, { deleted_at: new Date().toISOString() });
  assert.deepEqual(events(await read()).map((e) => e.id), [RDV]);
  // Les tests suivants ouvrent ce RDV à son jour : les deux téléphones doivent avoir reçu le déplacement ET la suppression.
  for (const x of [A, G]) {
    await waitSettled(x.page, (all, [r, at, s]) => all.some((e) => e.id === r && Date.parse(e.started_at) === at) && all.some((e) => e.id === s && e.deleted_at),
      [RDV, AT + 2 * DAY, second]);
  }
});

test('« Ajouter à mon agenda » (parent) : l\'abonnement en premier, le RDV seul en secours, doublon annoncé', async () => {
  const p = A.page;
  await openAgenda(p);
  const order = await p.$$eval('[data-testid=sheet-agenda] .agenda-opt', (els) => els.map((el) => [el.dataset.testid, el.classList.contains('agenda-opt-strong')]));
  assert.deepEqual(order, [['agenda-abonnement', true], ['agenda-ios', false], ['agenda-fichier', false]]);
  assert.match(await text(p, '[data-testid=sheet-agenda]'), /en double avec l'abonnement/);
  await checkLayout(p, 'agenda (iPhone 13)');
  await p.screenshot({ path: `${SHOTS}iphone-13-jour-agenda-abonnement.png`, animations: 'disabled' });
  await p.click('[data-testid=agenda-abonnement]');
  await waitState(p, 'ici');
  assert.equal(await linkOf(p), link, 'le même lien que depuis les réglages');
  await close(p);
});

test('garde : « Ajouter à mon agenda » pour un seul RDV ; ni abonnement, ni lien, nulle part', async () => {
  const p = G.page;
  await openAgenda(p);
  assert.deepEqual(await p.$$eval('[data-testid=sheet-agenda] .agenda-opt', (els) => els.map((el) => el.dataset.testid)), ['agenda-android', 'agenda-google', 'agenda-fichier']);
  assert.doesNotMatch(await text(p, '[data-testid=sheet-agenda]'), /abonne|Ou seulement|en double/i);
  await checkLayout(p, 'agenda (Pixel 7, garde)');
  await p.screenshot({ path: `${SHOTS}pixel-7-jour-agenda-garde.png`, animations: 'disabled' });
  await p.click('[data-testid=sheet-agenda] .sheet-close');
  await p.click('[data-testid=screen-back]');
  await p.click('[data-testid=open-reglages]');
  await p.waitForSelector('[data-testid=signout]');
  assert.equal(await p.locator('[data-testid=reg-abonnement]').count(), 0);
  assert.doesNotMatch(await text(p, '[data-testid=screen-reglages]'), /abonner|Calendrier des rendez-vous/i);
  await p.click('[data-testid=screen-back]');
  assert.equal(await p.evaluate(() => localStorage.getItem('clea-et-nous-calendrier')), null);
  // Même en passant par-dessus l'app, le serveur refuse (vrais droits : après la migration seulement).
  if (!SIMULE) {
    await assert.rejects(restWrite(env.garde, 'POST', 'calendar_links', {
      household_id: TEST_HOUSEHOLD, user_id: env.garde.user.id, token_hash: sha(randomUUID()),
    }), /→ 403 .*42501/);
    assert.deepEqual(await rest(env.garde, 'calendar_links?select=token_hash'), []);
  }
});

test('autre téléphone du même compte : rien n\'est remplacé sans le demander ; nouveau lien, l\'ancien s\'arrête', async () => {
  const p = B.page;
  await openFromSettings(p);
  await waitState(p, 'ailleurs');
  assert.match(await text(p), /a déjà un lien, créé le \d+ .+, que ce téléphone ne connaît pas/);
  await checkLayout(p, 'lien d\'un autre téléphone');
  await p.screenshot({ path: `${SHOTS}pixel-7-jour-abonnement-ailleurs.png`, animations: 'disabled' });
  assert.equal((await cal.read(link)).status, 200, 'ouvrir la feuille n\'a rien changé');

  await p.click('[data-testid=abo-nouveau]'); // confirmation acceptée (openApp)
  await waitState(p, 'ici');
  assert.match(await text(p, '[data-testid=abo-statut]'), /se réabonner/);
  // Android : copier le lien, à ajouter depuis un ordinateur.
  assert.equal(await p.locator('[data-testid=abo-ouvrir]').count(), 0);
  const said = await text(p);
  assert.match(said, /Autres agendas › \+ › À partir de l'URL/);
  assert.match(said, /ne permet pas de s'abonner depuis le téléphone/);
  await checkLayout(p, 'abonnement (Pixel 7)');
  await p.screenshot({ path: `${SHOTS}pixel-7-jour-abonnement.png`, animations: 'disabled' });
  await p.click('[data-testid=abo-copier]');
  await p.waitForFunction(() => document.querySelector('[data-testid=abo-statut]').textContent === 'Lien copié.');
  const next = await p.evaluate(() => navigator.clipboard.readText());
  assert.match(next, /^https:\/\/.*\/calendrier\/[0-9a-f]{64}\.ics$/);
  assert.notEqual(next, link);
  const old = await cal.read(link);
  assert.equal(old.status, 404);
  assert.doesNotMatch(old.text, /VCALENDAR/);
  assert.equal((await cal.read(next)).status, 200);
  await close(p);
  await p.click('[data-testid=screen-back]');

  // Le premier téléphone le voit, et ne propose plus son lien mort.
  await A.page.click('[data-testid=screen-back]');
  await openFromSettings(A.page);
  await waitState(A.page, 'ailleurs');
  assert.equal(await A.page.locator('[data-testid=abo-ouvrir]').count(), 0);
});

test('presse-papiers refusé : le lien s\'affiche, à copier à la main', async () => {
  const p = B.page;
  await openFromSettings(p);
  await waitState(p, 'ici');
  await p.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('non'); }; });
  await p.click('[data-testid=abo-copier]');
  await p.click('[data-testid=abo-copier]');
  assert.equal(await p.locator('[data-testid=abo-lien]').count(), 1);
  assert.match(await p.inputValue('[data-testid=abo-lien]'), /^https:\/\/.*\.ics$/);
  await checkLayout(p, 'lien affiché');
  await close(p);
  await p.click('[data-testid=screen-back]');
});

test('nuit : aucun blanc', async () => {
  const N = await openApp(env, env.parent, 'N', { device: devices['iPhone 13'], theme: 'nuit', prepare: cal.prepare });
  await openFromSettings(N.page);
  await waitState(N.page, 'ailleurs');
  await checkNoWhite(N.page, 'abonnement (autre téléphone)');
  await N.page.click('[data-testid=abo-nouveau]');
  await waitState(N.page, 'ici');
  await checkNoWhite(N.page, 'abonnement');
  await N.page.screenshot({ path: `${SHOTS}iphone-13-nuit-abonnement.png`, animations: 'disabled' });
  await N.ctx.close();
});

test('nouveau lien : refuser la confirmation ne change rien ; réponse perdue : le bon lien est retrouvé', async () => {
  const p = A.page;
  const before = (await cal.link(env.parent)).token_hash;
  await p.evaluate(() => { window.confirm = () => false; });
  await p.click('[data-testid=abo-nouveau]');
  assert.equal((await cal.link(env.parent)).token_hash, before);
  await p.evaluate(() => { window.confirm = () => true; });

  // Le serveur enregistre, mais sa réponse n'arrive pas.
  await A.ctx.route('**/rest/v1/calendar_links*', async (route) => {
    if (route.request().method() !== 'POST') { await route.fallback(); return; }
    await cal.write(route.request());
    await route.abort();
  });
  await p.click('[data-testid=abo-nouveau]');
  await p.waitForSelector('[data-testid=abo-reessayer]');
  assert.match(await text(p, '[data-testid=abo-statut]'), /Pas de connexion/);
  await checkLayout(p, 'pas de réseau');
  await p.click('[data-testid=abo-reessayer]');
  await waitState(p, 'ici');
  link = await linkOf(p);
  assert.equal((await cal.link(env.parent)).token_hash, sha(tokenOf(link)));
  assert.notEqual(sha(tokenOf(link)), before);
  await close(p);
  await p.click('[data-testid=screen-back]');
});

test('déconnexion : ce téléphone oublie le lien ; l\'abonnement déjà fait continue', async () => {
  const p = A.page;
  const saved = () => p.evaluate(() => localStorage.getItem('clea-et-nous-calendrier'));
  assert.ok((await saved()).includes(tokenOf(link)));
  await p.click('[data-testid=open-reglages]');
  await p.click('[data-testid=signout]');
  await p.waitForSelector('[data-testid=home]', { state: 'detached', timeout: TIMEOUT });
  await p.waitForFunction(() => localStorage.getItem('clea-et-nous-calendrier') === null, null, { timeout: TIMEOUT });
  assert.equal((await cal.read(link)).status, 200);
});
