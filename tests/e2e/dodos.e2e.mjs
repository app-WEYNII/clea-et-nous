// Clea & Nous — v39 : un réveil termine le dodo. Anciens sommeils et passage de la v38 à la v39.
// - un sommeil de 23 h avec 13 réveils : 14 dodos, l'accueil ne montre que celui en cours ;
// - deux sommeils qui se chevauchent : le temps commun compté une seule fois, l'autre reste modifiable ;
// - un réveil resté ouvert (v38) : éveillée ; « Dodo » termine l'ancien sommeil PUIS commence le nouveau,
//   chez le parent et chez la garde (sommeil lancé par un parent) ;
// - hors ligne : Réveillée, Dodo, Réveillée, Dodo, une heure modifiée : rien de perdu, bon ordre ;
// - un dodo refusé par le serveur mais terminé pendant l'envoi : gardé.
// Foyer « TEST e2e » uniquement ; tout se passe hier à partir de 15 h (fakeDay).

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, waitRealtime, waitStatus, waitSettled, waitLocal, waitChronoSince, fakeDay,
  checkLayout, TEST_HOUSEHOLD, TIMEOUT, SHOTS,
} from './helpers.mjs';
import { parisDay, parisWallToMs } from '../../js/calc.js';

const MIN = 60_000;
const jour = fakeDay(15);
const BANNER = '[data-testid=sleep-banner]';
const CARD = '[data-testid=sleep]';
let env, baby, A, G;

const iso = (ms) => new Date(ms).toISOString();
const hhmm = (ms) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(ms);
const sp = (t) => (t || '').replace(/[\u00a0\u202f]/g, ' ').trim();
const text = async (page, sel) => sp(await page.textContent(sel));
const ev = async (type, start, end, data = {}, session = env.parent) => {
  const id = randomUUID();
  await restWrite(session, 'POST', 'events', {
    id, household_id: TEST_HOUSEHOLD, baby_id: baby, type, started_at: iso(start), ended_at: end == null ? null : iso(end), data,
  });
  return id;
};
/** Comme un téléphone en v38 : « nuit » ou « sieste » choisi à la main, réveils sans clore le sommeil. */
const sommeil = (start, end, session) => ev('sommeil', start, end, { kind: 'nuit', kind_manuel: true }, session);
const reveil = (cible, start, end, session) => ev('reveil', start, end, { cible }, session);
const onServer = (q) => rest(env.parent, `events?household_id=eq.${TEST_HOUSEHOLD}&${q}`);
const sleeps = () => onServer('type=eq.sommeil&deleted_at=is.null&select=id,started_at,ended_at,created_by&order=started_at');
const card = (page, re) => page.waitForFunction(([sel, src]) => new RegExp(src).test((document.querySelector(sel)?.textContent || '').replace(/[\u00a0\u202f]/g, ' ')),
  [CARD, re.source], { timeout: TIMEOUT });
const back = async (page) => { await page.click('[data-testid=screen-back]'); await page.waitForSelector('.screen', { state: 'detached' }); };
const noError = async (page) => assert.equal(await page.locator('[data-testid=notice]').count(), 0, 'aucun avis attendu');

/** Foyer vide, puis les saisies de `seed`, reçues par les deux téléphones. */
async function start(seed) {
  await cleanTestHousehold(env.parent, env.garde);
  const ids = await seed();
  for (const x of [A, G]) {
    await waitSettled(x.page, (events, want) => {
      const live = events.filter((e) => !e.deleted_at).map((e) => e.id);
      return live.length === want.length && want.every((id) => live.includes(id));
    }, ids);
  }
}

before(async () => {
  env = await setup();
  [{ id: baby }] = await rest(env.parent, `babies?household_id=eq.${TEST_HOUSEHOLD}&select=id&order=created_at&limit=1`);
  await cleanTestHousehold(env.parent, env.garde);
  A = await openApp(env, env.parent, 'A', { device: devices['iPhone 13'], prepare: jour.prepare });
  G = await openApp(env, env.garde, 'G', { device: devices['Pixel 7'], prepare: jour.prepare });
  for (const x of [A, G]) await waitRealtime(x.page);
  // Après une longue pause, Supabase annonce « abonné » un peu avant d'écouter vraiment : une première
  // saisie peut se perdre (l'app la rattrape au retour au premier plan). On attend qu'une arrive.
  for (let k = 0, heard = false; !heard; k++) {
    assert.ok(k < 10, 'Realtime : aucune saisie reçue');
    const id = await ev('note', jour.now(), null, { texte: 'écoute ?', premiere_fois: false });
    heard = await Promise.all([A, G].map((x) => waitLocal(x.page, id, true, 3000))).then(() => true, () => false);
  }
});

after(async () => {
  if (env?.parent) await cleanTestHousehold(env.parent, env.garde).catch(() => {});
  await env?.browser?.close();
  await env?.server?.close();
});

test('sommeil de 23 h avec 13 réveils : 14 dodos, la bonne durée partout', async () => {
  const now = jour.now();
  const t0 = now - 23 * 60 * MIN;
  const dodos = Array.from({ length: 14 }, (_, k) => [t0 + k * 100 * MIN, t0 + (k * 100 + 80) * MIN]); // 14 × 1 h 20, 13 × 20 min
  let id;
  await start(async () => {
    id = await sommeil(t0, null);
    const ids = [id];
    for (let k = 0; k < 13; k++) ids.push(await reveil(id, dodos[k][1], dodos[k + 1][0]));
    return ids;
  });
  const lastStart = dodos[13][0];

  // Accueil, chez le parent et chez la garde : le dodo en cours seulement.
  for (const x of [A, G]) {
    await card(x.page, new RegExp(`^(Sieste|Nuit)1 h 2\\d?.*depuis ${hhmm(lastStart)}$`));
    await waitChronoSince(x.page, `${BANNER} [data-sleep=chrono]`, lastStart);
  }
  await A.page.screenshot({ path: `${SHOTS}v39-13-reveils-accueil.png`, animations: 'disabled' });
  const midnight = (() => { const d = parisDay(now); return parisWallToMs(d.y, d.mo, d.d, 0, 0); })();
  const today = dodos.reduce((ms, [a, b]) => ms + Math.max(0, b - Math.max(a, midnight)), 0);
  const shown = /(?:(\d+) h ?)?(\d+)?/.exec(await text(A.page, '[data-testid=stat-sommeil]'));
  const minutes = Number(shown[1] || 0) * 60 + Number(shown[2] || 0);
  assert.ok(Math.abs(minutes - today / MIN) <= 5, `aujourd'hui : ${minutes} min affichées, ${today / MIN} attendues`);

  // Page Sommeil : 24 h glissantes.
  await A.page.click(CARD);
  await A.page.waitForSelector('[data-testid=stat-dormi-24h]');
  assert.match(await text(A.page, '[data-testid=stat-dormi-24h]'), /18 h 4\d14 dodos$/);
  assert.match(await text(A.page, '[data-testid=stat-plus-long-24h]'), /1 h 2\d?/);
  const rows = (await A.page.$$eval('[data-testid=dodo-24h]', (els) => els.map((e) => e.textContent))).map(sp);
  assert.equal(rows.length, 14);
  assert.match(rows[0], new RegExp(`^${hhmm(lastStart)} → en cours1 h 2\\d?$`));
  assert.match(rows[1], new RegExp(`${hhmm(dodos[12][0])} → ${hhmm(dodos[12][1])}1 h 20$`));
  assert.match(rows[13], new RegExp(`^hier à ${hhmm(t0)} → ${hhmm(dodos[0][1])}1 h 20$`));
  await checkLayout(A.page, 'page Sommeil, 14 dodos');
  await A.page.screenshot({ path: `${SHOTS}v39-13-reveils-sommeil.png`, animations: 'disabled' });
  await back(A.page);

  // Journée : un dodo par ligne, au jour où il commence ; toutes ouvrent le même sommeil.
  await A.page.click('[data-testid=open-historique]');
  const line = A.page.locator(`[data-testid=tl-item][data-id="${id}"]`);
  const count = async (n) => {
    await A.page.waitForFunction(([i, want]) => document.querySelectorAll(`[data-testid=tl-item][data-id="${i}"]`).length === want, [id, n], { timeout: TIMEOUT });
  };
  const nToday = dodos.filter(([a]) => a >= midnight).length;
  await count(nToday);
  await A.page.screenshot({ path: `${SHOTS}v39-13-reveils-journee.png`, animations: 'disabled' });
  await A.page.click('[data-testid=jour-precedent]');
  await count(14 - nToday);
  assert.equal(await A.page.locator('[data-testid=tl-item]:not([data-suite])').count(), 1, 'commentaire et échanges : une seule ligne');

  // La supprimer supprime le sommeil entier, et le dit ; « Annuler » remet tout.
  let asked = '';
  A.page.once('dialog', (d) => { asked = d.message(); });
  await line.first().locator('.tl-btn').click();
  await A.page.click('[data-testid=edit-delete]');
  await count(0);
  assert.match(sp(asked), /ce sommeil et ses 14 dodos/);
  await A.page.click('[data-testid=toast-undo]');
  await count(14 - nToday);
  await back(A.page);
  // Les réveils reviennent avec lui (cascade du serveur) : l'accueil retrouve le dodo en cours.
  await waitStatus(A.page, 'Synchronisé');
  for (const x of [A, G]) await card(x.page, new RegExp(`depuis ${hhmm(lastStart)}$`));

  // « Réveillée » : ce dodo se termine, l'ancien sommeil garde ses réveils.
  await A.page.click('[data-testid=action-dodo]');
  for (const x of [A, G]) await card(x.page, /^Éveillée0 min.*dernier dodo 1 h 2\d?$/);
  await waitStatus(A.page, 'Synchronisé');
  const server = await sleeps();
  assert.deepEqual([server.length, server[0].id, server[0].ended_at != null], [1, id, true]);
  assert.equal((await onServer('type=eq.reveil&deleted_at=is.null&select=id')).length, 13);
});

test('deux sommeils qui se chevauchent : comptés une fois, une ligne, l\'autre reste modifiable', async () => {
  const now = jour.now();
  const t = (min) => now - min * MIN;
  let one, two;
  await start(async () => {
    one = await sommeil(t(300), t(180));             // le parent : 2 h
    two = await sommeil(t(240), t(120), env.garde);  // la garde : 2 h, dont 1 h en commun
    return [one, two, await ev('reaction', t(100), null, { cible: two, emoji: '👍' })];
  });
  for (const x of [A, G]) {
    await card(x.page, /dernier dodo 3 h$/);
    assert.equal(await text(x.page, '[data-testid=stat-sommeil]'), '3 h dodo');
    assert.equal(await x.page.locator('[data-testid=anneau] [data-ring=sommeil]').count(), 1);
  }
  await A.page.click('[data-testid=open-historique]');
  const item = A.page.locator('[data-testid=tl-item][data-type=sommeil]');
  await item.first().waitFor({ timeout: TIMEOUT });
  assert.equal(await item.count(), 1);
  assert.match(sp(await item.textContent()), new RegExp(`3 h, réveil à ${hhmm(t(120))}`));
  const also = A.page.locator(`[data-testid=tl-also][data-id="${two}"]`);
  assert.match(sp(await also.textContent()), new RegExp(`Noté aussi : ${hhmm(t(240))} → ${hhmm(t(120))} · par Garde test`));
  assert.equal(await A.page.getByText('👍').count(), 1, 'sa réaction, une seule fois');
  await checkLayout(A.page, 'journée, sommeils fusionnés');
  await also.locator('.tl-also-btn').click();
  await A.page.waitForSelector('[data-testid=sheet-edit]');
  assert.equal(await A.page.inputValue('[data-testid=edit-debut]'), hhmm(t(240)));
  await A.page.click('[data-testid=edit-delete]'); // corrigé : il ne reste que le premier
  await also.waitFor({ state: 'detached', timeout: TIMEOUT });
  assert.match(sp(await item.textContent()), new RegExp(`2 h, réveil à ${hhmm(t(180))}`));
  await back(A.page);
  await waitStatus(A.page, 'Synchronisé');
});

for (const who of ['parent', 'garde']) {
  test(`v38 → v39, réveil resté ouvert, côté ${who} : l'ancien sommeil se termine à ce réveil, puis le nouveau commence`, async () => {
    const now = jour.now();
    const t = (min) => now - min * MIN;
    let old, closed, open;
    await start(async () => {
      old = await sommeil(t(180), null);          // lancé par un parent dans les deux cas
      closed = await reveil(old, t(120), t(110));
      open = await reveil(old, t(25), null);
      return [old, closed, open];
    });
    const X = who === 'parent' ? A : G;
    const session = who === 'parent' ? env.parent : env.garde;
    // Éveillée depuis le début du réveil : ni ligne de sommeil ni « Réveillée ».
    for (const x of [A, G]) {
      await card(x.page, /^Éveillée2[5-9] min.*dernier dodo 1 h 25$/);
      assert.equal(await x.page.locator(BANNER).count(), 0);
      assert.equal(await x.page.textContent('[data-testid=action-dodo] .action-label'), 'Dodo');
    }

    const sent = [];
    const log = (r) => { if (r.method() === 'POST' && r.url().includes('/rest/v1/events')) { const b = r.postDataJSON(); sent.push(Array.isArray(b) ? b[0] : b); } };
    X.page.on('request', log);
    await X.page.click('[data-testid=action-dodo]');
    await X.page.waitForSelector(BANNER);
    const next = await X.page.getAttribute(BANNER, 'data-id');
    assert.notEqual(next, old);
    await waitStatus(X.page, 'Synchronisé');
    X.page.off('request', log);
    assert.deepEqual(sent.map((r) => r.id), [old, open, next], 'ordre des envois');
    await noError(X.page);

    const server = await sleeps();
    assert.deepEqual(server.map((s) => [s.id, s.created_by]), [[old, env.parent.user.id], [next, session.user.id]]);
    assert.equal(Date.parse(server[0].ended_at), t(25), 'fin de l\'ancien = début du réveil ouvert');
    assert.equal(server[1].ended_at, null);
    const wakes = await onServer(`type=eq.reveil&data->>cible=eq.${old}&deleted_at=is.null&select=id`);
    assert.deepEqual(wakes.map((w) => w.id), [closed], 'le réveil ouvert est retiré, l\'ancien réveil reste');
    for (const x of [A, G]) await x.page.waitForSelector(`${BANNER}[data-id="${next}"]`, { timeout: TIMEOUT });

    // « Annuler » : le nouveau dodo disparaît, l'ancien reste terminé à la bonne heure.
    await X.page.click('[data-testid=toast-undo]');
    for (const x of [A, G]) await card(x.page, /^Éveillée2[5-9] min.*dernier dodo 1 h 25$/);
    await waitStatus(X.page, 'Synchronisé');
    await noError(X.page);
  });
}

test('un téléphone resté en v38 note encore des réveils : la v39 les affiche comme des dodos', async () => {
  const now = jour.now();
  const t = (min) => now - min * MIN;
  let id, w;
  await start(async () => { id = await sommeil(t(60), null); return [id]; });
  for (const x of [A, G]) await waitChronoSince(x.page, `${BANNER} [data-sleep=chrono]`, t(60));
  // Réveillée (v38) : elle est éveillée ; Rendormie : un nouveau dodo.
  w = await reveil(id, t(20), null, env.garde);
  for (const x of [A, G]) await card(x.page, /^Éveillée2\d min.*dernier dodo 40 min$/);
  await restWrite(env.garde, 'PATCH', `events?id=eq.${w}`, { ended_at: iso(t(5)) });
  for (const x of [A, G]) {
    await card(x.page, new RegExp(`depuis ${hhmm(t(5))}$`));
    await waitChronoSince(x.page, `${BANNER} [data-sleep=chrono]`, t(5));
  }
});

test('hors ligne : Réveillée, Dodo, Réveillée, Dodo, une heure modifiée, puis le réseau : rien de perdu, bon ordre', async () => {
  await start(async () => []);
  const T = Math.floor(jour.now() / MIN) * MIN;
  const t = (min) => T - min * MIN;
  // Horloge arrêtée, avancée à la main : des heures exactes à comparer.
  const X = await openApp(env, env.parent, 'hors ligne', { device: devices['iPhone 13'], prepare: (ctx) => ctx.clock.setFixedTime(t(120)) });
  const p = X.page;
  const tap = async (ms, sleeping) => {
    await p.clock.setFixedTime(ms);
    await p.click('[data-testid=action-dodo]');
    await p.waitForSelector(`[data-testid=action-dodo][data-state=${sleeping ? 'dort' : 'eveillee'}]`);
    return sleeping ? p.getAttribute(BANNER, 'data-id') : null;
  };
  const s1 = await tap(t(120), true);
  await waitStatus(p, 'Synchronisé');

  await X.ctx.setOffline(true);
  await waitStatus(p, 'Hors ligne');
  await tap(t(60), false);
  // L'horloge du téléphone recule d'une seconde : l'ordre de la file ne doit pas en dépendre.
  const s2 = await tap(t(60) - 1000, true);
  await tap(t(30), false);
  const s3 = await tap(t(20), true);
  await p.clock.setFixedTime(T);
  await waitStatus(p, '3 en attente');

  // L'heure de fin du PREMIER sommeil, corrigée alors que les suivants existent déjà.
  await p.click('[data-testid=open-historique]');
  await p.click(`[data-testid=tl-item][data-id="${s1}"] .tl-btn`);
  await p.fill('[data-testid=edit-fin]', hhmm(t(70)));
  await p.click('[data-testid=edit-save]');
  await p.waitForSelector('[data-testid=sheet-edit]', { state: 'detached' });
  await back(p);

  // Ce qui ARRIVE au serveur : un premier envoi peut partir trop tôt, échouer et être refait.
  const sent = [];
  p.on('response', (res) => { const r = res.request(); if (r.method() === 'POST' && r.url().includes('/rest/v1/events')) { const b = r.postDataJSON(); sent.push(Array.isArray(b) ? b[0] : b); } });
  await X.ctx.setOffline(false);
  await p.evaluate(() => window.dispatchEvent(new Event('online')));
  await waitSettled(p, (events, id) => events.some((e) => e.id === id && !e._pending), s3);
  assert.deepEqual(sent.map((r) => [r.id, r.ended_at != null]), [[s1, true], [s2, true], [s3, false]], 'chaque fin arrive avant le dodo suivant');
  assert.equal(await p.locator('[data-testid=notice]').count(), 0, 'ni refus, ni « dort déjà »');

  const server = await sleeps();
  assert.deepEqual(server.map((s) => [s.id, Date.parse(s.started_at), s.ended_at && Date.parse(s.ended_at)]), [
    [s1, t(120), t(70)], [s2, t(60) - 1000, t(30)], [s3, t(20), null],
  ]);
  assert.equal((await onServer('type=eq.reveil&deleted_at=is.null&select=id')).length, 0);
  // Les autres téléphones ont les trois dodos, et elle dort.
  for (const x of [A, G]) await x.page.waitForSelector(`${BANNER}[data-id="${s3}"]`, { timeout: TIMEOUT });
  await A.page.click(CARD);
  await A.page.waitForFunction(() => document.querySelectorAll('[data-testid=dodo-24h]').length === 3, null, { timeout: TIMEOUT });
  await back(A.page);
  await X.ctx.close();
});

test('dodo refusé (un autre est en cours) mais terminé pendant l\'envoi : il est gardé', async () => {
  await start(async () => []);
  await G.ctx.setOffline(true);
  await G.page.click('[data-testid=action-dodo]');
  await G.page.waitForSelector(BANNER);
  const mine = await G.page.getAttribute(BANNER, 'data-id');
  await waitStatus(G.page, '1 en attente');
  await A.page.click('[data-testid=action-dodo]');
  await A.page.waitForSelector(BANNER);
  const other = await A.page.getAttribute(BANNER, 'data-id');
  await waitStatus(A.page, 'Synchronisé');

  const statuses = [];
  const end = iso(jour.now());
  const handler = async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const resp = await route.fetch();
    statuses.push(resp.status());
    // Le serveur a refusé ; avant que le téléphone ne l'apprenne, le dodo se termine.
    if (statuses.length === 1) {
      await G.page.evaluate(async ([id, ended_at]) => {
        const sync = await import(new URL('js/sync.js', document.baseURI).href);
        await sync.save({ id, ended_at });
      }, [mine, end]);
    }
    return route.fulfill({ response: resp });
  };
  await G.page.route('**/rest/v1/events*', handler);
  await G.ctx.setOffline(false);
  await G.page.evaluate(() => window.dispatchEvent(new Event('online')));
  await waitSettled(G.page, (events, [a, b]) => events.some((e) => e.id === a && e.ended_at && !e._pending) && events.some((e) => e.id === b), [mine, other]);
  await G.page.unroute('**/rest/v1/events*', handler);
  assert.deepEqual(statuses, [409, 201], 'refusé ouvert, accepté terminé');
  const server = await sleeps();
  assert.deepEqual(server.map((s) => [s.id, s.ended_at != null]).sort(), [[mine, true], [other, false]].sort());
  await G.page.waitForSelector(`${BANNER}`, { timeout: TIMEOUT }); // l'autre dodo continue
});
