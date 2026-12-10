// Clea & Nous — V2, bloc B : croissance. A : parent (iPhone 13) ; G : garde (Pixel 7).
// Foyer « TEST e2e » uniquement. La fiche du bébé de test (naissance, poids, taille) est
// réglée au début puis remise dans son état d'origine.
// - pesée depuis « + » : enregistrée d'abord, le toast annonce l'écart (« +180 g en 7 j ») ;
// - limites de l'app : au moins une mesure, poids, taille, périmètre crânien ;
// - la garde saisit une mesure, la voit partout, ne modifie que la sienne (la pesée du parent
//   s'ouvre en lecture seule, commentaire possible) ;
// - écran Croissance : point de naissance de la fiche, courbes, valeur au toucher ;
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

  // Sa propre mesure : modifiable (37 cm).
  await G.page.locator(`[data-testid=croissance-mesure][data-id="${mine.id}"] button`).click();
  await G.page.waitForSelector('[data-testid=sheet-edit]');
  assert.equal(await G.page.inputValue('[data-testid=mesure-pc]'), '36,5');
  await G.page.fill('[data-testid=mesure-pc]', '37');
  await G.page.click('[data-testid=edit-save]');
  await untilServer(`id=eq.${mine.id}&select=data`, (r) => r[0]?.data?.perimetre_cm === 37);
  await waitText(A.page, '[data-testid=home]', /./); // le parent reste sur l'accueil
});

test('écran Croissance : point de naissance de la fiche, courbe, valeur au toucher', async () => {
  await openPlus(A.page);
  await A.page.click('[data-testid=plus-sante]');
  await A.page.click('[data-testid=sante-croissance-courbes]');
  await A.page.waitForSelector('[data-testid=screen-croissance]');
  await waitText(A.page, '[data-testid=croissance-poids-valeur]', /3,400 kg/);
  await waitText(A.page, '[data-testid=croissance-poids-detail]', /\+180 g en 7 j depuis la précédente · le .* par Parent test/);
  // Poids : naissance (fiche) + 2 pesées ; taille : naissance + 1 ; PC : 1 (pas de point de naissance).
  assert.equal(await A.page.locator('[data-testid=courbe-poids] .chart-dot').count(), 3);
  assert.equal(await A.page.locator('[data-testid=courbe-taille] .chart-dot').count(), 2);
  assert.equal(await A.page.locator('[data-testid=courbe-perimetre] .chart-dot').count(), 1);
  // Par défaut, la dernière mesure ; un tap à gauche montre la naissance.
  await waitText(A.page, '[data-testid=courbe-poids-valeur]', /3,400 kg/);
  const box = await A.page.locator('[data-testid=courbe-poids] svg').boundingBox();
  await A.page.mouse.click(box.x + 6, box.y + box.height / 2);
  await waitText(A.page, '[data-testid=courbe-poids-valeur]', /naissance · 3,250 kg/);
  // Les lecteurs d'écran ont le tableau équivalent.
  assert.equal(await A.page.locator('[data-testid=courbe-poids] table tr').count(), 4);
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
