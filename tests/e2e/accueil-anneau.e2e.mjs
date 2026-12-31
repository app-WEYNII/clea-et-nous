// Clea & Nous — en-tête (âge) et anneau de la journée. A : parent ; foyer « TEST e2e » uniquement.
// - l'âge le plus long tient en entier, sur une ligne, sans toucher la pastille de synchro
//   (« Synchronisé », « Hors ligne », « 3 en attente »), sur iPhone 13 et sur un Android de 360 px ;
// - l'anneau et les compteurs couvrent la même période : le jour depuis minuit, à toute heure
//   (19 h 59, 20 h 01, 23 h 59, 0 h 01), même quand l'app reste ouverte ;
// - une tétée et une couche à la même heure restent visibles toutes les deux ;
// - l'âge change à l'heure de naissance, pas à minuit ;
// - le doigt qui glisse sur l'anneau lit les heures (vrais événements tactiles) : accroche aux
//   repères, détail dans la Journée, aucune page qui défile, lecture non coupée par un nouveau
//   rendu ; un tap ouvre toujours la Journée ;
// - un tap ouvre la Journée, qui a son anneau, sa légende et son tableau ; jour passé : pas de
//   « maintenant ». La carte « Aujourd'hui » ne prend presque pas plus de place qu'avant ;
// - une journée remplie de saisies longues : aucun écran ne déborde ni ne glisse de côté.
// La date de naissance et la plage nuit sont remises dans leur état d'origine à la fin.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, waitStatus, waitRealtime, recordPipi, checkLayout, checkNoWhite, finger, ringPoint,
  TEST_HOUSEHOLD, TIMEOUT,
} from './helpers.mjs';

const MIN = 60_000;
const iso = (ms) => new Date(ms).toISOString();
const paris = (ms) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(new Date(ms));
let env, A, baby, original;

/** Minuit de Paris, aujourd'hui ou n jours plus tard (essaie les deux décalages : heure d'hiver, heure d'été). */
function midnight(n = 0) {
  const [y, mo, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date()).split('-').map(Number);
  const day = new Date(Date.UTC(y, mo - 1, d + n)).toISOString().slice(0, 10);
  for (const off of ['+01:00', '+02:00']) {
    const ms = Date.parse(`${day}T00:00:00${off}`);
    if (paris(ms) === '00:00') return ms;
  }
  throw new Error('minuit introuvable');
}
/** La même heure de Paris, n jours plus tôt (changements d'heure compris). */
const daysBefore = (ms, n) => [0, 60, -60].map((k) => ms - n * 1440 * MIN + k * MIN).find((t) => paris(t) === paris(ms));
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
  // À minuit : ce jour-là est complet à toute heure du test.
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date()).split('-').map(Number);
  await restWrite(env.parent, 'PATCH', `babies?id=eq.${baby.id}`, { birth_at: iso(midnight((Date.UTC(p[0] - 1, p[1] - 1, p[2] + 1) - Date.UTC(p[0], p[1] - 1, p[2])) / (1440 * MIN))) });
  const now = Date.now();
  await setNight(now + 60 * MIN, now + 120 * MIN); // il fait jour
});

after(async () => {
  if (env?.parent) {
    await cleanTestHousehold(env.parent, env.garde).catch(() => {});
    await restWrite(env.parent, 'DELETE', `reminders?household_id=eq.${TEST_HOUSEHOLD}`).catch(() => {});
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

test("l'âge change à l'heure de naissance : 5 jours jusque-là, 6 jours ensuite", async () => {
  const [{ birth_at }] = await rest(env.parent, `babies?id=eq.${baby.id}&select=birth_at`);
  const birth = (ms) => restWrite(env.parent, 'PATCH', `babies?id=eq.${baby.id}`, { birth_at: iso(ms) });
  const now = Date.now();
  await birth(daysBefore(now + 3 * MIN, 6)); // dans 3 minutes, elle aura 6 jours
  const X = await openApp(env, env.parent, 'âge', { device: devices['iPhone 13'] });
  const waitAge = (want) => X.page.waitForFunction((w) => document.querySelector('.home-age')?.textContent.replace(/\u00a0/g, ' ') === w, want, { timeout: TIMEOUT });
  await waitAge('5 jours');
  await waitRealtime(X.page);
  await birth(daysBefore(now - MIN, 6)); // il y a une minute, elle a eu 6 jours
  await waitAge('6 jours');
  await X.ctx.close();
  await restWrite(env.parent, 'PATCH', `babies?id=eq.${baby.id}`, { birth_at });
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

// ---------- lire l'anneau au doigt ----------

const clean = (t) => (t || '').replace(/\u00a0/g, ' ');
/** Les trois lignes au centre d'un anneau : « 14:05 · Tétée · 22 min ». */
const centre = (page, root) => page.evaluate((r) => [...document.querySelectorAll(`${r} [data-ring=centre] text`)].map((t) => t.textContent).filter(Boolean).join(' · '), root).then(clean);
const minutes = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
/** L'heure lue est à 5 min près celle visée (un pixel vaut 2 à 5 min). */
const nearClock = (text, ms) => {
  const d = Math.abs(minutes(text.slice(0, 5)) - minutes(paris(ms)));
  assert.ok(Math.min(d, 1440 - d) <= 5, `${text} lu, ${paris(ms)} visé`);
};
const scrollOf = (page, sel) => page.evaluate((s) => document.querySelector(s).scrollTop, sel);

test("accueil : glisser lit les heures sans défiler ni être coupé par un nouveau rendu ; un tap ouvre la Journée", async () => {
  await cleanTestHousehold(env.parent, env.garde);
  // Hier, 15 h (horloge du téléphone figée) : les mêmes saisies à toute heure du test.
  const [D, end] = [daysBefore(midnight(), 1), midnight()];
  const S = D + 360 * MIN;
  const seg = (sein, a, b) => ({ sein, start: iso(S + a * MIN), end: iso(S + b * MIN) });
  await ev('sommeil', S + 30 * MIN, S + 225 * MIN, { kind: 'nuit', kind_manuel: true });
  await ev('tetee', S + 300 * MIN, S + 322 * MIN, { segments: [seg('G', 300, 312), seg('D', 312, 322)] });
  await ev('couche', S + 480 * MIN, null, { pipi: true, caca: true });
  const X = await openApp(env, env.parent, 'doigt', { device: devices['iPhone 13'], prepare: (ctx) => ctx.clock.setFixedTime(S + 540 * MIN) });
  const p = X.page;
  const R = '[data-testid=anneau]';
  await p.waitForSelector(`${R} [data-ring=caca]`, { timeout: TIMEOUT });
  await waitRealtime(p);
  await p.evaluate(() => {
    document.querySelector('.card-today').scrollIntoView({ block: 'center' });
    window.__annule = [];
    document.addEventListener('touchstart', (e) => window.__annule.push(e.defaultPrevented)); // après l'anneau
  });
  const rest0 = await centre(p, R);
  assert.equal(rest0, `Dernier · ${paris(S + 480 * MIN)} · Couche`);
  const top = await scrollOf(p, '[data-testid=home-scroll]');
  const f = await finger(p);
  const pos = (min) => (S + min * MIN - D) / (end - D);
  const go = async (min, r = 58) => f.to(...await ringPoint(p, R, pos(min), r));

  // Posé, pas encore glissé : rien ne change, mais un nouveau rendu à ce moment ne perd pas le doigt.
  await f.down(...await ringPoint(p, R, pos(75), 58));
  await p.evaluate((r) => { document.querySelector(r).__lu = true; document.querySelector('[data-testid=health-card]').__vieille = true; }, R);
  await ev('temperature', S + 390 * MIN, null, { celsius: 37.2 });
  await p.waitForFunction(() => !document.querySelector('[data-testid=health-card]').__vieille, null, { timeout: TIMEOUT });
  assert.equal(await centre(p, R), rest0);
  await go(135);
  const dodo = await centre(p, R);
  assert.match(dodo, /^\d\d:\d\d · Dodo$/);
  nearClock(dodo, S + 135 * MIN);
  await go(291); // à 9 min du repère (moins de 2 px) : il s'y accroche
  assert.equal(await centre(p, R), `${paris(S + 300 * MIN)} · Tétée · 22 min`);
  assert.equal(await p.locator(`${R} [data-lu]`).count(), 1);
  assert.equal(await p.locator(`${R} [data-ring=curseur] line`).count(), 2);

  // Un nouveau rendu pendant la lecture (une couche arrive d'un autre téléphone) : les autres
  // cartes changent, l'anneau reste le même et suit toujours le doigt.
  await ev('couche', S + 534 * MIN, null, { pipi: true, caca: false });
  await p.waitForFunction(() => /pipi$/.test(document.querySelector('[data-testid=last-couche]').textContent), null, { timeout: TIMEOUT });
  assert.equal(await p.evaluate((r) => document.querySelector(r).__lu, R), true);
  assert.equal(await centre(p, R), `${paris(S + 300 * MIN)} · Tétée · 22 min`);
  await go(483);
  assert.equal(await centre(p, R), `${paris(S + 480 * MIN)} · Couche · pipi + caca`);
  await go(420);
  assert.match(await centre(p, R), /^\d\d:\d\d · Rien · de noté$/);
  await go(900);
  assert.match(await centre(p, R), /^\d\d:\d\d · À venir$/);

  // Le doigt sort de l'anneau, vers le haut puis vers le bas : ni défilement, ni sélection.
  const [x, y] = await ringPoint(p, R, 0.5, 58);
  await f.to(x, y - 150);
  await f.to(x, y + 170);
  assert.equal(await scrollOf(p, '[data-testid=home-scroll]'), top, "la page n'a pas défilé");
  assert.equal(await p.evaluate(() => String(getSelection())), '');
  assert.deepEqual(await p.evaluate(() => window.__annule), [true]); // iOS : ni loupe, ni menu
  await f.up();

  // Relâché : « Dernier », la Journée ne s'ouvre pas, et l'anneau a rattrapé la nouvelle couche.
  await p.waitForFunction((r) => !document.querySelector(r).__lu, R, { timeout: TIMEOUT });
  assert.equal(await centre(p, R), `Dernier · ${paris(S + 534 * MIN)} · Couche`);
  assert.equal(await count(p, 'stat-pipis'), '2 pipis');
  assert.equal(await p.locator('.screen').count(), 0);

  // Geste interrompu par le système (appel, geste retour) : même fin.
  await f.down(...await ringPoint(p, R, 0.1, 58));
  await go(291);
  assert.match(await centre(p, R), /Tétée/);
  await f.cancel();
  await p.waitForFunction((r) => /^Dernier/.test(document.querySelector(`${r} [data-ring=centre]`).textContent), R, { timeout: TIMEOUT });
  assert.equal(await p.locator('.screen').count(), 0);

  // Un tap : la Journée, une seule fois (un seul retour la referme).
  const [tx, ty] = await ringPoint(p, R, 0.3, 50);
  await p.touchscreen.tap(tx, ty);
  await p.waitForSelector('[data-testid=screen-historique]', { timeout: TIMEOUT });
  assert.equal(await p.locator('.screen').count(), 1);
  await p.click('[data-testid=screen-back]');
  await p.waitForSelector('.screen', { state: 'detached' });

  // À la souris : un glissement n'ouvre rien, un clic ouvre.
  await p.mouse.move(tx, ty);
  await p.mouse.down();
  await p.mouse.move(tx + 30, ty - 30, { steps: 4 });
  assert.match(await centre(p, R), /^\d\d:\d\d/);
  await p.mouse.up();
  await p.waitForFunction((r) => /^Dernier/.test(document.querySelector(`${r} [data-ring=centre]`).textContent), R);
  assert.equal(await p.locator('.screen').count(), 0);
  await p.click(R);
  await p.waitForSelector('[data-testid=screen-historique]', { timeout: TIMEOUT });
  await p.click('[data-testid=screen-back]');
  await p.waitForSelector('.screen', { state: 'detached' });

  // Ailleurs que sur l'anneau, dans la même carte : la page défile comme avant.
  await p.evaluate(() => { document.querySelector('[data-testid=home-scroll]').scrollTop = 0; });
  const side = await p.evaluate(() => { const b = document.querySelector('.ring-counts').getBoundingClientRect(); return [b.left + b.width / 2, Math.min(b.top + b.height / 2, innerHeight - 150)]; });
  await f.down(...side);
  await f.to(side[0], side[1] - 120);
  await f.up();
  assert.ok(await scrollOf(p, '[data-testid=home-scroll]') > 0, 'la page défile à côté de l\'anneau');
  await X.ctx.close();
});

test('Journée : le détail complet sous le doigt, dès le toucher ; graduations ; la liste se met à jour dessous', async () => {
  await cleanTestHousehold(env.parent, env.garde);
  const m = midnight(-1); // la veille : une journée entière
  const at = (h, mi = 0) => m + (h * 60 + mi) * MIN;
  const seg = (sein, a, b) => ({ sein, start: iso(a), end: iso(b) });
  await ev('sommeil', at(10), at(11, 30), { kind: 'sieste', kind_manuel: true });
  await ev('tetee', at(14, 5), at(14, 27), { segments: [seg('G', at(14, 5), at(14, 17)), seg('D', at(14, 17), at(14, 27))] });
  await ev('couche', at(17), null, { pipi: true, caca: true, couleur: 'jaune', consistance: 'molle' });
  for (let h = 18; h < 24; h++) await ev('biberon', at(h, 30), null, { ml: 90, lait: 'maternel' }); // une liste à faire défiler
  const X = await openApp(env, env.garde, 'journée', { device: devices['Pixel 7'] }); // la garde aussi
  const p = X.page;
  await waitRealtime(p);
  await p.click('[data-testid=voir-historique]');
  await p.click('[data-testid=jour-precedent]');
  const S = '[data-testid=screen-historique]';
  await p.waitForFunction((s) => document.querySelectorAll(`${s} [data-ring=repas]`).length === 7, S, { timeout: TIMEOUT });
  assert.equal(await p.locator(`${S} [data-ring=heure]`).count(), 25);
  assert.equal(await p.locator(`${S} .ring-tick-3`).count(), 9);
  const detail = () => p.locator('[data-testid=anneau-detail] p').allTextContents().then((l) => l.map(clean));
  const hint = ["Glisse le doigt sur l'anneau pour lire les heures"];
  assert.deepEqual(await detail(), hint);
  const height = () => p.evaluate(() => document.querySelector('.card-ring').getBoundingClientRect().height);
  const h0 = await height();

  const f = await finger(p);
  const go = async (h, mi = 0) => f.to(...await ringPoint(p, S, (h * 60 + mi) / 1440, 90));
  await f.down(...await ringPoint(p, S, 10.75 / 24, 90)); // sans glisser
  assert.match(await centre(p, S), /^10:(40|45|50) · Dodo$/);
  assert.deepEqual(await detail(), ['10:00 → 11:30 · Sieste · 1 h 30']);
  await go(14, 12);
  assert.equal(await centre(p, S), '14:05 · Tétée · 22 min');
  assert.deepEqual(await detail(), ['14:05 → 14:27 · Tétée · 22 min, gauche 12 min, droit 10 min']);
  assert.equal(await height(), h0, 'la carte garde sa hauteur : rien ne bouge sous le doigt');
  await go(16, 55);
  assert.deepEqual(await detail(), ['17:00 · Couche · pipi + caca, jaune, molle']);

  // Une saisie arrive pendant la lecture : la liste change, l'anneau attend.
  await ev('biberon', at(8), null, { ml: 60, lait: 'maternel' });
  await p.waitForFunction((s) => document.querySelectorAll(`${s} [data-testid=tl-item][data-type=biberon]`).length === 7, S, { timeout: TIMEOUT });
  assert.equal(await p.locator(`${S} [data-ring=repas]`).count(), 7);
  await go(14, 5);
  assert.equal(await centre(p, S), '14:05 · Tétée · 22 min');
  const [x, y] = await ringPoint(p, S, 0.5, 90);
  await f.to(x, y + 250);
  assert.equal(await scrollOf(p, '.screen'), 0, "l'écran n'a pas défilé");
  await f.up();
  await p.waitForFunction((s) => document.querySelectorAll(`${s} [data-ring=repas]`).length === 8, S, { timeout: TIMEOUT });
  assert.deepEqual(await detail(), hint);
  assert.equal(await centre(p, S), 'Dernier · 23:30 · Biberon');
  assert.equal(await p.locator('.sheet').count(), 0);

  // Le doigt posé sur la liste, dessous : l'écran défile.
  const list = await p.evaluate(() => { const b = document.querySelector('.card-list').getBoundingClientRect(); return [b.left + b.width / 2, Math.min(b.top + 120, innerHeight - 40)]; });
  await f.down(...list);
  await f.to(list[0], list[1] - 200);
  await f.up();
  assert.ok(await scrollOf(p, '.screen') > 0, 'la liste défile');
  await X.ctx.close();
  await cleanTestHousehold(env.parent, env.garde);
  const now = Date.now();
  await setNight(now + 60 * MIN, now + 120 * MIN); // il fait jour, pour la suite
});

// Des textes comme on en écrit vraiment, au plus long : phrases entières et adresse collée (un seul mot).
const LONG = 'Fesses bien rouges ce matin, crème mise deux fois, à surveiller au prochain change et à montrer à la PMI';
const LIEN = 'https://www.exemple.fr/conseils/coliques-du-nourrisson-que-faire-la-nuit?page=2';

/** Un jour rempli de saisies longues, réparties entre deux instants (marche à toute heure du jour). */
function longDay(from, to) {
  const step = (to - from) / 24;
  const at = (k) => from + step * k;
  const row = (type, k, end, data) => ({
    id: crypto.randomUUID(), household_id: TEST_HOUSEHOLD, baby_id: baby.id, type, started_at: iso(at(k)), ended_at: end == null ? null : iso(end), data,
  });
  const rows = [];
  for (let k = 1; k < 23; k += 4) {
    const seg = (sein, a, b) => ({ sein, start: iso(at(k + a)), end: iso(at(k + b)) });
    rows.push(
      row('tetee', k, at(k + 0.9), { segments: [seg('G', 0, 0.5), seg('D', 0.5, 0.9)], commentaire: LONG }),
      row('couche', k + 1, null, { pipi: true, caca: true, couleur: 'marron', consistance: 'grumeleuse', commentaire: LIEN }),
      row('sommeil', k + 1.1, at(k + 2), { kind: 'sieste', kind_manuel: true, commentaire: LONG }),
      row('biberon', k + 2, null, { ml: 240, lait: 'infantile', commentaire: LONG }));
  }
  rows.push(
    row('tirage', 3.2, null, { ml: 240, sein: '2', commentaire: LONG }),
    row('temperature', 3.4, null, { celsius: 38.9, commentaire: LONG }),
    row('medicament', 3.5, null, { nom: 'Paracétamol en suspension buvable pour nourrisson', dose: 'une dose de 4 kg, à la pipette graduée', commentaire: LONG }),
    row('rdv', 3.6, null, { categorie: 'pediatre', notes: `${LONG} ${LIEN}` }),
    row('soin', 3.7, null, { soin: 'cordon', commentaire: LONG }),
    row('croissance', 3.8, null, { poids_g: 12450, taille_cm: 78.5, perimetre_cm: 46.5, commentaire: LONG }),
    row('note', 3.9, null, { texte: `${LONG} ${LIEN}`, premiere_fois: false }),
    row('souvenir', 4, null, { titre: 'Premier grand éclat de rire en regardant Papi & Mamie jouer à coucou', texte: `${LONG} ${LIEN}` }));
  return rows;
}

test('journée remplie de saisies longues : aucun écran ne déborde ni ne glisse de côté (iPhone 13, Android 360 px)', async () => {
  await cleanTestHousehold(env.parent, env.garde);
  const now = Date.now();
  const m = midnight();
  const rows = [...longDay(m - 1440 * MIN, m), ...longDay(m, now)];
  await restWrite(env.parent, 'POST', 'events', rows);
  // Ce qui vise une autre saisie, ensuite : un réveil par sommeil, une réponse et une réaction par couche.
  const about = (type, target, start, end, data) => ({
    id: crypto.randomUUID(), household_id: TEST_HOUSEHOLD, baby_id: baby.id, type, started_at: iso(start), ended_at: end == null ? null : iso(end), data: { cible: target.id, ...data },
  });
  const linked = rows.flatMap((r) => {
    const t = Date.parse(r.started_at);
    if (r.type === 'sommeil') { const d = Date.parse(r.ended_at) - t; return [about('reveil', r, t + d * 0.4, t + d * 0.6, { commentaire: LONG })]; }
    if (r.type === 'couche') return [about('reponse', r, now, null, { texte: `${LONG} ${LIEN}` }), about('reaction', r, now, null, { emoji: '❤️' })];
    return [];
  });
  // Par petits lots (l'app, elle, envoie une saisie à la fois) : le trigger relit toute la table pour chacune de ces
  // lignes, et les 36 ensemble dépassaient les 8 s permises par le serveur (« statement timeout »).
  // La lenteur est un VRAI défaut, pas corrigé ici : CLAUDE.md, « À corriger (v41) », n° 1.
  for (let i = 0; i < linked.length; i += 6) await restWrite(env.parent, 'POST', 'events', linked.slice(i, i + 6));
  await restWrite(env.parent, 'POST', 'reminders', {
    id: crypto.randomUUID(), household_id: TEST_HOUSEHOLD, baby_id: baby.id, label: 'Vitamine D et fluor, au moment du premier biberon', dose: 'une goutte, sur la langue ou dans le lait', time_of_day: '00:00', active: true,
  });

  const android = { ...devices['Pixel 7'], viewport: { width: 360, height: 740 }, screen: { width: 360, height: 740 } };
  const problems = []; // tout relever d'un coup, plutôt que s'arrêter au premier écran
  for (const [name, device] of [['iPhone 13', devices['iPhone 13']], ['Android 360', android]]) {
    const X = await openApp(env, env.parent, name, { device });
    const p = X.page;
    const cdp = await X.ctx.newCDPSession(p);
    const note = (ok, message) => { if (!ok) problems.push(`${name}, ${message}`); };
    /**
     * Glisse le doigt depuis le milieu de l'écran (vrais événements tactiles) ; rend le défilement du
     * cadre. Le milieu tombe sur l'anneau, qui garde le doigt pour lui (Journée) : juste à côté.
     */
    const drag = async (frame, dx, dy, y0 = Math.round(p.viewportSize().height / 2)) => {
      const x0 = await p.evaluate((y) => (document.elementFromPoint(innerWidth / 2, y)?.closest('.ring-touch, .ring-btn') ? innerWidth - 30 : Math.round(innerWidth / 2)), y0);
      const at = (k) => [{ x: x0 + dx * k, y: y0 + dy * k }];
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
      for (let k = 1; k <= 10; k++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(k / 10) });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      return p.evaluate((s) => { const f = document.querySelector(s); return { x: Math.round(f.scrollLeft), y: Math.round(f.scrollTop) }; }, frame);
    };
    /** Un écran : rien ne dépasse, et le doigt ne le fait défiler que de haut en bas. */
    const look = async (ecran, frame) => {
      await checkLayout(p, `${name}, ${ecran}`).catch((e) => problems.push(e.message.split('\n')[0]));
      const x = await p.evaluate((s) => getComputedStyle(document.querySelector(s)).overflowX, frame);
      note(x === 'hidden', `${ecran} : garde-fou absent (overflow-x: ${x})`);
      const side = await drag(frame, -120, 0);
      note(side.x === 0, `${ecran} : glisse de ${side.x} px sur le côté`);
      const tall = await p.evaluate((s) => { const f = document.querySelector(s); return f.scrollHeight - f.clientHeight > 100; }, frame);
      if (tall) note((await drag(frame, 0, -150)).y > 0, `${ecran} : ne défile plus de haut en bas`);
    };
    const back = async () => { await p.click('[data-testid=screen-back]'); await p.waitForSelector('.screen', { state: 'detached' }); };
    const plus = async (id) => { await p.click('[data-testid=action-plus]'); await p.click(`[data-testid=${id}]`); };

    await p.waitForFunction(() => document.querySelectorAll('[data-testid=anneau-tableau] tr').length > 20, null, { timeout: TIMEOUT });
    await p.waitForSelector('[data-testid=reminder-banner]', { timeout: TIMEOUT }); // rappel au libellé long
    await look('accueil', '.home-scroll');
    for (const [ecran, open, ready] of [
      ['journée', () => p.click('[data-testid=open-historique]'), '[data-testid=tl-item]'],
      ['stats', () => p.click('[data-testid=open-stats]'), '[data-testid=qui]'],
      // .chart-svg : le graphique lui-même (un simple « svg » serait déjà la flèche de retour).
      ['stats repas', () => p.click('[data-testid=hero]'), '[data-testid=screen-stats-repas] .chart-svg'],
      ['stats sommeil', () => p.click('[data-testid=sleep]'), '[data-testid=screen-stats-sommeil] .chart-svg'],
      ['stats couches', () => p.click('[data-testid=last-couche]'), '[data-testid=screen-stats-couches] .chart-svg'],
      ['santé', () => plus('plus-sante'), '[data-testid=sante-temp]'],
      ['croissance', async () => { await plus('plus-sante'); await p.click('[data-testid=sante-croissance-courbes]'); }, '[data-testid=courbe-poids] .chart-dot'],
      ['calendrier', () => p.click('[data-testid=open-calendrier]'), '[data-testid=cal-mois]'],
      ['souvenirs', () => p.click('[data-testid=action-souvenirs]'), '[data-testid=souvenir]'],
      ['réglages', () => p.click('[data-testid=open-reglages]'), '[data-testid=reg-impression]'],
      ['page du pédiatre', async () => { await p.click('[data-testid=open-reglages]'); await p.click('[data-testid=reg-impression]'); }, '.pr-table tbody tr'],
    ]) {
      await open();
      await p.waitForSelector(ready, { timeout: TIMEOUT });
      await look(ecran, '.screen');
      if (ecran === 'journée') { // la veille : une journée entière
        await p.click('[data-testid=jour-precedent]');
        await p.waitForFunction(() => !document.querySelector('.screen [data-ring=maintenant]'), null, { timeout: TIMEOUT });
        await look('veille', '.screen');
      }
      if (ecran === 'page du pédiatre') { // son tableau, lui, glisse au doigt dans son propre cadre
        const y = await p.evaluate(() => {
          const s = document.querySelector('.pr-scroll');
          s.querySelector('table').style.minWidth = '700px'; // plus large que tous les téléphones
          s.scrollIntoView({ block: 'center' });
          const r = s.getBoundingClientRect(); return Math.round(r.top + r.height / 2);
        });
        note((await drag('.pr-scroll', -120, 0, y)).x > 0, `${ecran} : le tableau ne glisse plus`);
        note(await p.evaluate(() => document.querySelector('.screen').scrollLeft) === 0, `${ecran} : l'écran glisse avec le tableau`);
      }
      await back();
    }
    await X.ctx.close();
  }
  assert.deepEqual(problems, []);
});

test("toujours 0 h - 24 h : 19 h 59, 20 h 01, 23 h 59 et 0 h 01, app restée ouverte (nuit de 20 h à 7 h)", async () => {
  await cleanTestHousehold(env.parent, env.garde);
  await restWrite(env.parent, 'PATCH', `households?id=eq.${TEST_HOUSEHOLD}`, { night_start: '20:00', night_end: '07:00' });
  // Avant-hier et hier : quelle que soit l'heure du test, tout est déjà passé.
  const D = daysBefore(midnight(), 2);
  const t = (h, mi = 0) => D + (h * 60 + mi) * MIN; // pas de changement d'heure un soir : 24 h - 0 h 01
  await ev('biberon', t(1), null, { ml: 60, lait: 'maternel' });
  await ev('sommeil', t(2), t(5), { kind: 'nuit', kind_manuel: false });
  await ev('couche', t(9), null, { pipi: true, caca: true });
  await ev('sommeil', t(18), t(18, 30), { kind: 'sieste', kind_manuel: false });
  await ev('biberon', t(19), null, { ml: 90, lait: 'maternel' });

  const X = await openApp(env, env.parent, 'soir', {
    device: devices['Pixel 7'], theme: 'auto', prepare: (ctx) => ctx.clock.setFixedTime(t(19, 59)),
  });
  const p = X.page;
  const counters = async () => [await p.textContent('#today-title'), await count(p, 'stat-sommeil'), await count(p, 'stat-repas'), await count(p, 'stat-pipis'), await count(p, 'stat-cacas')];
  const hours = () => p.$$eval('[data-testid=anneau] svg text', (els) => els.map((e) => e.textContent).filter((x) => /^\d+h$/.test(x)));
  /** L'app passe à cette heure-là sans être rouverte : retour au premier plan. */
  const at = async (ms, sommeil) => {
    await p.clock.setFixedTime(ms);
    await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await p.waitForFunction((s) => document.querySelector('[data-testid=stat-sommeil]')?.textContent.replace(/\u00a0/g, ' ').trim() === s, sommeil, { timeout: TIMEOUT });
    assert.equal(await p.locator('[data-testid=stat-reveils]').count(), 0, 'pas de réveils dans « Aujourd\'hui »');
    assert.deepEqual(await hours(), ['0h', '6h', '12h', '18h', '24h']);
  };
  const theme = () => p.evaluate(() => document.documentElement.dataset.theme);

  await at(t(19, 59), '3 h 30 dodo');
  assert.deepEqual(await counters(), ["Aujourd'hui", '3 h 30 dodo', '2 repas', '1 pipi', '1 caca']);
  assert.equal(await theme(), 'jour');
  assert.deepEqual(await marks(p, '[data-testid=anneau]'), { sommeil: 2, repas: 2, pipi: 1, caca: 1, maintenant: 1 });

  // 20 h 01 : la nuit du foyer a commencé (affichage tamisé), la carte reste celle du jour.
  await at(t(20, 1), '3 h 30 dodo');
  assert.deepEqual(await counters(), ["Aujourd'hui", '3 h 30 dodo', '2 repas', '1 pipi', '1 caca']);
  assert.equal(await theme(), 'nuit');
  assert.deepEqual(await marks(p, '[data-testid=anneau]'), { sommeil: 2, repas: 2, pipi: 1, caca: 1, maintenant: 1 });
  await checkLayout(p, 'accueil à 20 h 01');
  await checkNoWhite(p, 'accueil à 20 h 01');

  // Couchée à 20 h 30, réveillée de 22 h à 22 h 30, rendormie jusqu'à 23 h 30.
  await ev('sommeil', t(20, 30), t(22), { kind: 'nuit', kind_manuel: false });
  await ev('sommeil', t(22, 30), t(23, 30), { kind: 'nuit', kind_manuel: false });
  await at(t(23, 59), '6 h dodo');
  assert.deepEqual(await counters(), ["Aujourd'hui", '6 h dodo', '2 repas', '1 pipi', '1 caca']);
  assert.match(await p.textContent('[data-testid=sleep]'), /Éveillée29\smindernier dodo 1\sh$/, 'la carte Sommeil : depuis son réveil, et le dernier dodo');

  // 0 h 01 : un nouveau jour, l'anneau est vide ; la carte Sommeil parle toujours du même dodo.
  await at(t(24, 1), '0 min dodo');
  assert.deepEqual(await counters(), ["Aujourd'hui", '0 min dodo', '0 repas', '0 pipi', '0 caca']);
  assert.deepEqual(await marks(p, '[data-testid=anneau]'), { sommeil: 0, repas: 0, pipi: 0, caca: 0, maintenant: 1 });
  assert.match(await p.textContent('[data-testid=sleep]'), /Éveillée31\smindernier dodo 1\sh$/);
  await checkNoWhite(p, 'accueil à 0 h 01');
  await X.ctx.close();
});
