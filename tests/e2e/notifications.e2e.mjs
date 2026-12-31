// Clea & Nous — v33 : notifications. Foyer « TEST e2e » uniquement, aucun envoi réel (push-simule.mjs).
// A et B : le parent, sur iPhone 13 (app installée) et Pixel 7 ; G : garde, Pixel 7. Dans le Google Chrome installé : le Chromium
// de Playwright n'affiche pas de notifications.
// - Réglages › Rappels : heure de début, répétition, heure de fin ;
// - réservées aux parents : la garde n'a ni le réglage ni l'essai, et le serveur refuse son abonnement ;
// - Cet appareil : désactivé par défaut, activer, essai, désactiver, refusé, Safari, déconnexion ;
// - message reçu → notification ; la nouvelle remplace l'ancienne ; un tap ouvre au bon endroit ;
// - « Donnée » revérifie : déjà notée ailleurs, pas de réseau.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, checkLayout, checkNoWhite, waitRealtime, waitLocal,
  TEST_HOUSEHOLD, TIMEOUT, SHOTS,
} from './helpers.mjs';
import { pushServer, patchConfig, deliver, shown, tap, SIMULE } from './push-simule.mjs';
import { message } from '../../supabase/functions/notifier/traitement.js';

let env, A, B, G, babyId, origin;
const push = pushServer();
const VITD = randomUUID();
const TITLE = "Vitamine D (e2e) : pas encore notée aujourd'hui";

const waitText = (page, sel, re) => page.waitForFunction(
  ([s, src]) => [...document.querySelectorAll(s)].some((el) => new RegExp(src).test((el.textContent || '').replace(/\u00a0/g, ' '))),
  [sel, re.source], { timeout: TIMEOUT });
async function until(read, ok, what) {
  const deadline = Date.now() + TIMEOUT;
  let v;
  while (Date.now() < deadline) {
    v = await read();
    if (ok(v)) return v;
    await new Promise((r) => setTimeout(r, 150));
  }
  assert.fail(`${what} : ${JSON.stringify(v)}`);
}
/** Abonnements d'un compte de test (table simulée ou vraie). */
const subs = async (session) => (SIMULE ? push.rows.filter((r) => r.user_id === session.user.id)
  : rest(session, 'push_subscriptions?select=household_id,user_id,device_id,endpoint'));
const meds = () => rest(env.parent, `events?household_id=eq.${TEST_HOUSEHOLD}&type=eq.medicament&deleted_at=is.null&select=id,data,created_by`);
const settings = async (page) => {
  await page.click('[data-testid=open-reglages]');
  await page.waitForSelector('[data-testid=notifications][data-state]', { timeout: TIMEOUT });
};
const back = (page) => page.click('[data-testid=screen-back]');
const state = (page) => page.getAttribute('[data-testid=notifications]', 'data-state');
const activate = async (page) => {
  await page.click('[data-testid=notif-activer]');
  await page.waitForSelector('[data-testid=notifications][data-state=oui]', { timeout: TIMEOUT });
};
/** Ce que la fonction « notifier » enverrait pour ce rappel ou ce RDV. */
const vit = (h) => message({ titre: TITLE, texte: `Rappel de ${h} · 1 goutte`, tag: `rappel-${VITD}`, ouvrir: `rappel:${VITD}` });
const insertEvent = (session, type, at, data) => {
  const id = randomUUID();
  return restWrite(session, 'POST', 'events', { id, household_id: TEST_HOUSEHOLD, baby_id: babyId, type, started_at: new Date(at).toISOString(), data }).then(() => id);
};
const cleanSubs = async () => {
  if (!SIMULE) for (const s of [env.parent, env.garde]) await restWrite(s, 'DELETE', `push_subscriptions?user_id=eq.${s.user.id}`);
};

before(async () => {
  env = await setup('chrome', patchConfig);
  origin = new URL(env.server.url).origin;
  await cleanTestHousehold(env.parent, env.garde);
  await cleanSubs();
  [{ id: babyId }] = await rest(env.parent, `babies?household_id=eq.${TEST_HOUSEHOLD}&select=id&order=created_at`);
  await restWrite(env.parent, 'DELETE', `reminders?household_id=eq.${TEST_HOUSEHOLD}`);
  // Heure de début 00:00 : le bandeau est là toute la journée. Aucune répétition une fois la migration passée :
  // le vrai pg_cron n'a donc rien à envoyer à ces faux abonnements pendant le test.
  await restWrite(env.parent, 'POST', 'reminders', {
    id: VITD, household_id: TEST_HOUSEHOLD, baby_id: babyId, label: 'Vitamine D (e2e)', dose: '1 goutte', time_of_day: '00:00', active: true,
    ...(SIMULE ? {} : { repeat_hours: 0 }),
  });
  A = await openApp(env, env.parent, 'A', { device: devices['iPhone 13'], serviceWorkers: 'allow', prepare: push.prepare({ origin }) });
  B = await openApp(env, env.parent, 'B', { device: devices['Pixel 7'], serviceWorkers: 'allow', prepare: push.prepare({ origin, installed: false }) });
  G = await openApp(env, env.garde, 'G', { device: devices['Pixel 7'], serviceWorkers: 'allow', prepare: push.prepare({ origin, installed: false }) });
  for (const x of [A, B, G]) { x.page.setDefaultTimeout(8000); await waitRealtime(x.page); }
});

after(async () => {
  if (env?.parent) {
    await cleanTestHousehold(env.parent, env.garde).catch(() => {});
    await cleanSubs().catch(() => {});
    await restWrite(env.parent, 'DELETE', `reminders?household_id=eq.${TEST_HOUSEHOLD}`).catch(() => {});
  }
  await env?.browser?.close();
  await env?.server?.close();
});

test('Réglages › Rappels : 08:00, toutes les 2 h, jusqu\'à 22:00 par défaut ; réglable ; fin après le début', async () => {
  const p = A.page;
  await settings(p);
  await p.click('[data-testid=reg-rappel-ajouter]');
  await p.waitForSelector('[data-testid=sheet-rappel]');
  assert.deepEqual([await p.inputValue('[data-testid=rappel-heure]'), await p.inputValue('[data-testid=rappel-fin]')], ['08:00', '22:00']);
  assert.equal(await p.getAttribute('[data-testid^=rappel-repeter-][aria-pressed=true]', 'data-value'), '2');
  const preview = () => p.textContent('[data-testid=rappel-apercu]');
  assert.match(await preview(), /^Notification à 08:00, 10:00, 12:00… 22:00, tant que rien n'est noté/);
  await checkLayout(p, 'feuille Rappel (iPhone 13)');
  await p.screenshot({ path: `${SHOTS}iphone-13-jour-rappel-repetition.png`, animations: 'disabled' });

  const repeat = (h) => p.click(`[data-testid=rappel-repeter-${h}]`);
  const chosen = () => p.getAttribute('[data-testid^=rappel-repeter-][aria-pressed=true]', 'data-value');
  await repeat(0);
  assert.equal(await p.isVisible('[data-testid=rappel-fin]'), false);
  assert.match(await preview(), /^Notification à 08:00, tant/);
  await repeat(3);
  await p.fill('[data-testid=rappel-fin]', '19:00');
  assert.match(await preview(), /^Notification à 08:00, 11:00, 14:00, 17:00, tant/);
  await p.fill('[data-testid=rappel-libelle]', 'Fer (e2e)');
  await p.fill('[data-testid=rappel-fin]', '07:00');
  await p.click('[data-testid=rappel-enregistrer]');
  await waitText(p, '[data-testid=rappel-statut]', /L'heure de fin doit être après/);
  await p.fill('[data-testid=rappel-fin]', '19:00');
  await p.click('[data-testid=rappel-enregistrer]');
  await p.waitForSelector('[data-testid=sheet-rappel]', { state: 'detached', timeout: TIMEOUT });
  await waitText(p, '[data-testid=reg-rappel]', /Fer \(e2e\).*chaque jour à 08:00, puis toutes les 3 h jusqu'à 19:00/);
  // Rouvert : les mêmes valeurs. Puis désactivé : il ne gêne pas la suite.
  await p.locator('[data-testid=reg-rappel]').filter({ hasText: 'Fer (e2e)' }).click();
  await p.waitForSelector('[data-testid=rappel-desactiver]');
  assert.equal(await p.inputValue('[data-testid=rappel-fin]'), '19:00');
  assert.equal(await chosen(), '3');
  await p.click('[data-testid=rappel-desactiver]');
  await p.waitForSelector('[data-testid=sheet-rappel]', { state: 'detached', timeout: TIMEOUT });
  await back(p);
});

test('garde : ni « Notifications sur ce téléphone » ni essai ; le bandeau de rappel reste ; abonnement refusé', async () => {
  const p = G.page;
  await p.waitForSelector(`[data-testid=reminder-banner][data-id="${VITD}"]`, { timeout: TIMEOUT });
  await p.click('[data-testid=open-reglages]');
  await p.waitForSelector('[data-testid=signout]', { timeout: TIMEOUT });
  for (const id of ['notifications', 'notif-activer', 'notif-essai']) assert.equal(await p.locator(`[data-testid=${id}]`).count(), 0, id);
  assert.doesNotMatch(await p.textContent('[data-testid=screen-reglages]'), /notification/i);
  await checkLayout(p, 'réglages de la garde (Pixel 7)');
  await back(p);
  // Même en passant par-dessus l'app, le serveur refuse (vrais droits : après la migration seulement).
  if (!SIMULE) {
    await assert.rejects(restWrite(env.garde, 'POST', 'push_subscriptions', {
      household_id: TEST_HOUSEHOLD, user_id: env.garde.user.id, device_id: randomUUID(),
      endpoint: `https://fcm.googleapis.com/fcm/send/e2e-${randomUUID()}`, p256dh: 'A'.repeat(87), auth: 'b'.repeat(22),
    }), /→ 403 .*42501/);
  }
});

test('Cet appareil : désactivé par défaut ; activer, essai, désactiver, un téléphone à la fois', async () => {
  const deviceOf = (x) => x.page.evaluate(() => localStorage.getItem('clea-et-nous-appareil'));
  const rowOf = async (x) => { const id = await deviceOf(x); return (await subs(env.parent)).filter((r) => r.device_id === id); };
  for (const [x, name] of [[A, 'iphone-13'], [B, 'pixel-7']]) {
    const p = x.page;
    await settings(p);
    assert.equal(await state(p), 'non', name);
    assert.equal((await rowOf(x)).length, 0);
    await p.locator('[data-testid=notifications]').scrollIntoViewIfNeeded();
    await activate(p);
    const [row] = await until(() => rowOf(x), (r) => r.length === 1, 'abonnement enregistré');
    assert.equal(row.user_id, env.parent.user.id);
    assert.equal(row.household_id, TEST_HOUSEHOLD);
    assert.match(row.endpoint, /^https:\/\/fcm\.googleapis\.com\/fcm\/send\/e2e-/);
    await p.click('[data-testid=notif-essai]');
    await waitText(p, '[data-testid=notif-statut]', /Essai envoyé/);
    assert.deepEqual(push.trials.at(-1), { user: env.parent.user.id, appareil: row.device_id }, 'ce téléphone, ce compte');
    await checkLayout(p, `notifications activées (${name})`);
    await p.screenshot({ path: `${SHOTS}${name}-jour-notifications.png`, animations: 'disabled' });
  }
  // Adresse expirée : une neuve est prise, et l'essai repart tout seul.
  push.answer((n) => (n === 3 ? { status: 200, body: { ok: false, erreur: 'expire' } } : { status: 200, body: { ok: true } }));
  const idB = await deviceOf(B);
  const [{ endpoint: old }] = await rowOf(B);
  if (SIMULE) push.rows.splice(push.rows.findIndex((r) => r.device_id === idB), 1); // ce que fait la fonction
  else await restWrite(env.parent, 'DELETE', `push_subscriptions?device_id=eq.${idB}`);
  await B.page.click('[data-testid=notif-essai]');
  await until(() => push.trials.length, (n) => n === 4, 'deuxième envoi');
  await waitText(B.page, '[data-testid=notif-statut]', /Essai envoyé/);
  const [renewed] = await rowOf(B);
  assert.notEqual(renewed.endpoint, old, 'une nouvelle adresse');
  // Refus du service : dit tel quel.
  push.answer(() => ({ status: 200, body: { ok: false, erreur: 'service', statut: 403 } }));
  await B.page.click('[data-testid=notif-essai]');
  await waitText(B.page, '[data-testid=notif-statut]', /a refusé l'essai \(403\)/);
  push.answer(null);

  await B.page.click('[data-testid=notif-desactiver]');
  await B.page.waitForSelector('[data-testid=notifications][data-state=non]', { timeout: TIMEOUT });
  assert.equal((await rowOf(B)).length, 0);
  assert.equal((await rowOf(A)).length, 1, 'l\'autre téléphone reste abonné');
  await activate(B.page);
  for (const x of [A, B]) await back(x.page);
});

test('message reçu : notification affichée ; la nouvelle remplace l\'ancienne du même rappel ; message illisible', async () => {
  const p = B.page;
  await deliver(p, vit('08:00'));
  await until(() => shown(p), (n) => n.length === 1, 'première notification');
  await deliver(p, vit('10:00'));
  await until(() => shown(p), (n) => n.length === 1 && n[0].texte.includes('10:00'), 'remplacée');
  assert.deepEqual(await shown(p), [{ titre: TITLE, texte: 'Rappel de 10:00 · 1 goutte', tag: `rappel-${VITD}`, ouvrir: `rappel:${VITD}` }]);
  // Sans data (Safari peut ne pas la transmettre) : la destination vient de l'adresse.
  const { data, ...bare } = vit('12:00').notification;
  await deliver(p, { web_push: 8030, notification: bare });
  await until(() => shown(p), (n) => n.length === 1 && n[0].texte.includes('12:00') && n[0].ouvrir === `rappel:${VITD}`, 'destination retrouvée');
  await deliver(p, 'illisible');
  await until(() => shown(p), (n) => n.some((x) => x.titre === 'Clea & Nous'), 'notification générique');
  await p.evaluate(async () => { for (const n of await (await navigator.serviceWorker.ready).getNotifications({ tag: 'clea-et-nous' })) n.close(); });
});

test('un tap ouvre le rappel ; « Donnée » l\'enregistre ; la notification disparaît sur l\'autre téléphone', async () => {
  await deliver(A.page, vit('10:00'));
  await until(() => shown(A.page), (n) => n.length === 1, 'notification sur l\'autre téléphone');
  const p = B.page;
  // « Pas encore » a replié la ligne : toucher la notification la rouvre, en plus de la feuille.
  const line = `[data-testid=reminder-banner][data-id="${VITD}"]`;
  await p.click(`${line} [data-testid=reminder-later]`);
  await p.waitForSelector(line, { state: 'detached' });
  await p.waitForSelector('[data-testid=reminder-pill]:not([hidden])');
  assert.equal((await shown(p)).length, 1, '« Pas encore » ne touche pas aux notifications');
  await tap(B.ctx);
  await p.waitForSelector('[data-testid=sheet-rappel-du-jour]', { timeout: TIMEOUT });
  assert.equal(await p.locator(line).count(), 1, 'la ligne est revenue');
  assert.equal(await p.locator('[data-testid=reminder-pill]:not([hidden])').count(), 0);
  await waitText(p, '[data-testid=rappel-etat]', /Pas encore notée aujourd'hui\./);
  assert.equal((await shown(p)).length, 0, 'la notification touchée est fermée');
  await checkLayout(p, 'rappel ouvert par une notification (Pixel 7)');
  await p.screenshot({ path: `${SHOTS}pixel-7-jour-rappel-notification.png`, animations: 'disabled' });
  await p.click('[data-testid=rappel-donnee]');
  const [row] = await until(meds, (r) => r.length === 1, 'prise enregistrée');
  assert.equal(row.data.reminder_id, VITD);
  assert.equal(row.created_by, env.parent.user.id);
  await until(() => shown(A.page), (n) => n.length === 0, 'plus vraie : retirée de l\'autre téléphone');
});

test('notification restée à l\'écran : le tap dit « Déjà notée », et demande avant une 2e prise', async () => {
  const p = A.page;
  await deliver(p, vit('12:00')); // partie juste avant la prise
  await until(() => shown(p), (n) => n.length === 1, 'notification');
  await tap(A.ctx);
  await p.waitForSelector('[data-testid=sheet-rappel-du-jour]', { timeout: TIMEOUT });
  await waitText(p, '[data-testid=rappel-etat]', /Déjà notée à \d{2}:\d{2} par Parent test\./);
  await p.click('[data-testid=rappel-2e-prise]');
  await waitText(p, '[data-testid=dose-warning]', /déjà notée à \d{2}:\d{2} par Parent test\. En ajouter une deuxième \?/);
  await checkLayout(p, 'déjà notée (iPhone 13)');
  await p.click('[data-testid=dose-cancel]');
  await p.waitForSelector('[data-testid=sheet-dose]', { state: 'detached' });
  assert.equal((await meds()).length, 1);
});

test('prise notée ailleurs pendant que ce téléphone n\'a pas de Realtime : « Donnée » la voit quand même', async () => {
  await cleanTestHousehold(env.parent, env.garde);
  const banner = `[data-testid=reminder-banner][data-id="${VITD}"]`;
  await A.page.waitForSelector(banner, { timeout: TIMEOUT });
  // Le téléphone ne reçoit plus rien tout seul ; il ne le saura qu'en demandant au serveur.
  await A.page.evaluate(async () => { const { supabase } = await import('./js/auth.js'); await supabase.removeAllChannels(); });
  await insertEvent(env.garde, 'medicament', Date.now() - 60_000, { nom: 'Vitamine D (e2e)', reminder_id: VITD });
  await A.page.click(`${banner} [data-testid=reminder-give]`);
  await waitText(A.page, '[data-testid=dose-warning]', /déjà notée à \d{2}:\d{2} par Garde test/);
  await A.page.click('[data-testid=dose-cancel]');
  assert.equal((await meds()).length, 1);
});

test('pas de réseau : « Donnée » prévient qu\'elle n\'a pas pu vérifier', async () => {
  await cleanTestHousehold(env.parent, env.garde);
  const banner = `[data-testid=reminder-banner][data-id="${VITD}"]`;
  await G.page.waitForSelector(banner, { timeout: TIMEOUT });
  await G.ctx.setOffline(true);
  try {
    await G.page.click(`${banner} [data-testid=reminder-give]`);
    await waitText(G.page, '[data-testid=dose-warning]', /Pas de réseau : .* peut-être déjà été notée sur un autre téléphone/);
    await G.page.click('[data-testid=dose-cancel]');
    await G.page.waitForSelector('[data-testid=sheet-dose]', { state: 'detached' });
    await G.page.waitForSelector(banner);
    await G.page.click(`${banner} [data-testid=reminder-give]`);
    await G.page.click('[data-testid=dose-confirm]');
    await G.page.waitForSelector(banner, { state: 'detached', timeout: TIMEOUT });
  } finally { await G.ctx.setOffline(false); }
  await until(meds, (r) => r.length === 1, 'envoyée au retour du réseau');
});

test('RDV : un tap ouvre le calendrier à son jour ; supprimé entre-temps, l\'app le dit', async () => {
  const at = Date.now() + 26 * 3_600_000;
  const id = await insertEvent(env.parent, 'rdv', at, { categorie: 'pediatre', notes: 'NOTE' });
  const rdv = message({ titre: 'Demain 10:30 · RDV pédiatre', tag: `rdv-${id}`, ouvrir: `rdv:${id}` });
  const p = B.page;
  // Attente nécessaire à cause d'un VRAI défaut de l'app, pas d'une lenteur du test : tidyNotifications (js/push.js)
  // ferme la notification d'un RDV que ce téléphone n'a pas encore reçu, comme s'il était supprimé.
  // Noté dans CLAUDE.md, « À corriger (v41) ». Une fois corrigé : retirer cette attente, et tester ce cas.
  await waitLocal(p, id);
  await deliver(p, rdv);
  await until(() => shown(p), (n) => n.length === 1, 'notification du RDV');
  await tap(B.ctx);
  await p.waitForSelector('[data-testid=screen-calendrier]', { timeout: TIMEOUT });
  const day = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'long' }).format(at);
  await waitText(p, '[data-testid=cal-jour]', new RegExp(`${day}[\\s\\S]*[Pp]édiatre`));
  await back(p);

  await deliver(p, rdv);
  await until(() => shown(p), (n) => n.length === 1, 'notification de nouveau');
  // Gardée à l'écran : la suppression doit être lue sur le serveur au moment du tap.
  await p.evaluate(async () => { const { supabase } = await import('./js/auth.js'); await supabase.removeAllChannels(); });
  await restWrite(env.parent, 'PATCH', `events?id=eq.${id}`, { deleted_at: new Date().toISOString() });
  await tap(B.ctx);
  await waitText(p, '[data-testid=notice]', /Ce rendez-vous a été supprimé/);
});

test('app fermée : ouverte par l\'adresse de la notification, une seule fois ; adresse inconnue ignorée', async () => {
  const p = await B.ctx.newPage();
  await p.goto(`${env.server.url}?ouvrir=${encodeURIComponent(`rappel:${VITD}`)}`);
  await p.waitForSelector('[data-testid=sheet-rappel-du-jour]', { timeout: TIMEOUT });
  assert.equal(new URL(p.url()).search, '', 'un rechargement ne la rejoue pas');
  await p.goto(`${env.server.url}?ouvrir=${encodeURIComponent('https://exemple.invalid/')}`);
  await p.waitForSelector('[data-testid=home]', { timeout: TIMEOUT });
  assert.equal(await p.locator('[data-testid=sheet-rappel-du-jour]').count(), 0);
  // iOS ouvre parfois la page d'accueil sans l'adresse : la destination attend dans le cache.
  await p.evaluate(async (ouvrir) => {
    const c = await caches.open('clea-et-nous-a-ouvrir');
    await c.put('./a-ouvrir', new Response(JSON.stringify({ ouvrir, at: Date.now() })));
  }, `rappel:${VITD}`);
  await p.goto(env.server.url);
  await p.waitForSelector('[data-testid=sheet-rappel-du-jour]', { timeout: TIMEOUT });
  await p.close();
});

test('notifications refusées, iPhone dans Safari : l\'app dit quoi faire ; nuit sans blanc', async () => {
  const D = await openApp(env, env.parent, 'D', { device: devices['Pixel 7'], theme: 'nuit', serviceWorkers: 'allow', prepare: push.prepare({ origin, permission: 'refuse', installed: false }) });
  await settings(D.page);
  assert.equal(await state(D.page), 'non');
  await checkNoWhite(D.page, 'Réglages, notifications (nuit)');
  await D.page.click('[data-testid=notif-activer]');
  await D.page.waitForSelector('[data-testid=notifications][data-state=bloque]', { timeout: TIMEOUT });
  await waitText(D.page, '[data-testid=notif-statut]', /Notifications refusées/);
  await D.ctx.close();
  const S = await openApp(env, env.parent, 'S', { device: devices['iPhone 13'], serviceWorkers: 'allow', prepare: push.prepare({ origin, installed: false }) });
  await settings(S.page);
  assert.equal(await state(S.page), 'installer');
  await waitText(S.page, '[data-testid=notif-etat]', /depuis l'écran d'accueil/);
  await S.ctx.close();
});

test('déconnexion : ce téléphone est désabonné, ses notifications retirées', async () => {
  const p = B.page;
  assert.equal((await subs(env.parent)).length, 2);
  await deliver(p, vit('14:00'));
  await until(() => shown(p), (n) => n.length === 1, 'notification');
  // Dernier test : la session du parent ne sert plus ensuite qu'au nettoyage.
  await settings(p);
  await p.click('[data-testid=signout]');
  await p.waitForSelector('[data-testid=home]', { state: 'detached', timeout: TIMEOUT });
  await until(() => subs(env.parent), (r) => r.length === 1, 'cet abonnement retiré, pas l\'autre');
  assert.equal(await p.evaluate(() => localStorage.getItem('e2e-abonnement')), null, 'désabonné auprès du navigateur');
  assert.equal((await shown(p)).length, 0);
});
