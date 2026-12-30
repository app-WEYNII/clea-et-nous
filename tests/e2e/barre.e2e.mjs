// Clea & Nous — v37 : moins d'endroits différents.
// - Barre : Repas (parents) ou Biberon (garde), puis Couche / Dodo / Souvenirs / + ;
// - feuille Repas : un sein, le biberon, une tétée passée ; tétée en cours : « En cours » → chrono ;
// - v39 : le carré « prochain sein » ouvre la feuille Repas, le reste de la carte les stats ;
// - « Journal » s'appelle « Souvenirs » partout ;
// - en-tête de la garde : Calendrier et Affichage, nommés ; Stats en bas de la Journée ;
// - l'âge sur un souvenir : le jour même, le lendemain, à 1 an et 3 mois, à la naissance, sans date.
// Largeurs et gros texte : bloc-bas.e2e.mjs. Foyer « TEST e2e » uniquement ; tout se passe hier (fakeDay).

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, waitRealtime, waitStatus, waitSettled, fakeDay, localEvents,
  checkLayout, checkNoWhite, TEST_HOUSEHOLD, TIMEOUT, SHOTS,
} from './helpers.mjs';
import { parisDay, parisWallToMs, shiftDay } from '../../js/calc.js';

const MIN = 60_000;
const jour = fakeDay(15);
let env, baby;

const iso = (ms) => new Date(ms).toISOString();
const ev = async (type, start, data, end = null) => {
  const id = randomUUID();
  await restWrite(env.parent, 'POST', 'events', {
    id, household_id: TEST_HOUSEHOLD, baby_id: baby.id, type, started_at: iso(start), ended_at: end && iso(end), data,
  });
  return id;
};
const setBirth = (ms) => restWrite(env.parent, 'PATCH', `babies?id=eq.${baby.id}`, { birth_at: ms && iso(ms) });
/** Midi (Paris) n jours après `ms`. */
const noon = (ms, n = 0) => { const d = shiftDay(parisDay(ms), n); return parisWallToMs(d.y, d.mo, d.d, 12, 0); };
const sp = (t) => (t || '').replace(/[\u00a0\u202f]/g, ' ').trim();
const text = async (page, sel) => sp(await page.textContent(sel));
const shown = (page, sel) => page.$$eval(sel, (els) => els.filter((e) => e.offsetParent).map((e) => e.textContent.trim()));
const back = async (page) => { await page.click('[data-testid=screen-back]'); await page.waitForSelector('.screen', { state: 'detached' }); };
const phone = (width, height) => ({ ...devices['iPhone 13'], viewport: { width, height }, screen: { width, height } });

before(async () => {
  env = await setup();
  [baby] = await rest(env.parent, `babies?household_id=eq.${TEST_HOUSEHOLD}&select=id,first_name,birth_at&order=created_at`);
  await cleanTestHousehold(env.parent, env.garde);
});

after(async () => {
  if (env?.parent && baby) {
    await cleanTestHousehold(env.parent, env.garde).catch(() => {});
    await setBirth(baby.birth_at && Date.parse(baby.birth_at)).catch(() => {});
  }
  await env?.browser?.close();
  await env?.server?.close();
});

test('feuille Repas ; « En cours » ouvre le chrono ; biberon par « + » pendant la tétée ; la garde garde Biberon', async () => {
  const t = jour.now() - 120 * MIN; // dernière tétée finie à gauche : le droit est conseillé
  await ev('tetee', t, { segments: [{ sein: 'G', start: iso(t), end: iso(t + 10 * MIN) }] }, t + 10 * MIN);
  const P = await openApp(env, env.parent, 'P', { device: devices['iPhone 13'], prepare: jour.prepare });
  const G = await openApp(env, env.garde, 'G', { device: devices['Pixel 7'], prepare: jour.prepare });
  const [p, g] = [P.page, G.page];
  for (const x of [p, g]) await waitRealtime(x);
  assert.deepEqual(await shown(p, '.actionbar .action-label'), ['Repas', 'Couche', 'Dodo', 'Souvenirs']);
  assert.deepEqual(await shown(g, '.actionbar .action-label'), ['Biberon', 'Couche', 'Dodo', 'Souvenirs']);

  await p.waitForSelector('[data-testid=next-breast]', { timeout: TIMEOUT });
  await p.click('[data-testid=action-repas]');
  await p.waitForSelector('[data-testid=sheet-repas]');
  assert.deepEqual(await p.$$eval('[data-testid=sheet-repas] button:not(.sheet-close)', (b) => b.map((x) => x.dataset.testid)),
    ['tetee-start-G', 'tetee-start-D', 'repas-biberon', 'tetee-manuelle']);
  assert.equal(await p.getAttribute('[data-testid=tetee-start-D]', 'data-next'), 'true');
  assert.equal(await text(p, '[data-testid=tetee-manuelle]'), 'Noter une tétée passée');
  // Une seule feuille à la fois : le biberon et la tétée passée remplacent celle-ci.
  await p.click('[data-testid=repas-biberon]');
  await p.waitForSelector('[data-testid=sheet-biberon]');
  assert.equal(await p.locator('[data-testid=sheet-repas]').count(), 0);
  await p.click('.sheet-close');
  await p.click('[data-testid=action-repas]');
  await p.click('[data-testid=tetee-manuelle]');
  await p.waitForSelector('[data-testid=sheet-tetee-manuelle]');
  await p.click('.sheet-close');

  await p.click('[data-testid=action-repas]');
  await p.click('[data-testid=tetee-start-D]'); // un tap lance le chrono
  await p.waitForSelector('[data-testid=chrono-screen]', { timeout: TIMEOUT });
  await back(p);
  await p.waitForSelector('[data-testid=action-repas][data-state=en-cours]');
  assert.deepEqual(await shown(p, '.actionbar .action-label'), ['En cours', 'Couche', 'Dodo', 'Souvenirs']);
  await p.click('[data-testid=action-repas]');
  await p.waitForSelector('[data-testid=chrono-screen]', { timeout: TIMEOUT });
  assert.equal(await p.locator('.sheet').count(), 0, 'le chrono, pas la feuille');
  await back(p);

  // La garde : la carte montre la tétée, son bouton reste Biberon.
  await g.waitForSelector('[data-testid=chrono]', { timeout: TIMEOUT });
  assert.deepEqual(await shown(g, '.actionbar .action-label'), ['Biberon', 'Couche', 'Dodo', 'Souvenirs']);

  await p.click('[data-testid=action-plus]');
  await p.click('[data-testid=plus-biberon]');
  await p.click('[data-testid=biberon-60]');
  await p.waitForFunction(() => /Biberon de 60 ml/.test(document.querySelector('[data-testid=toast-text]')?.textContent || ''), null, { timeout: TIMEOUT });
  const live = await localEvents(p);
  assert.equal(live.filter((e) => e.type === 'tetee' && !e.ended_at).length, 1, 'la tétée continue');

  // Raccourci Tétée pendant la tétée : le chrono, comme avant.
  await waitStatus(p, 'Synchronisé');
  await p.goto(`${env.server.url}?action=tetee`);
  await p.waitForSelector('[data-testid=chrono-screen]', { timeout: TIMEOUT });
  await p.click('[data-testid=chrono-stop]');
  await p.waitForSelector('.screen', { state: 'detached', timeout: TIMEOUT });
  await p.waitForFunction(() => document.querySelector('[data-testid=action-repas] .action-label').textContent === 'Repas');
  await waitStatus(p, 'Synchronisé');
  for (const x of [P, G]) await x.ctx.close();
});

test('carré « prochain sein » : il ouvre la feuille Repas, le reste de la carte les stats ; clavier ; garde', async () => {
  const P = await openApp(env, env.parent, 'P', { device: devices['iPhone 13'], prepare: jour.prepare });
  const p = P.page;
  await p.waitForSelector('[data-testid=next-breast]', { timeout: TIMEOUT });

  // Deux boutons côte à côte, jamais l'un dans l'autre, chacun son nom.
  const parts = await p.evaluate(() => {
    const [next, stats] = ['next-breast', 'hero-stats'].map((id) => document.querySelector(`[data-testid=${id}]`));
    const [n, card] = [next.getBoundingClientRect(), document.querySelector('[data-testid=hero]').getBoundingClientRect()];
    return {
      tags: [next.tagName, stats.tagName], nested: next.contains(stats) || stats.contains(next) || document.querySelectorAll('button button').length > 0,
      labels: [next.ariaLabel, stats.ariaLabel], order: Boolean(stats.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING),
      w: n.width, h: n.height, right: card.right - n.right, top: n.top - card.top,
    };
  });
  assert.deepEqual([parts.tags, parts.nested, parts.order], [['BUTTON', 'BUTTON'], false, true]);
  assert.match(parts.labels[0], /^Prochain sein : (gauche|droit)\. Noter un repas$/);
  assert.match(parts.labels[1], /^Dernier repas il y a .*Voir les stats des repas$/);
  assert.ok(parts.w >= 44 && parts.h >= 44, JSON.stringify(parts));

  /** Rien d'autre ne s'ouvre, même un instant plus tard. */
  const only = async (sel, not) => {
    await p.waitForSelector(sel, { timeout: TIMEOUT });
    await p.waitForTimeout(300);
    assert.equal(await p.locator(not).count(), 0, `${sel} seul`);
  };
  const SHEET = '[data-testid=sheet-repas]';
  const STATS = '[data-testid=screen-stats-repas]';
  const side = await p.textContent('[data-testid=next-breast] .next-badge-v');
  await p.tap('[data-testid=next-breast]');
  await only(SHEET, '.screen');
  assert.equal(await p.getAttribute(`[data-testid=tetee-start-${side}]`, 'data-next'), 'true', 'sein conseillé mis en avant');
  assert.equal((await localEvents(p)).filter((e) => e.type === 'tetee' && !e.ended_at).length, 0, 'le chrono ne démarre pas tout seul');
  await p.click('.sheet-close');

  // Le reste de la carte : le libellé, le temps, la ligne du bas, le bas à droite, sous le carré.
  const box = await p.locator('[data-testid=hero]').boundingBox();
  const under = async (sel) => { const b = await p.locator(`[data-testid=hero] ${sel}`).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  for (const point of [await under('.card-label'), await under('.meal-time'), await under('.meta-row'), [box.x + box.width - 40, box.y + box.height - 10]]) {
    await p.touchscreen.tap(...point);
    await only(STATS, SHEET);
    await back(p);
  }

  // Clavier : le carré suit la carte ; Entrée et Espace.
  for (const key of ['Enter', 'Space']) {
    await p.focus('[data-testid=hero-stats]');
    await p.keyboard.press(key);
    await only(STATS, SHEET);
    await back(p);
    await p.focus('[data-testid=hero-stats]');
    await p.keyboard.press('Tab');
    assert.equal(await p.evaluate(() => document.activeElement.dataset.testid), 'next-breast');
    await p.keyboard.press(key);
    await only(SHEET, '.screen');
    await p.click('.sheet-close');
  }

  // On voit qu'il se touche : il change d'aspect sous le doigt, pas la carte.
  const look = () => p.$$eval('[data-testid=next-breast], [data-testid=hero]', (els) => els.map((e) => { const c = getComputedStyle(e); return [c.transform, c.filter, c.backgroundColor, c.opacity].join('|'); }));
  await p.waitForTimeout(300);
  const [cardOff, badgeOff] = await look();
  await p.hover('[data-testid=next-breast]');
  await p.mouse.down();
  await p.waitForTimeout(300);
  const [cardOn, badgeOn] = await look();
  await p.mouse.move(5, 5);
  await p.mouse.up();
  assert.notEqual(badgeOn, badgeOff, 'état appuyé du carré');
  assert.equal(cardOn, cardOff, 'la carte ne réagit pas quand on touche le carré');
  assert.equal(await p.locator('.sheet, .screen').count(), 0, 'doigt parti ailleurs : rien ne s\'ouvre');
  await P.ctx.close();

  // Garde : pas de carré, la carte entière est un bouton (stats).
  const G = await openApp(env, env.garde, 'G', { device: devices['Pixel 7'], prepare: jour.prepare });
  await G.page.waitForFunction(() => document.querySelector('[data-testid=hero]')?.tagName === 'BUTTON', null, { timeout: TIMEOUT });
  assert.equal(await G.page.locator('[data-testid=next-breast], [data-testid=hero-stats]').count(), 0);
  await G.page.tap('[data-testid=hero]');
  await G.page.waitForSelector(STATS, { timeout: TIMEOUT });
  await G.ctx.close();
});

test('raccourcis Android : Biberon et Couche ouvrent leur feuille, Dodo endort, chez la garde aussi', async () => {
  const urls = await (await fetch(`${env.server.url}manifest.json`)).json();
  assert.deepEqual(urls.shortcuts.map((s) => s.url), ['./?action=biberon', './?action=couche', './?action=dodo', './?action=tetee']);
  for (const [who, label] of [[env.parent, 'parent'], [env.garde, 'garde']]) {
    const X = await openApp(env, who, label, { device: devices['Pixel 7'], prepare: jour.prepare });
    for (const kind of ['biberon', 'couche']) {
      await X.page.goto(`${env.server.url}?action=${kind}`);
      await X.page.waitForSelector(`[data-testid=sheet-${kind}]`, { timeout: TIMEOUT });
      assert.equal(await X.page.locator('[data-testid=sheet-repas]').count(), 0, `${label} : ${kind} directement`);
    }
    await X.page.goto(`${env.server.url}?action=dodo`);
    await X.page.waitForFunction(() => /s'endort/.test(document.querySelector('[data-testid=toast-text]')?.textContent || ''), null, { timeout: TIMEOUT });
    await X.page.click('[data-testid=toast-undo]');
    await waitSettled(X.page, (events) => events.filter((e) => e.type === 'sommeil').every((e) => e.deleted_at)); // sinon l'autre téléphone la croit endormie
    await X.ctx.close();
  }
});

test('en-tête : 4 boutons chez les parents ; Calendrier et Affichage, nommés, chez la garde ; Stats en bas de la Journée', async () => {
  const P = await openApp(env, env.parent, 'P', { device: devices['iPhone 13'], prepare: jour.prepare });
  assert.deepEqual(await P.page.$$eval('.head-btns > button', (b) => b.map((x) => x.ariaLabel)), ['Journée', 'Stats', 'Calendrier', 'Réglages']);
  await P.page.click('[data-testid=open-historique]');
  await P.page.waitForSelector('[data-testid=timeline]');
  assert.equal(await P.page.locator('[data-testid=jour-stats]').count(), 0, 'les parents ont leur bouton Stats');
  await P.ctx.close();

  const G = await openApp(env, env.garde, 'G', { device: devices['Pixel 7'], prepare: jour.prepare });
  const g = G.page;
  assert.deepEqual(await shown(g, '.head-btns > button'), ['Calendrier', 'Affichage']);
  // Le nom est écrit dessous, et il fait partie du bouton.
  for (const id of ['open-calendrier', 'open-reglages']) {
    const under = await g.$eval(`[data-testid=${id}]`, (b) => b.querySelector('.head-named-label').getBoundingClientRect().top >= b.querySelector('.round-btn').getBoundingClientRect().bottom);
    assert.ok(under, `${id} : nom sous le rond`);
  }
  for (const [id, screen] of [['open-calendrier', 'calendrier'], ['open-reglages', 'reglages'], ['voir-historique', 'historique']]) {
    await g.click(`[data-testid=${id}]`);
    await g.waitForSelector(`[data-testid=screen-${screen}]`);
    if (screen !== 'historique') await back(g);
  }
  await g.click('[data-testid=jour-stats]');
  await g.waitForSelector('[data-testid=screen-stats]', { timeout: TIMEOUT });
  await back(g);
  await G.ctx.close();
});

test('« Souvenirs » : la liste, « Nouveau souvenir » en haut ; « Journal » n\'est plus écrit nulle part', async () => {
  for (const [who, label] of [[env.parent, 'parent'], [env.garde, 'garde']]) {
    const X = await openApp(env, who, label, { device: devices['iPhone 13'], prepare: jour.prepare });
    const p = X.page;
    const noJournal = async (where) => {
      const found = await p.evaluate(() => [document.body.innerText, ...[...document.querySelectorAll('[aria-label], [title], [placeholder]')]
        .flatMap((el) => [el.ariaLabel, el.title, el.placeholder])].filter((t) => /journal/i.test(t || '')));
      assert.deepEqual(found, [], `${label}, ${where}`);
    };
    await noJournal('accueil');
    await p.click('[data-testid=action-plus]');
    await noJournal('menu +');
    await p.click('[data-testid=plus-souvenir]');
    await p.waitForSelector('[data-testid=sheet-souvenir]');
    await noJournal('saisie');
    assert.doesNotMatch(await p.textContent('[data-testid=souvenir-photo-aide]'), /journal/i); // caché tant qu'il n'y a pas deux photos
    await p.click('.sheet-close');
    await p.click('[data-testid=action-souvenirs]');
    await p.waitForSelector('[data-testid=screen-souvenirs]');
    assert.equal(await text(p, '.screen-title'), 'Souvenirs');
    assert.equal(await text(p, '.screen-body > :first-child'), 'Nouveau souvenir');
    await noJournal('liste');
    await p.click('[data-testid=journal-ajouter]');
    await p.waitForSelector('[data-testid=sheet-souvenir]');
    await X.ctx.close();
  }
});

test('âge sur un souvenir : le jour même, le lendemain, à 1 an et 3 mois, à la naissance ; liste, souvenir ouvert, Journée, calendrier', async () => {
  await cleanTestHousehold(env.parent, env.garde);
  const now = jour.now();
  const { y, mo, d } = parisDay(now);
  const name = baby.first_name;
  // Née il y a 8 jours : le même souvenir, lu le jour même puis le lendemain.
  await setBirth(noon(now, -8));
  const rire = await ev('souvenir', noon(now), { titre: 'Premier rire' });
  const naissance = await ev('souvenir', noon(now, -8), { titre: 'La rencontre' });
  const age = (id) => `[data-testid=souvenir][data-id="${id}"] [data-testid=souvenir-age]`;
  const day = (id) => `[data-testid=souvenir][data-id="${id}"] [data-testid=souvenir-jour]`;
  const list = async (page) => { await page.click('[data-testid=action-souvenirs]'); await page.waitForSelector(age(rire), { timeout: TIMEOUT }); };
  const long = (ms, year) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'long', ...(year ? { year: 'numeric' } : {}) }).format(new Date(ms));

  const A = await openApp(env, env.parent, 'le jour même', { device: devices['iPhone 13'], prepare: jour.prepare });
  await list(A.page);
  assert.equal(await text(A.page, age(rire)), `${name} a 8 jours`);
  assert.equal(await text(A.page, day(rire)), long(now)); // sans l'année : le mois est en titre
  assert.equal(await text(A.page, age(naissance)), 'Jour de sa naissance');
  assert.equal(sp(await A.page.getAttribute(`[data-testid=souvenir][data-id="${rire}"]`, 'aria-label')), `Premier rire, ${name} a 8 jours, ${long(now)}`);
  // L'âge est sur sa propre ligne, au-dessus de la date.
  const [a, j] = await Promise.all([age(rire), day(rire)].map((s) => A.page.locator(s).boundingBox()));
  assert.ok(a.y + a.height <= j.y + 0.5, `${JSON.stringify([a, j])}`);
  await A.page.click(`[data-testid=souvenir][data-id="${rire}"]`);
  await A.page.waitForSelector('[data-testid=sheet-fil]');
  assert.equal(await text(A.page, '[data-testid=sheet-fil] [data-testid=souvenir-age]'), `${name} a 8 jours`);
  assert.equal(await text(A.page, '[data-testid=sheet-fil] [data-testid=souvenir-jour]'), long(now, true));
  await A.page.click('.sheet-close');
  await back(A.page);
  // Journée et calendrier, lecteur d'écran compris.
  await A.page.click('[data-testid=open-historique]');
  const row = `[data-testid=tl-item][data-id="${rire}"]`;
  await A.page.waitForSelector(row);
  assert.equal(await text(A.page, `${row} [data-testid=tl-age]`), `${name} a 8 jours`);
  assert.equal(sp(await A.page.getAttribute(`${row} .tl-btn`, 'aria-label')), `Souvenir à 12:00, ${name} a 8 jours, lire`);
  await back(A.page);
  await A.page.click('[data-testid=open-calendrier]');
  await A.page.waitForSelector(`[data-testid=cal-item][data-id="${rire}"]`);
  assert.equal(await text(A.page, `[data-testid=cal-item][data-id="${rire}"] .cal-age`), `${name} a 8 jours`);
  await A.ctx.close();

  // Le lendemain (le vrai aujourd'hui : fakeDay se passe hier).
  const B = await openApp(env, env.garde, 'le lendemain', { device: devices['Pixel 7'] });
  await list(B.page);
  assert.equal(await text(B.page, age(rire)), `${name} avait 8 jours`);
  assert.equal(await text(B.page, age(naissance)), 'Jour de sa naissance');
  await B.ctx.close();

  // 1 an et 3 mois ce jour-là. Un 29, un 30 ou un 31 n'existe pas partout : le 28 au plus.
  const m = mo - 3;
  const born = parisWallToMs(m > 0 ? y - 1 : y - 2, m > 0 ? m : m + 12, Math.min(d, 28), 4, 30);
  await setBirth(born);
  const C = await openApp(env, env.parent, '1 an et 3 mois', { device: devices['iPhone 13'], prepare: jour.prepare });
  await list(C.page);
  assert.equal(await text(C.page, age(rire)), `${name} a 1 an et 3 mois`);
  assert.equal(await text(C.page, age(naissance)), `${name} avait ${d - 8 >= Math.min(d, 28) ? '1 an et 3 mois' : '1 an et 2 mois'}`);
  await C.ctx.close();

  // Sans date de naissance : la date seule.
  await setBirth(null);
  const D = await openApp(env, env.parent, 'sans naissance', { device: devices['iPhone 13'], prepare: jour.prepare });
  await D.page.click('[data-testid=action-souvenirs]');
  await D.page.waitForSelector(day(rire), { timeout: TIMEOUT });
  assert.equal(await D.page.locator('[data-testid=souvenir-age]').count(), 0);
  assert.equal(await text(D.page, day(rire)), long(now));
  await D.page.click(`[data-testid=souvenir][data-id="${rire}"]`);
  await D.page.waitForSelector('[data-testid=sheet-fil] [data-testid=souvenir-jour]');
  assert.equal(await D.page.locator('[data-testid=souvenir-age]').count(), 0);
  await D.ctx.close();
});

test('captures : accueils, feuille Repas, liste, Journée de la garde ; 360, 375 et 390 px, jour et nuit', async () => {
  await cleanTestHousehold(env.parent, env.garde);
  const now = jour.now();
  await setBirth(noon(now, -8));
  const t = now - 148 * MIN;
  await ev('tetee', t, { segments: [{ sein: 'G', start: iso(t), end: iso(t + 18 * MIN) }] }, t + 18 * MIN);
  await ev('couche', now - 65 * MIN, { pipi: true, caca: true });
  await ev('sommeil', now - 120 * MIN, { kind: 'sieste', kind_manuel: false }, now - 45 * MIN);
  await ev('souvenir', noon(now), { titre: 'Premier sourire', texte: 'Au réveil, en regardant Papa.' });
  await ev('souvenir', noon(now, -5), { titre: 'Premier bain' });
  await ev('souvenir', noon(now, -8), { titre: 'La rencontre' });
  const sizes = [[360, 740], [375, 667], [390, 844]];
  for (const [w, height] of sizes) {
    for (const theme of ['jour', 'nuit']) {
      for (const [who, role] of [[env.parent, 'parent'], [env.garde, 'garde']]) {
        const label = `${role} ${w} ${theme}`;
        const X = await openApp(env, who, label, { device: phone(w, height), theme, prepare: jour.prepare });
        const p = X.page;
        const shot = async (what) => {
          await p.waitForTimeout(350); // fin de l'animation d'ouverture
          await p.screenshot({ path: `${SHOTS}v37-${w}-${theme}-${role}-${what}.png`, animations: 'disabled' });
          await checkLayout(p, `${label} ${what}`);
          if (theme === 'nuit') await checkNoWhite(p, `${label} ${what}`);
        };
        await p.waitForFunction(() => /Tétée/.test(document.querySelector('[data-testid=hero]')?.textContent || ''), null, { timeout: TIMEOUT });
        await shot('accueil');
        if (role === 'parent') {
          await p.click('[data-testid=action-repas]');
          await shot('repas');
          // Tout se touche sans défiler.
          const bottom = await p.$eval('[data-testid=tetee-manuelle]', (el) => el.getBoundingClientRect().bottom);
          assert.ok(bottom <= height, `${label} : la feuille Repas tient à l'écran (${bottom} / ${height})`);
          await p.click('.sheet-close');
          await p.click('[data-testid=action-plus]');
          await shot('plus');
          await p.click('.sheet-close');
        } else {
          await p.click('[data-testid=voir-historique]');
          await p.locator('[data-testid=jour-stats]').scrollIntoViewIfNeeded();
          await shot('journee');
          await back(p);
        }
        await p.click('[data-testid=action-souvenirs]');
        await p.waitForSelector('[data-testid=souvenir]');
        await shot('souvenirs');
        await p.locator('[data-testid=souvenir]').first().click();
        await p.waitForSelector('[data-testid=sheet-fil] [data-testid=souvenir-age]');
        await shot('souvenir');
        await X.ctx.close();
      }
    }
  }
});
