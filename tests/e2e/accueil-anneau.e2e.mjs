// Clea & Nous — en-tête (âge) et anneau de la journée. A : parent ; foyer « TEST e2e » uniquement.
// - l'âge le plus long tient en entier, sur une ligne, sans toucher la pastille de synchro
//   (« Synchronisé », « Hors ligne », « 3 en attente »), sur iPhone 13 et sur un Android de 360 px ;
// - l'anneau et les compteurs couvrent la même période : depuis minuit, ou la nuit en cours ;
// - une tétée et une couche à la même heure restent visibles toutes les deux ;
// - un tap ouvre la Journée, qui a son anneau, sa légende et son tableau ; jour passé : pas de
//   « maintenant ». La carte « Aujourd'hui » ne prend presque pas plus de place qu'avant ;
// - une journée remplie de saisies longues : aucun écran ne déborde ni ne glisse de côté.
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
  await restWrite(env.parent, 'POST', 'events', rows.flatMap((r) => {
    const t = Date.parse(r.started_at);
    if (r.type === 'sommeil') { const d = Date.parse(r.ended_at) - t; return [about('reveil', r, t + d * 0.4, t + d * 0.6, { commentaire: LONG })]; }
    if (r.type === 'couche') return [about('reponse', r, now, null, { texte: `${LONG} ${LIEN}` }), about('reaction', r, now, null, { emoji: '❤️' })];
    return [];
  }));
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
    /** Glisse le doigt depuis le milieu de l'écran (vrais événements tactiles) ; rend le défilement du cadre. */
    const drag = async (frame, dx, dy, y0 = Math.round(p.viewportSize().height / 2)) => {
      const x0 = Math.round(p.viewportSize().width / 2);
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
    await p.waitForSelector('.banners > *', { timeout: TIMEOUT }); // rappel au libellé long
    await look('accueil', '#app');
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
      ['journal', () => plus('plus-journal'), '[data-testid=souvenir]'],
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
