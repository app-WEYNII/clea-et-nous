// Clea & Nous — V2, bloc 0 : bandeau de sommeil, réveils sans clore le sommeil, garde qui
// pilote le sommeil d'un parent, avis du serveur (refus / neutralisation / « déjà en cours »).
// A : parent (iPhone 13) ; G : garde (Pixel 7). Foyer « TEST e2e » uniquement.
// Tout se passe hier à partir de 15 h (fakeDay) : même résultat à toute heure du lancement.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, waitStatus, waitRealtime, localEvent, waitLocal,
  checkLayout, checkNoWhite, recordPipi, waitChronoAtLeast, waitChronoSince, fakeDay, TEST_HOUSEHOLD, TIMEOUT, SHOTS,
} from './helpers.mjs';

const jour = fakeDay();
let env, A, G;

before(async () => {
  env = await setup();
  await cleanTestHousehold(env.parent, env.garde);
  A = await openApp(env, env.parent, 'A', { device: devices['iPhone 13'], prepare: jour.prepare });
  G = await openApp(env, env.garde, 'G', { device: devices['Pixel 7'], prepare: jour.prepare });
  for (const x of [A, G]) await waitRealtime(x.page);
});

after(async () => {
  if (env?.parent) await cleanTestHousehold(env.parent, env.garde).catch(() => {});
  await env?.browser?.close();
  await env?.server?.close();
});

const BANNER = '[data-testid=sleep-banner]';
const waitText = (page, sel, re) => page.waitForFunction(
  ([s, src]) => new RegExp(src).test(document.querySelector(s)?.textContent || ''),
  [sel, re.source], { timeout: TIMEOUT });
const chronoSeconds = async (page) => {
  const t = (await page.textContent(`${BANNER} [data-sleep=chrono]`)).split(':').map(Number);
  return t.reduce((acc, n) => acc * 60 + n, 0);
};
const onServer = (q) => rest(env.parent, `events?household_id=eq.${TEST_HOUSEHOLD}&${q}`);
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
/** Aucun avis d'erreur affiché (refus ou neutralisation). */
const noErrorNotice = async (page) =>
  assert.equal(await page.locator('[data-testid=notice][data-tone=error]').count(), 0, 'avis d\'erreur inattendu');
/** Appel d'un module de l'app depuis la page (même instance que l'app). */
const appModule = (page, path, fn, arg) => page.evaluate(async ([p, src, a]) => {
  const m = await import(new URL(p, document.baseURI).href);
  return (0, eval)(src)(m, a); // eslint-disable-line no-eval
}, [path, fn.toString(), arg]);

test('un seul sommeil : la garde, hors ligne, lance « Dodo » pendant que le parent le lance ; elle adopte celui du parent', async () => {
  await G.ctx.setOffline(true);
  await G.page.click('[data-testid=action-dodo]');            // sommeil local, en attente
  await waitStatus(G.page, '1 en attente');
  await A.page.click('[data-testid=action-dodo]');
  await A.page.waitForSelector(BANNER);
  const id = await A.page.getAttribute(BANNER, 'data-id');
  await waitStatus(A.page, 'Synchronisé');

  await G.ctx.setOffline(false);
  await G.page.evaluate(() => window.dispatchEvent(new Event('online')));
  // Refus 23505 → la garde adopte le sommeil du parent et le dit, sans erreur.
  await G.page.waitForSelector(`${BANNER}[data-id="${id}"]`, { timeout: TIMEOUT });
  await waitText(G.page, '[data-testid=notice-text]', /dort déjà depuis \d{1,2}:\d{2} · par Parent test/);
  assert.equal(await G.page.getAttribute('[data-testid=notice]', 'data-tone'), 'info');
  await waitStatus(G.page, 'Synchronisé');
  const open = await onServer('type=eq.sommeil&ended_at=is.null&deleted_at=is.null&select=id');
  assert.deepEqual(open.map((r) => r.id), [id]);
});

test('bandeau : compteur calculé depuis l\'heure enregistrée, identique partout, juste après réouverture', async () => {
  const id = await A.page.getAttribute(BANNER, 'data-id');
  await G.page.waitForSelector(`${BANNER}[data-id="${id}"]`);
  // Attentes sur un état, jamais sur un délai fixe (machine chargée : minuteur en retard).
  const CHRONO = `${BANNER} [data-sleep=chrono]`;
  await waitChronoAtLeast(G.page, CHRONO, (await chronoSeconds(G.page)) + 1);
  // Identique partout : chaque téléphone affiche le temps écoulé depuis l'heure enregistrée.
  const [srv] = await onServer(`id=eq.${id}&select=started_at`);
  const startMs = Date.parse(srv.started_at);
  for (const x of [A, G]) await waitChronoSince(x.page, CHRONO, startMs);

  // Fermeture / réouverture de l'app : le compteur reprend au bon temps (pas un minuteur local).
  await G.page.reload();
  await G.page.waitForSelector(`${BANNER}[data-id="${id}"]`, { timeout: TIMEOUT });
  await waitChronoSince(G.page, CHRONO, startMs);
  assert.equal(await G.page.textContent(`${BANNER} [data-sleep=label]`), 'Dort');
  assert.match(await G.page.textContent(`${BANNER} [data-sleep=detail]`), /^(Sieste|Nuit) en cours$/);
  assert.equal((await G.page.textContent('[data-testid=sleep-waking]')).trim(), 'Réveillée');
  // Un seul bouton sur la ligne : terminer, c'est « Fin dodo », juste en dessous.
  assert.equal(await G.page.locator(`${BANNER} .dock-btn:visible`).count(), 1);
  assert.equal(await G.page.textContent('[data-testid=action-dodo] .action-label'), 'Fin dodo');

  for (const [x, dev] of [[A, 'iphone-13'], [G, 'pixel-7']]) {
    await checkLayout(x.page, `bandeau ${dev}`);
    await x.page.screenshot({ path: `${SHOTS}${dev}-jour-bandeau-sommeil.png`, animations: 'disabled' });
  }
});

test('réveil sans clore le sommeil : le parent note « Réveillée », la garde fait « Rendormie »', async () => {
  const sleepId = await A.page.getAttribute(BANNER, 'data-id');
  await A.page.click('[data-testid=sleep-waking]');
  await waitText(A.page, '[data-testid=toast-text]', /Réveil noté/);
  for (const x of [A, G]) {
    await x.page.waitForSelector(`${BANNER}[data-state=reveillee]`, { timeout: TIMEOUT });
  }
  assert.equal((await G.page.textContent('[data-testid=sleep-waking]')).trim(), 'Rendormie');
  assert.match(await G.page.textContent(`${BANNER} [data-sleep=label]`), /Réveillée/);
  await G.page.screenshot({ path: `${SHOTS}pixel-7-jour-bandeau-reveillee.png`, animations: 'disabled' });

  // La garde ferme le réveil OUVERT noté par le parent.
  await G.page.click('[data-testid=sleep-waking]');
  await waitText(G.page, '[data-testid=toast-text]', /rendormie/);
  for (const x of [A, G]) await x.page.waitForSelector(`${BANNER}[data-state=dort]`, { timeout: TIMEOUT });
  await waitStatus(G.page, 'Synchronisé');
  const [w] = await untilServer(`type=eq.reveil&deleted_at=is.null&select=ended_at,data,created_by`, (r) => r[0]?.ended_at);
  assert.equal(w.data.cible, sleepId);
  assert.equal(w.created_by, env.parent.user.id);
  await waitText(A.page, `${BANNER} [data-sleep=detail]`, /1\sréveil/);
  await noErrorNotice(G.page);
  // Le sommeil n'est pas clos.
  const [s] = await onServer(`id=eq.${sleepId}&select=ended_at`);
  assert.equal(s.ended_at, null);
});

test('« Fin dodo » pendant un réveil noté par le parent : la garde clôt le sommeil à l\'heure du réveil', async () => {
  const sleepId = await A.page.getAttribute(BANNER, 'data-id');
  await A.page.click('[data-testid=sleep-waking]');
  for (const x of [A, G]) await x.page.waitForSelector(`${BANNER}[data-state=reveillee]`, { timeout: TIMEOUT });
  await waitStatus(A.page, 'Synchronisé');
  const [open] = await untilServer('type=eq.reveil&ended_at=is.null&deleted_at=is.null&select=id,started_at', (r) => r.length === 1);

  await G.page.click('[data-testid=action-dodo]');
  await waitText(G.page, '[data-testid=toast-text]', /se réveille/);
  for (const x of [A, G]) {
    await x.page.waitForSelector(BANNER, { state: 'detached', timeout: TIMEOUT });
    await x.page.waitForSelector('[data-testid=sleep][data-state=eveillee]', { timeout: TIMEOUT });
  }
  await waitStatus(G.page, 'Synchronisé');
  const [s] = await untilServer(`id=eq.${sleepId}&select=ended_at`, (r) => r[0]?.ended_at);
  assert.equal(Date.parse(s.ended_at), Date.parse(open.started_at), 'fin du sommeil = heure du réveil');
  const [w] = await onServer(`id=eq.${open.id}&select=deleted_at`);
  assert.ok(w.deleted_at, 'le réveil ouvert est retiré');
  await noErrorNotice(G.page);

  // « Annuler » (garde, dans les 15 min) : elle dort toujours, le réveil revient.
  await G.page.click('[data-testid=toast-undo]');
  await A.page.waitForSelector(`${BANNER}[data-state=reveillee]`, { timeout: TIMEOUT });
  await waitStatus(G.page, 'Synchronisé');
  await noErrorNotice(G.page);

  // Elle se rendort, puis le parent termine pour de bon.
  await A.page.click('[data-testid=sleep-waking]');
  await A.page.waitForSelector(`${BANNER}[data-state=dort]`);
  await A.page.click('[data-testid=action-dodo]');
  for (const x of [A, G]) await x.page.waitForSelector(BANNER, { state: 'detached', timeout: TIMEOUT });
  await waitStatus(A.page, 'Synchronisé');
});

test('journée et stats : durée totale, temps dormi, nombre de réveils', async () => {
  // Le sommeil du bandeau : 2 réveils (celui retiré par « Fin dodo » est revenu avec « Annuler »).
  const [last] = await onServer('type=eq.sommeil&deleted_at=is.null&select=id,baby_id&order=started_at.desc&limit=1');
  // Un sommeil passé (−90 → −30 min), créé par le parent, pour y ajouter un réveil à la main.
  const past = crypto.randomUUID();
  const now = jour.now();
  await restWrite(env.parent, 'POST', 'events', {
    id: past, household_id: TEST_HOUSEHOLD, baby_id: last.baby_id, type: 'sommeil',
    started_at: new Date(now - 90 * 60_000).toISOString(), ended_at: new Date(now - 30 * 60_000).toISOString(),
    data: { kind: 'sieste', kind_manuel: true },
  });
  const hhmm = (ms) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(ms);

  await A.page.click('[data-testid=open-historique]');
  const cur = A.page.locator(`[data-testid=tl-item][data-id="${last.id}"]`);
  await cur.waitFor();
  assert.match((await cur.textContent()).replace(/\u00a0/g, ' '), /dormi .*2 réveils/);
  assert.equal(await cur.locator('[data-testid=tl-reveil]').count(), 2);

  // Ajout d'un réveil à la main depuis l'éditeur du sommeil : heure + durée, note.
  const item = A.page.locator(`[data-testid=tl-item][data-id="${past}"]`);
  await item.waitFor({ timeout: TIMEOUT });
  await item.locator('.tl-btn').click();
  await A.page.click('[data-testid=edit-reveil-ajouter]');
  await A.page.waitForSelector('[data-testid=sheet-reveil]');
  await A.page.fill('[data-testid=reveil-debut]', hhmm(now - 60 * 60_000));
  await A.page.fill('[data-testid=reveil-duree]', '10');
  await A.page.fill('[data-testid=edit-commentaire]', 'petit pleur');
  await A.page.click('[data-testid=reveil-save]');
  await item.locator('[data-testid=tl-reveil]').waitFor({ timeout: TIMEOUT });
  assert.match((await item.textContent()).replace(/\u00a0/g, ' '), /1 h, dormi 50 min, 1 réveil/);
  assert.match(await item.textContent(), /petit pleur/);
  // Les réveils ne sont pas des lignes de la journée.
  assert.equal(await A.page.locator('[data-testid=tl-item][data-type=reveil]').count(), 0);
  await A.page.screenshot({ path: `${SHOTS}iphone-13-jour-journee-reveils.png`, animations: 'disabled' });
  await A.page.click('[data-testid=screen-back]');
  await A.page.waitForSelector('.screen', { state: 'detached' });
  await waitStatus(A.page, 'Synchronisé');
  const [w] = await onServer(`type=eq.reveil&data->>cible=eq.${past}&select=started_at,ended_at,data`);
  assert.equal(Date.parse(w.ended_at) - Date.parse(w.started_at), 10 * 60_000);
  assert.equal(w.data.commentaire, 'petit pleur');

  await A.page.click('[data-testid=sleep]');
  await A.page.waitForSelector('[data-testid=stat-sommeil-duree]');
  assert.match(await A.page.textContent('[data-testid=stat-sommeil-jour]'), /Dormi/);
  assert.match(await A.page.textContent('[data-testid=stat-sommeil-duree]'), /Durée totale/);
  await A.page.waitForSelector('[data-testid=chart-sommeil-duree]');
  await A.page.screenshot({ path: `${SHOTS}iphone-13-jour-stats-sommeil.png`, animations: 'disabled', fullPage: true });
  await A.page.click('[data-testid=screen-back]');
  await A.page.waitForSelector('.screen', { state: 'detached' });
});

test('avis : une modification neutralisée ou refusée par le serveur s\'affiche (saisies existantes)', async () => {
  // 1. Neutralisée : la garde tente de changer la couche d'un parent (hors interface).
  const pipiId = await recordPipi(A.page);
  await waitStatus(A.page, 'Synchronisé');
  await waitLocal(G.page, pipiId);
  await appModule(G.page, 'js/sync.js', (m, id) => m.save({ id, data: { pipi: true, caca: true } }), pipiId);
  await waitText(G.page, '[data-testid=notice-text]', /Modification non enregistrée/);
  assert.equal(await G.page.getAttribute('[data-testid=notice]', 'data-tone'), 'error');
  assert.match(await G.page.textContent('[data-testid=notice-detail]'), /Saisie de Parent test : seuls les parents ou Parent test/);
  await waitStatus(G.page, 'Synchronisé');
  assert.equal((await localEvent(G.page, pipiId)).data.caca, false, 'la copie locale revient à l\'état du serveur');
  await G.page.screenshot({ path: `${SHOTS}pixel-7-jour-avis-erreur.png`, animations: 'disabled' });
  await G.page.click('[data-testid=notice-ok]');

  // 2. Refusée (42501) : la garde tente de retirer la réaction d'un parent.
  const reactionId = crypto.randomUUID();
  const parentRow = (await onServer(`id=eq.${pipiId}&select=baby_id`))[0];
  await restWrite(env.parent, 'POST', 'events', {
    id: reactionId, household_id: TEST_HOUSEHOLD, baby_id: parentRow.baby_id, type: 'reaction',
    started_at: new Date(jour.now()).toISOString(), data: { cible: pipiId, emoji: '👍' },
  });
  await waitLocal(G.page, reactionId);
  await appModule(G.page, 'js/sync.js', (m, id) => m.softDelete(id), reactionId);
  await waitText(G.page, '[data-testid=notice-text]', /Saisie non enregistrée/);
  assert.match(await G.page.textContent('[data-testid=notice-detail]'), /pas les droits/);
  await waitStatus(G.page, 'Synchronisé');
  assert.ok(await localEvent(G.page, reactionId), 'la réaction est toujours là');
  await G.page.click('[data-testid=notice-ok]');

  // 3. Témoin : un commentaire de la garde sur la saisie du parent passe, sans avis d'erreur.
  await appModule(G.page, 'js/sync.js', (m, id) => m.save({ id, data: { pipi: true, caca: false, commentaire: 'vu' } }), pipiId);
  await waitStatus(G.page, 'Synchronisé');
  await G.page.waitForTimeout(500);
  await noErrorNotice(G.page);
  const [c] = await onServer(`id=eq.${pipiId}&select=data`);
  assert.equal(c.data.commentaire, 'vu');

  // 4. Bloc A, champ figé pour TOUT LE MONDE : le parent, auteur d'un « Pas aujourd'hui »,
  //    tente de changer le rappel visé vers un autre rappel valide du foyer. L'upsert passe,
  //    le trigger remet l'ancien rappel : l'avis dit pourquoi, sans parler de droits.
  const babyId = parentRow.baby_id;
  const [rem1, rem2, sauteId] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  try {
    for (const [id, label] of [[rem1, 'Vitamine D (e2e)'], [rem2, 'Fer (e2e)']]) {
      await restWrite(env.parent, 'POST', 'reminders', {
        id, household_id: TEST_HOUSEHOLD, baby_id: babyId, label, time_of_day: '09:00', active: true,
      });
    }
    await restWrite(env.parent, 'POST', 'events', {
      id: sauteId, household_id: TEST_HOUSEHOLD, baby_id: babyId, type: 'rappel_saute',
      started_at: new Date(jour.now()).toISOString(), data: { reminder_id: rem1 },
    });
    await waitLocal(A.page, sauteId);
    await appModule(A.page, 'js/sync.js', (m, a) => m.save({ id: a.id, data: { reminder_id: a.r } }), { id: sauteId, r: rem2 });
    await waitText(A.page, '[data-testid=notice-text]', /Modification non enregistrée/);
    assert.equal(await A.page.textContent('[data-testid=notice-detail]'),
      "Le rappel visé par « Pas aujourd'hui » ne change pas après coup.");
    await waitStatus(A.page, 'Synchronisé');
    assert.equal((await localEvent(A.page, sauteId)).data.reminder_id, rem1, 'la copie locale revient à l\'état du serveur');
    assert.equal((await onServer(`id=eq.${sauteId}&select=data`))[0].data.reminder_id, rem1);
    await A.page.click('[data-testid=notice-ok]');

    // 5. Avec l'upsert, un changement IMPOSSIBLE pour la ligne proposée (une couche devenue
    //    « Pas aujourd'hui » sans rappel) est refusé dès l'insertion (CHECK, 23514) au lieu
    //    d'être neutralisé : c'est l'avis « refusée » qui s'affiche, jamais un retour muet.
    await appModule(A.page, 'js/sync.js', (m, id) => m.save({ id, type: 'rappel_saute' }), pipiId);
    await waitText(A.page, '[data-testid=notice-text]', /Saisie non enregistrée/);
    assert.match(await A.page.textContent('[data-testid=notice-detail]'), /valeur a été refusée/);
    await waitStatus(A.page, 'Synchronisé');
    assert.equal((await localEvent(A.page, pipiId)).type, 'couche', 'la copie locale revient à l\'état du serveur');
    await A.page.click('[data-testid=notice-ok]');
  } finally {
    await restWrite(env.parent, 'PATCH', `events?id=eq.${sauteId}`, { deleted_at: new Date().toISOString() }).catch(() => {});
    await restWrite(env.parent, 'DELETE', `reminders?id=in.(${rem1},${rem2})`).catch(() => {});
  }
});

test('bandeau en mode nuit : aucun blanc, zones de tap (iPhone 13 et Pixel 7)', async () => {
  for (const [x, dev] of [[A, 'iphone-13'], [G, 'pixel-7']]) {
    await x.page.evaluate(() => localStorage.setItem('clea-et-nous-theme', 'nuit'));
  }
  await A.page.click('[data-testid=action-dodo]');
  await A.page.waitForSelector(BANNER);
  await waitStatus(A.page, 'Synchronisé');
  await G.page.waitForSelector(BANNER, { timeout: TIMEOUT });
  for (const [x, dev] of [[A, 'iphone-13'], [G, 'pixel-7']]) {
    await x.page.reload();
    await x.page.waitForSelector(BANNER, { timeout: TIMEOUT });
    await x.page.waitForSelector(':root[data-theme=nuit]');
    await checkNoWhite(x.page, `bandeau nuit ${dev}`);
    await checkLayout(x.page, `bandeau nuit ${dev}`);
    await x.page.screenshot({ path: `${SHOTS}${dev}-nuit-bandeau-sommeil.png`, animations: 'disabled' });
  }
  await G.page.click('[data-testid=sleep-waking]');
  await A.page.waitForSelector(`${BANNER}[data-state=reveillee]`, { timeout: TIMEOUT });
  await checkNoWhite(A.page, 'bandeau réveillée nuit');
  await A.page.screenshot({ path: `${SHOTS}iphone-13-nuit-bandeau-reveillee.png`, animations: 'disabled' });
  await A.page.click('[data-testid=action-dodo]');
  for (const x of [A, G]) await x.page.waitForSelector(BANNER, { state: 'detached', timeout: TIMEOUT });
  for (const x of [A, G]) await x.page.evaluate(() => localStorage.setItem('clea-et-nous-theme', 'jour'));
});
