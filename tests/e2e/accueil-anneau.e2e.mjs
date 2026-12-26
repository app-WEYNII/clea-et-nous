// Clea & Nous — en-tête (âge) et anneau de la journée. A : parent ; foyer « TEST e2e » uniquement.
// - l'âge le plus long tient en entier, sur une ligne, sans toucher la pastille de synchro
//   (« Synchronisé », « Hors ligne », « 3 en attente »), sur iPhone 13 et sur un Android de 360 px ;
// - l'anneau et les compteurs couvrent la même période : depuis minuit, ou la nuit en cours ;
// - une tétée et une couche à la même heure restent visibles toutes les deux ;
// - un tap ouvre la Journée, qui a son anneau, sa légende et son tableau ; jour passé : pas de
//   « maintenant ». La carte « Aujourd'hui » ne prend presque pas plus de place qu'avant.
// La date de naissance et la plage nuit sont remises dans leur état d'origine à la fin.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, waitStatus, recordPipi, checkLayout, checkNoWhite,
  TEST_HOUSEHOLD, TIMEOUT,
} from './helpers.mjs';

const MIN = 60_000;
const iso = (ms) => new Date(ms).toISOString();
const paris = (ms) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(new Date(ms));
let env, A, baby, original;

/** Minuit de Paris, aujourd'hui (essaie les deux décalages : heure d'hiver, heure d'été). */
function midnight() {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
  for (const off of ['+01:00', '+02:00']) {
    const ms = Date.parse(`${day}T00:00:00${off}`);
    if (paris(ms) === '00:00') return ms;
  }
  throw new Error('minuit introuvable');
}
const setNight = (start, end) => restWrite(env.parent, 'PATCH', `households?id=eq.${TEST_HOUSEHOLD}`, { night_start: paris(start), night_end: paris(end) });
const ev = (type, start, end, data) => restWrite(env.parent, 'POST', 'events', {
  id: crypto.randomUUID(), household_id: TEST_HOUSEHOLD, baby_id: baby.id, type, started_at: iso(start), ended_at: end == null ? null : iso(end), data,
});
const count = (page, id) => page.textContent(`[data-testid=${id}]`).then((t) => t.replace(/\u00a0/g, ' ').trim());
const marks = (page, root) => page.evaluate((r) => Object.fromEntries(['sommeil', 'repas', 'pipi', 'caca', 'maintenant']
  .map((k) => [k, document.querySelectorAll(`${r} [data-ring=${k}]`).length])), root);

before(async () => {
  env = await setup();
  await cleanTestHousehold(env.parent, env.garde);
  [original] = await rest(env.parent, `households?select=night_start,night_end&id=eq.${TEST_HOUSEHOLD}`);
  [baby] = await rest(env.parent, `babies?household_id=eq.${TEST_HOUSEHOLD}&select=id,birth_at&order=created_at`);
  // Née il y a un an moins un jour : « 11 mois et 30 jours », l'âge le plus long de l'en-tête.
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date()).split('-').map(Number);
  await restWrite(env.parent, 'PATCH', `babies?id=eq.${baby.id}`, { birth_at: iso(Date.UTC(p[0] - 1, p[1] - 1, p[2] + 1, 11)) });
  const now = Date.now();
  await setNight(now + 60 * MIN, now + 120 * MIN); // il fait jour
});

after(async () => {
  if (env?.parent) {
    await cleanTestHousehold(env.parent, env.garde).catch(() => {});
    if (original) await restWrite(env.parent, 'PATCH', `households?id=eq.${TEST_HOUSEHOLD}`, original).catch(() => {});
    if (baby) await restWrite(env.parent, 'PATCH', `babies?id=eq.${baby.id}`, { birth_at: baby.birth_at }).catch(() => {});
  }
  await env?.browser?.close();
  await env?.server?.close();
});

test("l'âge tient en entier, sur une ligne, sans toucher la pastille de synchro (iPhone 13, Android 360 px)", async () => {
  const android = { ...devices['Pixel 7'], viewport: { width: 360, height: 740 }, screen: { width: 360, height: 740 } };
  for (const [name, device] of [['iPhone 13', devices['iPhone 13']], ['Android 360', android]]) {
    const X = await openApp(env, env.parent, name, { device });
    const check = async (state) => {
      const r = await X.page.evaluate(() => {
        const age = document.querySelector('.home-age');
        const range = document.createRange(); range.selectNodeContents(age);
        const text = range.getBoundingClientRect();
        const pill = document.getElementById('sync-status').getBoundingClientRect();
        return { text: age.textContent.replace(/\u00a0/g, ' '), lines: range.getClientRects().length, cut: age.scrollWidth > age.clientWidth, gap: pill.left - text.right, out: pill.right - innerWidth, width: Math.round(text.width) };
      });
      assert.match(r.text, /^11 mois et (27|28|29|30) jours$/, `${name} ${state}`);
      assert.equal(r.lines, 1, `${name} ${state} : une seule ligne`);
      assert.equal(r.cut, false, `${name} ${state} : texte coupé`);
      assert.ok(r.gap >= 8, `${name} ${state} : ${r.gap} px entre l'âge et la pastille`);
      assert.ok(r.out <= -12, `${name} ${state} : pastille hors de l'écran`);
    };
    await check('Synchronisé');
    await X.ctx.setOffline(true);
    await waitStatus(X.page, 'Hors ligne');
    await check('Hors ligne');
    for (let i = 0; i < 3; i++) await recordPipi(X.page);
    await waitStatus(X.page, '3 en attente');
    await check('3 en attente');
    await checkLayout(X.page, `accueil ${name}`);
    await X.ctx.setOffline(false);
    await waitStatus(X.page, 'Synchronisé');
    await X.ctx.close();
  }
  await cleanTestHousehold(env.parent, env.garde);
});

test("le jour : anneau et compteurs depuis minuit ; une tétée et une couche à la même heure, toutes deux visibles", async () => {
  const m = midnight();
  await ev('biberon', m - 5 * MIN, null, { ml: 90, lait: 'maternel' });        // hier : ne compte plus
  await ev('couche', m - 4 * MIN, null, { pipi: true, caca: true });
  await ev('sommeil', m - 60 * MIN, m, { kind: 'nuit', kind_manuel: true });   // finit à minuit pile
  await ev('tetee', m, m + 1000, { segments: [{ sein: 'G', start: iso(m), end: iso(m + 1000) }] });
  await ev('couche', m, null, { pipi: true, caca: true });                     // la même heure
  A = await openApp(env, env.parent, 'A', { device: devices['iPhone 13'] });
  await A.page.waitForFunction(() => /^1/.test(document.querySelector('[data-testid=stat-repas]')?.textContent || ''), null, { timeout: TIMEOUT });
  assert.equal(await A.page.textContent('#today-title'), "Aujourd'hui");
  assert.equal(await count(A.page, 'stat-repas'), '1 repas');
  assert.equal(await count(A.page, 'stat-pipis'), '1 pipi');
  assert.equal(await count(A.page, 'stat-cacas'), '1 caca');
  assert.equal(await count(A.page, 'stat-sommeil'), '0 min dodo');
  assert.deepEqual(await marks(A.page, '[data-testid=anneau]'), { sommeil: 0, repas: 1, pipi: 1, caca: 1, maintenant: 1 });

  // Même heure, pistes différentes : les marques ne se recouvrent pas.
  const boxes = await A.page.evaluate(() => ['repas', 'pipi', 'caca'].map((k) => {
    const r = document.querySelector(`[data-testid=anneau] [data-ring=${k}]`).getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  }));
  for (const [i, j] of [[0, 1], [1, 2]]) {
    const d = Math.hypot(boxes[i][0] - boxes[j][0], boxes[i][1] - boxes[j][1]);
    assert.ok(d >= 6, `marques à ${d.toFixed(1)} px l'une de l'autre`);
  }
  assert.match(await A.page.getAttribute('[data-testid=anneau]', 'aria-label'), /1 repas, 1.pipi, 1.caca\. Dernière saisie à 00:00/);
  // La carte : 188 px avant l'anneau (iPhone 13).
  const h = await A.page.evaluate(() => document.querySelector('.card-today').getBoundingClientRect().height);
  assert.ok(h <= 235, `carte « Aujourd'hui » : ${h} px`);
});

test("un tap sur l'anneau ouvre la Journée : anneau, légende, tableau ; un jour passé n'a pas de « maintenant »", async () => {
  await A.page.click('[data-testid=anneau]');
  const S = '[data-testid=screen-historique]';
  await A.page.waitForSelector(`${S} [data-testid=anneau]`);
  assert.deepEqual(await marks(A.page, S), { sommeil: 0, repas: 1, pipi: 1, caca: 1, maintenant: 1 });
  assert.equal(await A.page.locator('.screen').count(), 1); // un seul écran ouvert
  const legend = await A.page.locator(`${S} .ring-legend .chart-legend-item`).allTextContents();
  assert.deepEqual(legend, ['Sommeil', 'Repas', 'Pipi', 'Caca', 'Maintenant']);
  const rows = (await A.page.locator(`${S} [data-testid=anneau-tableau] tr`).allTextContents()).map((t) => t.replace(/\u00a0/g, ' '));
  assert.equal(rows.length, 3); // l'en-tête, la tétée, la couche (une seule ligne pour pipi + caca)
  assert.ok(rows.some((t) => /^00:00Couche, pipi \+ caca/.test(t)), rows.join(' | '));
  await checkLayout(A.page, 'journée avec anneau');

  await A.page.click('[data-testid=jour-precedent]');
  await A.page.waitForFunction((s) => !document.querySelector(`${s} [data-ring=maintenant]`), S);
  assert.deepEqual(await marks(A.page, S), { sommeil: 1, repas: 1, pipi: 1, caca: 1, maintenant: 0 });
  assert.match((await A.page.textContent(`${S} [data-testid=anneau-tableau]`)).replace(/\u00a0/g, ' '), /23:00 → 00:00Sommeil, 1 h/);
  await A.page.click('[data-testid=screen-back]');

  // « Tout voir » ouvre aussi la Journée, une seule fois.
  await A.page.click('[data-testid=voir-historique]');
  await A.page.waitForSelector(S);
  assert.equal(await A.page.locator('.screen').count(), 1);
  await A.page.click('[data-testid=screen-back]');
  await A.ctx.close();
});

test('« Cette nuit » : du début à la fin de la nuit, réveils compris (mode nuit, aucun blanc)', async () => {
  await cleanTestHousehold(env.parent, env.garde);
  const now = Date.now();
  await setNight(now - 180 * MIN, now + 300 * MIN);
  await ev('biberon', now - 200 * MIN, null, { ml: 90, lait: 'maternel' });    // avant la nuit
  await ev('sommeil', now - 170 * MIN, now - 110 * MIN, { kind: 'nuit', kind_manuel: true });
  await ev('biberon', now - 105 * MIN, null, { ml: 60, lait: 'maternel' });
  await ev('couche', now - 100 * MIN, null, { pipi: true, caca: false });
  const X = await openApp(env, env.parent, 'nuit', { device: devices['Pixel 7'], theme: 'nuit' });
  await X.page.waitForFunction(() => /^1/.test(document.querySelector('[data-testid=stat-repas]')?.textContent || ''), null, { timeout: TIMEOUT });
  assert.equal(await X.page.textContent('#today-title'), 'Cette nuit');
  assert.equal(await count(X.page, 'stat-sommeil'), '1 h dodo');
  assert.equal(await count(X.page, 'stat-reveils'), '1 réveil');
  assert.equal(await count(X.page, 'stat-pipis'), '1 pipi');
  assert.deepEqual(await marks(X.page, '[data-testid=anneau]'), { sommeil: 1, repas: 1, pipi: 1, caca: 0, maintenant: 1 });
  await checkLayout(X.page, 'accueil nuit avec anneau');
  await checkNoWhite(X.page, 'accueil nuit avec anneau');
  await X.ctx.close();
});
