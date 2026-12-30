// Clea & Nous — un réveil termine le dodo (v39) : la ligne de sommeil et son chrono, « Réveillée » dans
// la barre, la garde qui termine le dodo d'un parent, un réveil ajouté après coup dans la Journée, la
// page Sommeil, les avis du serveur (refus / neutralisation / « déjà en cours »).
// Anciens sommeils, passage de la v38 à la v39 et hors ligne : dodos.e2e.mjs.
// A : parent (iPhone 13) ; G : garde (Pixel 7). Foyer « TEST e2e » uniquement.
// Tout se passe hier à partir de 15 h (fakeDay) : même résultat à toute heure du lancement.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, waitStatus, waitRealtime, localEvent, waitLocal, waitSettled,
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
const sp = (t) => (t || '').replace(/[\u00a0\u202f]/g, ' ').trim();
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
  assert.match(await G.page.textContent(`${BANNER} .dock-title`), /^Dort \d+:\d{2}/);
  assert.match(await G.page.textContent(`${BANNER} [data-sleep=detail]`), /^(Sieste|Nuit) en cours$/);
  // Aucun bouton sur la ligne : terminer, c'est « Réveillée », juste en dessous.
  assert.equal(await G.page.locator(`${BANNER} .dock-btn:visible`).count(), 0);
  assert.equal(await G.page.locator('[data-testid=sleep-waking]').count(), 0);
  assert.equal(await G.page.textContent('[data-testid=action-dodo] .action-label'), 'Réveillée');

  for (const [x, dev] of [[A, 'iphone-13'], [G, 'pixel-7']]) {
    await checkLayout(x.page, `bandeau ${dev}`);
    await x.page.screenshot({ path: `${SHOTS}${dev}-jour-bandeau-sommeil.png`, animations: 'disabled' });
  }
});

test('un réveil termine le dodo, « Dodo » en commence un autre : jamais de « reveil » noté', async () => {
  const first = await A.page.getAttribute(BANNER, 'data-id');
  await A.page.click('[data-testid=action-dodo]');
  await waitText(A.page, '[data-testid=toast-text]', /se réveille/);
  for (const x of [A, G]) {
    await x.page.waitForSelector(BANNER, { state: 'detached', timeout: TIMEOUT });
    await x.page.waitForSelector('[data-testid=sleep][data-state=eveillee]', { timeout: TIMEOUT });
    assert.equal(await x.page.textContent('[data-testid=action-dodo] .action-label'), 'Dodo');
  }
  assert.match(sp(await G.page.textContent('[data-testid=sleep]')), /^Éveillée.*dernier dodo /);
  await waitStatus(A.page, 'Synchronisé');

  // Elle se rendort : la garde commence un nouveau dodo, le premier reste terminé.
  await G.page.click('[data-testid=action-dodo]');
  await waitText(G.page, '[data-testid=toast-text]', /s'endort/);
  await A.page.waitForSelector(BANNER, { timeout: TIMEOUT });
  const second = await A.page.getAttribute(BANNER, 'data-id');
  assert.notEqual(second, first);
  await waitStatus(G.page, 'Synchronisé');
  const rows = await onServer('type=in.(sommeil,reveil)&deleted_at=is.null&select=id,type,ended_at,created_by&order=started_at');
  assert.deepEqual(rows.map((r) => [r.id, r.type, r.ended_at != null, r.created_by]),
    [[first, 'sommeil', true, env.parent.user.id], [second, 'sommeil', false, env.garde.user.id]]);
  for (const x of [A, G]) await noErrorNotice(x.page);

  // Le parent termine le dodo noté par la garde.
  await A.page.click('[data-testid=action-dodo]');
  for (const x of [A, G]) await x.page.waitForSelector(BANNER, { state: 'detached', timeout: TIMEOUT });
  await waitStatus(A.page, 'Synchronisé');
});

test('la garde termine le dodo du parent, corrige l\'heure ; « Annuler » : elle dort toujours', async () => {
  // Endormie il y a 40 min, noté par le parent.
  const [{ baby_id: baby }] = await onServer('type=eq.sommeil&select=baby_id&limit=1');
  await cleanTestHousehold(env.parent, env.garde);
  const sleepId = crypto.randomUUID();
  await restWrite(env.parent, 'POST', 'events', {
    id: sleepId, household_id: TEST_HOUSEHOLD, baby_id: baby, type: 'sommeil',
    started_at: new Date(jour.now() - 40 * 60_000).toISOString(), ended_at: null, data: { kind: 'sieste', kind_manuel: false },
  });
  for (const x of [A, G]) {
    await waitSettled(x.page, (events, id) => events.filter((e) => e.type === 'sommeil' && !e.deleted_at).map((e) => e.id).join() === id, sleepId);
    await x.page.waitForSelector(`${BANNER}[data-id="${sleepId}"]`, { timeout: TIMEOUT });
  }

  await G.page.click('[data-testid=action-dodo]');
  await waitText(G.page, '[data-testid=toast-text]', /se réveille/);
  await G.page.click('[data-testid=toast-time]');
  await waitStatus(G.page, 'Synchronisé');
  const [end] = await untilServer(`id=eq.${sleepId}&select=ended_at`, (r) => r[0]?.ended_at);
  await G.page.click('[data-testid=toast-shift-10]');
  await waitText(G.page, '[data-testid=toast-text]', /Heure modifiée/);
  await untilServer(`id=eq.${sleepId}&select=ended_at`, (r) => Date.parse(r[0].ended_at) === Date.parse(end.ended_at) - 10 * 60_000);
  await waitText(A.page, '[data-testid=sleep]', /^Éveillée1[0-9]\smin.*dernier dodo 30\smin/); // chez l'autre aussi

  // Nouveau dodo, terminé puis « Annuler » : il continue, le premier ne bouge pas.
  await G.page.click('[data-testid=action-dodo]');
  await G.page.waitForSelector(BANNER);
  const next = await G.page.getAttribute(BANNER, 'data-id');
  await G.page.click('[data-testid=action-dodo]');
  await waitText(G.page, '[data-testid=toast-text]', /se réveille/);
  await G.page.click('[data-testid=toast-undo]');
  await waitText(G.page, '[data-testid=toast-text]', /annulée/);
  // B attend l'état final de son téléphone avant de lire le serveur : les envois y arrivent dans l'ordre.
  await waitSettled(G.page, (events, id) => events.some((e) => e.id === id && !e.ended_at && !e.deleted_at), next);
  for (const x of [A, G]) await x.page.waitForSelector(`${BANNER}[data-id="${next}"]`, { timeout: TIMEOUT });
  const open = await onServer('type=eq.sommeil&ended_at=is.null&deleted_at=is.null&select=id');
  assert.deepEqual(open.map((r) => r.id), [next]);
  await noErrorNotice(G.page);
  await A.page.click('[data-testid=action-dodo]');
  for (const x of [A, G]) await x.page.waitForSelector(BANNER, { state: 'detached', timeout: TIMEOUT });
  await waitStatus(A.page, 'Synchronisé');
});

test('Journée : un réveil ajouté après coup coupe le dodo en deux ; page Sommeil sur 24 h', async () => {
  const [{ baby_id: baby }] = await onServer('type=eq.sommeil&select=baby_id&limit=1');
  await cleanTestHousehold(env.parent, env.garde);
  const past = crypto.randomUUID();
  const now = Math.floor(jour.now() / 60_000) * 60_000; // à la minute, comme les heures saisies
  const t = (min) => now - min * 60_000;
  await restWrite(env.parent, 'POST', 'events', {
    id: past, household_id: TEST_HOUSEHOLD, baby_id: baby, type: 'sommeil',
    started_at: new Date(t(90)).toISOString(), ended_at: new Date(t(30)).toISOString(),
    data: { kind: 'nuit', kind_manuel: true, commentaire: 'dans le landau' }, // l'ancien choix manuel n'est plus lu
  });
  await waitSettled(A.page, (events, id) => events.filter((e) => e.type === 'sommeil' && !e.deleted_at).map((e) => e.id).join() === id, past);
  const hhmm = (ms) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(ms);

  await A.page.click('[data-testid=open-historique]');
  const item = A.page.locator(`[data-testid=tl-item][data-id="${past}"]`);
  await item.waitFor({ timeout: TIMEOUT });
  assert.equal(await item.count(), 1);
  assert.match(sp(await item.textContent()), new RegExp(`Sieste.*1 h, réveil à ${hhmm(t(30))}`));
  await item.locator('.tl-btn').click();
  await A.page.waitForSelector('[data-testid=edit-reveil-ajouter]');
  assert.equal(await A.page.locator('[data-testid^=edit-kind]').count(), 0, 'plus de choix sieste / nuit');
  assert.equal(await A.page.locator('[data-testid=edit-dodos]').count(), 0);
  await A.page.click('[data-testid=edit-reveil-ajouter]');
  await A.page.waitForSelector('[data-testid=sheet-reveil]');
  await A.page.fill('[data-testid=reveil-debut]', hhmm(t(60)));
  await A.page.fill('[data-testid=reveil-duree]', '10');
  await A.page.fill('[data-testid=edit-commentaire]', 'petit pleur');
  await A.page.click('[data-testid=reveil-save]');

  // Deux lignes, de la plus récente à la plus ancienne ; le commentaire du sommeil et celui du réveil une seule fois.
  await A.page.waitForFunction((id) => document.querySelectorAll(`[data-testid=tl-item][data-id="${id}"]`).length === 2, past, { timeout: TIMEOUT });
  const lines = await item.evaluateAll((els) => els.map((e) => [e.dataset.suite || null, e.textContent]));
  const [late, early] = lines.map(([suite, txt]) => ({ suite, txt: sp(txt) }));
  assert.deepEqual([late.suite, early.suite], ['true', null]);
  assert.match(late.txt, new RegExp(`20 min, réveil à ${hhmm(t(30))}`));
  assert.match(early.txt, new RegExp(`30 min, réveil à ${hhmm(t(60))}`));
  assert.equal(await A.page.getByText('dans le landau').count(), 1);
  assert.match(early.txt, /dans le landau/);
  assert.equal(await A.page.getByText('petit pleur').count(), 1);
  assert.equal(await A.page.locator('[data-testid=tl-item][data-type=reveil]').count(), 0, 'un réveil n\'est pas une ligne');
  await checkLayout(A.page, 'journée, dodo coupé en deux');
  await A.page.screenshot({ path: `${SHOTS}iphone-13-jour-journee-reveils.png`, animations: 'disabled' });

  // Un tap sur l'une ou l'autre ouvre le sommeil d'origine, qui dit qu'il compte deux dodos.
  for (const i of [0, 1]) {
    await item.nth(i).locator('.tl-btn').click();
    await A.page.waitForSelector('[data-testid=sheet-edit] [data-testid=edit-dodos]');
    assert.match(await A.page.textContent('[data-testid=edit-dodos]'), /2\sdodos/);
    assert.equal(await A.page.inputValue('[data-testid=edit-debut]'), hhmm(t(90)));
    assert.equal(await A.page.inputValue('[data-testid=edit-fin]'), hhmm(t(30)));
    await A.page.click('.sheet-close');
  }
  await A.page.click('[data-testid=screen-back]');
  await A.page.waitForSelector('.screen', { state: 'detached' });
  await waitStatus(A.page, 'Synchronisé');
  const [w] = await onServer(`type=eq.reveil&data->>cible=eq.${past}&select=started_at,ended_at,data`);
  assert.equal(Date.parse(w.ended_at) - Date.parse(w.started_at), 10 * 60_000);
  assert.equal(w.data.commentaire, 'petit pleur');

  // Page Sommeil : les dernières 24 h d'abord, puis les 7 jours ; ni durée totale ni bloc sieste / nuit.
  await A.page.click('[data-testid=sleep]');
  await A.page.waitForSelector('[data-testid=stat-dormi-24h]');
  const txt = async (sel) => sp(await A.page.textContent(sel));
  assert.match(await txt('[data-testid=stat-dormi-24h]'), /Dormi sur 24 h.*50 min.*2 dodos/);
  assert.match(await txt('[data-testid=stat-plus-long-24h]'), /Plus long dodo.*30 min/);
  assert.equal(await A.page.locator('[data-testid=dodo-24h]').count(), 2);
  assert.match(sp(await A.page.locator('[data-testid=dodo-24h]').first().textContent()), new RegExp(`→ ${hhmm(t(30))}`));
  for (const id of ['stat-sommeil-jour', 'stat-plus-longue', 'stat-reveils', 'stat-siestes', 'chart-sommeil', 'chart-reveils']) {
    assert.equal(await A.page.locator(`[data-testid=${id}]`).count(), 1, id);
  }
  for (const id of ['stat-sommeil-duree', 'chart-sommeil-duree', 'sleep-now', 'sleep-kind-nuit', 'sleep-wake']) {
    assert.equal(await A.page.locator(`[data-testid=${id}]`).count(), 0, id);
  }
  await checkLayout(A.page, 'page Sommeil');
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

test('ligne de sommeil en mode nuit : aucun blanc, zones de tap (iPhone 13 et Pixel 7)', async () => {
  for (const x of [A, G]) await x.page.evaluate(() => localStorage.setItem('clea-et-nous-theme', 'nuit'));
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
  await G.page.click('[data-testid=action-dodo]');
  for (const x of [A, G]) await x.page.waitForSelector(BANNER, { state: 'detached', timeout: TIMEOUT });
  for (const x of [A, G]) await checkNoWhite(x.page, 'éveillée, nuit');
  for (const x of [A, G]) await x.page.evaluate(() => localStorage.setItem('clea-et-nous-theme', 'jour'));
});
