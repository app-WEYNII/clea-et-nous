// Clea & Nous — interface de saisie (phase 3) : accueil, couches, biberon, tire-lait,
// toast « Annuler · Modifier l'heure », mode nuit, rendu iPhone 13 / Pixel 7.
// Foyer « TEST e2e » uniquement.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup, openApp, cleanTestHousehold, restWrite, rest, devices, localEvent, waitLocal, waitStatus,
  recordPipi, recordBiberon, recordCaca, checkLayout, checkNoWhite, TEST_HOUSEHOLD, TIMEOUT, SHOTS,
} from './helpers.mjs';

let env, P;

before(async () => {
  env = await setup();
  await cleanTestHousehold(env.parent);
  P = await openApp(env, env.parent, 'P', { device: devices['Pixel 7'] });
});

after(async () => {
  if (env?.parent) {
    await cleanTestHousehold(env.parent).catch(() => {});
    await restWrite(env.parent, 'PATCH', `households?id=eq.${TEST_HOUSEHOLD}`,
      { night_start: '20:00', night_end: '07:00' }).catch(() => {});
  }
  await env?.browser?.close();
  await env?.server?.close();
});

test('accueil vide : invitation à noter le premier repas', async () => {
  assert.match(await P.page.textContent('[data-testid=hero]'), /Aucun repas noté/);
  assert.match(await P.page.textContent('[data-testid=last-couche]'), /pas encore/);
});

test('biberon en 2 taps : lait et quantité, héros mis à jour, lait mémorisé', async () => {
  const id = await recordBiberon(P.page, 90, 'maternel');
  const e = await localEvent(P.page, id);
  assert.equal(e.type, 'biberon');
  assert.deepEqual(e.data, { ml: 90, lait: 'maternel' });
  assert.match(await P.page.textContent('[data-testid=toast-text]'), /Biberon de 90 ml enregistré/);

  const hero = await P.page.textContent('[data-testid=hero]');
  assert.match(hero, /vient de manger|a mangé/);
  assert.match(hero, /biberon de 90 ml, à \d\d:\d\d/);
  assert.match(await P.page.textContent('[data-testid=stat-repas]'), /1\s*repas\s*dont 90 ml au biberon/);

  // Le prochain biberon repart du dernier lait et de la dernière quantité.
  await P.page.click('[data-testid=action-biberon]');
  assert.equal(await P.page.getAttribute('[data-testid=lait-maternel]', 'aria-pressed'), 'true');
  assert.equal(await P.page.getAttribute('[data-testid=biberon-90]', 'data-last'), 'true');
  await P.page.click('.sheet-close');
});

test('quantité personnalisée (Autre)', async () => {
  await P.page.click('[data-testid=action-biberon]');
  await P.page.click('[data-testid=biberon-autre]');
  await P.page.click('[aria-label="Plus 10 ml"]');
  await P.page.click('[aria-label="Plus 10 ml"]');
  await P.page.click('[data-testid=biberon-autre-ok]');
  await P.page.waitForFunction(() => /110 ml/.test(document.querySelector('[data-testid=toast-text]')?.textContent));
  const id = await P.page.getAttribute('[data-testid=toast]', 'data-event-id');
  assert.equal((await localEvent(P.page, id)).data.ml, 110);
});

test('caca : enregistré d\'abord, couleur et consistance ensuite', async () => {
  const id = await recordCaca(P.page);
  assert.deepEqual((await localEvent(P.page, id)).data, { pipi: false, caca: true });

  await P.page.waitForSelector('[data-testid=couleur-jaune]');
  await P.page.screenshot({ path: `${SHOTS}pixel-7-jour-details.png` });
  await P.page.click('[data-testid=couleur-jaune]');
  await P.page.click('[data-testid=consistance-molle]');
  await P.page.click('[data-testid=details-ok]');

  await waitStatus(P.page, 'Synchronisé');
  const [row] = await rest(env.parent, `events?select=data&id=eq.${id}`);
  assert.deepEqual(row.data, { pipi: false, caca: true, couleur: 'jaune', consistance: 'molle' });
});

test('« Modifier l\'heure » : −15 min puis heure précise', async () => {
  const id = await recordPipi(P.page);
  const t0 = Date.parse((await localEvent(P.page, id)).started_at);

  await P.page.click('[data-testid=toast-time]');
  await P.page.click('[data-testid=toast-shift-15]');
  await P.page.waitForFunction(() => document.querySelector('[data-testid=toast-text]')?.textContent.startsWith('Heure modifiée'));
  assert.equal(Date.parse((await localEvent(P.page, id)).started_at), t0 - 15 * 60_000);

  // Heure précise : il y a 3 h 30 → le repas passe en alerte (seuil 3 h)
  const bid = await recordBiberon(P.page, 60);
  const target = new Date(Date.now() - 3.5 * 3600_000);
  const hhmm = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(target);
  await P.page.click('[data-testid=toast-time]');
  await P.page.fill('[data-testid=toast-time-input]', hhmm);
  await P.page.click('[data-testid=toast-time-ok]');
  await P.page.waitForFunction((id) => document.querySelector('[data-testid=toast-text]')?.textContent.startsWith('Heure modifiée'), bid);

  // Le biberon de 90 ml reste le plus récent ; on annule les deux pour tester l'alerte.
  await waitStatus(P.page, 'Synchronisé');
  const all = await rest(env.parent, `events?select=id&household_id=eq.${TEST_HOUSEHOLD}&type=eq.biberon&deleted_at=is.null&id=neq.${bid}`);
  for (const r of all) await restWrite(env.parent, 'PATCH', `events?id=eq.${r.id}`, { deleted_at: new Date().toISOString() });
  for (const r of all) await waitLocal(P.page, r.id, false);
  await P.page.waitForSelector('[data-testid=hero][data-level=alert]', { timeout: TIMEOUT });
  assert.match(await P.page.textContent('[data-testid=hero]'), /a mangé il y a\s*3\s*h\s*3[01]/);
});

test('tire-lait depuis « Plus »', async () => {
  await P.page.click('[data-testid=action-plus]');
  await P.page.click('[data-testid=plus-tirage]');
  await P.page.click('[data-testid=sein-D]');
  await P.page.click('[data-testid=tirage-60]');
  await P.page.waitForSelector('[data-testid=last-tirage]');
  assert.match(await P.page.textContent('[data-testid=last-tirage]'), /60 ml, sein droit/);
});

test('mode nuit manuel, mémorisé et appliqué avant le premier affichage', async () => {
  await P.page.click('[data-testid=action-plus]');
  await P.page.click('[data-testid=theme-nuit]');
  assert.equal(await P.page.getAttribute('html', 'data-theme'), 'nuit');
  await P.page.click('.sheet-close');

  // Au rechargement, le thème est posé dès le HTML (avant les modules).
  await P.page.reload({ waitUntil: 'commit' });
  const early = await P.page.evaluate(() => new Promise((r) => {
    const check = () => (document.documentElement && document.body !== undefined
      ? r(document.documentElement.dataset.theme) : setTimeout(check, 5));
    check();
  }));
  assert.equal(early, 'nuit');
  assert.equal(await P.page.evaluate(() => document.querySelector('meta[name=theme-color]').content), '#000000');
  await P.page.waitForSelector('[data-testid=home]');

  await P.page.click('[data-testid=action-plus]');
  await P.page.click('[data-testid=theme-jour]');
  assert.equal(await P.page.getAttribute('html', 'data-theme'), 'jour');
  await P.page.click('.sheet-close');
});

test('mode nuit automatique selon la plage nuit du foyer', async () => {
  const paris = (d) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(d);
  const now = Date.now();
  // Plage nuit qui contient l'heure actuelle
  await restWrite(env.parent, 'PATCH', `households?id=eq.${TEST_HOUSEHOLD}`,
    { night_start: paris(new Date(now - 3600_000)), night_end: paris(new Date(now + 3600_000)) });

  await P.page.click('[data-testid=action-plus]');
  await P.page.click('[data-testid=theme-auto]');
  await P.page.click('.sheet-close');
  // Le changement du foyer arrive par Realtime et le thème est réévalué.
  await P.page.reload();
  await P.page.waitForSelector('[data-testid=home]');
  await P.page.waitForFunction(() => document.documentElement.dataset.theme === 'nuit', null, { timeout: TIMEOUT });

  await restWrite(env.parent, 'PATCH', `households?id=eq.${TEST_HOUSEHOLD}`,
    { night_start: paris(new Date(now + 3600_000)), night_end: paris(new Date(now + 2 * 3600_000)) });
  await P.page.reload();
  await P.page.waitForSelector('[data-testid=home]');
  await P.page.waitForFunction(() => document.documentElement.dataset.theme === 'jour', null, { timeout: TIMEOUT });
});

test('rendu iPhone 13 et Pixel 7, jour et nuit (captures)', async () => {
  for (const name of ['iPhone 13', 'Pixel 7']) {
    const { defaultBrowserType, ...device } = devices[name];
    for (const theme of ['jour', 'nuit']) {
      const file = `${name.replace(/\s/g, '-').toLowerCase()}-${theme}`;
      const app = await openApp(env, env.garde, `${name} ${theme}`, { device, theme });
      const p = app.page;
      assert.equal(await p.getAttribute('html', 'data-theme'), theme);

      await p.screenshot({ path: `${SHOTS}${file}-accueil.png`, animations: 'disabled' });
      await checkLayout(p, `${name} ${theme} accueil`);
      if (theme === 'nuit') await checkNoWhite(p, `${name} accueil`);

      await p.click('[data-testid=action-biberon]');
      await p.waitForTimeout(400); // fin de l'animation d'ouverture du panneau
      await p.screenshot({ path: `${SHOTS}${file}-biberon.png`, animations: 'disabled' });
      await checkLayout(p, `${name} ${theme} biberon`);
      if (theme === 'nuit') await checkNoWhite(p, `${name} biberon`);
      await p.click('[data-testid=biberon-90]');

      await p.waitForSelector('[data-testid=toast]');
      await p.click('[data-testid=toast-time]');
      await p.screenshot({ path: `${SHOTS}${file}-toast.png`, animations: 'disabled' });
      await checkLayout(p, `${name} ${theme} toast`);
      if (theme === 'nuit') await checkNoWhite(p, `${name} toast`);
      await p.click('[data-testid=toast-shift-5]');

      await app.ctx.close();
    }
  }
});

test('écran de connexion en mode nuit : aucun blanc', async () => {
  const ctx = await env.browser.newContext({ ...devices['Pixel 7'], serviceWorkers: 'block', locale: 'fr-FR' });
  await ctx.addInitScript(() => localStorage.setItem('clea-et-nous-theme', 'nuit'));
  const p = await ctx.newPage();
  await p.goto(env.server.url);
  await p.waitForSelector('[data-testid=login]');
  await p.screenshot({ path: `${SHOTS}pixel-7-nuit-connexion.png` });
  await checkNoWhite(p, 'connexion nuit');
  await checkLayout(p, 'connexion nuit');
  await ctx.close();
});

test('envoi du code : erreur serveur ≠ coupure réseau', async () => {
  const ctx = await env.browser.newContext({ ...devices['Pixel 7'], serviceWorkers: 'block', locale: 'fr-FR' });
  const page = await ctx.newPage();
  let mode = 'server';
  await page.route('**/auth/v1/otp*', (route) => (mode === 'server'
    ? route.fulfill({
      status: 500, contentType: 'application/json',
      body: JSON.stringify({ code: 500, error_code: 'unexpected_failure', msg: 'Error sending magic link email' }),
    })
    : route.abort('internetdisconnected')));
  await page.goto(env.server.url);
  await page.waitForSelector('[data-testid=login]');
  await page.fill('#login-email', 'quelquun@clea-test.invalid');

  await page.click('button[type=submit]');
  await page.waitForSelector('[data-testid=login-error-message]');
  assert.equal(await page.textContent('[data-testid=login-error-message]'), "L'envoi du code a échoué, réessaie dans un instant.");
  assert.equal(await page.textContent('[data-testid=login-error-detail]'), 'HTTP 500 · Error sending magic link email');

  mode = 'network';
  await page.click('button[type=submit]');
  await page.waitForFunction(() => document.querySelector('[data-testid=login-error-message]')?.textContent.startsWith('Pas de connexion'));
  assert.equal(await page.locator('[data-testid=login-error-detail]').count(), 0);
  await ctx.close();
});
