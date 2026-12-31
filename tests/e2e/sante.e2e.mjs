// Clea & Nous — V2, bloc A : santé. A : parent (iPhone 13) ; G : garde (Pixel 7).
// Foyer « TEST e2e » uniquement. Rappels créés par REST (parent), supprimés à la fin.
// - la garde donne la vitamine depuis la ligne de rappel → elle disparaît chez le parent ;
// - 2e prise du parent → avertissement : Annuler, puis « Ajouter une 2e prise » ; hors ligne, confirmation ;
// - « Pas aujourd'hui » de la garde (feuille du rappel) masque la ligne chez le parent ;
// - fièvre mise en évidence ; RDV futur sur l'accueil, mais ni dans la journée ni dans les stats ;
// - soins en un tap ; écran Santé ; captures Pixel 7 rappel + sommeil (jour, nuit).

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, waitStatus, waitRealtime,
  checkLayout, checkNoWhite, TEST_HOUSEHOLD, TIMEOUT, SHOTS,
} from './helpers.mjs';

let env, A, G, babyId;
const VITD = randomUUID();
const FER = randomUUID();
const CAPT = randomUUID();
const BANNER = (id) => `[data-testid=reminder-banner][data-id="${id}"]`;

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
const waitText = (page, sel, re) => page.waitForFunction(
  ([s, src]) => [...document.querySelectorAll(s)].some((el) => new RegExp(src).test(el.textContent || '')),
  [sel, re.source], { timeout: TIMEOUT });
const reminder = (id, label, extra = {}) => restWrite(env.parent, 'POST', 'reminders', {
  id, household_id: TEST_HOUSEHOLD, baby_id: babyId, label, dose: '1 goutte', time_of_day: '00:00', active: true, ...extra,
});
/** Jour de Paris « AAAA-MM-JJ » dans n jours. */
const parisDate = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(Date.now() + n * 86_400_000));
const openPlus = async (page) => { await page.click('[data-testid=action-plus]'); await page.waitForSelector('[data-testid=sheet-plus]'); };

before(async () => {
  env = await setup();
  await cleanTestHousehold(env.parent, env.garde);
  [{ id: babyId }] = await rest(env.parent, `babies?household_id=eq.${TEST_HOUSEHOLD}&select=id&order=created_at`);
  await restWrite(env.parent, 'DELETE', `reminders?household_id=eq.${TEST_HOUSEHOLD}`); // restes d'un essai interrompu
  await reminder(VITD, 'Vitamine D (e2e)');
  A = await openApp(env, env.parent, 'A', { device: devices['iPhone 13'] });
  G = await openApp(env, env.garde, 'G', { device: devices['Pixel 7'] });
  for (const x of [A, G]) await waitRealtime(x.page);
});

after(async () => {
  if (env?.parent) {
    await cleanTestHousehold(env.parent, env.garde).catch(() => {});
    await restWrite(env.parent, 'DELETE', `reminders?household_id=eq.${TEST_HOUSEHOLD}`).catch(() => {});
  }
  await env?.browser?.close();
  await env?.server?.close();
});

test('ligne de rappel chez les deux ; la garde donne la vitamine → le rappel disparaît chez le parent', async () => {
  for (const x of [A, G]) await x.page.waitForSelector(BANNER(VITD), { timeout: TIMEOUT });
  assert.equal(await A.page.getAttribute(BANNER(VITD), 'aria-label'), "Rappel : Vitamine D (e2e), pas encore notée aujourd'hui");
  assert.equal((await A.page.textContent(BANNER(VITD))).trim(), 'Vitamine D (e2e)1 goutteDonnéePas encore');
  await G.page.click(`${BANNER(VITD)} [data-testid=reminder-give]`);
  await waitText(G.page, '[data-testid=toast-text]', /Vitamine D \(e2e\) : prise enregistrée/);
  await G.page.waitForSelector(BANNER(VITD), { state: 'detached', timeout: TIMEOUT });
  await A.page.waitForSelector(BANNER(VITD), { state: 'detached', timeout: TIMEOUT });
  const rows = await untilServer(`type=eq.medicament&deleted_at=is.null&select=created_by,data`, (r) => r.length === 1);
  assert.equal(rows[0].created_by, env.garde.user.id);
  assert.equal(rows[0].data.reminder_id, VITD);
  // Carte Santé du parent : donnée, à quelle heure, par qui.
  await waitText(A.page, '[data-testid=hc-med]', /Vitamine D \(e2e\)Donnée ✓\d{2}:\d{2} · Garde test/);
  assert.equal(await A.page.getAttribute('[data-testid=hc-med]', 'data-ok'), 'true');
});

test('2e prise du parent le même jour : avertissement, Annuler, puis « Ajouter une 2e prise »', async () => {
  const give = async () => {
    await openPlus(A.page);
    await A.page.click('[data-testid=sante-medicament]');
    await A.page.click(`[data-testid=med-rappel][data-id="${VITD}"]`);
    await A.page.waitForSelector('[data-testid=dose-warning]', { timeout: TIMEOUT });
  };
  await give();
  assert.match(await A.page.textContent('[data-testid=dose-warning]'),
    /déjà notée à \d{2}:\d{2} par Garde test\. En ajouter une deuxième \?/);
  await checkLayout(A.page, 'avertissement double dose (iPhone 13)');
  await A.page.screenshot({ path: `${SHOTS}iphone-13-jour-double-dose.png`, animations: 'disabled' });
  await A.page.click('[data-testid=dose-cancel]');
  await A.page.waitForSelector('[data-testid=sheet-dose]', { state: 'detached' });
  await waitStatus(A.page, 'Synchronisé');
  assert.equal((await onServer('type=eq.medicament&deleted_at=is.null&select=id')).length, 1, 'annulé : rien d\'enregistré');

  await give();
  await A.page.click('[data-testid=dose-confirm]');
  await untilServer('type=eq.medicament&deleted_at=is.null&select=id', (r) => r.length === 2);
  // Deux prises aujourd'hui : en couleur d'alerte, sur la carte Santé de l'accueil.
  await A.page.waitForSelector('[data-testid=hc-med][data-alert=true]', { timeout: TIMEOUT });
  assert.match(await A.page.textContent('[data-testid=hc-med]'), /2 prises\s*aujourd'hui/);
  await G.page.waitForSelector('[data-testid=hc-med][data-alert=true]', { timeout: TIMEOUT });
});

/** « Pas aujourd'hui » : dans la feuille ouverte en touchant le nom du rappel. */
async function skipToday(page, id) {
  await page.click(`${BANNER(id)} [data-testid=reminder-open]`);
  await page.click('[data-testid=sheet-rappel-du-jour] [data-testid=rappel-pas-aujourdhui]');
}

test('« Pas aujourd\'hui » de la garde masque la ligne chez le parent ; visible dans la journée', async () => {
  await reminder(FER, 'Fer (e2e)', { dose: null }); // Realtime sur reminders → contexte rechargé partout
  for (const x of [A, G]) await x.page.waitForSelector(BANNER(FER), { timeout: TIMEOUT });
  await skipToday(G.page, FER);
  await waitText(G.page, '[data-testid=toast-text]', /Fer \(e2e\) : pas aujourd'hui/);
  await A.page.waitForSelector(BANNER(FER), { state: 'detached', timeout: TIMEOUT });
  await untilServer(`type=eq.rappel_saute&deleted_at=is.null&select=data`, (r) => r.length === 1 && r[0].data.reminder_id === FER);
  // Écran Santé (ouvert par un tap sur le médicament) : « pas aujourd'hui », par qui.
  await A.page.click('[data-testid=hc-med]');
  await waitText(A.page, '[data-testid=sante-med]', /Fer \(e2e\).*pas aujourd'hui par Garde test/);
  await A.page.click('[data-testid=screen-back]');
  await A.page.click('[data-testid=open-historique]');
  try {
    await waitText(A.page, '[data-testid=tl-item][data-type=rappel_saute]', /Fer \(e2e\) : pas aujourd'hui/);
    // Hors de tout total : les pastilles du jour ne bougent pas (aucun repas noté).
    const pills = (await A.page.textContent('[data-testid=jour-resume]')).replace(/\s+/g, ' ');
    assert.match(pills, /\b0 repas/, pills);
  } finally {
    await A.page.click('[data-testid=screen-back]');
  }
});

test('température : limites de l\'app, fièvre mise en évidence (accueil, journée)', async () => {
  await openPlus(A.page);
  await A.page.click('[data-testid=sante-temperature]');
  await A.page.fill('[data-testid=temp-valeur]', '44');
  await A.page.click('[data-testid=temp-save]');
  assert.match(await A.page.textContent('[data-testid=temp-erreur]'), /entre 34 et 43/);
  await A.page.fill('[data-testid=temp-valeur]', '38,4');
  await A.page.click('[data-testid=temp-save]');
  await waitText(A.page, '[data-testid=toast-text]', /Température 38,4\s°C enregistrée/);
  await A.page.waitForSelector('[data-testid=hc-temp][data-fever="true"]');
  assert.match((await A.page.textContent('[data-testid=hc-temp]')).replace(/\u00a0/g, ' '), /38,4 °Cà \d{2}:\d{2}/);
  const color = (page, sel) => page.$eval(sel, (el) => getComputedStyle(el.querySelector('.hc-v')).color);
  const alert = await A.page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--alert').trim());
  assert.equal(await color(A.page, '[data-testid=hc-temp]'), hexToRgb(alert), 'en couleur d\'alerte');
  await G.page.waitForSelector('[data-testid=hc-temp][data-fever="true"]', { timeout: TIMEOUT });
  await A.page.click('[data-testid=open-historique]');
  await A.page.waitForSelector('[data-testid=tl-item][data-type=temperature][data-fever="true"]');
  await A.page.click('[data-testid=screen-back]');
});

test('RDV futur : sur la carte Santé, ni dans la journée ni dans les dernières saisies', async () => {
  await openPlus(A.page);
  await A.page.click('[data-testid=sante-rdv]');
  await A.page.fill('[data-testid=rdv-date]', parisDate(1));
  await A.page.fill('[data-testid=rdv-heure]', '10:30');
  await A.page.fill('[data-testid=rdv-notes]', 'Visite du mois');
  await A.page.click('[data-testid=rdv-save]');
  await waitText(A.page, '[data-testid=toast-text]', /RDV pédiatre noté · demain 10:30/);
  for (const x of [A, G]) await waitText(x.page, '[data-testid=hc-rdv]', /Prochain RDV10:30demain/);
  assert.equal(await A.page.getAttribute('[data-testid=hc-rdv]', 'aria-label'), 'Prochain RDV : 10:30, demain, Pédiatre');
  // Son bouton ouvre le calendrier au jour du RDV.
  await A.page.click('[data-testid=hc-rdv]');
  await A.page.waitForSelector(`[data-testid=cal-jour][data-day="${parisDate(1)}"]`, { timeout: TIMEOUT });
  await A.page.click('[data-testid=screen-back]');
  assert.equal(await A.page.locator('[data-testid=recent][data-type=rdv]').count(), 0);
  await A.page.click('[data-testid=open-historique]');
  await A.page.waitForSelector('[data-testid=timeline]');
  assert.equal(await A.page.locator('[data-testid=tl-item][data-type=rdv]').count(), 0, 'pas encore passé');
  assert.equal(await A.page.isDisabled('[data-testid=jour-suivant]'), true, 'jamais de jour futur');
  await A.page.click('[data-testid=screen-back]');
});

test('soins en un tap depuis « + » ; écran Santé', async () => {
  await openPlus(G.page);
  await G.page.click('[data-testid=soin-bain]');
  await waitText(G.page, '[data-testid=toast-text]', /Bain enregistré/);
  await openPlus(G.page);
  await waitText(G.page, '[data-testid=soin-bain-dernier]', /aujourd'hui/); // rempli dès que la base locale répond
  await G.page.click('[data-testid=plus-sante]');
  await G.page.waitForSelector('[data-testid=screen-sante]');
  await waitText(G.page, '[data-testid=sante-soin]', /Dernier bain/);
  await waitText(G.page, '[data-testid=sante-med]', /Vitamine D \(e2e\)/);
  await G.page.waitForSelector('[data-testid=sante-temp].sante-row-alert');
  await waitText(G.page, '[data-testid=sante-rdv]', /pédiatre · demain 10:30/);
  await checkLayout(G.page, 'écran Santé (Pixel 7)');
  await G.page.screenshot({ path: `${SHOTS}pixel-7-jour-sante.png`, fullPage: true, animations: 'disabled' });
  // La garde ne modifie pas la saisie d'un autre : lecture seule (règle inchangée).
  await G.page.click('[data-testid=sante-temp] button');
  await G.page.waitForSelector('[data-testid=edit-readonly]');
  await G.page.keyboard.press('Escape');
  await G.page.click('[data-testid=screen-back]');
});

test('captures Pixel 7 : rappel dans le bloc du bas pendant un dodo, jour et nuit ; toast au-dessus', async () => {
  await reminder(CAPT, 'Vitamine K (e2e)');
  await G.page.waitForSelector(BANNER(CAPT), { timeout: TIMEOUT });
  await G.page.click('[data-testid=action-dodo]');
  await G.page.waitForSelector('[data-testid=sleep][data-state=dort]');
  await waitStatus(G.page, 'Synchronisé');
  for (const theme of ['jour', 'nuit']) {
    await G.page.evaluate((t) => localStorage.setItem('clea-et-nous-theme', t), theme);
    await G.page.reload();
    await G.page.waitForSelector('[data-testid=sleep][data-state=dort]', { timeout: TIMEOUT });
    await G.page.waitForSelector(BANNER(CAPT), { timeout: TIMEOUT });
    await checkLayout(G.page, `bandeaux sommeil + rappel (Pixel 7, ${theme})`);
    if (theme === 'nuit') await checkNoWhite(G.page, 'bandeaux sommeil + rappel (Pixel 7, nuit)');
    // Rien de masqué : le bas des cartes est au-dessus du bloc une fois défilé.
    const r = await G.page.evaluate(() => {
      const zone = document.querySelector('[data-testid=home-scroll]');
      zone.scrollTo(0, zone.scrollHeight);
      const last = [...document.querySelectorAll('.home-cards > *')].pop().getBoundingClientRect();
      return { lastBottom: last.bottom, dockTop: document.querySelector('[data-testid=dock]').getBoundingClientRect().top };
    });
    assert.ok(r.lastBottom <= r.dockTop, `cartes sous le bloc du bas (${theme}) : ${JSON.stringify(r)}`);
    await G.page.evaluate(() => document.querySelector('[data-testid=home-scroll]').scrollTo(0, 0));
    await G.page.screenshot({ path: `${SHOTS}pixel-7-${theme}-bandeaux-sommeil-rappel.png`, animations: 'disabled' });
  }
  // Un toast s'affiche au-dessus du bloc, à sa nouvelle hauteur (la ligne de rappel est partie).
  await skipToday(G.page, CAPT);
  await G.page.waitForSelector('[data-testid=toast]');
  await G.page.waitForSelector(BANNER(CAPT), { state: 'detached' });
  await G.page.waitForFunction(() => document.documentElement.style.getPropertyValue('--dock-h') === `${document.querySelector('[data-testid=dock]').offsetHeight}px`);
  await G.page.evaluate(() => Promise.all(document.querySelector('[data-testid=toast]').getAnimations().map((a) => a.finished)));
  const pos = await G.page.evaluate(() => ({
    toast: document.querySelector('[data-testid=toast]').getBoundingClientRect().bottom,
    dock: document.querySelector('[data-testid=dock]').getBoundingClientRect().top,
  }));
  assert.ok(pos.toast < pos.dock && pos.toast > pos.dock - 40, `toast juste au-dessus du bloc : ${JSON.stringify(pos)}`);
  await G.page.evaluate(() => localStorage.removeItem('clea-et-nous-theme'));
});

function hexToRgb(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}
