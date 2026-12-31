// Clea & Nous — statistiques (7 jours) : pages de détail ouvertes depuis les cartes de
// l'accueil, onglet Stats avec « Qui a fait quoi », jour et nuit.
// Foyer « TEST e2e » uniquement ; données semées par l'API puis retirées.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, waitRealtime, checkLayout, checkNoWhite, checkNoDisclaimer,
  TEST_HOUSEHOLD, TIMEOUT, SHOTS,
} from './helpers.mjs';
import { parisDay, parisWallToMs, shiftDay } from '../../js/calc.js';

let env;
let P;
let babyId;
const MIN = 60_000;
const HOUR = 60 * MIN;
const iso = (ms) => new Date(ms).toISOString();

before(async () => {
  env = await setup();
  await cleanTestHousehold(env.parent);
  [{ id: babyId }] = await rest(env.parent, `babies?select=id&household_id=eq.${TEST_HOUSEHOLD}`);

  const now = Date.now();
  const ev = (session, type, start, end, data) => restWrite(session, 'POST', 'events', {
    id: crypto.randomUUID(), household_id: TEST_HOUSEHOLD, baby_id: babyId, type,
    started_at: iso(start), ended_at: end == null ? null : iso(end), data,
  });
  const tetee = (start, g, d) => ev(env.parent, 'tetee', start, start + (g + d) * MIN, { segments: [
    { sein: 'G', start: iso(start), end: iso(start + g * MIN) },
    { sein: 'D', start: iso(start + g * MIN), end: iso(start + (g + d) * MIN) },
  ] });
  // Parent : 2 couches, 2 tétées (gauche 16 min, droit 14 min), 1 sieste.
  await ev(env.parent, 'couche', now - 30 * HOUR, null, { pipi: true, caca: true });
  await ev(env.parent, 'couche', now - 1 * HOUR, null, { pipi: true, caca: false });
  await tetee(now - 31 * HOUR, 10, 5);
  await tetee(now - 3 * HOUR, 6, 9);
  // De 13:00 à 14:30, en pleine journée : « il y a 28 h » tombait dans la nuit quand le test partait entre 23:15 et
  // 10:15, et n'était plus une sieste. Celle d'hier, ou d'avant-hier si celle d'hier a moins de 24 h (« 0 dodo »).
  const nap = [1, 2].map((n) => { const { y, mo, d } = shiftDay(parisDay(now), -n); return parisWallToMs(y, mo, d, 13, 0); })
    .find((start) => start + 90 * MIN < now - 24 * HOUR);
  await ev(env.parent, 'sommeil', nap, nap + 90 * MIN, { kind: 'sieste', kind_manuel: false });
  // Garde : 1 biberon, 1 couche.
  await ev(env.garde, 'biberon', now - 2 * HOUR, null, { ml: 90, lait: 'infantile' });
  await ev(env.garde, 'couche', now - 30 * MIN, null, { pipi: false, caca: true });

  P = await openApp(env, env.parent, 'P', { device: devices['iPhone 13'] });
});

after(async () => {
  if (env?.parent) await cleanTestHousehold(env.parent).catch(() => {});
  await env?.browser?.close();
  await env?.server?.close();
});

const text = (page, sel) => page.textContent(sel).then((t) => t.replace(/\s+/g, ' ').trim());
/** Chiffres d'un graphique qui en sortent, ou qui en recouvrent un autre. */
const textClashes = (page, chart) => page.$$eval(`${chart} svg text`, (els) => {
  const svg = els[0].ownerSVGElement.getBoundingClientRect();
  const boxes = els.map((e) => ({ t: e.textContent, r: e.getBoundingClientRect() }));
  const out = boxes.filter(({ r }) => r.left < svg.left - 1 || r.right > svg.right + 1 || r.top < svg.top - 1 || r.bottom > svg.bottom + 1).map((b) => b.t);
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
    const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
    const hgt = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
    if (w > 1 && hgt > 4) out.push(`${a.t} / ${b.t}`);
  }));
  return out;
});
const back = async (page) => {
  await page.click('[data-testid=screen-back]');
  await page.waitForSelector('.screen', { state: 'detached' });
};

test('carte Repas → détail : repas par jour, gauche / droite, biberon, mention', async () => {
  await P.page.click('[data-testid=hero]');
  await P.page.waitForSelector('[data-testid=screen-stats-repas] [data-testid=chart-repas] svg', { timeout: TIMEOUT });
  assert.equal(await P.page.textContent('.screen-title'), 'Repas');
  // Balance : verdict, pourcentage, temps et nombre de tétées par sein ; repère au milieu.
  assert.match(await text(P.page, '[data-testid=chart-seins]'),
    /Équilibré.*Gauche 53 % 16 min · 2 tétées.*Droit 47 % 14 min · 2 tétées/);
  assert.match(await text(P.page, '[data-testid=stat-intervalle]'), /entre deux repas, de début à début/);
  assert.match(await text(P.page, '[data-testid=stat-tetee]'), /tétées/);
  await P.page.waitForSelector('[data-testid=chart-ml]');
  assert.equal(await P.page.locator('[data-testid=chart-repas] .chart-col').count(), 7);

  // Valeur au tap : aujourd'hui par défaut, puis le jour touché.
  assert.match(await text(P.page, '[data-testid=chart-repas-valeur]'), /^Aujourd'hui, en cours · \d+ repas/i);
  await P.page.click('[data-testid=chart-repas] .chart-col[data-i="0"] .chart-hit');
  assert.match(await text(P.page, '[data-testid=chart-repas-valeur]'), / · avant la première saisie$/);
  assert.equal(await P.page.locator('[data-testid=chart-repas] .sr-only table tr').count(), 8, 'tableau équivalent');

  await checkNoDisclaimer(P.page, 'stats');
  await P.page.screenshot({ path: `${SHOTS}iphone-13-jour-stats-repas.png`, animations: 'disabled' });
  await checkLayout(P.page, 'stats repas');
  await back(P.page);
});

test('cartes Sommeil et Couche → détail', async () => {
  await P.page.click('[data-testid=sleep]');
  await P.page.waitForSelector('[data-testid=screen-stats-sommeil] [data-testid=chart-sommeil] svg', { timeout: TIMEOUT });
  assert.match(await text(P.page, '[data-testid=chart-sommeil] .chart-legend'), /Nuit.*Siestes/);
  assert.match(await text(P.page, '[data-testid=stat-plus-longue]'), /1 h 30/);
  assert.match(await text(P.page, '[data-testid=stat-dormi-24h]'), /0 dodo/); // la sieste finit il y a plus de 24 h
  assert.equal(await text(P.page, '[data-testid=stat-siestes] .stat-value'), '1');
  await P.page.waitForSelector('[data-testid=chart-reveils]');
  await checkNoDisclaimer(P.page, 'stats');
  await checkLayout(P.page, 'stats sommeil');
  await back(P.page);

  await P.page.click('[data-testid=last-couche]');
  await P.page.waitForSelector('[data-testid=screen-stats-couches] [data-testid=chart-couches] svg', { timeout: TIMEOUT });
  assert.match(await text(P.page, '[data-testid=chart-couches] .chart-legend'), /Pipis.*Cacas/);
  await checkNoDisclaimer(P.page, 'stats');
  await checkLayout(P.page, 'stats couches');
  await back(P.page);
});

test('onglet Stats : la semaine et « Qui a fait quoi »', async () => {
  await P.page.click('[data-testid=open-stats]');
  await P.page.waitForSelector('[data-testid=screen-stats] [data-testid=qui]', { timeout: TIMEOUT });
  const rows = await P.page.$$eval('[data-testid=qui-ligne]', (trs) => trs.map((tr) =>
    [...tr.children].map((c) => c.textContent.trim())));
  assert.deepEqual(rows, [['Parent test', '2', '0', '1'], ['Garde test', '1', '1', '0']]);
  // Balance et courbe des repas : les mêmes composants que dans la page Repas.
  assert.match(await text(P.page, '[data-testid=week-chart-seins-verdict]'), /^Équilibré$/);
  assert.equal(await P.page.locator('[data-testid=week-chart-repas] .chart-col').count(), 7);
  await checkNoDisclaimer(P.page, 'stats');
  await P.page.screenshot({ path: `${SHOTS}iphone-13-jour-stats.png`, animations: 'disabled' });
  await checkLayout(P.page, 'stats');

  // Une tuile ouvre le détail correspondant
  await P.page.click('[data-testid=week-couches]');
  await P.page.waitForSelector('[data-testid=screen-stats-couches]');
  await back(P.page);
});

test('garde : accès aux stats ; mode nuit sans blanc (Pixel 7)', async () => {
  const G = await openApp(env, env.garde, 'G', { device: devices['Pixel 7'], theme: 'nuit' });
  await G.page.click('[data-testid=voir-historique]'); // garde : les Stats sont en bas de la Journée
  await G.page.click('[data-testid=jour-stats]');
  await G.page.waitForSelector('[data-testid=screen-stats] [data-testid=qui-ligne]', { timeout: TIMEOUT });
  await checkNoWhite(G.page, 'stats nuit');
  await back(G.page);
  for (const [card, screen] of [['hero', 'stats-repas'], ['sleep', 'stats-sommeil'], ['last-couche', 'stats-couches']]) {
    await G.page.click(`[data-testid=${card}]`);
    await G.page.waitForSelector(`[data-testid=screen-${screen}] svg`, { timeout: TIMEOUT });
    await checkNoWhite(G.page, `${screen} nuit`);
    await checkLayout(G.page, `${screen} nuit`);
    await back(G.page);
  }
  await G.ctx.close();
});

// ---------- dernier repas compté depuis sa fin ----------

test('« Dernier repas » : depuis la fin de la tétée, biberon pendant la tétée, fin corrigée', async () => {
  await cleanTestHousehold(env.parent);
  const now = Date.now();
  const id = crypto.randomUUID();
  const [start, end] = [now - 50 * MIN, now - 20 * MIN];
  const row = { household_id: TEST_HOUSEHOLD, baby_id: babyId };
  await restWrite(env.parent, 'POST', 'events', [
    { ...row, id, type: 'tetee', started_at: iso(start), ended_at: iso(end), data: { segments: [{ sein: 'G', start: iso(start), end: iso(end) }] } },
    { ...row, id: crypto.randomUUID(), type: 'biberon', started_at: iso(now - 40 * MIN), ended_at: null, data: { ml: 30, lait: 'maternel' } },
  ]);
  const { page, ctx } = await openApp(env, env.parent, 'fin', { device: devices['iPhone 13'] });
  const hero = (re) => page.waitForFunction(([src]) => new RegExp(src).test(document.querySelector('[data-testid=hero]')?.textContent || ''),
    [re.source], { timeout: TIMEOUT });
  // Ni 50 min (le début), ni 40 min (le biberon, donné pendant la tétée).
  await hero(/il y a\s*2[01]\s*min.*Tétée 30\smin/);
  assert.match(await text(page, '[data-testid=next-breast]'), /Droit/);
  const width = await page.$eval('[data-testid=hero] .progress-fill', (el) => parseFloat(el.style.width));
  assert.ok(width > 10 && width < 13, `barre depuis la fin : ${width} %`);

  // Fin corrigée dans la modification (10 min plus tôt) : la carte suit.
  await page.click('[data-testid=open-historique]');
  const jour = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(ms));
  if (jour(start) !== jour(now)) await page.click('[data-testid=jour-precedent]'); // juste après minuit
  await page.click(`[data-testid=tl-item][data-id="${id}"] button`);
  await page.fill('[data-testid=edit-fin]', new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' })
    .format(new Date(end - 10 * MIN)));
  await page.click('[data-testid=edit-save]');
  await page.click('[data-testid=screen-back]');
  await hero(/il y a\s*3[012]\s*min/);
  await ctx.close();
});

// ---------- une semaine complète : courbe et balance, sur les 4 rendus ----------

test('courbe et balance d\'une semaine : iPhone 13 et Pixel 7, jour et nuit', async () => {
  await cleanTestHousehold(env.parent);
  const now = Date.now();
  const day = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(now - n * 24 * HOUR));
  const row = (type, start, end, data) => ({
    id: crypto.randomUUID(), household_id: TEST_HOUSEHOLD, baby_id: babyId, type, started_at: iso(start), ended_at: end && iso(end), data,
  });
  const tetee12 = (t) => row('tetee', t, t + 20 * MIN, { segments: [ // gauche 12 min, droit 8 min : 60 / 40
    { sein: 'G', start: iso(t), end: iso(t + 12 * MIN) }, { sein: 'D', start: iso(t + 12 * MIN), end: iso(t + 20 * MIN) }] });
  const biberon = (t) => row('biberon', t, null, { ml: 60, lait: 'maternel' });
  const rows = [];
  // Il y a 4, 3, 2 et 1 jours ; rien avant (il y a 6 et 5 jours) : pas de point.
  for (const [n, tetees, biberons] of [[4, 5, 2], [3, 7, 2], [2, 8, 0], [1, 7, 3]]) {
    const morning = Date.parse(`${day(n)}T06:00:00+01:00`);
    for (let i = 0; i < tetees + biberons; i++) rows.push((i < tetees ? tetee12 : biberon)(morning + i * 90 * MIN));
  }
  rows.push(biberon(now - 2 * MIN), biberon(now - MIN));
  await restWrite(env.parent, 'POST', 'events', rows);

  for (const name of ['iPhone 13', 'Pixel 7']) {
    for (const theme of ['jour', 'nuit']) {
      const label = `${name} ${theme}`;
      const { page, ctx } = await openApp(env, env.parent, label, { device: devices[name], theme });
      await waitRealtime(page); // la relecture à l'abonnement redessine l'écran : on attend qu'elle soit passée
      const scrollTo = (sel) => page.evaluate((q) => document.querySelector(q).scrollIntoView({ block: 'center' }), sel);
      await page.click('[data-testid=open-stats]');
      await page.waitForSelector('[data-testid=week-chart-repas] svg', { timeout: TIMEOUT });
      const chart = '[data-testid=week-chart-repas]';
      assert.deepEqual(await page.$$eval(`${chart} .chart-value`, (els) => els.map((e) => e.textContent)), ['7', '9', '8', '10', '2']);
      assert.equal(await page.textContent('[data-testid=week-chart-repas-moyenne]'), '8,5');
      assert.equal(await page.locator(`${chart} .chart-dot`).count(), 5, 'pas de point avant la première saisie');
      assert.equal(await page.locator(`${chart} .chart-col[data-i="6"] .chart-dot-ongoing`).count(), 1, 'aujourd\'hui : point creux');
      assert.equal(await page.locator(`${chart} .chart-dot-ongoing`).count(), 1);
      assert.equal(await page.locator(`${chart} .chart-line`).count(), 4);
      assert.equal(await page.locator(`${chart} .chart-line-ongoing`).count(), 1, 'dernier segment en pointillé');
      assert.match(await text(page, `${chart} .chart-col[data-i="6"]`), /en cours/);
      // 7 zones de tap de 44 px au moins ; le détail du jour touché.
      const zones = await page.$$eval(`${chart} .chart-hit`, (els) => els.map((e) => e.getBoundingClientRect().width));
      assert.equal(zones.length, 7);
      assert.ok(Math.min(...zones) >= 44, `zones de tap (${label}) : ${zones.map(Math.round)}`);
      await page.click(`${chart} .chart-col[data-i="3"] .chart-hit`);
      const long = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(now - 3 * 24 * HOUR));
      assert.equal(await text(page, '[data-testid=week-chart-repas-valeur]'), `${long} · 9 repas (7 tétées, 2 biberons)`);
      assert.deepEqual(await textClashes(page, chart), [], `textes du graphique (${label})`);

      // Balance : sous les tuiles de la semaine, avant la courbe ; repère au milieu de la barre.
      assert.match(await text(page, '[data-testid=week-chart-seins]'),
        /Le gauche prédomine \(60 %\).*Gauche 60 % 5 h 24 · 27 tétées.*Droit 40 % 3 h 36 · 27 tétées/);
      const geo = await page.evaluate(() => {
        const box = (sel) => document.querySelector(`[data-testid=screen-stats] ${sel}`).getBoundingClientRect();
        const [bar, mid, part] = [box('.split'), box('.balance-mid'), box('.split-part')];
        return { mid: (mid.left + mid.width / 2 - bar.left) / bar.width, part: part.width / bar.width, y: box('[data-testid=week-chart-seins]').top < box('[data-testid=week-chart-repas]').top };
      });
      assert.ok(Math.abs(geo.mid - 0.5) < 0.005 && Math.abs(geo.part - 0.6) < 0.01 && geo.y, JSON.stringify(geo));

      await checkLayout(page, `stats semaine ${label}`);
      if (theme === 'nuit') await checkNoWhite(page, `stats semaine ${label}`);
      const file = `${SHOTS}${name.replace(/\s/g, '-').toLowerCase()}-${theme}`;
      await scrollTo('[data-testid=week-chart-seins]');
      await page.screenshot({ path: `${file}-semaine-stats.png`, animations: 'disabled' });
      await back(page);
      await page.click('[data-testid=hero]');
      await page.waitForSelector('[data-testid=chart-seins]', { timeout: TIMEOUT });
      await scrollTo('[data-testid=chart-repas]');
      await page.screenshot({ path: `${file}-semaine-repas.png`, animations: 'disabled' });
      await checkLayout(page, `repas semaine ${label}`);
      if (theme === 'nuit') await checkNoWhite(page, `repas semaine ${label}`);
      await ctx.close();
    }
  }
});

// ---------- une semaine de couches : la courbe, les cases et les répartitions ----------

test('couches d\'une semaine : chaque chiffre, iPhone 13 et Pixel 7, jour et nuit', async () => {
  await cleanTestHousehold(env.parent);
  // Horloge du téléphone figée hier à 15 h : les mêmes chiffres à toute heure du test.
  const ref = shiftDay(parisDay(Date.now()), -1);
  const at = (n, h) => { const { y, mo, d } = shiftDay(ref, -n); return parisWallToMs(y, mo, d, h, 0); };
  // Il y a 4, 3, 2, 1 et 0 jours : [mixtes, pipis seuls, cacas seuls], une couche toutes les 2 h dès 2 h.
  // Rien avant : il y a 6 et 5 jours, pas de point.
  const details = [{ couleur: 'jaune', consistance: 'molle' }, { couleur: 'jaune' }, { couleur: 'vert', consistance: 'molle' }];
  const rows = [[4, 3, 3, 1], [3, 2, 3, 3], [2, 0, 8, 0], [1, 2, 2, 5], [0, 1, 2, 0]].flatMap(([n, both, pipi, caca]) =>
    [...Array(both).fill([true, true]), ...Array(pipi).fill([true, false]), ...Array(caca).fill([false, true])].map(([p, c], i) => ({
      id: crypto.randomUUID(), household_id: TEST_HOUSEHOLD, baby_id: babyId, type: 'couche', started_at: iso(at(n, 2 + 2 * i)), ended_at: null,
      data: { pipi: p, caca: c, ...(n === 4 ? details[i] : {}) },
    })));
  await restWrite(env.parent, 'POST', 'events', rows);
  const weekday = (n) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long' }).format(new Date(at(n, 12)));
  const dayMonth = (n) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit' }).format(new Date(at(n, 12)));

  await Promise.all(['iPhone 13', 'Pixel 7'].flatMap((name) => ['jour', 'nuit'].map(async (theme) => {
    const label = `${name} ${theme}`;
    const { defaultBrowserType, ...profile } = devices[name];
    const { page, ctx } = await openApp(env, env.parent, label, {
      device: { ...profile, viewport: profile.screen }, theme, prepare: (c) => c.clock.setFixedTime(at(0, 15)),
    });
    await waitRealtime(page);
    const file = `${SHOTS}${name.replace(/\s/g, '-').toLowerCase()}-${theme}-semaine`;
    const shot = async (n) => {
      await page.waitForTimeout(350);
      await page.screenshot({ path: `${file}-${n}.png`, animations: 'disabled' });
      await checkLayout(page, `${n} ${label}`);
      if (theme === 'nuit') await checkNoWhite(page, `${n} ${label}`);
    };

    /** La même courbe dans l'onglet Stats et sur la page Couches. */
    const checkCurve = async (id) => {
      const chart = `[data-testid=${id}]`;
      const dots = (shape) => page.$$eval(`${chart} .chart-col ${shape}.chart-dot`, (els) => els.map((e) => [Number(e.closest('.chart-col').dataset.i), e.classList.contains('chart-dot-ongoing')]));
      const days = [[2, false], [3, false], [4, false], [5, false], [6, true]];
      assert.deepEqual([await dots('circle.chart-dot-pipi'), await dots('polygon.chart-dot-caca')], [days, days], 'ronds pour pipi, losanges pour caca, aujourd\'hui en creux');
      assert.equal(await page.locator(`${chart} .chart-dot`).count(), 10);
      assert.deepEqual(await page.$$eval(`${chart} .chart-value`, (els) => els.map((e) => e.textContent)), ['6', '4', '5', '5', '8', '0', '4', '7', '3', '1']);
      assert.deepEqual([await page.textContent(`[data-testid=${id}-moyenne-pipis]`), await page.textContent(`[data-testid=${id}-moyenne-cacas]`)], ['5,8', '4']);
      assert.deepEqual([await page.locator(`${chart} .chart-line`).count(), await page.locator(`${chart} .chart-line-ongoing`).count()], [8, 2]);
      assert.match(await text(page, `${chart} .chart-col[data-i="6"]`), /en cours/);
      assert.match(await text(page, `${chart} .chart-legend`), /^Pipis\s?Cacas$/);
      assert.equal((await text(page, `[data-testid=${id}-valeur]`)).replace(/^a/, 'A'), 'Aujourd\'hui, en cours · 3 pipis, 1 caca, 3 couches');
      const zones = await page.$$eval(`${chart} .chart-hit`, (els) => els.map((e) => e.getBoundingClientRect().width));
      assert.ok(zones.length === 7 && Math.min(...zones) >= 44, `zones de tap (${label}) : ${zones.map(Math.round)}`);
      await page.click(`${chart} .chart-col[data-i="2"] .chart-hit`);
      assert.equal((await text(page, `[data-testid=${id}-valeur]`)).toLowerCase(), `${weekday(4)} · 6 pipis, 4 cacas, 7 couches`);
      assert.equal(await page.locator(`${chart} .sr-only table tr`).count(), 8, 'tableau équivalent');
      assert.deepEqual(await textClashes(page, chart), [], `textes du graphique (${label})`);
    };

    await page.click('[data-testid=open-stats]');
    await page.waitForSelector('[data-testid=week-chart-couches] svg', { timeout: TIMEOUT });
    const tops = await page.evaluate(() => ['week-chart-repas', 'week-chart-couches', 'qui'].map((id) => document.querySelector(`[data-testid=${id}]`).getBoundingClientRect().top));
    assert.deepEqual(tops, [...tops].sort((a, b) => a - b), 'sous « Repas par jour »');
    assert.match(await text(page, '[data-testid=week-couches]'), /Couches\s?8\s?changées par jour/);
    await checkCurve('week-chart-couches');
    await page.evaluate(() => document.querySelector('[data-testid=week-chart-couches]').scrollIntoView({ block: 'center' }));
    await shot('stats-couches');
    await back(page);

    await page.click('[data-testid=last-couche]');
    await page.waitForSelector('[data-testid=chart-couches] svg', { timeout: TIMEOUT });
    await checkCurve('chart-couches');
    const tile = (id) => text(page, `.screen [data-testid=${id}]`); // l'accueil, derrière, a aussi un « stat-pipis »
    assert.match(await tile('stat-pipis'), /^Pipis\s?5,8/);
    assert.match(await tile('stat-cacas'), /^Cacas\s?4\s?par jour/);
    assert.match(await tile('stat-couches-jour'), /^Couches\s?8\s?changées par jour en moyenne$/, 'une couche mixte compte pour 1');
    assert.match(await tile('stat-couches-intervalle'), /^Intervalle\s?2 h 56/); // 100 h, 34 intervalles
    assert.match(await tile('stat-sans-pipi'), /^Sans pipi\s?18 h\s?plus long moment, commencé hier à 08:00$/);
    assert.match(await tile('stat-sans-caca'), new RegExp(`^Sans caca\\s?1 j 10 h\\s?plus long moment, commencé le ${dayMonth(3)} à 16:00$`));
    const shares = (id) => page.$$eval(`[data-testid=${id}] .share`, (els) => els.map((e) => ['.share-k', '.share-n', '.share-pct'].map((s) => e.querySelector(s).textContent.replace(/\s/g, ' ')).join(' ')));
    assert.deepEqual(await shares('stat-tranches'), ['0-6 h 10 29 %', '6-12 h 13 37 %', '12-18 h 11 31 %', '18-24 h 1 3 %']);
    assert.deepEqual(await shares('stat-couleurs'), ['Jaune 2 67 %', 'Vert 1 33 %']);
    assert.deepEqual(await shares('stat-consistances'), ['Molle 2 100 %']);
    assert.match(await tile('stat-couleurs'), /précisée 3 fois sur 17 cacas/);
    await checkNoDisclaimer(page, 'page Couches');
    await shot('couches');
    await page.evaluate(() => document.querySelector('.screen').scrollTo(0, 1e4));
    await shot('couches-bas');
    await ctx.close();
  })));
});

test('page Couches sans assez de données : des « – », jamais un faux zéro', async () => {
  await cleanTestHousehold(env.parent);
  const { page, ctx } = await openApp(env, env.parent, 'vide', { device: devices['iPhone 13'] });
  const VALUES = ['stat-pipis', 'stat-cacas', 'stat-couches-jour', 'stat-couches-intervalle', 'stat-sans-pipi', 'stat-sans-caca', 'stat-tranches', 'stat-couleurs', 'stat-consistances'];
  const values = () => page.evaluate((ids) => ids.map((id) => document.querySelector(`[data-testid=${id}] .stat-value`)?.textContent ?? null), VALUES);
  await page.click('[data-testid=last-couche]');
  await page.waitForSelector('[data-testid=stat-consistances]', { timeout: TIMEOUT });
  assert.deepEqual(await values(), Array(9).fill('–'));
  assert.match(await text(page, '[data-testid=chart-couches]'), /Rien de noté/);
  await checkLayout(page, 'page Couches vide');
  // Une seule couche, un pipi : pas d'intervalle, rien sur les cacas.
  await restWrite(env.parent, 'POST', 'events', {
    id: crypto.randomUUID(), household_id: TEST_HOUSEHOLD, baby_id: babyId, type: 'couche', started_at: iso(Date.now() - 5 * MIN), ended_at: null, data: { pipi: true, caca: false },
  });
  await page.waitForSelector('[data-testid=chart-couches] svg', { timeout: TIMEOUT });
  const v = await values();
  assert.deepEqual([v[0], v[2], v[3], v[5], v[6], v[7], v[8]], ['1', '1', '–', '–', null, '–', '–']);
  assert.match(v[4], /min$/);
  assert.match(await text(page, '[data-testid=stat-sans-pipi]'), /plus long moment, en cours, commencé/);
  await ctx.close();
});

test('biberons seuls : pas de balance', async () => {
  await cleanTestHousehold(env.parent);
  await restWrite(env.parent, 'POST', 'events', {
    id: crypto.randomUUID(), household_id: TEST_HOUSEHOLD, baby_id: babyId, type: 'biberon',
    started_at: iso(Date.now() - MIN), ended_at: null, data: { ml: 60, lait: 'maternel' },
  });
  const { page, ctx } = await openApp(env, env.parent, 'biberons', { device: devices['iPhone 13'] });
  await page.click('[data-testid=open-stats]');
  await page.waitForSelector('[data-testid=week-chart-repas] svg', { timeout: TIMEOUT });
  assert.equal(await page.locator('[data-testid=week-chart-seins]').count(), 0);
  // Première saisie aujourd'hui : un seul point, ni segment ni moyenne.
  assert.equal(await page.locator('[data-testid=week-chart-repas] .chart-dot').count(), 1);
  assert.equal(await page.locator('[data-testid=week-chart-repas] :is(.chart-line, .chart-avg)').count(), 0);
  await ctx.close();
});
