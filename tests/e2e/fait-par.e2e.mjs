// Clea & Nous — « Changée par », « Donné par », « Couchée par » (data.fait_par).
// P = compte parent de test, G = compte garde de test. Foyer « TEST e2e » uniquement.
// - une saisie notée par un parent et attribuée à la garde : accueil, Journée, « Qui a fait quoi »,
//   calendrier, impression, export ; « Notée par … » dans la fiche ; created_by ne change jamais ;
// - moi à chaque ouverture, un seul tap pour enregistrer ; la clé n'est écrite que si c'est un autre ;
// - modifiable après coup ; anciennes saisies et membre inconnu : l'auteur ;
// - droits inchangés, vérifiés sur le serveur : la garde ne change pas la saisie d'un parent, même
//   si c'est elle qui l'a faite.

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  setup, openBiberon, openApp, cleanTestHousehold, rest, restWrite, devices, waitRealtime, waitLocal, waitSettled, localEvent,
  recordPipi, checkLayout, checkNoWhite, TEST_HOUSEHOLD, TIMEOUT, SHOTS,
} from './helpers.mjs';

const MIN = 60_000;
const iso = (ms) => new Date(ms).toISOString();
const PARENT = 'Parent test';
const GARDE = 'Garde test';
let env, P, G, baby, parentId, gardeId;

before(async () => {
  env = await setup();
  [parentId, gardeId] = [env.parent.user.id, env.garde.user.id];
  await cleanTestHousehold(env.parent, env.garde);
  [baby] = await rest(env.parent, `babies?select=id&household_id=eq.${TEST_HOUSEHOLD}`);
  P = await openApp(env, env.parent, 'P', { device: devices['iPhone 13'] });
  G = await openApp(env, env.garde, 'G', { device: devices['Pixel 7'], theme: 'nuit' });
  for (const x of [P, G]) await waitRealtime(x.page);
});

beforeEach(async () => {
  await cleanTestHousehold(env.parent, env.garde);
  // Un test en échec ne laisse ni feuille ni écran ouvert au suivant.
  for (const { page } of [P, G]) {
    for (const sel of ['.sheet-close', '[data-testid=screen-back]']) {
      if (await page.isVisible(sel)) await page.click(sel);
    }
  }
  for (const x of [P, G]) await waitSettled(x.page, (events) => events.every((e) => e.deleted_at));
});

after(async () => {
  if (env?.parent) await cleanTestHousehold(env.parent, env.garde).catch(() => {});
  await env?.browser?.close();
  await env?.server?.close();
});

const plain = (t) => t.replace(/\s+/g, ' ').trim();
const text = async (page, sel) => plain(await page.textContent(sel));
const row = async (id) => (await rest(env.parent, `events?select=created_by,data,deleted_at&id=eq.${id}`))[0];
const chip = (page, user) => page.locator(`[data-testid=fait-par][data-user="${user}"]`);
const chosen = (page) => page.$$eval('[data-testid=fait-par][aria-pressed=true]', (els) => els.map((e) => e.textContent));
const back = async (page) => { await page.click('[data-testid=screen-back]'); await page.waitForSelector('.screen', { state: 'detached' }); };
const insert = async (session, type, startMs, data, extra = {}) => {
  const id = crypto.randomUUID();
  await restWrite(session, 'POST', 'events', { id, household_id: TEST_HOUSEHOLD, baby_id: baby.id, type, started_at: iso(startMs), ended_at: null, data, ...extra });
  await Promise.all([P, G].map((x) => waitLocal(x.page, id)));
  return id;
};
/** Ouvre la fiche d'une saisie depuis la Journée (la veille si elle est d'avant minuit). */
async function openEntry(page, id, startMs = Date.now()) {
  await page.click('[data-testid=voir-historique]');
  const jour = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(ms));
  if (jour(startMs) !== jour(Date.now())) await page.click('[data-testid=jour-precedent]');
  await page.click(`[data-testid=tl-item][data-id="${id}"] button`);
  await page.waitForSelector('[data-testid=sheet-edit]');
}
const closeEntry = async (page) => { await page.click('.sheet-close'); await page.waitForSelector('[data-testid=sheet-edit]', { state: 'detached' }); await back(page); };
/** Dernière saisie locale d'un type, une fois écrite et envoyée. */
async function saved(page, type) {
  await waitSettled(page, (events, t) => events.some((e) => e.type === t && !e.deleted_at), type);
  const [e] = await rest(env.parent, `events?select=id,created_by,data&type=eq.${type}&deleted_at=is.null&household_id=eq.${TEST_HOUSEHOLD}&order=created_at.desc&limit=1`);
  return e;
}

test('couche notée par un parent, changée par la garde : partout le nom de la garde, « Notée par » dans la fiche', async () => {
  const p = P.page;
  await p.click('[data-testid=action-couche]');
  await p.waitForSelector('[data-testid=champ-fait-par]');
  assert.match(await text(p, '[data-testid=champ-fait-par]'), /^Changée par/);
  assert.deepEqual(await chosen(p), [PARENT], 'moi, présélectionné');
  await checkLayout(p, 'feuille Couche');
  // La place finale : après l'animation d'ouverture de la feuille.
  const place = () => p.$eval('[data-testid=couche-deux]', async (el) => {
    await Promise.all(document.getAnimations().filter((a) => a.effect.target.closest('.sheet')).map((a) => a.finished));
    return el.getBoundingClientRect().top;
  });
  const top = await place();
  await chip(p, gardeId).click();
  assert.deepEqual(await chosen(p), [GARDE]);
  assert.equal(await place(), top, 'les grands boutons ne bougent pas');
  await p.click('[data-testid=couche-deux]');
  // Les détails du caca, ajoutés après, ne perdent pas le nom.
  await p.click('[data-testid=couleur-jaune]');
  await waitSettled(p, (events) => events.some((e) => e.type === 'couche' && !e.deleted_at && e.data.couleur === 'jaune'));
  await p.click('[data-testid=details-ok]');
  const e = await saved(p, 'couche');
  assert.equal(e.created_by, parentId, 'created_by : celui qui l\'a notée');
  assert.deepEqual([e.data.fait_par, e.data.couleur, e.data.pipi, e.data.caca], [gardeId, 'jaune', true, true]);

  // Accueil des deux téléphones, puis la Journée.
  for (const { page } of [P, G]) {
    await waitLocal(page, e.id);
    await page.waitForFunction((n) => document.querySelector('[data-testid=recent]')?.textContent.includes(n), GARDE, { timeout: TIMEOUT });
  }
  await openEntry(p, e.id);
  assert.match(await text(p, `[data-testid=tl-item][data-id="${e.id}"]`), new RegExp(`par ${GARDE}`));
  assert.match(await text(p, '[data-testid=sheet-edit]'), new RegExp(`Notée par ${PARENT}`));
  assert.deepEqual(await chosen(p), [GARDE]);
  await closeEntry(p);

  // « Qui a fait quoi ».
  await p.click('[data-testid=open-stats]');
  await p.waitForSelector('[data-testid=qui-ligne]', { timeout: TIMEOUT });
  assert.deepEqual(await p.$$eval('[data-testid=qui-ligne]', (trs) => trs.map((tr) => [...tr.children].map((c) => c.textContent.trim()))), [[GARDE, '1', '0', '0']]);
  await back(p);

  // Export JSON : les deux noms, jamais l'identifiant.
  await p.click('[data-testid=open-reglages]');
  await p.evaluate(() => { navigator.canShare = () => false; });
  const [download] = await Promise.all([p.waitForEvent('download', { timeout: TIMEOUT }), p.click('[data-testid=reg-export]')]);
  const raw = readFileSync(await download.path(), 'utf8');
  const out = JSON.parse(raw).saisies.find((s) => s.id === e.id);
  assert.deepEqual([out.par, out.notee_par, 'fait_par' in out.data], [GARDE, PARENT, false]);
  assert.ok(!raw.includes(gardeId) && !raw.includes(parentId), 'aucun identifiant de compte');
  await back(p);

  // La garde l'a faite, mais ne l'a pas notée : lecture seule, et le serveur ne la laisse pas changer.
  await openEntry(G.page, e.id);
  assert.match(await text(G.page, '[data-testid=edit-readonly]'), new RegExp(`Changée par ${GARDE}\\. Saisie de ${PARENT}`));
  assert.equal(await G.page.locator('[data-testid=fait-par], [data-testid=edit-delete]').count(), 0);
  await checkNoWhite(G.page, 'fiche en lecture seule');
  await closeEntry(G.page);
  await restWrite(env.garde, 'PATCH', `events?id=eq.${e.id}`, { data: { pipi: false, caca: false, commentaire: 'vu' } });
  const after = await row(e.id);
  assert.deepEqual([after.created_by, after.data.fait_par, after.data.pipi, after.data.commentaire], [parentId, gardeId, true, 'vu']);
});

test('un seul tap, et moi à chaque ouverture : la clé n\'est pas écrite', async () => {
  const p = P.page;
  await p.click('[data-testid=action-couche]');
  await chip(p, gardeId).click();
  await p.click('.sheet-close'); // choix abandonné : il ne reste pas pour la fois d'après
  await p.waitForSelector('[data-testid=sheet-couche]', { state: 'detached' });
  const id = await recordPipi(p); // Couche, Pipi : 2 taps, comme avant
  await waitSettled(p, (events, x) => events.some((e) => e.id === x), id);
  assert.deepEqual((await row(id)).data, { pipi: true, caca: false });
  // La garde aussi se voit présélectionnée.
  await G.page.click('[data-testid=action-couche]');
  await G.page.waitForSelector('[data-testid=champ-fait-par]');
  assert.deepEqual(await chosen(G.page), [GARDE]);
  await checkLayout(G.page, 'feuille Couche (garde)');
  await checkNoWhite(G.page, 'feuille Couche (garde)');
  await G.page.click('.sheet-close');
});

test('biberon « Donné par » ; sommeil « Couchée par » seulement en modifiant, Dodo en un tap', async () => {
  const p = P.page;
  await openBiberon(p);
  await p.waitForSelector('[data-testid=champ-fait-par]');
  assert.match(await text(p, '[data-testid=champ-fait-par]'), /^Donné par/);
  assert.deepEqual(await chosen(p), [PARENT]);
  await checkLayout(p, 'feuille Biberon');
  await chip(p, gardeId).click();
  await p.click('[data-testid=biberon-60]');
  const b = await saved(p, 'biberon');
  assert.deepEqual([b.created_by, b.data.fait_par, b.data.ml], [parentId, gardeId, 60]);
  await p.waitForFunction((n) => document.querySelector('[data-testid=hero]')?.textContent.includes(`par ${n}`), GARDE, { timeout: TIMEOUT });

  await p.click('[data-testid=action-dodo]');
  const s = await saved(p, 'sommeil');
  assert.equal('fait_par' in s.data, false, 'Dodo : un tap, rien à choisir');
  await openEntry(p, s.id);
  assert.match(await text(p, '[data-testid=champ-fait-par]'), /^Couchée par/);
  await chip(p, gardeId).click();
  await p.click('[data-testid=edit-save]');
  await waitSettled(p, (events, [id, g]) => events.some((e) => e.id === id && e.data.fait_par === g), [s.id, gardeId]);
  assert.deepEqual([(await row(s.id)).created_by, (await row(s.id)).data.kind], [parentId, s.data.kind], 'le reste ne change pas');
  await back(p);
  // La garde pilote ce sommeil (sieste / nuit) : le nom reste.
  await waitSettled(G.page, (events, [id, g]) => events.some((e) => e.id === id && e.data.fait_par === g), [s.id, gardeId]);
  await G.page.click('[data-testid=sleep]');
  const other = s.data.kind === 'nuit' ? 'sieste' : 'nuit';
  await G.page.click(`[data-testid=sleep-kind-${other}]`);
  await waitSettled(G.page, (events, [id, k]) => events.some((e) => e.id === id && e.data.kind === k), [s.id, other]);
  assert.deepEqual([(await row(s.id)).data.fait_par, (await row(s.id)).data.kind], [gardeId, other]);
  await back(G.page);
});

test('après coup : attribuer une ancienne saisie, puis la rendre à son auteur ; membre inconnu', async () => {
  const p = P.page;
  const t = Date.now() - 2 * MIN;
  const old = await insert(env.parent, 'couche', t, { pipi: true, caca: false, commentaire: 'ancienne' });
  await openEntry(p, old, t);
  assert.match(await text(p, '[data-testid=sheet-edit]'), new RegExp(`Saisie de ${PARENT}`));
  assert.deepEqual(await chosen(p), [PARENT], 'sans la clé : l\'auteur');
  await chip(p, gardeId).click();
  await p.click('[data-testid=edit-save]');
  await waitSettled(p, (events, [id, g]) => events.some((e) => e.id === id && e.data.fait_par === g), [old, gardeId]);
  assert.deepEqual(await row(old), { created_by: parentId, deleted_at: null, data: { pipi: true, caca: false, commentaire: 'ancienne', fait_par: gardeId } });
  await p.click(`[data-testid=tl-item][data-id="${old}"] button`);
  await chip(p, parentId).click();
  await p.click('[data-testid=edit-save]');
  await waitSettled(p, (events, id) => events.some((e) => e.id === id && !('fait_par' in e.data)), old);
  assert.equal('fait_par' in (await row(old)).data, false, 'rendue à son auteur : la clé disparaît');
  await back(p);

  // Quelqu'un qui n'est pas (ou plus) du foyer : l'auteur est affiché ; la clé n'est pas effacée en modifiant autre chose.
  const inconnu = crypto.randomUUID();
  const id = await insert(env.parent, 'biberon', t, { ml: 60, lait: 'maternel', fait_par: inconnu });
  await openEntry(p, id, t);
  assert.match(await text(p, `[data-testid=tl-item][data-id="${id}"]`), new RegExp(`par ${PARENT}`));
  assert.doesNotMatch(await text(p, '[data-testid=sheet-edit]'), /Notée par/);
  await p.fill('[data-testid=edit-commentaire]', 'bien bu');
  await p.click('[data-testid=edit-save]');
  await waitSettled(p, (events, x) => events.some((e) => e.id === x && e.data.commentaire === 'bien bu'), id);
  assert.equal((await row(id)).data.fait_par, inconnu);
  await back(p);
});

test('la garde attribue ses propres saisies à un parent ; calendrier et impression', async () => {
  const g = G.page;
  await g.click('[data-testid=action-couche]');
  await chip(g, parentId).click();
  await g.click('[data-testid=couche-pipi]');
  const e = await saved(g, 'couche');
  assert.deepEqual([e.created_by, e.data.fait_par], [gardeId, parentId]);
  await openEntry(g, e.id);
  assert.match(await text(g, '[data-testid=sheet-edit]'), new RegExp(`Notée par ${GARDE}`));
  await closeEntry(g);

  // Page du pédiatre : le nom de celui qui l'a fait, sur une couche commentée.
  await insert(env.parent, 'couche', Date.now() - MIN, { pipi: false, caca: true, commentaire: 'à montrer', fait_par: gardeId });
  await P.page.click('[data-testid=open-reglages]');
  await P.page.click('[data-testid=reg-impression]');
  await P.page.waitForFunction(() => document.querySelector('[data-testid=impr-rapport]')?.textContent.includes('à montrer'), null, { timeout: TIMEOUT });
  const line = await P.page.evaluate(() => [...document.querySelectorAll('[data-testid=impr-rapport] li')].find((el) => el.textContent.includes('à montrer'))?.textContent);
  assert.match(line, new RegExp(`· ${GARDE}`));
  await back(P.page);

  // Calendrier : ses lignes suivent la même règle (un bain d'hier, noté par le parent).
  const hier = Date.now() - 24 * 60 * MIN;
  await insert(env.parent, 'soin', hier, { soin: 'bain', fait_par: gardeId });
  await P.page.click('[data-testid=open-calendrier]');
  const key = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(hier));
  if (key.slice(0, 7) !== new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date()).slice(0, 7)) await P.page.click('[data-testid=cal-prev]');
  await P.page.click(`[data-testid=cal-day][data-day="${key}"]`);
  await P.page.waitForSelector('[data-testid=cal-item]', { timeout: TIMEOUT });
  assert.match(await text(P.page, '[data-testid=cal-item]'), new RegExp(`par ${GARDE}`));
  await back(P.page);
});

test('quatre membres aux noms longs : la rangée tient, les boutons restent à l\'écran (iPhone 13 et Pixel 7, jour et nuit)', async () => {
  // Deux membres de plus, dans la réponse du serveur seulement : rien n'est écrit dans la base.
  const more = [['parent', 'Maman'], ['garde', 'Mamie Prénom-Long']].map(([role, display_name], i) => ({ user_id: `00000000-0000-4000-8000-00000000000${i}`, role, display_name }));
  const prepare = (ctx) => ctx.route(/household_members\?select=user_id/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: [...more, ...(await response.json())] });
  });
  await insert(env.parent, 'couche', Date.now() - 1000, { pipi: true, caca: true, couleur: 'jaune', fait_par: gardeId });
  await Promise.all(['iPhone 13', 'Pixel 7'].flatMap((name) => ['jour', 'nuit'].map(async (theme) => {
    const { defaultBrowserType, ...profile } = devices[name];
    const label = `${name} ${theme}`;
    const file = `${SHOTS}${name.replace(/\s/g, '-').toLowerCase()}-${theme}-fait-par`;
    const { page, ctx } = await openApp(env, env.parent, label, { device: { ...profile, viewport: profile.screen }, theme, prepare });
    const shot = async (n) => {
      await page.waitForTimeout(350); // fin de l'animation d'ouverture
      await page.screenshot({ path: `${file}-${n}.png`, animations: 'disabled' });
      await checkLayout(page, `${n} ${label}`);
      if (theme === 'nuit') await checkNoWhite(page, `${n} ${label}`);
    };
    for (const [type, last] of [['couche', 'when-autre'], ['biberon', 'when-autre']]) {
      if (type === 'biberon') await openBiberon(page); else await page.click('[data-testid=action-couche]');
      await page.waitForSelector('[data-testid=champ-fait-par]');
      assert.deepEqual(await page.$$eval('[data-testid=fait-par]', (els) => els.map((e) => e.textContent)), ['Maman', PARENT, GARDE, 'Mamie Prénom-Long'], 'parents, puis gardes, par nom');
      await shot(type);
      const bottom = await page.$eval(`[data-testid=sheet-${type}] [data-testid=${last}]`, (el) => el.getBoundingClientRect().bottom);
      assert.ok(bottom <= profile.screen.height, `${type} ${label} : « C'était » reste à l'écran sans défiler (${bottom})`);
      await page.click('.sheet-close');
      await page.waitForSelector(`[data-testid=sheet-${type}]`, { state: 'detached' });
    }
    await page.click('[data-testid=open-historique]');
    await page.click('[data-testid=tl-item][data-type=couche] button').catch(() => {}); // juste après minuit : la veille
    await page.waitForSelector('[data-testid=sheet-edit]');
    await page.evaluate(() => document.querySelector('[data-testid=champ-fait-par]').scrollIntoView({ block: 'center' }));
    await shot('modifier');
    await ctx.close();
  })));
});

test('numéro de version tout en bas des Réglages, parents et garde', async () => {
  const { VERSION } = await import('../../js/version.js');
  for (const { page } of [P, G]) {
    await page.click('[data-testid=open-reglages]');
    assert.equal(await text(page, '[data-testid=reg-version]'), `Version ${VERSION}`);
    assert.ok(await page.evaluate(() => {
      const v = document.querySelector('[data-testid=reg-version]').getBoundingClientRect();
      return [...document.querySelectorAll('[data-testid=screen-reglages] :is(button, .card)')].every((el) => el.getBoundingClientRect().bottom <= v.top);
    }), 'sous tout le reste');
    await checkLayout(page, 'réglages avec version');
    await page.click('[data-testid=screen-back]');
  }
});
