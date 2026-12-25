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
  assert.match(hero, /Dernier repas/);
  assert.match(hero, /Biberon 90\sml · par /);
  assert.match(await P.page.textContent('[data-testid=stat-repas]'), /1\s*repas/);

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
  await P.page.click('[data-testid=consistance-glaireuse]');
  await P.page.click('[data-testid=details-ok]');

  await waitStatus(P.page, 'Synchronisé');
  const [row] = await rest(env.parent, `events?select=data&id=eq.${id}`);
  assert.deepEqual(row.data, { pipi: false, caca: true, couleur: 'jaune', consistance: 'glaireuse' });

  // Même liste à la modification, dans la Journée.
  await P.page.click('[data-testid=open-historique]');
  const item = `[data-testid=tl-item][data-id="${id}"]`;
  await P.page.waitForSelector(item, { timeout: TIMEOUT });
  assert.match(await P.page.textContent(item), /caca, jaune, glaireuse/);
  await P.page.click(`${item} button`);
  assert.equal(await P.page.getAttribute('[data-testid=edit-consistance-glaireuse]', 'aria-pressed'), 'true');
  await P.page.click('.sheet-close');
  await P.page.click('[data-testid=screen-back]');
  await P.page.waitForSelector('.screen', { state: 'detached' });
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
  assert.match(await P.page.textContent('[data-testid=hero]'), /il y a\s*3\s*h\s*3[01]/);
});

test('« C\'était −10 min » avant le tap : la couche est datée d\'il y a 10 min', async () => {
  await P.page.click('[data-testid=action-couche]');
  await P.page.waitForFunction(() => /\d+ en 24 h/.test(document.querySelector('[data-count=pipi]')?.textContent));
  await P.page.click('[data-testid=when-10]');
  const before = Date.now();
  await P.page.click('[data-testid=couche-pipi]');
  await P.page.waitForFunction(() => /Pipi enregistré/.test(document.querySelector('[data-testid=toast-text]')?.textContent));
  const id = await P.page.getAttribute('[data-testid=toast]', 'data-event-id');
  const t = Date.parse((await localEvent(P.page, id)).started_at);
  assert.ok(Math.abs(t - (before - 10 * 60_000)) < 5000, 'heure d\'il y a 10 min');
});

test('tire-lait depuis « Plus »', async () => {
  await P.page.click('[data-testid=action-plus]');
  await P.page.click('[data-testid=plus-tirage]');
  await P.page.click('[data-testid=sein-D]');
  await P.page.click('[data-testid=tirage-60]');
  await P.page.waitForFunction(() => /Tire-lait de 60 ml/.test(document.querySelector('[data-testid=toast-text]')?.textContent));
  const id = await P.page.getAttribute('[data-testid=toast]', 'data-event-id');
  assert.deepEqual((await localEvent(P.page, id)).data, { ml: 60, sein: 'D' });
  // La saisie apparaît dans les dernières saisies de l'accueil.
  await P.page.waitForFunction(() => /Tire-lait · 60/.test(document.querySelector('[data-testid=recent]')?.textContent));
});

test('mode nuit manuel, mémorisé et appliqué avant le premier affichage', async () => {
  await P.page.click('[data-testid=open-reglages]');
  await P.page.click('[data-testid=theme-nuit]');
  assert.equal(await P.page.getAttribute('html', 'data-theme'), 'nuit');
  await P.page.click('[data-testid=screen-back]');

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

  await P.page.click('[data-testid=open-reglages]');
  await P.page.click('[data-testid=theme-jour]');
  assert.equal(await P.page.getAttribute('html', 'data-theme'), 'jour');
  await P.page.click('[data-testid=screen-back]');
});

// Bug iPhone (iOS 26, app installée) : après le menu « + » ou une saisie, la barre d'état restait
// grisée. Safari 26 ignore theme-color et prend le fond de l'élément fixe collé en haut de l'écran
// (le voile de la feuille), sans toujours le relire une fois le voile retiré. Playwright ne peint pas
// la barre d'état d'iOS : on vérifie le mécanisme du correctif. Une bande fixe opaque de la couleur
// du fond est toujours en haut, le cadre de l'accueil a un fond déclaré, aucun voile ne reste, et la
// bande est remplacée par une neuve (que Safari relit) à chaque fermeture.
test('barre d\'état : rien ne reste grisé après le menu « + » ou une saisie (jour, nuit, iPhone, Android)', async () => {
  const markStrip = (page) => page.evaluate(() => { document.getElementById('statusbar-tint').__ancienne = true; });
  const topState = (page) => page.evaluate(() => {
    const strip = document.getElementById('statusbar-tint');
    const cs = getComputedStyle(strip);
    const r = strip.getBoundingClientRect();
    return {
      strip: cs.backgroundColor, body: getComputedStyle(document.body).backgroundColor,
      app: getComputedStyle(document.getElementById('app')).backgroundColor,
      fixed: cs.position, top: r.top, height: r.height, width: r.width, viewport: innerWidth,
      fresh: !strip.__ancienne, unique: document.querySelectorAll('#statusbar-tint').length,
      backdrops: document.querySelectorAll('.sheet-backdrop, .viewer').length,
    };
  });
  const expectClean = async (page, label, color) => {
    // La bande neuve est posée à l'image suivante (requestAnimationFrame).
    await page.waitForFunction(() => !document.getElementById('statusbar-tint').__ancienne, null, { timeout: TIMEOUT });
    const s = await topState(page);
    assert.equal(s.backdrops, 0, `${label} : un voile est resté`);
    assert.equal(s.unique, 1, `${label} : une seule bande`);
    assert.equal(s.fixed, 'fixed', label);
    assert.equal(s.top, 0, label);
    assert.ok(s.height >= 1, `${label} : bande de hauteur nulle`);
    assert.equal(s.width, s.viewport, label);
    assert.equal(s.strip, color, `${label} : bande`);
    assert.equal(s.body, color, `${label} : fond`);
    assert.equal(s.app, color, `${label} : cadre de l'accueil sans fond déclaré`);
  };

  const iphone = await openApp(env, env.parent, 'P-iPhone', { device: devices['iPhone 13'] });
  try {
    for (const [name, page] of [['Pixel 7', P.page], ['iPhone 13', iphone.page]]) {
      for (const [theme, color] of [['jour', 'rgb(246, 241, 234)'], ['nuit', 'rgb(0, 0, 0)']]) {
        const label = `${name} ${theme}`;
        await page.evaluate((t) => localStorage.setItem('clea-et-nous-theme', t), theme);
        await page.reload();
        await page.waitForSelector('[data-testid=home]');
        assert.equal(await page.getAttribute('html', 'data-theme'), theme);
        await expectClean(page, `${label}, au repos`, color);

        // Menu « + » : ouvert (le voile couvre la bande), puis fermé.
        await markStrip(page);
        await page.click('[data-testid=action-plus]');
        await page.waitForSelector('.sheet-backdrop');
        await page.click('.sheet-close');
        await expectClean(page, `${label}, après le menu +`, color);

        // Fermeture par le voile.
        await markStrip(page);
        await page.click('[data-testid=action-plus]');
        await page.click('.sheet-backdrop', { position: { x: 20, y: 20 } });
        await expectClean(page, `${label}, après un tap sur le voile`, color);

        // Saisie (Couche → Pipi : la feuille se ferme d'elle-même).
        await markStrip(page);
        await recordPipi(page);
        await expectClean(page, `${label}, après une saisie`, color);
        await page.click('[data-testid=toast-undo]');
      }
    }
  } finally {
    for (const page of [P.page, iphone.page]) await page.evaluate(() => localStorage.setItem('clea-et-nous-theme', 'jour')).catch(() => {});
    await iphone.ctx.close();
    await P.page.reload();
    await P.page.waitForSelector('[data-testid=home]');
  }
});

test('mode nuit automatique selon la plage nuit du foyer', async () => {
  const paris = (d) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(d);
  const now = Date.now();
  // Plage nuit qui contient l'heure actuelle
  await restWrite(env.parent, 'PATCH', `households?id=eq.${TEST_HOUSEHOLD}`,
    { night_start: paris(new Date(now - 3600_000)), night_end: paris(new Date(now + 3600_000)) });

  await P.page.click('[data-testid=open-reglages]');
  await P.page.click('[data-testid=theme-auto]');
  await P.page.click('[data-testid=screen-back]');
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
