// Clea & Nous — v40 : la durée d'une tétée suit son heure de fin, partout la même.
// Carte Repas, dernières activités, Journée, stats (moyenne, gauche / droite), chez le parent et la garde.
// - feuille de modification : fin repoussée, avancée, dans une pause ; commentaire ou début seul ;
// - « Modifier l'heure » du message qui suit la fin d'une tétée ;
// - tétée abîmée avant la v40 (fin repoussée, dernier segment resté en arrière) : réparée en l'enregistrant ;
// - tétée passée.
// Foyer « TEST e2e » uniquement ; tout se passe hier à partir de 15 h (fakeDay).

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, waitRealtime, waitSettled, stopTetee, openChrono, fakeDay,
  TEST_HOUSEHOLD, TIMEOUT, SHOTS,
} from './helpers.mjs';

const MIN = 60_000;
const jour = fakeDay(15);
const T0 = Math.floor(jour.now() / MIN) * MIN - 53 * MIN + 35_000; // 14:07:35 : des secondes, comme un vrai chrono
let env, baby, A, G;

const iso = (ms) => new Date(ms).toISOString();
const at = (min, sec = 0) => T0 + min * MIN + sec * 1000;
const hhmm = (ms) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(ms);
const plain = (t) => (t || '').replace(/\s+/g, ' ').trim();
const back = async (page) => { await page.click('[data-testid=screen-back]'); await page.waitForSelector('.screen', { state: 'detached' }); };
const onServer = async (id) => (await rest(env.parent, `events?id=eq.${id}&select=started_at,ended_at,data`))[0];
const synced = (page, id) => waitSettled(page, (events, i) => events.some((e) => e.id === i && !e._pending), id);

/** Une tétée terminée. segs : [sein, début, fin] en ms. */
async function seed(endMs, ...segs) {
  const id = randomUUID();
  await restWrite(env.parent, 'POST', 'events', {
    id, household_id: TEST_HOUSEHOLD, baby_id: baby, type: 'tetee', started_at: iso(segs[0][1]), ended_at: iso(endMs),
    data: { segments: segs.map(([sein, start, end]) => ({ sein, start: iso(start), end: iso(end) })) },
  });
  for (const x of [A, G]) await synced(x.page, id);
  return id;
}

const versionOf = async (id) => (await rest(env.parent, `events?id=eq.${id}&select=updated_at,started_at,ended_at,data`))[0];
/**
 * L'enregistrement est arrivé : nouvelle version sur le serveur (updated_at change à chaque écriture, même sans rien
 * de neuf), avec la bonne valeur, reprise par le téléphone, file d'envoi vide. « Saisie connue et file vide » ne
 * suffit pas : c'est déjà vrai juste avant l'enregistrement, et le serveur était alors lu pendant l'envoi.
 */
async function arrived(page, id, since, ok) {
  const deadline = Date.now() + TIMEOUT;
  let row = await versionOf(id);
  while (row.updated_at === since || !ok(row)) {
    if (Date.now() > deadline) assert.fail(`${row.updated_at === since ? 'rien reçu' : 'mauvaise valeur'} sur le serveur : ${JSON.stringify(row)}`);
    await new Promise((r) => { setTimeout(r, 100); });
    row = await versionOf(id);
  }
  await waitSettled(page, (events, [i, at]) => events.some((e) => e.id === i && !e._pending && Date.parse(e.updated_at) === at), [id, Date.parse(row.updated_at)]);
}

/**
 * Ouvre la tétée depuis la Journée, change ce qu'on lui donne, enregistre, attend que ce soit arrivé.
 * garde : l'heure de fin gardée, si ce n'est pas celle qu'on tape (dans une pause).
 */
async function edit(id, { debut, fin, garde = fin, commentaire } = {}) {
  const p = A.page;
  const { updated_at: since } = await versionOf(id);
  await p.click('[data-testid=open-historique]');
  await p.click(`[data-testid=tl-item][data-id="${id}"] .tl-btn`);
  await p.waitForSelector('[data-testid=sheet-edit]');
  if (debut != null) await p.fill('[data-testid=edit-debut]', hhmm(debut));
  if (fin != null) await p.fill('[data-testid=edit-fin]', hhmm(fin));
  if (commentaire != null) await p.fill('[data-testid=edit-commentaire]', commentaire);
  await p.click('[data-testid=edit-save]');
  await p.waitForSelector('[data-testid=sheet-edit]', { state: 'detached' });
  await arrived(p, id, since, (r) => (debut == null || Date.parse(r.started_at) === debut)
    && (garde == null || Date.parse(r.ended_at) === garde) && (commentaire == null || r.data.commentaire === commentaire));
  await back(p);
}

/** La même durée partout. gauche, droit : null si ce sein n'a pas servi. */
async function sameEverywhere(id, total, { gauche = null, droit = null }, label) {
  const sides = [gauche && `gauche ${gauche}`, droit && `droit ${droit}`].filter(Boolean).join(', ');
  for (const [who, { page }] of [['parent', A], ['garde', G]]) {
    const say = `${label}, ${who}`;
    await page.waitForFunction((want) => document.querySelector('[data-testid=hero]')?.textContent.replace(/\s+/g, ' ').includes(want),
      `Tétée ${total} · par`, { timeout: TIMEOUT }).catch(async () => assert.fail(`${say}, carte Repas : ${plain(await page.textContent('[data-testid=hero]'))}, attendu ${total}`));
    assert.equal(plain(await page.textContent('[data-testid=recent][data-type=tetee] .recent-text')), `Tétée · ${total}`, `${say}, dernières activités`);
    await page.click('[data-testid=voir-historique]');
    assert.equal(plain(await page.textContent(`[data-testid=tl-item][data-id="${id}"] .tl-title`)), `Tétée · ${total}, ${sides}`, `${say}, Journée`);
    await back(page);
    await page.click(who === 'parent' ? '[data-testid=hero-stats]' : '[data-testid=hero]');
    await page.waitForSelector('[data-testid=screen-stats-repas] [data-testid=stat-tetee]', { timeout: TIMEOUT });
    const stats = plain(await page.textContent('[data-testid=screen-stats-repas]'));
    assert.ok(plain(await page.textContent('[data-testid=screen-stats-repas] [data-testid=stat-tetee]')).includes(`${total}en moyenne (1 tétée)`), `${say}, moyenne : ${stats}`);
    for (const [nom, v] of [['Gauche', gauche], ['Droit', droit]]) if (v) assert.match(stats, new RegExp(`${nom}.*?${v} · 1 tétée`), `${say}, ${nom}`);
    await back(page);
  }
}

before(async () => {
  env = await setup();
  [{ id: baby }] = await rest(env.parent, `babies?household_id=eq.${TEST_HOUSEHOLD}&select=id&order=created_at&limit=1`);
  await cleanTestHousehold(env.parent, env.garde);
  A = await openApp(env, env.parent, 'A', { device: devices['iPhone 13'], prepare: jour.prepare });
  G = await openApp(env, env.garde, 'G', { device: devices['Pixel 7'], prepare: jour.prepare });
  for (const x of [A, G]) await waitRealtime(x.page);
});

beforeEach(async () => {
  await cleanTestHousehold(env.parent, env.garde);
  // Un test en échec ne laisse ni feuille ni écran ouvert au suivant.
  for (const { page } of [A, G]) for (const sel of ['.sheet-close', '[data-testid=screen-back]']) if (await page.isVisible(sel)) await page.click(sel);
  for (const x of [A, G]) await waitSettled(x.page, (events) => events.every((e) => e.deleted_at));
});

after(async () => {
  if (env?.parent) await cleanTestHousehold(env.parent, env.garde).catch(() => {});
  await env?.browser?.close();
  await env?.server?.close();
});

test('fin repoussée de 5 min : 12 → 17 min partout ; puis avancée : retour à 12 min', async () => {
  const id = await seed(at(12, 7), ['G', T0, at(12, 7)]);
  await sameEverywhere(id, '12 min', { gauche: '12 min' }, 'au départ');
  await edit(id, { fin: at(17, 7) });
  await sameEverywhere(id, '17 min', { gauche: '17 min' }, 'fin repoussée');
  const row = await onServer(id);
  assert.equal(Date.parse(row.ended_at), at(17, 7), 'cinq minutes pile, secondes gardées');
  assert.equal(Date.parse(row.data.segments[0].end), at(17, 7));
  await A.page.screenshot({ path: `${SHOTS}v40-tetee-fin-repoussee.png`, animations: 'disabled' });
  await edit(id, { fin: at(12, 7) });
  await sameEverywhere(id, '12 min', { gauche: '12 min' }, 'fin avancée');
});

test('deux seins et une pause au milieu : les minutes vont au dernier sein, la pause ne compte jamais', async () => {
  const id = await seed(at(20), ['G', T0, at(5)], ['D', at(9), at(20)]); // 4 min de pause
  await sameEverywhere(id, '16 min', { gauche: '5 min', droit: '11 min' }, 'au départ');
  await edit(id, { fin: at(25) });
  await sameEverywhere(id, '21 min', { gauche: '5 min', droit: '16 min' }, 'fin repoussée');
  await edit(id, { fin: at(7), garde: at(5) }); // dans la pause
  await sameEverywhere(id, '5 min', { gauche: '5 min' }, 'fin dans la pause');
  assert.equal(Date.parse((await onServer(id)).ended_at), at(5), 'elle finit au début de la pause');
  await edit(id, { commentaire: 'Elle a bien bu' });
  await sameEverywhere(id, '5 min', { gauche: '5 min' }, 'enregistrée de nouveau');
});

test('commentaire seul, puis début seul : les secondes ne bougent pas', async () => {
  const id = await seed(at(12, 40), ['G', T0, at(7)], ['D', at(7), at(12, 40)]);
  const before = await onServer(id);
  await edit(id, { commentaire: 'Un peu agitée' });
  const after = await onServer(id);
  assert.deepEqual([after.started_at, after.ended_at, after.data.segments], [before.started_at, before.ended_at, before.data.segments]);
  assert.equal(after.data.commentaire, 'Un peu agitée');
  await sameEverywhere(id, '13 min', { gauche: '7 min', droit: '6 min' }, 'commentaire seul');
  await edit(id, { debut: at(-2) });
  const moved = await onServer(id);
  assert.equal(Date.parse(moved.started_at), at(-2), 'deux minutes pile');
  assert.equal(moved.ended_at, before.ended_at, 'la fin ne bouge pas');
  await sameEverywhere(id, '15 min', { gauche: '9 min', droit: '6 min' }, 'début seul');
});

test('tétée abîmée avant la v40 : l\'ouvrir et l\'enregistrer suffit', async () => {
  const id = await seed(at(17), ['G', T0, at(7)], ['D', at(7), at(12)]); // fin repoussée, segment resté à 12 min
  await sameEverywhere(id, '12 min', { gauche: '7 min', droit: '5 min' }, 'abîmée');
  await edit(id);
  await sameEverywhere(id, '17 min', { gauche: '7 min', droit: '10 min' }, 'réparée');
  const row = await onServer(id);
  assert.equal(Date.parse(row.ended_at), at(17), 'son heure de fin ne change pas');
  await edit(id);
  assert.deepEqual(await onServer(id), row, 'une deuxième fois : plus rien ne change');
});

test('fin tapée avant le début : refusée, rien n\'est enregistré', async () => {
  // La veille : la « même heure le lendemain » est déjà passée, l'app l'aurait acceptée.
  const day = 24 * 60 * MIN;
  const id = await seed(at(12) - day, ['G', T0 - day, at(12) - day]);
  const before = await onServer(id);
  const p = A.page;
  await p.click('[data-testid=open-historique]');
  await p.click('[data-testid=jour-precedent]');
  await p.click(`[data-testid=tl-item][data-id="${id}"] .tl-btn`);
  await p.fill('[data-testid=edit-fin]', hhmm(at(-3)));
  await p.click('[data-testid=edit-save]');
  assert.equal(await p.textContent('[data-testid=sheet-edit] .form-error'), 'La fin doit suivre le début.');
  await p.click('.sheet-close');
  await back(p);
  assert.deepEqual(await onServer(id), before);
});

test('message de fin de tétée, « Modifier l\'heure » : arrêtée pendant une pause puis repoussée ; −5 min dans une pause', async () => {
  const p = A.page;
  const forward = (min) => A.ctx.clock.fastForward(min * MIN);
  const now = () => p.evaluate(() => Date.now());
  const start = async () => {
    await p.click('[data-testid=action-repas]');
    await p.click('[data-testid=tetee-start-G]');
    await p.waitForSelector('[data-testid=chrono-screen]');
    return p.getAttribute('[data-testid=chrono]', 'data-id');
  };
  const duration = async (id) => { const { data } = await onServer(id); return data.segments.reduce((ms, s) => ms + Date.parse(s.end) - Date.parse(s.start), 0) / MIN; };
  const near = (v, want, label) => assert.ok(Math.abs(v - want) < 0.4, `${label} : ${v} min, ${want} attendues`);

  // 10 min de sein gauche, pause, « Terminer » 6 min plus tard : elle finit à la pause.
  let id = await start();
  await forward(10);
  await p.click('[data-testid=chrono-pause]');
  await p.waitForSelector('[data-testid=chrono-resume]');
  await forward(6);
  await stopTetee(p);
  await synced(p, id);
  near(await duration(id), 10, 'arrêtée pendant la pause');
  await p.click('[data-testid=toast-time]');
  await p.fill('[data-testid=toast-time-input]', hhmm(Date.parse((await onServer(id)).ended_at) + 4 * MIN)); // en fait, elle a tété 4 min de plus
  await p.click('[data-testid=toast-time-ok]');
  await p.waitForFunction(() => /^Heure modifiée/.test(document.querySelector('[data-testid=toast-text]')?.textContent || ''));
  await synced(p, id);
  near(await duration(id), 14, 'fin repoussée');
  await p.waitForFunction(() => /Tétée 14\smin/.test(document.querySelector('[data-testid=hero]').textContent), null, { timeout: TIMEOUT });

  // Valider sans rien changer : la durée reste exactement la même.
  id = await start();
  await forward(8);
  await p.waitForTimeout(300);
  await stopTetee(p);
  await synced(p, id);
  const exact = await onServer(id);
  await p.click('[data-testid=toast-time]');
  await p.click('[data-testid=toast-time-ok]');
  await p.waitForFunction(() => /^Heure modifiée/.test(document.querySelector('[data-testid=toast-text]')?.textContent || ''));
  await synced(p, id);
  assert.deepEqual(await onServer(id), exact);

  // 6 min à gauche, 10 min de pause, 3 min à droite ; −5 min : dans la pause.
  id = await start();
  await forward(6);
  await p.click('[data-testid=chrono-pause]');
  await p.waitForSelector('[data-testid=chrono-resume]');
  const paused = await now();
  await forward(10);
  await openChrono(p);
  await p.click('[data-testid=tt-side-D]');
  await p.waitForSelector('[data-testid=tt-side-D][data-on=true]');
  await forward(3);
  await stopTetee(p);
  await p.click('[data-testid=toast-time]');
  await p.click('[data-testid=toast-shift-5]');
  await p.waitForFunction(() => /^Heure modifiée/.test(document.querySelector('[data-testid=toast-text]')?.textContent || ''));
  const said = await p.textContent('[data-testid=toast-text]'); // tout de suite : ce message ne reste que 2,5 s
  await synced(p, id);
  near(await duration(id), 6, 'fin dans la pause');
  const kept = Date.parse((await onServer(id)).ended_at);
  assert.ok(Math.abs(kept - paused) < 0.4 * MIN, 'elle finit au début de la pause');
  assert.equal(said, `Heure modifiée : ${hhmm(kept)}`, 'le message dit l\'heure vraiment gardée');
});

test('tétée passée : la même durée partout', async () => {
  const p = A.page;
  await p.click('[data-testid=action-repas]');
  await p.click('[data-testid=tetee-manuelle]');
  await p.click('[data-testid=tetee-premier-D]');
  await p.click('[data-testid=tetee-manuelle-1-plus]');  // droit 15 min
  await p.click('[data-testid=tetee-manuelle-2-moins]'); // gauche 5 min
  await p.click('[data-testid=tetee-manuelle-ok]');
  await p.waitForFunction(() => /Tétée de 20\smin notée/.test(document.querySelector('[data-testid=toast-text]')?.textContent || ''));
  const id = await p.getAttribute('[data-testid=toast]', 'data-event-id');
  await synced(p, id);
  await synced(G.page, id);
  await sameEverywhere(id, '20 min', { gauche: '5 min', droit: '15 min' }, 'tétée passée');
});
