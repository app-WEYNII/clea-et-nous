// Clea & Nous — v34 : l'accueil allégé. Le bloc du bas (rappel, « Elle est réveillée ? », barre) ne bouge pas, rien ne
// passe derrière ; il tient de 390 à 320 px, avec un texte agrandi, de jour et de nuit, chez la garde.
// v37 : les cinq boutons (« Souvenirs » en entier) aux mêmes places chez les parents et la garde.
// « Pas encore » : rien en base, pastille sur ce téléphone, retour au créneau suivant.
// Foyer « TEST e2e » uniquement. Tout se passe hier à partir de midi (fakeDay).
//
// Le rebond d'iOS n'existe dans aucun navigateur de Playwright : on vérifie ce qui l'empêche de
// toucher le bloc (il est hors de la zone qui défile ; la page et #app ne défilent pas ; la zone a
// toujours de quoi défiler, donc garde le geste). WebKit (le moteur de Safari) vérifie la mise en page.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { webkit } from 'playwright';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, waitRealtime, finger, fakeDay,
  checkLayout, checkNoWhite, DORT, TEST_HOUSEHOLD, TIMEOUT, SHOTS,
} from './helpers.mjs';
import { parisDay, parisWallToMs, shiftDay } from '../../js/calc.js';

const MIN = 60_000;
const jour = fakeDay(12);
const [VITD, FER] = [randomUUID(), randomUUID()];
let env, baby, W;
let asked = null; // la question en attente : { sleepId, eventId }

const iso = (ms) => new Date(ms).toISOString();
const ev = async (type, start, end, data) => {
  const id = randomUUID();
  await restWrite(env.parent, 'POST', 'events', {
    id, household_id: TEST_HOUSEHOLD, baby_id: baby.id, type, started_at: iso(start), ended_at: end == null ? null : iso(end), data,
  });
  return id;
};
const reminder = (id, label, dose, time) => restWrite(env.parent, 'POST', 'reminders', {
  id, household_id: TEST_HOUSEHOLD, baby_id: baby.id, label, dose, time_of_day: time, repeat_hours: 2, active: true,
});
const setBirth = (birth_at) => restWrite(env.parent, 'PATCH', `babies?id=eq.${baby.id}`, { birth_at });
const clean = async () => {
  await cleanTestHousehold(env.parent, env.garde);
  await restWrite(env.parent, 'DELETE', `reminders?household_id=eq.${TEST_HOUSEHOLD}`);
};
/** Un écran complet : rappel dû, dodo en cours, couche notée pendant ce dodo, des saisies pour que les cartes dépassent. */
async function seed() {
  await clean();
  const now = jour.now();
  await ev('sommeil', now - 400 * MIN, now - 100 * MIN, { kind: 'nuit', kind_manuel: true });
  const sleepId = await ev('sommeil', now - 72 * MIN, null, { kind: 'sieste', kind_manuel: false }); // « Réveillée » dans la barre
  const eventId = await ev('couche', now - 54 * MIN, null, { pipi: false, caca: true });
  asked = { sleepId, eventId };
  await ev('biberon', now - 200 * MIN, null, { ml: 60, lait: 'maternel' });
  await ev('croissance', now - 600 * MIN, null, { poids_g: 3420 });
  await ev('rdv', now + 4 * 1440 * MIN, null, { categorie: 'pediatre' });
  await reminder(VITD, 'Vitamine D', '2 gouttes', '08:00');
}
const phone = (width, height) => ({ ...devices['iPhone 13'], viewport: { width, height }, screen: { width, height } });
const LINE = '[data-testid=reminder-banner]';
const PILL = '[data-testid=reminder-pill]';
const lineOf = (id) => `${LINE}[data-id="${id}"]`;
const pillText = (page) => page.$$eval(`${PILL} .late-pill > span:not(.icon)`, (s) => s.map((x) => x.textContent).join(' '));
const ready = async (page) => {
  await page.waitForSelector(lineOf(VITD), { timeout: TIMEOUT });
  await page.waitForSelector(DORT, { timeout: TIMEOUT });
};
/** Le bloc au plus haut : la question « Elle est réveillée ? » restée sans réponse sur ce téléphone, sous le rappel. */
const withQuestion = (prepare) => async (ctx) => {
  await prepare(ctx);
  await ctx.addInitScript((p) => localStorage.setItem('clea-et-nous-wake-prompt', p), JSON.stringify({ householdId: TEST_HOUSEHOLD, ...asked }));
};
const readyAsked = async (page) => { await ready(page); await page.waitForSelector('[data-testid=sleep-prompt]', { timeout: TIMEOUT }); };

before(async () => {
  env = await setup();
  [baby] = await rest(env.parent, `babies?household_id=eq.${TEST_HOUSEHOLD}&select=id,birth_at&order=created_at`);
  // L'âge le plus long de l'en-tête : « 11 mois et 30 jours ».
  const d = shiftDay(parisDay(jour.now()), -364);
  await setBirth(iso(parisWallToMs(d.y, d.mo, d.d, 0, 0)));
  W = { ...env, browser: await webkit.launch() };
  await seed();
});

after(async () => {
  if (baby) await setBirth(baby.birth_at).catch(() => {});
  if (env?.parent) await clean().catch(() => {});
  await W?.browser?.close();
  await env?.browser?.close();
  await env?.server?.close();
});

/** Le bloc : sa place, et ce qui l'empêche de bouger. */
const geometry = (page) => page.evaluate(() => {
  const dock = document.querySelector('[data-testid=dock]');
  const zone = document.querySelector('[data-testid=home-scroll]');
  const app = document.getElementById('app');
  const r = dock.getBoundingClientRect();
  const z = zone.getBoundingClientRect();
  const positions = [];
  for (let el = dock; el !== app; el = el.parentElement) positions.push(getComputedStyle(el).position);
  return {
    dedans: zone.contains(dock), positions,
    top: r.top, bas: innerHeight - r.bottom, gauche: r.left, droite: innerWidth - r.right,
    zoneBas: z.bottom, zoneDefile: zone.scrollHeight - zone.clientHeight,
    appDefile: app.scrollHeight - app.clientHeight, pageDefile: document.scrollingElement.scrollHeight - innerHeight,
    fond: getComputedStyle(dock).backgroundColor, opacite: getComputedStyle(dock).opacity,
  };
});
function checkGeometry(g, label) {
  const s = `${label} : ${JSON.stringify(g)}`;
  assert.equal(g.dedans, false, `le bloc est hors de la zone qui défile, ${s}`);
  assert.ok(!g.positions.includes('fixed') && !g.positions.includes('sticky'), `ni fixe ni collant, ${s}`);
  assert.ok(Math.abs(g.bas) < 0.5 && g.gauche === 0 && g.droite === 0, `collé au bord, ${s}`);
  assert.ok(Math.abs(g.zoneBas - g.top) < 0.5, `la zone s'arrête où le bloc commence, ${s}`);
  assert.ok(g.zoneDefile >= 1, `la zone garde le geste, même quand tout tient, ${s}`);
  assert.ok(g.appDefile <= 0 && g.pageDefile <= 0, `rien d'autre ne défile, ${s}`);
  assert.match(g.fond, /^rgb\(/, `fond opaque, ${s}`); // rgba(…) s'il était transparent
  assert.equal(g.opacite, '1', s);
}

/** Texte agrandi comme par le réglage du téléphone : les polices, pas les boîtes (toutes les règles de l'app sont en px). */
const largeText = (page, k) => page.evaluate((factor) => {
  const visit = (rules) => { for (const r of rules) {
    const px = /^([\d.]+)px$/.exec(r.style?.fontSize || '');
    if (px) r.style.fontSize = `${px[1] * factor}px`;
    if (r.cssRules?.length) visit(r.cssRules);
  } };
  for (const s of document.styleSheets) visit(s.cssRules);
}, k);

/** Dans le bloc, tout se lit : rien de coupé, aucun mot cassé, aucun bouton qui en touche un autre. */
async function checkFits(page, label) {
  const layout = await checkLayout(page, 'mise en page').then(() => [], (e) => [e.message.split('\n')[0]]);
  const problems = await page.evaluate(() => {
    const out = [];
    const dock = document.querySelector('[data-testid=dock]').getBoundingClientRect();
    const shown = (el) => el.getClientRects().length > 0;
    const textBox = (el) => { const g = document.createRange(); g.selectNodeContents(el); return g.getBoundingClientRect(); };
    const buttons = [...document.querySelectorAll('[data-testid=dock] button, .head-btns button')].filter(shown);
    for (const b of buttons) {
      const r = b.getBoundingClientRect();
      const t = textBox(b);
      const name = b.dataset.testid || b.textContent;
      if (r.left < dock.left || r.right > dock.right || (b.closest('.dock') && r.bottom > dock.bottom)) out.push(`${name} sort du bloc`);
      // .dock-main : son titre est vérifié plus bas ; sa 2e ligne (la dose) peut finir par « … ».
      if (!b.matches('.dock-main') && (t.left < r.left - 0.5 || t.right > r.right + 0.5)) out.push(`${name} : texte plus large que le bouton`);
      for (const o of buttons) {
        const q = o.getBoundingClientRect();
        if (o !== b && r.left < q.right - 0.5 && q.left < r.right - 0.5 && r.top < q.bottom - 0.5 && q.top < r.bottom - 0.5) out.push(`${name} touche ${o.dataset.testid}`);
      }
    }
    for (const el of document.querySelectorAll('.dock-title')) {
      if (shown(el) && (el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight + 1)) out.push(`titre coupé : ${el.textContent}`);
    }
    // En-tête : l'âge est là, en entier, et rien ne se touche ; chez la garde, tout part du haut.
    const head = document.querySelector('.home-head');
    const parts = ['.avatar', '.home-name', '.home-age', '.late-pill', '.sync-pill', '.head-btns .round-btn', '.head-named-label']
      .flatMap((s) => [...head.querySelectorAll(s)].filter(shown).map((el) => ({ s, r: s === '.home-age' ? textBox(el) : el.getBoundingClientRect() })));
    const age = head.querySelector('.home-age');
    if (!shown(age) || !/^11 mois et \d+ jours$/.test(age.textContent.replace(/\s/g, ' '))) out.push(`âge absent : « ${age.textContent} »`);
    for (const [i, a] of parts.entries()) {
      if (a.r.left < 12 || a.r.right > innerWidth - 12) out.push(`en-tête : ${a.s} sort de l'écran`);
      for (const b of parts.slice(i + 1)) if (a.r.left < b.r.right - 0.5 && b.r.left < a.r.right - 0.5 && a.r.top < b.r.bottom - 0.5 && b.r.top < a.r.bottom - 0.5) out.push(`en-tête : ${a.s} touche ${b.s}`);
    }
    if (head.querySelector('.head-named')) {
      const top = (s) => head.querySelector(s).getBoundingClientRect().top;
      const rond = top('.round-btn');
      if (Math.abs(top('.avatar') - rond) > 1 || Math.abs(top('.home-name') - rond) > 3) out.push(`en-tête : photo ou prénom pas à hauteur des boutons (${top('.avatar')}, ${top('.home-name')}, ${rond})`);
      // « Synchronisé » : aligné sous le prénom, ou plus à gauche si la place manque ; un rappel replié : à droite.
      const left = (s) => head.querySelector(s).getBoundingClientRect().left;
      if (!parts.some((x) => x.s === '.late-pill') && left('.sync-pill') > left('.home-name') + 1) out.push(`en-tête : pastille décalée (${left('.sync-pill')}, prénom ${left('.home-name')})`);
      const vide = head.getBoundingClientRect().bottom - Math.max(...parts.map((x) => x.r.bottom));
      if (vide > 1) out.push(`en-tête : ${vide} px de trop en bas`);
    }
    for (const el of document.querySelectorAll('.hc-v')) if (el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight + 1) out.push(`Santé, valeur coupée : ${el.textContent}`);
    return out;
  });
  return [...layout, ...problems].map((x) => `${label} : ${x}`);
}

test('le bloc ne bouge jamais : défilement, élan, doigt posé dessus ; rien derrière, au pixel près', async () => {
  for (const [who, theme] of [[env.parent, 'jour'], [env.parent, 'nuit'], [env.garde, 'jour']]) {
    const label = `${who === env.garde ? 'garde' : 'parent'} ${theme}`;
    // Horloge arrêtée : d'une photo à l'autre, seul le défilement change.
    const X = await openApp(env, who, label, { device: phone(375, 667), theme, prepare: withQuestion((ctx) => ctx.clock.setFixedTime(jour.now())) });
    const p = X.page;
    await readyAsked(p);
    const g0 = await geometry(p);
    checkGeometry(g0, label);

    // Position du bloc relevée à CHAQUE image pendant les gestes, pas seulement à la fin.
    await p.evaluate(() => {
      const dock = document.querySelector('[data-testid=dock]');
      window.__tops = new Set();
      const look = () => { window.__tops.add(dock.getBoundingClientRect().top); window.__raf = requestAnimationFrame(look); };
      look();
    });
    const scroll = () => p.evaluate(() => document.querySelector('[data-testid=home-scroll]').scrollTop);
    const f = await finger(p);
    const swipe = async (y0, y1) => { await f.down(350, y0); await f.to(350, y1, 12); await f.up(); await p.waitForTimeout(120); };
    await swipe(300, 80);                       // vers le bas de la liste
    assert.ok(await scroll() > 0, `${label} : les cartes défilent`);
    for (let k = 0; k < 4; k++) await swipe(400, 60); // jusqu'au bout, et au-delà
    for (let k = 0; k < 6; k++) await swipe(100, 420); // retour en haut, et au-delà
    assert.equal(await scroll(), 0, `${label} : revenu en haut`);
    const dy = g0.top + 90;
    await swipe(dy, dy - 250);                   // doigt posé sur le bloc : rien ne défile
    assert.equal(await scroll(), 0, `${label} : un doigt sur le bloc ne fait pas défiler les cartes`);
    const tops = await p.evaluate(() => { cancelAnimationFrame(window.__raf); return [...window.__tops]; });
    assert.deepEqual(tops, [g0.top], `${label} : le bloc a bougé`);
    assert.equal(await p.locator('.screen, .sheet-backdrop').count(), 0, `${label} : aucun de ces gestes n'a rien ouvert`);

    // Rien derrière : la même image du bloc, quelles que soient les cartes au-dessus.
    const photo = async (y) => {
      await p.evaluate((top) => { document.querySelector('[data-testid=home-scroll]').scrollTop = top; }, y);
      const r = await geometry(p);
      return p.screenshot({ clip: { x: 0, y: r.top + 1, width: 375, height: 667 - r.top - 1 }, animations: 'disabled' });
    };
    const first = await photo(0);
    for (const y of [40, 90, 150, 220, 9999]) assert.ok(first.equals(await photo(y)), `${label} : quelque chose se voit derrière le bloc (défilé de ${y})`);
    // … et aucun élément des cartes n'est dessous, même invisible.
    assert.equal(await p.evaluate(() => {
      const r = document.querySelector('[data-testid=dock]').getBoundingClientRect();
      const zone = document.querySelector('[data-testid=home-scroll]');
      for (let y = r.top + 1; y < innerHeight; y += 4) for (let x = 2; x < innerWidth; x += 8) if (document.elementsFromPoint(x, y).some((el) => zone.contains(el))) return `${x}, ${y}`;
      return '';
    }), '', `${label} : une carte sous le bloc`);
    await X.ctx.close();
  }
});

test('zone sûre de l\'iPhone (34 px) : le fond du bloc va jusqu\'au bord, les boutons restent au-dessus', async () => {
  const X = await openApp(env, env.parent, 'zone sûre', { device: phone(390, 844), prepare: withQuestion(jour.prepare) });
  await readyAsked(X.page);
  await X.page.addStyleTag({ content: ':root { --safe-bottom: 34px !important; }' });
  checkGeometry(await geometry(X.page), 'zone sûre');
  const gap = await X.page.evaluate(() => innerHeight - document.querySelector('[data-testid=action-couche]').getBoundingClientRect().bottom);
  assert.ok(gap >= 34 && gap <= 40, `boutons à ${gap} px du bord`);
  await X.ctx.close();
});

test('390, 375, 360 et 320 px, texte normal et agrandi, jour et nuit, parent et garde : tout tient (Chromium et WebKit)', async () => {
  const cases = [];
  const problems = []; // tout relever d'un coup, plutôt que s'arrêter au premier cas
  for (const w of [390, 375, 360, 320]) for (const zoom of [100, 130]) cases.push([w, zoom]);
  // Les deux navigateurs en même temps : ils ne font que lire la base.
  await Promise.all(['Chromium', 'WebKit'].map(async (browser) => {
    for (const [w, zoom] of cases) {
      const places = []; // de la barre, chez l'un puis chez l'autre
      for (const [who, theme] of zoom === 100 ? [[env.parent, 'jour'], [env.garde, 'nuit']] : [[env.parent, 'nuit'], [env.garde, 'jour']]) {
        const label = `${browser} ${w} px, texte ${zoom} %, ${who === env.garde ? 'garde' : 'parent'} ${theme}`;
        const X = await openApp(browser === 'WebKit' ? W : env, who, label, { device: phone(w, 667), theme, prepare: withQuestion(jour.prepare) });
        const p = X.page;
        await readyAsked(p);
        if (zoom !== 100) {
          const size = () => p.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.dock-title')).fontSize));
          const before = await size();
          await largeText(p, zoom / 100);
          assert.ok(Math.abs(await size() - before * (zoom / 100)) < 0.1, `${label} : le texte ne s'agrandit pas, l'essai ne prouve rien`);
        }
        checkGeometry(await geometry(p), label);
        problems.push(...await checkFits(p, label));
        if (theme === 'nuit') await checkNoWhite(p, label);
        places.push(await p.$$eval('.actionbar .action', (els) => els.map((el) => { const r = el.getBoundingClientRect(); return [r.left, r.top - els[0].getBoundingClientRect().top, r.width].map(Math.round).join(' '); })));
        if (places.at(-1).some((x) => x.split(' ')[1] !== '0')) problems.push(`${label} : barre sur deux lignes`);
        if (w === 375 || w === 360) await p.screenshot({ path: `${SHOTS}bloc-bas-${browser.toLowerCase()}-${w}-texte-${zoom}-${theme}.png`, animations: 'disabled' });
        await p.click('[data-testid=reminder-later]'); // la pastille dans l'en-tête
        await p.waitForSelector(`${PILL}:not([hidden])`);
        problems.push(...await checkFits(p, `${label}, pastille`));
        await X.ctx.close();
      }
      if (zoom === 100) assert.deepEqual(places[1], places[0], `${browser} ${w} px : mêmes places pour tous`);
    }
  }));
  assert.deepEqual(problems, []);
});

test('« Pas encore » : rien en base, pastille sur ce téléphone seulement ; un tap la rouvre ; gardée au rechargement', async () => {
  const A = await openApp(env, env.parent, 'A', { device: devices['iPhone 13'], prepare: jour.prepare });
  const G = await openApp(env, env.garde, 'G', { device: devices['Pixel 7'], prepare: jour.prepare });
  const p = A.page;
  for (const x of [A, G]) { await ready(x.page); await waitRealtime(x.page); }
  const rows = () => rest(env.parent, `events?household_id=eq.${TEST_HOUSEHOLD}&select=id,updated_at&order=id`);
  const before = await rows();
  const writes = [];
  p.on('request', (r) => { if (r.method() !== 'GET' && r.url().includes('/rest/v1/')) writes.push(`${r.method()} ${r.url()}`); });

  const height = async () => (await geometry(p)).top;
  const top0 = await height();
  await p.click(`${lineOf(VITD)} [data-testid=reminder-later]`);
  await p.waitForSelector(LINE, { state: 'detached' });
  assert.equal(await pillText(p), 'Vitamine D à donner');
  assert.ok(await height() > top0 + 40, 'le bloc rend la place de la ligne');
  // À côté de « Synchronisé », sur la même ligne.
  const [a, b] = await p.evaluate(() => ['.late-pill', '.sync-pill'].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { mid: r.top + r.height / 2, left: r.left, right: r.right }; }));
  assert.ok(Math.abs(a.mid - b.mid) < 2 && a.right < b.left, JSON.stringify([a, b]));
  await p.screenshot({ path: `${SHOTS}iphone-13-jour-rappel-pastille.png`, animations: 'disabled' });

  await p.reload();
  await p.waitForSelector(`${PILL}:not([hidden])`, { timeout: TIMEOUT });
  assert.equal(await p.locator(LINE).count(), 0, 'toujours replié après un rechargement');
  assert.equal(await G.page.locator(lineOf(VITD)).count(), 1, 'l\'autre téléphone garde sa ligne');
  assert.equal(await G.page.locator(`${PILL}:not([hidden])`).count(), 0);

  await p.click(PILL);
  await p.waitForSelector(lineOf(VITD));
  assert.equal(await p.locator(`${PILL}:not([hidden])`).count(), 0);
  assert.deepEqual(writes, [], 'aucune écriture envoyée');
  assert.deepEqual(await rows(), before, 'rien n\'a changé en base');

  // Donnée sur l'autre téléphone pendant que la ligne est repliée ici : plus de pastille non plus.
  await p.click(`${lineOf(VITD)} [data-testid=reminder-later]`);
  await p.waitForSelector(`${PILL}:not([hidden])`);
  await G.page.click(`${lineOf(VITD)} [data-testid=reminder-give]`);
  await p.waitForSelector(PILL, { state: 'hidden', timeout: TIMEOUT });
  await A.ctx.close();
  await G.ctx.close();
});

test('la ligne revient au créneau suivant (14:00), pas avant', async () => {
  await seed();
  const A = await openApp(env, env.parent, 'créneau', { device: devices['iPhone 13'], prepare: jour.prepare });
  const p = A.page;
  await ready(p);
  await p.click(`${lineOf(VITD)} [data-testid=reminder-later]`);
  await p.waitForSelector(`${PILL}:not([hidden])`);
  const clock = () => p.evaluate(() => new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }));
  await A.ctx.clock.fastForward(110 * MIN); // 13:50 et quelques
  assert.match(await clock(), /^13:5\d$/);
  await p.waitForFunction(() => /2\sh/.test(document.querySelector('[data-testid=last-couche]').textContent), null, { timeout: TIMEOUT }); // couche d'il y a 54 min : l'accueil s'est mis à jour
  assert.equal(await p.locator(LINE).count(), 0, 'avant 14:00 : toujours repliée');
  await A.ctx.clock.fastForward(12 * MIN);
  await p.waitForSelector(lineOf(VITD), { timeout: TIMEOUT });
  assert.match(await clock(), /^14:0\d$/);
  assert.equal(await p.locator(`${PILL}:not([hidden])`).count(), 0);
  await A.ctx.close();
});

test('deux rappels dus : une seule ligne, le nombre sur la pastille ; « Pas aujourd\'hui » en touchant le nom', async () => {
  await reminder(FER, 'Fer', '3 gouttes', '09:00');
  const A = await openApp(env, env.parent, 'deux rappels', { device: devices['iPhone 13'], prepare: jour.prepare });
  const p = A.page;
  await ready(p);
  assert.equal(await p.locator(LINE).count(), 1);
  assert.equal(await pillText(p), 'Fer à donner');
  await p.click(PILL); // l'autre prend la ligne
  await p.waitForSelector(lineOf(FER));
  assert.equal(await p.locator(LINE).count(), 1);
  assert.equal(await pillText(p), 'Vitamine D à donner');

  await p.click(`${lineOf(FER)} [data-testid=reminder-later]`);
  await p.waitForSelector(lineOf(VITD));
  await p.click(`${lineOf(VITD)} [data-testid=reminder-later]`);
  await p.waitForSelector(LINE, { state: 'detached' });
  assert.equal(await pillText(p), '2 à donner');
  await checkLayout(p, 'pastille à deux rappels');
  await p.click(PILL);
  await p.waitForSelector(lineOf(VITD));
  assert.equal(await pillText(p), 'Fer à donner');

  await p.click(`${lineOf(VITD)} [data-testid=reminder-open]`);
  await p.click('[data-testid=sheet-rappel-du-jour] [data-testid=rappel-pas-aujourdhui]');
  await p.waitForSelector(lineOf(VITD), { state: 'detached', timeout: TIMEOUT });
  assert.equal(await pillText(p), 'Fer à donner', 'le fer reste replié : on ne l\'a pas rouvert');
  await A.ctx.close();
});

test('carte Santé : trois boutons, le poids (→ courbe) sans température de moins de 24 h', async () => {
  await seed();
  const A = await openApp(env, env.garde, 'santé', { device: phone(375, 667), prepare: jour.prepare });
  const p = A.page;
  await ready(p);
  await waitRealtime(p);
  const ids = () => p.$$eval('[data-testid=health-card] > button', (b) => b.map((x) => x.dataset.testid));
  await p.waitForSelector('[data-testid=hc-poids]', { timeout: TIMEOUT });
  assert.deepEqual(await ids(), ['hc-poids', 'hc-med', 'hc-rdv']);
  assert.equal((await p.textContent('[data-testid=hc-poids]')).replace(/\s/g, ' '), 'Poids3,420 kgvoir la courbe');
  assert.match(await p.textContent('[data-testid=hc-med]'), /Vitamine DÀ donnerrappel à 14:00/);
  const open = async (id, screen) => {
    await p.click(`[data-testid=${id}]`);
    await p.waitForSelector(`[data-testid=screen-${screen}]`, { timeout: TIMEOUT });
    await p.click('[data-testid=screen-back]');
    await p.waitForSelector('.screen', { state: 'detached' });
  };
  await open('hc-poids', 'croissance');
  await open('hc-med', 'sante');
  await open('hc-rdv', 'calendrier');
  await ev('temperature', jour.now() - 60 * MIN, null, { celsius: 37.2 });
  await p.waitForSelector('[data-testid=hc-temp]', { timeout: TIMEOUT });
  assert.deepEqual(await ids(), ['hc-temp', 'hc-med', 'hc-rdv']);
  await open('hc-temp', 'sante');
  await A.ctx.close();
});
