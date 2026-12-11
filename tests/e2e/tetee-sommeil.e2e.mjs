// Clea & Nous — tétée et sommeil (phase 4), sur plusieurs appareils.
// A et B : deux téléphones du compte parent de test ; G : le compte garde de test.
// Foyer « TEST e2e » uniquement.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup, openApp, cleanTestHousehold, rest, devices, waitStatus, waitRealtime, localEvents,
  checkLayout, checkNoWhite, openChrono, stopTetee, waitChronoAtLeast, waitChronoSince, waitSettled, TEST_HOUSEHOLD, TIMEOUT, SHOTS,
} from './helpers.mjs';

let env, A, B, G;

before(async () => {
  env = await setup();
  await cleanTestHousehold(env.parent);
  A = await openApp(env, env.parent, 'A', { device: devices['iPhone 13'] });
  B = await openApp(env, env.parent, 'B', { device: devices['Pixel 7'] });
  G = await openApp(env, env.garde, 'G', { device: devices['Pixel 7'] });
  for (const x of [A, B, G]) await waitRealtime(x.page);
});

after(async () => {
  if (env?.parent) await cleanTestHousehold(env.parent).catch(() => {});
  await env?.browser?.close();
  await env?.server?.close();
});

// La carte « Tétée en cours » de l'accueil (présente sur tous les téléphones).
const LEAD = '[data-testid=chrono] [data-chrono=lead]';
const TOTAL = '[data-testid=chrono] [data-chrono=total]';
const chronoId = (page) => page.getAttribute('[data-testid=chrono]', 'data-id');
const chronoSeconds = async (page) => {
  const t = (await page.textContent('[data-testid=chrono] [data-chrono=total]')).split(':').map(Number);
  return t.reduce((acc, n) => acc * 60 + n, 0);
};
const waitText = (page, sel, re) => page.waitForFunction(
  ([s, src]) => new RegExp(src).test(document.querySelector(s)?.textContent || ''),
  [sel, re.source], { timeout: TIMEOUT });
/** Tous les appareils ont vu la fin de la tétée (sinon Tétée ramène au chrono). */
const allIdle = () => Promise.all([A, B, G].map((x) => x.page.waitForSelector('[data-testid=hero]', { timeout: TIMEOUT })));
const ongoingOnServer = (type) => rest(env.parent,
  `events?select=id,data,started_at&household_id=eq.${TEST_HOUSEHOLD}&type=eq.${type}&ended_at=is.null&deleted_at=is.null`);

test('tétée lancée dans A : le chrono tourne dans B et chez la garde', async () => {
  await A.page.click('[data-testid=action-tetee]');
  await A.page.click('[data-testid=tetee-start-G]');
  await A.page.waitForSelector('[data-testid=chrono-screen]'); // le chrono s'ouvre chez celle qui lance
  await A.page.waitForSelector('[data-testid=chrono]');
  const id = await chronoId(A.page);

  for (const x of [B, G]) {
    await x.page.waitForSelector(`[data-testid=chrono][data-id="${id}"]`, { timeout: TIMEOUT });
    await waitText(x.page, LEAD, /sein gauche/);
  }
  // Le chrono avance dans B (attente sur un état, pas sur un délai fixe).
  await waitChronoAtLeast(B.page, TOTAL, (await chronoSeconds(B.page)) + 2);

  // Même horodatage de départ partout : chaque téléphone affiche le temps écoulé depuis
  // l'heure de début enregistrée sur le serveur (aucune course entre deux lectures).
  const [srv] = await ongoingOnServer('tetee');
  assert.equal(srv?.id, id);
  for (const x of [A, B]) await waitChronoSince(x.page, TOTAL, Date.parse(srv.started_at));

  // Écran maintenu allumé pendant la tétée (Wake Lock demandé)
  assert.notEqual(await A.page.getAttribute('body', 'data-wakelock'), 'off');
  await A.page.screenshot({ path: `${SHOTS}iphone-13-jour-chrono.png`, animations: 'disabled' });
  await checkLayout(A.page, 'chrono');
});

test('changer de sein, pause et stop depuis l\'un ou l\'autre téléphone', async () => {
  // Un tap sur l'autre sein change de côté.
  await openChrono(B.page);
  await B.page.click('[data-testid=tt-side-D]');
  await waitText(A.page, LEAD, /sein droit/);

  await A.page.click('[data-testid=chrono-pause]');
  await waitText(B.page, LEAD, /en pause/);
  assert.equal(await B.page.textContent('[data-testid=tt-side-D] .tt-badge'), 'En pause');
  const p1 = await chronoSeconds(B.page);
  await B.page.waitForTimeout(1500);
  assert.equal(await chronoSeconds(B.page), p1, 'en pause, le chrono ne bouge plus');

  await B.page.click('[data-testid=chrono-resume]');
  await waitText(A.page, LEAD, /sein droit/);

  await stopTetee(B.page);
  assert.match(await B.page.textContent('[data-testid=toast-text]'), /Tétée terminée/);
  // L'écran du chrono se referme aussi chez A, sans rien toucher.
  await A.page.waitForSelector('[data-testid=screen-tetee]', { state: 'detached', timeout: TIMEOUT });
  for (const x of [A, B]) {
    await x.page.waitForSelector('[data-testid=next-breast]', { timeout: TIMEOUT });
    assert.match(await x.page.textContent('[data-testid=next-breast]'), /Gauche/);
  }
  // Mode garde : pas de prochain sein, « Dernier repas » à la place.
  await G.page.waitForSelector('[data-testid=hero]', { timeout: TIMEOUT });
  assert.match(await G.page.textContent('[data-testid=hero]'), /Dernier repas/);
  assert.equal(await G.page.locator('[data-testid=next-breast]').count(), 0);
  assert.equal(await A.page.getAttribute('body', 'data-wakelock'), 'off', 'Wake Lock relâché');
  assert.equal((await ongoingOnServer('tetee')).length, 0);
});

test('« Annuler » après Stop : la tétée reprend, rien n\'est supprimé', async () => {
  await A.page.click('[data-testid=action-tetee]');
  await A.page.click('[data-testid=tetee-start-D]');
  const id = await (await A.page.waitForSelector('[data-testid=chrono]')).getAttribute('data-id');
  await stopTetee(A.page);
  await A.page.waitForSelector('[data-testid=hero]');
  await A.page.click('[data-testid=toast-undo]');
  await A.page.waitForSelector(`[data-testid=chrono][data-id="${id}"]`);
  await B.page.waitForSelector(`[data-testid=chrono][data-id="${id}"]`, { timeout: TIMEOUT });
  await stopTetee(A.page);
  await waitStatus(A.page, 'Synchronisé');
  await allIdle();
});

test('deux lancements simultanés (A et B) : une seule tétée, adoptée partout', async () => {
  // Les deux panneaux sont ouverts, puis les deux parents touchent leur sein en même temps.
  for (const x of [A, B]) {
    await x.page.click('[data-testid=action-tetee]');
    await x.page.waitForSelector('[data-testid=tetee-start-G]');
  }
  await Promise.all([
    A.page.click('[data-testid=tetee-start-G]'),
    B.page.click('[data-testid=tetee-start-D]'),
  ]);

  for (const x of [A, B]) await x.page.waitForSelector('[data-testid=chrono]', { timeout: TIMEOUT });
  await waitStatus(A.page, 'Synchronisé');
  await waitStatus(B.page, 'Synchronisé');
  let srv = [];
  for (let i = 0; i < 40 && srv.length === 0; i++) {
    srv = await ongoingOnServer('tetee');
    if (!srv.length) await A.page.waitForTimeout(250);
  }
  assert.equal(srv.length, 1, 'une seule tétée en cours côté serveur');
  for (const x of [A, B, G]) {
    await x.page.waitForSelector(`[data-testid=chrono][data-id="${srv[0].id}"]`, { timeout: TIMEOUT });
  }
  for (const x of [A, B]) {
    const local = (await localEvents(x.page)).filter((e) => e.type === 'tetee' && !e.ended_at);
    assert.deepEqual(local.map((e) => e.id), [srv[0].id], 'pas de doublon local');
  }
  await stopTetee(A.page);
  await waitStatus(A.page, 'Synchronisé');
  await allIdle();
});

test('lancement hors ligne pendant qu\'un autre téléphone lance : adoption sans erreur', async () => {
  await B.ctx.setOffline(true);
  await waitStatus(B.page, 'Hors ligne');
  await B.page.click('[data-testid=action-tetee]');
  await B.page.click('[data-testid=tetee-start-G]');
  const offlineId = await (await B.page.waitForSelector('[data-testid=chrono]')).getAttribute('data-id');

  await A.page.click('[data-testid=action-tetee]');
  await A.page.click('[data-testid=tetee-start-D]');
  const onlineId = await (await A.page.waitForSelector('[data-testid=chrono]')).getAttribute('data-id');
  await waitStatus(A.page, 'Synchronisé');
  assert.notEqual(offlineId, onlineId);

  await B.ctx.setOffline(false);
  await B.page.waitForSelector(`[data-testid=chrono][data-id="${onlineId}"]`, { timeout: TIMEOUT });
  await waitStatus(B.page, 'Synchronisé');
  assert.equal(await B.page.locator('.form-error, [role=alert]').count(), 0, 'aucune erreur affichée');
  const srv = await ongoingOnServer('tetee');
  assert.deepEqual(srv.map((r) => r.id), [onlineId]);
  await stopTetee(A.page);
  await waitStatus(A.page, 'Synchronisé');
  await allIdle();
});

test('tétée notée après coup', async () => {
  await A.page.click('[data-testid=action-tetee]');
  await A.page.click('[data-testid=tetee-manuelle]');
  await A.page.click('[data-testid=tetee-premier-D]');
  await A.page.click('[data-testid=tetee-manuelle-1-plus]');   // droit 15 min
  await A.page.click('[data-testid=tetee-manuelle-2-moins]');  // gauche 5 min
  await A.page.screenshot({ path: `${SHOTS}iphone-13-jour-tetee-passee.png`, animations: 'disabled' });
  await checkLayout(A.page, 'tétée passée');
  await A.page.click('[data-testid=tetee-manuelle-ok]');
  await waitText(A.page, '[data-testid=toast-text]', /Tétée de 20\smin notée/);
  const id = await A.page.getAttribute('[data-testid=toast]', 'data-event-id');
  const e = (await localEvents(A.page)).find((x) => x.id === id);
  assert.ok(e.ended_at, 'tétée terminée');
  assert.deepEqual(e.data.segments.map((s) => s.sein), ['D', 'G']);
  // La plus récente des tétées n'est pas celle-ci (notée 45 min plus tôt) : rien ne s'affiche de faux.
  await A.page.click('[data-testid=toast-undo]');
  await waitStatus(A.page, 'Synchronisé');
});

test('sommeil : s\'endort dans A, se réveille dans B, sieste / nuit', async () => {
  await A.page.click('[data-testid=action-dodo]');
  await waitText(A.page, '[data-testid=toast-text]', /(Sieste|Nuit) commencée/);
  for (const x of [A, B, G]) {
    await x.page.waitForSelector('[data-testid=sleep][data-state=dort]', { timeout: TIMEOUT });
  }
  assert.match(await B.page.textContent('[data-testid=sleep]'), /Dort depuis/);
  assert.equal(await B.page.textContent('[data-testid=action-dodo] .action-label'), 'Réveil');

  // Le type choisi automatiquement s'affiche en pastille ; le toast propose de l'inverser
  const auto = await A.page.getAttribute('[data-testid=sleep]', 'data-kind');
  const label = { sieste: 'Sieste', nuit: 'Nuit' };
  const inverse = auto === 'nuit' ? 'sieste' : 'nuit';
  assert.equal((await B.page.textContent('[data-testid=sleep-kind-pill]')).trim(), label[auto]);
  assert.equal((await A.page.textContent('[data-testid=toast-kind]')).trim(), `Changer en ${inverse}`);
  await A.page.click('[data-testid=toast-kind]');
  await waitText(A.page, '[data-testid=toast-text]', new RegExp(`${label[inverse]} commencée`));
  await B.page.waitForSelector(`[data-testid=sleep][data-kind=${inverse}]`, { timeout: TIMEOUT });
  assert.equal((await B.page.textContent('[data-testid=sleep-kind-pill]')).trim(), label[inverse]);

  // Bascule manuelle du type depuis la carte, figée ensuite
  const kind = await A.page.getAttribute('[data-testid=sleep]', 'data-kind');
  const other = kind === 'nuit' ? 'sieste' : 'nuit';
  await A.page.click('[data-testid=sleep]');            // la carte ouvre la page Sommeil (sieste ou nuit, réveil)
  await A.page.waitForSelector('[data-testid=screen-stats-sommeil] [data-testid=sleep-now]');
  await A.page.click(`[data-testid=sleep-kind-${other}]`);
  await B.page.waitForSelector(`[data-testid=sleep][data-kind=${other}]`, { timeout: TIMEOUT });
  await A.page.click('[data-testid=screen-back]');
  await A.page.waitForSelector('.screen', { state: 'detached' });
  await A.page.screenshot({ path: `${SHOTS}iphone-13-jour-dort.png`, animations: 'disabled' });
  await checkLayout(A.page, 'dort');

  await B.page.click('[data-testid=action-dodo]');
  await waitText(B.page, '[data-testid=toast-text]', /se réveille/);
  for (const x of [A, B, G]) {
    await x.page.waitForSelector('[data-testid=sleep][data-state=eveillee]', { timeout: TIMEOUT });
  }
  assert.match(await A.page.textContent('[data-testid=sleep]'), /Éveillée/);

  await waitStatus(B.page, 'Synchronisé');
  const [row] = await rest(env.parent,
    `events?select=ended_at,data&household_id=eq.${TEST_HOUSEHOLD}&type=eq.sommeil&deleted_at=is.null`);
  assert.ok(row.ended_at);
  assert.deepEqual(row.data, { kind: other, kind_manuel: true });

  // Nouveau sommeil, puis « Annuler » le réveil : elle dort toujours (rien n'est supprimé)
  await B.page.click('[data-testid=action-dodo]');
  await B.page.waitForSelector('[data-testid=sleep][data-state=dort]');
  await B.page.click('[data-testid=action-dodo]');
  await B.page.waitForSelector('[data-testid=sleep][data-state=eveillee]');
  await B.page.click('[data-testid=toast-undo]');
  // « 1 sommeil en cours » sur le serveur est vrai deux fois : avant que le réveil n'y arrive, puis
  // après « Annuler ». On attend donc l'état de B (sommeil rouvert en local, outbox vide : les trois
  // envois sont arrivés, dans l'ordre), puis on lit le serveur une seule fois.
  await waitSettled(B.page, (events) => {
    const s = events.filter((e) => e.type === 'sommeil' && !e.deleted_at)
      .sort((x, y) => Date.parse(y.started_at) - Date.parse(x.started_at))[0];
    return Boolean(s) && s.ended_at == null;
  });
  const ongoing = await ongoingOnServer('sommeil');
  assert.equal(ongoing.length, 1, `un seul sommeil en cours sur le serveur : ${JSON.stringify(ongoing)}`);
  await A.page.waitForSelector('[data-testid=sleep][data-state=dort]', { timeout: TIMEOUT });
  await B.page.click('[data-testid=action-dodo]');
  await waitStatus(B.page, 'Synchronisé');
});

test('chrono et sommeil en mode nuit : aucun blanc (Pixel 7)', async () => {
  const N = await openApp(env, env.parent, 'N', { device: devices['Pixel 7'], theme: 'nuit' });
  await N.page.click('[data-testid=action-tetee]');
  await N.page.waitForTimeout(400);
  await N.page.screenshot({ path: `${SHOTS}pixel-7-nuit-tetee.png`, animations: 'disabled' });
  await checkNoWhite(N.page, 'choix du sein');
  await N.page.click('[data-testid=tetee-start-G]');
  await N.page.waitForSelector('[data-testid=chrono-screen]');
  await N.page.waitForTimeout(1200);
  await N.page.screenshot({ path: `${SHOTS}pixel-7-nuit-chrono.png`, animations: 'disabled' });
  await checkNoWhite(N.page, 'chrono');
  await checkLayout(N.page, 'chrono nuit');
  await stopTetee(N.page);
  await waitStatus(N.page, 'Synchronisé');
  await N.ctx.close();
});
