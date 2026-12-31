// Clea & Nous — v40 : la grande carte « Cléa dort » de l'accueil.
// - elle arrive avec un dodo (ici ou sur un autre téléphone, garde comprise) et repart au réveil ;
// - d'un rendu à l'autre, le même élément et les mêmes animations : les Z ne repartent jamais de zéro ;
// - sa photo dans la capuche, sinon le visage dessiné (pas de photo, hors ligne sans copie, illisible) ;
// - le texte ne passe jamais sur les visages : 320 à 430 px, texte agrandi, « 10 h 45 », Chromium et WebKit ;
// - la nuit suit le thème de l'app et n'éblouit pas ; « Réduire les animations » : scène immobile.
// La question « Elle est réveillée ? » : reveil-question.e2e.mjs. Ancien sommeil avec réveil ouvert : dodos.e2e.mjs.
// Foyer « TEST e2e » uniquement, photo de test dessinée ; tout se passe hier à partir de 15 h (fakeDay).

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { webkit } from 'playwright';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, waitRealtime, waitSettled, waitStatus, waitDodoSince, recordPipi, fakeDay,
  checkLayout, checkNoWhite, DORT, TEST_HOUSEHOLD, TIMEOUT, SHOTS,
} from './helpers.mjs';
import { drawTestPhoto, setTestPhoto } from './photo-test.mjs';

const MIN = 60_000;
const jour = fakeDay(15);
let env, W, baby, A, G;

const iso = (ms) => new Date(ms).toISOString();
const hhmm = (ms) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(ms);
const sp = (t) => (t || '').replace(/\s/g, ' ').trim();
const text = async (page, sel) => sp(await page.textContent(sel));
const ev = async (type, start, end, data = {}) => {
  const id = randomUUID();
  await restWrite(env.parent, 'POST', 'events', {
    id, household_id: TEST_HOUSEHOLD, baby_id: baby.id, type, started_at: iso(start), ended_at: end == null ? null : iso(end), data,
  });
  return id;
};
const cards = (page) => page.$$eval('.home-cards > *', (els) => els.map((e) => e.dataset.testid || e.className));
const awake = (page) => page.waitForSelector('[data-testid=sleep][data-state=eveillee]', { timeout: TIMEOUT });
const photoShown = (page) => page.waitForSelector(`${DORT} image`, { timeout: TIMEOUT });
const phone = (width, height = 844) => ({ ...devices['iPhone 13'], viewport: { width, height }, screen: { width, height } });
const open = (browser, who, label, options = {}) => openApp(browser, who, label, { device: devices['iPhone 13'], prepare: jour.prepare, ...options });

before(async () => {
  env = await setup();
  W = { ...env, browser: await webkit.launch() };
  [baby] = await rest(env.parent, `babies?household_id=eq.${TEST_HOUSEHOLD}&select=id,photo_path,photo_updated_at&order=created_at&limit=1`);
  await cleanTestHousehold(env.parent, env.garde);
  await setTestPhoto(env.parent, baby.id, null);
  await ev('couche', jour.now() - 95 * MIN, null, { pipi: true, caca: true });
  await ev('sommeil', jour.now() - 300 * MIN, jour.now() - 220 * MIN);
  A = await open(env, env.parent, 'A');
  G = await open(env, env.garde, 'G', { device: devices['Pixel 7'], theme: 'nuit' });
  for (const x of [A, G]) await waitRealtime(x.page);
});

after(async () => {
  if (env?.parent) {
    await cleanTestHousehold(env.parent, env.garde).catch(() => {});
    if (baby) await restWrite(env.parent, 'PATCH', `babies?id=eq.${baby.id}`, { photo_path: baby.photo_path, photo_updated_at: baby.photo_updated_at }).catch(() => {});
  }
  await W?.browser?.close();
  await env?.browser?.close();
  await env?.server?.close();
});

test('Dodo : la grande carte ici et sur l\'autre téléphone (garde) ; Réveillée : elle s\'efface, l\'accueil redevient celui d\'avant', async () => {
  for (const x of [A, G]) await awake(x.page);
  const before = await cards(A.page);
  assert.deepEqual(before.slice(1, 2), ['card-pair']);

  await A.page.click('[data-testid=action-dodo]');
  for (const x of [A, G]) {
    await x.page.waitForSelector(DORT, { timeout: TIMEOUT });
    assert.deepEqual((await cards(x.page)).slice(1, 3), ['sleep', 'last-couche'], 'sous la carte Repas, la couche dessous');
    assert.equal(await x.page.locator('[data-testid=sleep]').count(), 1, 'la petite carte n\'est plus là');
    assert.match(await text(x.page, DORT), /^Bébé test dort0 mindepuis \d{2}:\d{2}$/);
    const start = (await text(x.page, `${DORT} .cd-depuis`)).slice(7);
    assert.equal(sp(await x.page.getAttribute(DORT, 'aria-label')), `Bébé test dort depuis ${start}, 0 min. Voir le sommeil`);
    assert.equal(await x.page.getAttribute(`${DORT} svg`, 'aria-hidden'), 'true');
    assert.match(await text(x.page, '[data-testid=last-couche]'), /^Couche1 h 3\dpipi \+ caca$/);
    assert.equal(await x.page.locator('[data-testid=dock] .dock-row').count(), 0, 'plus de ligne « Dort » dans le bloc du bas');
    const [big, couche] = await x.page.$$eval(`${DORT}, [data-testid=last-couche]`, (els) => els.map((e) => { const r = e.getBoundingClientRect(); return { left: r.left, width: r.width, height: r.height }; }));
    assert.deepEqual([couche.left, couche.width], [big.left, big.width], 'toute la largeur');
    assert.ok(couche.height >= 44 && couche.height <= 60, `couche peu haute : ${couche.height} px`);
    await checkLayout(x.page, 'grande carte');
  }
  await checkNoWhite(G.page, 'grande carte (nuit)');

  await A.page.click(DORT); // comme la petite : la page Sommeil
  await A.page.waitForSelector('[data-testid=screen-stats-sommeil] [data-testid=dodo-24h]', { timeout: TIMEOUT });
  await A.page.click('[data-testid=screen-back]');
  await A.page.waitForSelector('.screen', { state: 'detached' });

  // « Réveillée » : le fondu part tout de suite, puis la petite carte revient.
  const faded = A.page.evaluate((sel) => new Promise((done) => {
    const el = document.querySelector(sel);
    el.addEventListener('transitionstart', (e) => { if (e.target === el) done(`${e.propertyName} ${el.dataset.state}`); });
    setTimeout(() => done('aucun fondu'), 5000);
  }), DORT);
  await A.page.click('[data-testid=action-dodo]');
  assert.equal(await faded, 'opacity part', 'pendant le fondu, la carte ne dit déjà plus « dort »');
  for (const x of [A, G]) { await awake(x.page); assert.equal(await x.page.locator('.cd').count(), 0); }
  assert.deepEqual(await cards(A.page), before);
  await waitStatus(A.page, 'Synchronisé');
  await cleanTestHousehold(env.parent, env.garde);
  for (const x of [A, G]) await waitSettled(x.page, (events) => events.every((e) => e.deleted_at));
});

test('nouveaux rendus : le même élément, les mêmes animations, seuls les textes changent', async () => {
  const start = jour.now() - 71 * MIN - 50_000; // dans 10 s de plus : 1 h 12
  await ev('sommeil', start, null);
  await waitDodoSince(A.page, start);
  const p = A.page;
  await p.evaluate(async (sel) => {
    const el = document.querySelector(sel);
    await Promise.all(el.getAnimations({ subtree: true }).map((a) => a.ready)); // parties pour de bon : startTime connu
    window.__carte = el;
    window.__sorties = 0;
    window.__rendus = 0;
    window.__anims = el.getAnimations({ subtree: true }).filter((a) => a.effect.getTiming().iterations === Infinity);
    window.__temps = window.__anims.map((a) => a.startTime);
    new MutationObserver((all) => { for (const m of all) { window.__rendus++; if ([...m.removedNodes].includes(el)) window.__sorties++; } })
      .observe(document.querySelector('.home-cards'), { childList: true });
  }, DORT);
  assert.ok(await p.evaluate(() => window.__anims.length) >= 13, 'trois Z, la tête, la couverture, les étoiles');

  await recordPipi(p);                                       // une saisie d'ici
  await p.click('[data-testid=toast-wake-no]');
  await ev('biberon', jour.now() - 80 * MIN, null, { ml: 60, lait: 'maternel' }); // d'un autre téléphone
  await p.waitForFunction(() => /60\sml/.test(document.querySelector('[data-testid=hero]').textContent), null, { timeout: TIMEOUT });
  await A.ctx.clock.runFor(61_000);                         // deux rendus de 30 s
  await p.waitForFunction((sel) => /1\sh\s1[23]/.test(document.querySelector(`${sel} .cd-duree`).textContent), DORT, { timeout: TIMEOUT });
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); // retour au premier plan
  await p.evaluate(() => { document.documentElement.dataset.theme = 'nuit'; });
  await p.waitForTimeout(150);
  await p.evaluate(() => { document.documentElement.dataset.theme = 'jour'; });

  const r = await p.evaluate((sel) => {
    const el = document.querySelector(sel);
    const now = el.getAnimations({ subtree: true }).filter((a) => a.effect.getTiming().iterations === Infinity);
    return {
      meme: el === window.__carte, sorties: window.__sorties, rendus: window.__rendus,
      anims: now.length === window.__anims.length && now.every((a) => window.__anims.includes(a)),
      temps: window.__anims.every((a, i) => a.startTime === window.__temps[i] && a.playState === 'running'),
    };
  }, DORT);
  assert.ok(r.rendus >= 4, `l'essai ne prouve rien : ${r.rendus} rendus`);
  assert.deepEqual({ ...r, rendus: 0 }, { meme: true, sorties: 0, rendus: 0, anims: true, temps: true });
});

test('sa photo : elle arrive en direct dans la capuche, centrée, sans déformation ; retirée ou illisible, le visage dessiné', async () => {
  const p = A.page;
  assert.equal(await p.locator(`${DORT} image`).count(), 0, 'pas de photo : le visage dessiné');
  await setTestPhoto(env.parent, baby.id, await drawTestPhoto(env.browser));
  for (const x of [A, G]) await photoShown(x.page);
  const frame = await p.$eval(`${DORT} image`, (el) => {
    const c = document.querySelector('.cd .cd-bord').getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return { dx: Math.abs((r.left + r.right) / 2 - (c.left + c.right) / 2), dy: Math.abs((r.top + r.bottom) / 2 - (c.top + c.bottom) / 2), carre: Math.abs(r.width - r.height), cadrage: el.getAttribute('preserveAspectRatio'), clip: getComputedStyle(el.closest('[clip-path]')).clipPath };
  });
  assert.ok(frame.dx < 0.6 && frame.dy < 0.6 && frame.carre < 0.6, JSON.stringify(frame));
  assert.equal(frame.cadrage, 'xMidYMid slice');
  assert.match(frame.clip, /cd-tete-\d+/);
  const ids = await p.$$eval('[id]', (els) => els.map((e) => e.id));
  assert.equal(new Set(ids).size, ids.length, 'identifiants uniques dans la page');
  await p.locator(DORT).screenshot({ path: `${SHOTS}v40-carte-photo-jour.png` });
  await G.page.locator(DORT).screenshot({ path: `${SHOTS}v40-carte-photo-nuit.png` });

  // Une autre photo remplace la première, puis plus de photo.
  const first = await p.getAttribute(`${DORT} image`, 'href');
  await setTestPhoto(env.parent, baby.id, await drawTestPhoto(env.browser, '#C9A0DC'));
  await p.waitForFunction(([sel, old]) => { const i = document.querySelector(`${sel} image`); return i && i.getAttribute('href') !== old; }, [DORT, first], { timeout: TIMEOUT });
  await setTestPhoto(env.parent, baby.id, null);
  for (const x of [A, G]) await x.page.waitForSelector(`${DORT} image`, { state: 'detached', timeout: TIMEOUT });

  // Un fichier qui n'est pas une image : jamais d'image cassée.
  await setTestPhoto(env.parent, baby.id, await drawTestPhoto(env.browser));
  const X = await open(env, env.parent, 'illisible', { prepare: async (ctx) => {
    await jour.prepare(ctx);
    await ctx.route('**/storage/v1/object/**', (r) => r.fulfill({ status: 200, contentType: 'image/jpeg', headers: { 'access-control-allow-origin': '*' }, body: 'ceci n\'est pas une image' }));
  } });
  await X.page.waitForSelector(DORT, { timeout: TIMEOUT });
  await X.page.waitForFunction(() => document.querySelector('[data-testid=avatar] img'), null, { timeout: TIMEOUT }); // le fichier est bien arrivé
  await X.page.waitForTimeout(300);
  assert.equal(await X.page.locator(`${DORT} image`).count(), 0);
  await X.ctx.close();
});

test('hors ligne : sa photo si le téléphone en a une copie, sinon le visage dessiné', async () => {
  await setTestPhoto(env.parent, baby.id, await drawTestPhoto(env.browser));
  // Le téléphone ouvert sait déjà l'afficher ; on lui coupe le réseau, elle reste d'un rendu à l'autre.
  await photoShown(A.page);
  await A.ctx.setOffline(true);
  await waitStatus(A.page, 'Hors ligne');
  await A.page.click('[data-testid=action-dodo]');
  await awake(A.page);
  await A.page.click('[data-testid=toast-undo]');
  await photoShown(A.page);
  await A.ctx.setOffline(false);
  await A.page.evaluate(() => window.dispatchEvent(new Event('online')));
  await waitStatus(A.page, 'Synchronisé');

  // Un téléphone qui n'a jamais pu la télécharger, puis qui retrouve le réseau.
  const X = await open(env, env.garde, 'sans copie', { prepare: async (ctx) => { await jour.prepare(ctx); await ctx.route('**/storage/v1/object/**', (r) => r.abort()); } });
  await X.page.waitForSelector(DORT, { timeout: TIMEOUT });
  await X.page.waitForTimeout(300);
  assert.equal(await X.page.locator(`${DORT} image`).count(), 0, 'le visage dessiné, pas un rond vide');
  assert.ok(await X.page.locator(`${DORT} .cd-peau`).isVisible());
  await X.ctx.unroute('**/storage/v1/object/**');
  await X.ctx.clock.runFor(31_000); // le rendu suivant réessaie
  await photoShown(X.page);
  await X.ctx.close();
});

/** Texte agrandi comme par le réglage du téléphone (toutes les tailles de l'app sont en px) : de k1 à k2. */
const enlarge = (page, factor) => page.evaluate((k) => {
  const visit = (rules) => { for (const r of rules) {
    const px = /^([\d.]+)px$/.exec(r.style?.fontSize || '');
    if (px) r.style.fontSize = `${px[1] * k}px`;
    if (r.cssRules?.length) visit(r.cssRules);
  } };
  for (const s of document.styleSheets) visit(s.cssRules);
}, factor);

test('320 à 430 px, texte jusqu\'à 160 %, « 10 h 45 » : le texte ne touche ni son visage ni son doudou (Chromium et WebKit)', async () => {
  await cleanTestHousehold(env.parent, env.garde);
  const start = jour.now() - 645 * MIN - 5000;
  await ev('sommeil', start, null);
  await ev('couche', jour.now() - 725 * MIN, null, { pipi: true, caca: true });
  const problems = [];
  await Promise.all([['Chromium', env], ['WebKit', W]].map(async ([name, browser]) => {
    const X = await open(browser, env.parent, name, { device: phone(390) });
    const p = X.page;
    await p.waitForFunction((sel) => /^10\sh\s4[5-9]$/.test(document.querySelector(`${sel} .cd-duree`)?.textContent || ''), DORT, { timeout: TIMEOUT });
    let zoom = 100;
    for (const want of [100, 130, 160]) {
      if (want !== zoom) await enlarge(p, want / zoom);
      zoom = want;
      for (const width of [320, 360, 375, 390, 430]) {
        await p.setViewportSize({ width, height: 844 });
        const label = `${name} ${width} px, texte ${want} %`;
        const found = await p.evaluate(([sel, w, zoom]) => {
          const out = [];
          const card = document.querySelector(sel);
          const box = card.getBoundingClientRect();
          const time = card.querySelector('.cd-duree');
          const shown = time.textContent;
          const nbsp = '\u00a0';
          const stars = zoom <= 130 ? [...card.querySelectorAll('.cd-etoiles > *')].map((e) => e.getBoundingClientRect()) : []; // derrière un chiffre, une étoile passe pour un point
          for (const t of [shown, `1${nbsp}h${nbsp}12`, `0${nbsp}min`]) {
            time.textContent = t;
            const parts = [['son visage', card.querySelector('.cd-tete').getBoundingClientRect()], ['son doudou', card.querySelector('.cd-doudou').getBoundingClientRect()]];
            for (const c of ['.cd-qui', '.cd-duree', '.cd-depuis']) {
              const g = document.createRange();
              g.selectNodeContents(card.querySelector(c));
              for (const r of g.getClientRects()) {
                for (const [what, q] of parts) if (r.left < q.right && q.left < r.right && r.top < q.bottom && q.top < r.bottom) out.push(`« ${t} », ${c} passe sur ${what}`);
                if (stars.some((q) => r.left < q.right && q.left < r.right && r.top < q.bottom && q.top < r.bottom)) out.push(`« ${t} », ${c} : une étoile derrière`);
                if (r.right > card.getBoundingClientRect().right - 8) out.push(`« ${t} », ${c} sort de la carte`);
              }
            }
          }
          time.textContent = shown;
          const svg = card.querySelector('svg').getBoundingClientRect();
          if (Math.abs(svg.width - box.width) > 1 || Math.abs(svg.width / svg.height - 350 / 214) > 0.01) out.push('dessin déformé');
          if (Math.abs(card.getBoundingClientRect().bottom - svg.bottom) > 1) out.push('dessin pas collé en bas');
          if (Math.abs(box.width - (w - 32)) > 1) out.push(`carte de ${box.width} px`);
          for (const el of document.querySelectorAll('[data-testid=last-couche] > *')) if (el.scrollWidth > el.clientWidth + 1) out.push(`couche coupée : ${el.textContent}`);
          return out;
        }, [DORT, width, want]);
        problems.push(...found.map((f) => `${label} : ${f}`));
        // Au-delà de 100 %, « 10 h 45 dodo » déborde déjà de la carte « Aujourd'hui » en v39 : ici, seulement nos deux cartes.
        if (want === 100) await checkLayout(p, label).catch((e) => problems.push(e.message.split('\n')[0]));
        if (name === 'WebKit' && (width === 320 || width === 430)) await p.screenshot({ path: `${SHOTS}v40-carte-${width}-texte-${want}.png` });
      }
    }
    await X.ctx.close();
  }));
  assert.deepEqual(problems, []);
});

test('jour et nuit : le thème de l\'app, pas celui du téléphone ; la nuit, rien d\'éblouissant (Chromium et WebKit)', async () => {
  /** Pixels de la carte : le plus clair hors texte, et la part de pixels clairs. */
  const brightness = async (page) => {
    await page.addStyleTag({ content: '.cd-texte { visibility: hidden; }' });
    const png = (await page.locator(DORT).screenshot({ animations: 'disabled' })).toString('base64');
    return A.page.evaluate(async (data) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0);
      const d = g.getImageData(Math.round(img.width * 0.08), Math.round(img.height * 0.08), Math.round(img.width * 0.84), Math.round(img.height * 0.84)).data; // sans les coins, où l'on voit la page
      let light = 0;
      for (let i = 0; i < d.length; i += 4) if (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2] > 170) light++;
      return light / (d.length / 4);
    }, png);
  };
  await Promise.all([['Chromium', env], ['WebKit', W]].map(async ([name, browser]) => {
    for (const [theme, telephone] of [['jour', 'dark'], ['nuit', 'light']]) {
      const X = await open(browser, env.parent, `${name} ${theme}`, { theme, device: { ...devices['iPhone 13'], colorScheme: telephone } });
      await photoShown(X.page);
      const part = await brightness(X.page);
      if (theme === 'nuit') assert.ok(part < 0.001, `${name}, nuit : ${(part * 100).toFixed(2)} % de pixels clairs`);
      else assert.ok(part > 0.1, `${name}, jour : ${(part * 100).toFixed(2)} % de pixels clairs`);
      await X.ctx.close();
    }
  }));
});

test('« Réduire les animations » : scène immobile, les trois Z visibles, la carte part sans fondu', async () => {
  const X = await open(env, env.parent, 'réduit', { device: { ...devices['iPhone 13'], reducedMotion: 'reduce' } });
  const p = X.page;
  await p.waitForSelector(DORT, { timeout: TIMEOUT });
  const still = await p.evaluate((sel) => {
    const el = document.querySelector(sel);
    return { anims: el.getAnimations({ subtree: true }).length, z: [...el.querySelectorAll('.cd-zzz path')].map((z) => getComputedStyle(z).opacity) };
  }, DORT);
  assert.deepEqual(still, { anims: 0, z: ['1', '1', '1'] });
  await p.locator(DORT).screenshot({ path: `${SHOTS}v40-carte-immobile.png` });
  await p.click('[data-testid=action-dodo]');
  await awake(p);
  assert.equal(await p.locator('.cd').count(), 0);
  await waitStatus(p, 'Synchronisé');
  await X.ctx.close();
});
