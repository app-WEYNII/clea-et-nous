// Clea & Nous — V2, bloc B : croissance. A : parent (iPhone 13) ; G : garde (Pixel 7).
// Foyer « TEST e2e » uniquement. La fiche du bébé de test (naissance, poids, taille) est
// réglée au début puis remise dans son état d'origine.
// - pesée depuis « + » : enregistrée d'abord, le toast annonce l'écart (« +180 g en 7 j ») ;
// - limites de l'app : au moins une mesure, poids, taille, périmètre crânien ;
// - la garde saisit une mesure, la voit partout, ne modifie que la sienne (la pesée du parent
//   s'ouvre en lecture seule, commentaire possible) ;
// - écran Croissance : une mesure par onglet sur les repères de l'OMS, point de naissance de la fiche,
//   période selon l'âge, valeur et place au toucher, sans que la courbe bouge sous le doigt ;
// - accès depuis l'accueil (case Poids), Stats (onglet Croissance) et Santé ; hors ligne, l'app installée ;
// - rien dans les totaux de l'accueil ; captures iPhone 13 et Pixel 7, jour et nuit.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, waitStatus, waitRealtime,
  checkLayout, checkNoWhite, TEST_HOUSEHOLD, TIMEOUT, SHOTS,
} from './helpers.mjs';

let env, A, G, baby, fiche;
const onServer = (q) => rest(env.parent, `events?household_id=eq.${TEST_HOUSEHOLD}&type=eq.croissance&deleted_at=is.null&${q}`);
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
  ([s, src]) => [...document.querySelectorAll(s)].some((el) => new RegExp(src).test((el.textContent || '').replace(/ /g, ' '))),
  [sel, re.source], { timeout: TIMEOUT });
/** Jour de Paris « AAAA-MM-JJ » dans n jours (n < 0 : passé). */
const parisDate = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(Date.now() + n * 86_400_000));
const openPlus = async (page) => { await page.click('[data-testid=action-plus]'); await page.waitForSelector('[data-testid=sheet-plus]'); };

/** « + » › Pesée / mesure, remplit et enregistre. */
async function measure(page, { poids = '', taille = '', pc = '', date = null }) {
  await openPlus(page);
  await page.click('[data-testid=plus-croissance]');
  await page.waitForSelector('[data-testid=sheet-croissance]');
  if (poids) await page.fill('[data-testid=mesure-poids]', poids);
  if (taille) await page.fill('[data-testid=mesure-taille]', taille);
  if (pc) await page.fill('[data-testid=mesure-pc]', pc);
  if (date) await page.fill('[data-testid=mesure-date]', date);
  await page.click('[data-testid=mesure-save]');
}

before(async () => {
  env = await setup();
  await cleanTestHousehold(env.parent, env.garde);
  [baby] = await rest(env.parent, `babies?household_id=eq.${TEST_HOUSEHOLD}&select=id,birth_at,birth_weight_g,birth_length_cm&order=created_at`);
  fiche = { birth_at: baby.birth_at, birth_weight_g: baby.birth_weight_g, birth_length_cm: baby.birth_length_cm };
  // Naissance il y a 20 jours à 04:30 (Paris approximatif : l'âge se compte en jours).
  await restWrite(env.parent, 'PATCH', `babies?id=eq.${baby.id}`, {
    birth_at: new Date(Date.now() - 20 * 86_400_000).toISOString(), birth_weight_g: 3250, birth_length_cm: 49.5,
  });
  A = await openApp(env, env.parent, 'A', { device: devices['iPhone 13'] });
  G = await openApp(env, env.garde, 'G', { device: devices['Pixel 7'] });
  for (const x of [A, G]) { x.page.setDefaultTimeout(8000); await waitRealtime(x.page); }
});

after(async () => {
  if (env?.parent) {
    await cleanTestHousehold(env.parent, env.garde).catch(() => {});
    if (baby) await restWrite(env.parent, 'PATCH', `babies?id=eq.${baby.id}`, fiche).catch(() => {});
  }
  await env?.browser?.close();
  await env?.server?.close();
});

test('limites de l\'app : au moins une mesure, poids, taille, périmètre crânien ; rien n\'est enregistré', async () => {
  const erreur = '[data-testid=mesure-erreur]';
  await measure(A.page, {});
  await waitText(A.page, erreur, /Indique au moins une mesure/);
  for (const [field, value, re] of [
    ['mesure-poids', '0,1', /Poids : entre 0,300 et 30,000 kg/],
    ['mesure-poids', '', null],
    ['mesure-taille', '200', /Taille : entre 30 et 130 cm/],
    ['mesure-taille', '', null],
    ['mesure-pc', '90', /Périmètre crânien : entre 25 et 60 cm/],
  ]) {
    await A.page.fill(`[data-testid=${field}]`, value);
    if (!re) continue;
    await A.page.click('[data-testid=mesure-save]');
    await waitText(A.page, erreur, re);
  }
  await A.page.keyboard.press('Escape');
  assert.equal((await onServer('select=id')).length, 0);
});

test('pesées du parent : il y a 7 jours puis aujourd\'hui ; le toast annonce l\'écart', async () => {
  await measure(A.page, { poids: '3,22', taille: '50,5', date: parisDate(-7) });
  await waitText(A.page, '[data-testid=toast-text]', /Mesure enregistrée · 3,220 kg, taille 50,5 cm/);
  await measure(A.page, { poids: '3,4' });
  await waitText(A.page, '[data-testid=toast-text]', /Pesée enregistrée · 3,400 kg \(\+180 g en 7 j\)/);
  // Pas de « Modifier l'heure » (la date se règle dans la saisie).
  assert.equal(await A.page.locator('[data-testid=toast] [data-testid=toast-time]').count(), 0);
  await waitStatus(A.page, 'Synchronisé');
  const rows = await untilServer('select=data,created_by&order=started_at', (r) => r.length === 2);
  assert.deepEqual(rows.map((r) => r.data), [{ poids_g: 3220, taille_cm: 50.5 }, { poids_g: 3400 }]);
  // Rien dans les totaux de l'accueil (24 h) : aucun repas, aucune couche.
  assert.match(await A.page.textContent('[data-testid=stat-repas]'), /^\s*0/);
});

test('la garde mesure le périmètre crânien ; le parent le voit ; elle ne modifie que sa mesure', async () => {
  await measure(G.page, { pc: '36,5' });
  await waitText(G.page, '[data-testid=toast-text]', /Mesure enregistrée · PC 36,5 cm/);
  const [mine] = await untilServer(`created_by=eq.${env.garde.user.id}&select=id,data`, (r) => r.length === 1);
  assert.deepEqual(mine.data, { perimetre_cm: 36.5 });

  // Chez le parent : écran Santé › Croissance.
  await openPlus(A.page);
  await A.page.click('[data-testid=plus-sante]');
  await waitText(A.page, '[data-testid=croissance-perimetre]', /Périmètre crânien 36,5 cm.*par Garde test/);
  await waitText(A.page, '[data-testid=croissance-poids]', /Poids 3,400 kg.*\+180 g en 7 j/);
  await A.page.click('[data-testid=screen-back]');

  // La garde ouvre l'écran Croissance : la pesée du parent est en lecture seule.
  await openPlus(G.page);
  await G.page.click('[data-testid=plus-sante]');
  await G.page.click('[data-testid=sante-croissance-courbes]');
  await G.page.waitForSelector('[data-testid=screen-croissance]');
  await waitText(G.page, '[data-testid=croissance-mesure]', /3,400 kg/);
  await G.page.locator('[data-testid=croissance-mesure]', { hasText: '3,400 kg' }).locator('button').click();
  await G.page.waitForSelector('[data-testid=edit-readonly]');
  await G.page.keyboard.press('Escape');

  // Sa propre mesure, dans son onglet : modifiable (37 cm).
  await G.page.click('[data-testid=croissance-onglet-perimetre]');
  await G.page.locator(`[data-testid=croissance-mesure][data-id="${mine.id}"] button`).click();
  await G.page.waitForSelector('[data-testid=sheet-edit]');
  assert.equal(await G.page.inputValue('[data-testid=mesure-pc]'), '36,5');
  await G.page.fill('[data-testid=mesure-pc]', '37');
  await G.page.click('[data-testid=edit-save]');
  await untilServer(`id=eq.${mine.id}&select=data`, (r) => r[0]?.data?.perimetre_cm === 37);
  await waitText(A.page, '[data-testid=home]', /./); // le parent reste sur l'accueil
});

test('courbe du poids : repères de l\'OMS, naissance de la fiche, valeur et place au toucher, rien ne bouge', async () => {
  const p = A.page;
  await openPlus(p);
  await p.click('[data-testid=plus-sante]');
  await p.click('[data-testid=sante-croissance-courbes]');
  await waitText(p, '[data-testid=croissance-poids-valeur]', /^3,400 kg$/);
  // 20 jours : M = 3,7 kg, −1 = 3,2 kg (table de l'OMS).
  await waitText(p, '[data-testid=croissance-poids-place]', /^entre −1 et M · \+180 g en 7 j$/);
  await waitText(p, '[data-testid=croissance-poids-detail]', / · 20 j · par Parent test$/);
  assert.match(await p.textContent('[data-testid=croissance-note]'),
    /^Repères de l'OMS, différents de ceux du carnet\. Seul un médecin peut dire si la courbe est bonne\.$/);
  const courbe = p.locator('[data-testid=courbe-poids]');
  assert.deepEqual(await courbe.locator('.oms-line').evaluateAll((l) => l.map((x) => x.dataset.ligne)), ['-2', '-1', 'M', '+1', '+2']);
  assert.deepEqual(await courbe.locator('.oms-name').allTextContents(), ['−2', '−1', 'M', '+1', '+2']);
  assert.equal(await courbe.locator('.oms-zone').count(), 2);
  assert.equal(await courbe.locator('.chart-dot').count(), 3); // naissance (fiche) + 2 pesées
  assert.equal(await courbe.locator('table tr').count(), 4);   // le tableau des lecteurs d'écran
  assert.equal(await p.getAttribute('[data-testid=croissance-periode-3]', 'aria-pressed'), 'true');

  // Un tap sur le point de naissance, page défilée : sa valeur, et la courbe reste sous le doigt.
  await p.waitForSelector('[data-testid=toast]', { state: 'detached' }); // « Pesée enregistrée » couvrirait le point
  await courbe.scrollIntoViewIfNeeded();
  const avant = await courbe.boundingBox();
  const dot = await courbe.locator('[data-i="0"]').boundingBox();
  await p.touchscreen.tap(dot.x + dot.width / 2, dot.y + dot.height / 2);
  await waitText(p, '[data-testid=croissance-poids-valeur]', /^3,250 kg$/);
  await waitText(p, '[data-testid=croissance-poids-place]', /^entre M et \+1$/);
  await waitText(p, '[data-testid=croissance-poids-detail]', /naissance · fiche de /);
  assert.deepEqual(await courbe.boundingBox(), avant);
  assert.equal(await courbe.locator('.is-selected').getAttribute('data-i'), '0');
});

test('taille, périmètre crânien et périodes', async () => {
  const p = A.page;
  await p.click('[data-testid=croissance-onglet-taille]');
  await waitText(p, '[data-testid=croissance-taille-valeur]', /^50,5 cm$/);
  assert.equal(await p.locator('[data-testid=courbe-taille] .chart-dot').count(), 2);
  assert.equal(await p.locator('[data-testid=croissance-mesure]').count(), 1); // seules les mesures de taille
  await p.click('[data-testid=croissance-onglet-perimetre]');
  await waitText(p, '[data-testid=croissance-perimetre-valeur]', /^37 cm$/);
  await waitText(p, '[data-testid=croissance-perimetre-detail]', /par Garde test/);
  assert.equal(await p.locator('[data-testid=courbe-perimetre] .chart-dot').count(), 1); // pas de point de naissance
  for (const [id, fin] of [['6', '6 mois'], ['12', '1 an'], ['24', '2 ans'], ['3', '3 mois']]) {
    await p.click(`[data-testid=croissance-periode-${id}]`);
    // La nouvelle courbe est dessinée : son axe va de la naissance à la fin de la période.
    await p.waitForFunction((last) => {
      const labels = [...document.querySelectorAll('[data-testid=courbe-perimetre] .chart-xlabel')].map((x) => x.textContent.replace(/\s/g, ' '));
      return labels[0] === 'naissance' && labels.at(-1) === last;
    }, fin);
    await checkLayout(p, `croissance, ${fin}`);
  }
  await p.click('[data-testid=screen-back]');
  await p.waitForSelector('[data-testid=screen-croissance]', { state: 'detached' });
});

test('un seul retour referme l\'écran, même déjà ouvert avant (Stats › Repas, retour, Stats, retour)', async () => {
  const p = A.page;
  await p.click('[data-testid=open-stats]');
  await p.click('[data-testid=week-repas]');
  await p.waitForSelector('[data-testid=screen-stats-repas]');
  await p.click('[data-testid=screen-back]');
  await p.waitForSelector('.screen', { state: 'detached' });
  await p.click('[data-testid=open-stats]');
  await p.waitForSelector('[data-testid=qui]');
  await p.click('[data-testid=screen-back]');
  await p.waitForSelector('.screen', { state: 'detached', timeout: 3000 });
});

test('mêmes courbes depuis l\'accueil (case Poids) et Stats (onglet Croissance), pour la garde aussi', async () => {
  const p = G.page;
  await p.reload();
  await p.click('[data-testid=hc-poids]');
  await p.waitForSelector('[data-testid=screen-croissance] [data-testid=courbe-poids]');
  await p.click('[data-testid=screen-back]');
  await p.click('[data-testid=voir-historique]'); // garde : les Stats sont en bas de la Journée
  await p.click('[data-testid=jour-stats]');
  await p.waitForSelector('[data-testid=qui]');
  await p.click('[data-testid=stats-onglet-croissance]');
  await p.waitForSelector('[data-testid=screen-stats] [data-testid=courbe-poids]');
  assert.equal(await p.locator('[data-testid=qui]').count(), 0);
  // Une pesée notée ailleurs arrive sans quitter l'onglet.
  await restWrite(env.parent, 'POST', 'events', {
    id: crypto.randomUUID(), household_id: TEST_HOUSEHOLD, baby_id: baby.id, type: 'croissance',
    started_at: new Date(Date.now() - 1000).toISOString(), data: { poids_g: 3420 },
  });
  await waitText(p, '[data-testid=croissance-poids-valeur]', /^3,420 kg$/);
  await p.click('[data-testid=stats-onglet-semaine]');
  await p.waitForSelector('[data-testid=qui]');
  await p.click('[data-testid=screen-back]');
});

test('hors ligne : la courbe s\'affiche même si on ne l\'a jamais ouverte', async () => {
  const X = await openApp(env, env.parent, 'X', { device: devices['Pixel 7'], serviceWorkers: 'allow' });
  await X.page.evaluate(() => navigator.serviceWorker.ready);
  await X.page.waitForFunction(async () => !!(await caches.match(new URL('js/oms-filles.js', location.href).href)), null, { timeout: TIMEOUT });
  await X.ctx.setOffline(true);
  await X.page.reload();
  await X.page.click('[data-testid=hc-poids]');
  await X.page.waitForSelector('[data-testid=courbe-poids] .oms-line', { state: 'attached', timeout: TIMEOUT });
  assert.equal(await X.page.locator('[data-testid=courbe-poids] .oms-line').count(), 5);
  await X.ctx.close();
});

test('captures de l\'écran Croissance : iPhone 13 et Pixel 7, jour et nuit', async () => {
  for (const [x, dev] of [[A, 'iphone-13'], [G, 'pixel-7']]) {
    for (const theme of ['jour', 'nuit']) {
      await x.page.evaluate((t) => localStorage.setItem('clea-et-nous-theme', t), theme);
      await x.page.reload();
      await x.page.waitForSelector('[data-testid=home]', { timeout: TIMEOUT });
      await openPlus(x.page);
      await x.page.click('[data-testid=plus-sante]');
      await x.page.click('[data-testid=sante-croissance-courbes]');
      await x.page.waitForSelector('[data-testid=courbe-poids] .chart-dot');
      await checkLayout(x.page, `croissance ${dev} ${theme}`);
      if (theme === 'nuit') await checkNoWhite(x.page, `croissance ${dev} nuit`);
      await x.page.screenshot({ path: `${SHOTS}${dev}-${theme}-croissance.png`, animations: 'disabled', fullPage: true });
      // La saisie aussi.
      await x.page.click('[data-testid=croissance-ajouter]');
      await x.page.waitForSelector('[data-testid=sheet-croissance]');
      await x.page.waitForTimeout(350); // fin de l'animation d'ouverture (capture seulement)
      await x.page.screenshot({ path: `${SHOTS}${dev}-${theme}-croissance-saisie.png`, animations: 'disabled' });
      await x.page.keyboard.press('Escape');
    }
    await x.page.evaluate(() => localStorage.removeItem('clea-et-nous-theme'));
  }
});
