// Clea & Nous — phase 5 : mode garde, historique, réglages, raccourcis, vibration.
// P = compte parent de test, G = compte garde de test. Foyer « TEST e2e » uniquement.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, waitStatus, waitRealtime, waitLocal,
  localEvent, localEvents, recordPipi, recordBiberon, checkLayout, checkNoWhite, checkNoDisclaimer, openChrono, stopTetee, TEST_HOUSEHOLD, TIMEOUT, SHOTS,
} from './helpers.mjs';

let env, P, G;
let original; // réglages du foyer de test, restaurés à la fin

before(async () => {
  env = await setup();
  await cleanTestHousehold(env.parent);
  const [hh] = await rest(env.parent, `households?select=night_start,night_end,feeding_alert_hours&id=eq.${TEST_HOUSEHOLD}`);
  const [baby] = await rest(env.parent, `babies?select=id,birth_at,birth_weight_g,birth_length_cm&household_id=eq.${TEST_HOUSEHOLD}`);
  const [me] = await rest(env.parent, `household_members?select=display_name&user_id=eq.${env.parent.user.id}`);
  original = { hh, baby, displayName: me.display_name };
  P = await openApp(env, env.parent, 'P', { device: devices['Pixel 7'] });
  G = await openApp(env, env.garde, 'G', { device: devices['iPhone 13'] });
  for (const x of [P, G]) await waitRealtime(x.page);
});

after(async () => {
  if (env?.parent && original) {
    await cleanTestHousehold(env.parent).catch(() => {});
    const { id, ...babyFields } = original.baby;
    await restWrite(env.parent, 'PATCH', `households?id=eq.${TEST_HOUSEHOLD}`, original.hh).catch(() => {});
    await restWrite(env.parent, 'PATCH', `babies?id=eq.${id}`, babyFields).catch(() => {});
    await restWrite(env.parent, 'PATCH', `household_members?household_id=eq.${TEST_HOUSEHOLD}&user_id=eq.${env.parent.user.id}`,
      { display_name: original.displayName }).catch(() => {});
  }
  await env?.browser?.close();
  await env?.server?.close();
});

const testids = (page, sel) => page.$$eval(sel, (els) => els.map((e) => e.dataset.testid));

test('garde : barre Biberon / Couche / Dodo / +, ni Tétée ni réglages du foyer', async () => {
  assert.deepEqual(await testids(G.page, '.actionbar .action'),
    ['action-biberon', 'action-couche', 'action-dodo', 'action-plus']);
  assert.deepEqual(await testids(P.page, '.actionbar .action'),
    ['action-tetee', 'action-biberon', 'action-couche', 'action-dodo', 'action-plus']);

  await G.page.click('[data-testid=action-plus]');
  assert.deepEqual(await testids(G.page, '[data-testid=sheet-plus] .menu button'), ['plus-croissance', 'plus-note', 'plus-souvenir', 'plus-journal', 'plus-sante', 'plus-historique']);
  // Santé (bloc A) : la garde saisit aussi température, médicament, RDV et soins.
  assert.deepEqual(await testids(G.page, '[data-testid=sheet-plus] .tile'),
    ['sante-temperature', 'sante-medicament', 'sante-rdv', 'soin-bain', 'soin-cordon', 'soin-ongles']);
  await G.page.click('.sheet-close');
  await P.page.click('[data-testid=action-plus]');
  assert.deepEqual(await testids(P.page, '[data-testid=sheet-plus] .menu button'),
    ['plus-tirage', 'plus-tetee-passee', 'plus-croissance', 'plus-note', 'plus-souvenir', 'plus-journal', 'plus-sante', 'plus-historique']);
  await P.page.click('.sheet-close');

  // Le bouton rond « réglages » de la garde n'ouvre que l'affichage de son téléphone.
  assert.equal(await G.page.getAttribute('[data-testid=open-reglages]', 'aria-label'), 'Affichage');
  await G.page.click('[data-testid=open-reglages]');
  await G.page.waitForSelector('[data-testid=screen-reglages] [data-testid=theme-auto]');
  assert.equal(await G.page.locator('[data-testid=reg-enregistrer], [data-testid=reg-alerte]').count(), 0);
  assert.equal(await G.page.textContent('.screen-title'), 'Cet appareil');
  await G.page.screenshot({ path: `${SHOTS}iphone-13-jour-garde-appareil.png`, animations: 'disabled' });
  await G.page.click('[data-testid=screen-back]');
});

test('garde : « Dernier repas » à la place du prochain sein, chrono sans commandes', async () => {
  await P.page.click('[data-testid=action-tetee]');
  await P.page.click('[data-testid=tetee-start-G]');
  await G.page.waitForSelector('[data-testid=chrono]', { timeout: TIMEOUT });
  await openChrono(G.page);
  await G.page.waitForSelector('[data-testid=chrono-readonly]', { state: 'visible' });
  assert.equal(await G.page.isVisible('[data-testid=chrono-stop]'), false, 'la garde ne pilote pas la tétée');
  assert.ok(await G.page.isDisabled('[data-testid=tt-side-D]'));
  assert.equal(await G.page.getAttribute('body', 'data-wakelock'), 'off');
  await stopTetee(P.page);
  // L'écran de la garde se referme tout seul à la fin de la tétée.
  await G.page.waitForSelector('[data-testid=screen-tetee]', { state: 'detached', timeout: TIMEOUT });

  await G.page.waitForSelector('[data-testid=hero]', { timeout: TIMEOUT });
  await P.page.waitForSelector('[data-testid=next-breast]');
  assert.match(await G.page.textContent('[data-testid=hero]'), /Dernier repas/);
  assert.equal(await G.page.locator('[data-testid=next-breast]').count(), 0);
  await G.page.screenshot({ path: `${SHOTS}iphone-13-jour-garde.png`, animations: 'disabled' });
  await checkLayout(G.page, 'accueil garde');
});

test('garde : ne peut ni modifier ni supprimer une saisie d\'un parent', async () => {
  const parentId = await recordPipi(P.page);
  await waitLocal(G.page, parentId);
  const ownId = await recordBiberon(G.page, 60);
  await waitLocal(P.page, ownId);

  await G.page.click('[data-testid=action-plus]');
  await G.page.click('[data-testid=plus-historique]');
  await G.page.waitForSelector(`[data-testid=tl-item][data-id="${parentId}"]`);
  assert.equal(await G.page.getAttribute(`[data-testid=tl-item][data-id="${parentId}"]`, 'data-editable'), 'false');
  assert.equal(await G.page.getAttribute(`[data-testid=tl-item][data-id="${ownId}"]`, 'data-editable'), 'true');
  await G.page.screenshot({ path: `${SHOTS}iphone-13-jour-historique-garde.png`, animations: 'disabled' });

  // Saisie du parent : lecture seule, aucun bouton Supprimer.
  await G.page.click(`[data-testid=tl-item][data-id="${parentId}"] button`);
  await G.page.waitForSelector('[data-testid=edit-readonly]');
  assert.equal(await G.page.locator('[data-testid=edit-delete]').count(), 0);
  await G.page.click('.sheet-close');

  // Même en contournant l'interface, le serveur refuse (RLS) : la ligne reste intacte.
  await restWrite(env.garde, 'PATCH', `events?id=eq.${parentId}`, { deleted_at: new Date().toISOString() });
  const [row] = await rest(env.parent, `events?select=deleted_at&id=eq.${parentId}`);
  assert.equal(row.deleted_at, null, 'la saisie du parent n\'est pas supprimée');

  // Sa propre saisie : suppression avec confirmation.
  await G.page.click(`[data-testid=tl-item][data-id="${ownId}"] button`);
  await G.page.click('[data-testid=edit-delete]');   // le dialogue de confirmation est accepté
  await waitLocal(G.page, ownId, false);
  await waitLocal(P.page, ownId, false);
  await G.page.click('[data-testid=screen-back]');
  await G.page.waitForSelector('[data-testid=screen-historique]', { state: 'detached' });
});

/** Attend une condition sur les events locaux d'une page. */
async function waitEvent(page, pred, what) {
  const deadline = Date.now() + TIMEOUT;
  while (Date.now() < deadline) {
    const e = (await localEvents(page)).find(pred);
    if (e) return e;
    await page.waitForTimeout(150);
  }
  assert.fail(`${what} : introuvable après ${TIMEOUT} ms`);
}

test('garde : note libre à −10 min, visible dans la journée du parent', async () => {
  const before = Date.now();
  await G.page.click('[data-testid=action-plus]');
  await G.page.click('[data-testid=plus-note]');
  assert.equal(await G.page.isDisabled('[data-testid=note-save]'), true, 'note vide : bouton désactivé');
  await G.page.fill('[data-testid=note-texte]', 'Premier sourire au réveil');
  await G.page.click('[data-testid=when-10]');
  await G.page.screenshot({ path: `${SHOTS}iphone-13-jour-note.png`, animations: 'disabled' });
  await checkLayout(G.page, 'note');
  await G.page.click('[data-testid=note-save]');
  await G.page.waitForSelector('[data-testid=toast-text]:has-text("Note enregistrée")');

  const note = await waitEvent(P.page, (e) => e.type === 'note' && e.data?.texte === 'Premier sourire au réveil', 'note');
  assert.equal(note.created_by, env.garde.user.id);
  const ago = before - Date.parse(note.started_at);
  assert.ok(ago > 9 * 60_000 && ago < 11 * 60_000, `note à −10 min (écart ${ago} ms)`);

  await P.page.click('[data-testid=open-historique]');
  const sel = `[data-testid=tl-item][data-id="${note.id}"]`;
  await P.page.waitForSelector(`${sel} [data-testid=tl-note]`);
  assert.equal(await P.page.textContent(`${sel} [data-testid=tl-note]`), 'Premier sourire au réveil');
  assert.match(await P.page.textContent(sel), /par Garde test/);

  // Le parent ouvre la note (lecture), puis la corrige
  await P.page.click(`${sel} .tl-btn`);
  await P.page.waitForSelector('[data-testid=note-complete]');
  await P.page.click('[data-testid=note-modifier]');
  await P.page.fill('[data-testid=edit-note-texte]', 'Premier vrai sourire');
  await P.page.click('[data-testid=edit-save]');
  await waitEvent(G.page, (e) => e.id === note.id && e.data?.texte === 'Premier vrai sourire', 'note corrigée');
  await P.page.click('[data-testid=screen-back]');
});

test('commentaires : la garde commente la saisie d\'un parent, le parent l\'efface', async () => {
  const pipi = await recordPipi(P.page);
  await waitLocal(G.page, pipi);

  await G.page.click('[data-testid=open-historique]');
  const sel = `[data-testid=tl-item][data-id="${pipi}"]`;
  await G.page.click(`${sel} button`);
  await G.page.waitForSelector('[data-testid=edit-readonly]');
  await G.page.fill('[data-testid=edit-commentaire]', 'Un peu irritée, crème mise');
  await G.page.click('[data-testid=edit-comment-save]');
  await G.page.waitForSelector(`${sel} [data-testid=tl-comment]`);
  await G.page.screenshot({ path: `${SHOTS}iphone-13-jour-commentaire.png`, animations: 'disabled' });

  // Arrivé chez le parent ; sur le serveur, seul le commentaire a changé
  await waitEvent(P.page, (e) => e.id === pipi && e.data?.commentaire === 'Un peu irritée, crème mise', 'commentaire');
  const [row] = await rest(env.parent, `events?select=data,deleted_at&id=eq.${pipi}`);
  assert.deepEqual(row.data, { pipi: true, caca: false, commentaire: 'Un peu irritée, crème mise' });

  // Le parent retire le commentaire depuis sa journée
  await P.page.click('[data-testid=open-historique]');
  await P.page.click(`${sel} button`);
  assert.equal(await P.page.inputValue('[data-testid=edit-commentaire]'), 'Un peu irritée, crème mise');
  await P.page.fill('[data-testid=edit-commentaire]', '');
  await P.page.click('[data-testid=edit-save]');
  await G.page.waitForSelector(`${sel} [data-testid=tl-comment]`, { state: 'detached', timeout: TIMEOUT });
  for (const x of [P, G]) await x.page.click('[data-testid=screen-back]');
});

test('parent : modifier une saisie depuis l\'historique, supprimer puis annuler', async () => {
  const id = await recordBiberon(P.page, 90, 'infantile');
  await P.page.click('[data-testid=voir-historique]');
  await P.page.click(`[data-testid=tl-item][data-id="${id}"] button`);
  await P.page.fill('[data-testid=edit-ml]', '110');
  await P.page.click('[data-testid=edit-lait-maternel]');
  const tenMinAgo = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' })
    .format(new Date(Date.now() - 10 * 60_000));
  await P.page.fill('[data-testid=edit-debut]', tenMinAgo);
  await P.page.screenshot({ path: `${SHOTS}pixel-7-jour-modifier.png`, animations: 'disabled' });
  await checkLayout(P.page, 'modifier');
  await P.page.click('[data-testid=edit-save]');

  await P.page.waitForFunction((i) => /110 ml, lait maternel/.test(
    document.querySelector(`[data-testid=tl-item][data-id="${i}"]`)?.textContent || ''), id);
  await waitStatus(P.page, 'Synchronisé');
  const [row] = await rest(env.parent, `events?select=data,started_at&id=eq.${id}`);
  assert.deepEqual(row.data, { ml: 110, lait: 'maternel' });
  assert.ok(Math.abs(Date.parse(row.started_at) - (Date.now() - 10 * 60_000)) < 2 * 60_000);

  // Suppression (confirmée), puis « Annuler » dans le toast
  await P.page.click(`[data-testid=tl-item][data-id="${id}"] button`);
  await P.page.click('[data-testid=edit-delete]');
  await P.page.waitForSelector(`[data-testid=tl-item][data-id="${id}"]`, { state: 'detached' });
  await P.page.click('[data-testid=toast-undo]');
  await P.page.waitForSelector(`[data-testid=tl-item][data-id="${id}"]`);

  // Jours calendaires : hier, puis retour ; pas de jour futur
  assert.equal(await P.page.isDisabled('[data-testid=jour-suivant]'), true);
  const waitTitle = (txt) => P.page.waitForFunction((x) => document.querySelector('.screen-title')?.textContent === x, txt);
  await P.page.click('[data-testid=jour-precedent]');
  await waitTitle('Hier');
  await P.page.click('[data-testid=jour-suivant]');
  await waitTitle("Aujourd'hui");
  await P.page.screenshot({ path: `${SHOTS}pixel-7-jour-historique.png`, animations: 'disabled' });
  await checkLayout(P.page, 'historique');

  // Le geste « retour » d'Android ferme l'écran
  await P.page.goBack();
  await P.page.waitForSelector('[data-testid=screen-historique]', { state: 'detached' });
  await P.page.waitForSelector('[data-testid=home]');
});

test('parent : réglages (fiche, plage nuit, alerte, prénom), sans mention médicale', async () => {
  await P.page.click('[data-testid=open-reglages]');
  await P.page.waitForSelector('[data-testid=screen-reglages]');
  await checkNoDisclaimer(P.page, 'réglages');

  await P.page.fill('[data-testid=reg-naissance]', '2026-12-01T03:25');
  // Poids en kilos, virgule française : 32,5 kg est refusé, 3,25 devient « 3,250 ».
  await P.page.fill('[data-testid=reg-poids]', '32,5');
  await P.page.click('[data-testid=reg-enregistrer]');
  await P.page.waitForFunction(() => /0,300 et 7,000 kg/.test(document.querySelector('[data-testid=reg-statut]')?.textContent || ''));
  await P.page.fill('[data-testid=reg-poids]', '3,25');
  await P.page.locator('[data-testid=reg-poids]').blur();
  assert.equal(await P.page.inputValue('[data-testid=reg-poids]'), '3,250');
  // Taille de naissance : 80 cm est refusé (35 – 65 cm), 49,5 à la virgule est accepté.
  await P.page.fill('[data-testid=reg-taille]', '80');
  await P.page.click('[data-testid=reg-enregistrer]');
  await P.page.waitForFunction(() => document.querySelector('[data-testid=reg-statut]')?.textContent === 'Taille de naissance : entre 35 et 65 cm.');
  await P.page.fill('[data-testid=reg-taille]', '49,5');
  await P.page.fill('[data-testid=reg-nuit-debut]', '21:30');
  await P.page.fill('[data-testid=reg-nuit-fin]', '06:45');
  await P.page.fill('[data-testid=reg-alerte]', '2.5');
  await P.page.fill('[data-testid=reg-prenom]', 'Parent e2e');
  await P.page.screenshot({ path: `${SHOTS}pixel-7-jour-reglages.png`, animations: 'disabled' });
  await checkLayout(P.page, 'réglages');
  await P.page.click('[data-testid=reg-enregistrer]');
  await P.page.waitForFunction(() => document.querySelector('[data-testid=reg-statut]')?.textContent === 'Réglages enregistrés.');

  const [hh] = await rest(env.parent, `households?select=night_start,night_end,feeding_alert_hours&id=eq.${TEST_HOUSEHOLD}`);
  assert.deepEqual(hh, { night_start: '21:30:00', night_end: '06:45:00', feeding_alert_hours: 2.5 });
  const [baby] = await rest(env.parent, `babies?select=birth_at,birth_weight_g,birth_length_cm&id=eq.${original.baby.id}`);
  assert.equal(Date.parse(baby.birth_at), Date.parse('2026-12-01T02:25:00Z'), 'naissance en heure de Paris');
  assert.equal(baby.birth_weight_g, 3250, 'grammes en base');
  assert.equal(Number(baby.birth_length_cm), 49.5);
  const [me] = await rest(env.parent, `household_members?select=display_name&user_id=eq.${env.parent.user.id}`);
  assert.equal(me.display_name, 'Parent e2e');

  await P.page.click('[data-testid=screen-back]');
  // Rouverte, la fiche affiche le poids en kilos.
  await P.page.click('[data-testid=open-reglages]');
  await P.page.waitForFunction(() => document.querySelector('[data-testid=reg-poids]')?.value === '3,250', null, { timeout: TIMEOUT });
  await P.page.click('[data-testid=screen-back]');
  // Le nouveau prénom apparaît sur les saisies (contexte relu).
  await P.page.click('[data-testid=action-tetee]');
  await P.page.click('[data-testid=tetee-start-D]');
  await P.page.waitForFunction(() => /par Parent e2e/.test(document.querySelector('[data-testid=chrono]')?.textContent || ''), null, { timeout: TIMEOUT });
  await stopTetee(P.page);
  await P.page.waitForSelector('[data-testid=hero]');
  await waitStatus(P.page, 'Synchronisé');
  await checkNoDisclaimer(P.page, 'accueil');
});

test('raccourcis Android : ?action= ouvre la saisie, une seule fois', async () => {
  const url = env.server.url;
  await P.page.goto(`${url}?action=biberon`);
  await P.page.waitForSelector('[data-testid=sheet-biberon]', { timeout: TIMEOUT });
  assert.equal(new URL(P.page.url()).search, '', 'adresse nettoyée');
  await P.page.click('.sheet-close');

  await P.page.goto(`${url}?action=dodo`);
  await P.page.waitForSelector('[data-testid=toast-text]', { timeout: TIMEOUT });
  assert.match(await P.page.textContent('[data-testid=toast-text]'), /(Sieste|Nuit) commencée/);
  await P.page.click('[data-testid=toast-undo]');

  await P.page.goto(`${url}?action=tetee`);
  await P.page.waitForSelector('[data-testid=sheet-tetee]', { timeout: TIMEOUT });
  await P.page.click('.sheet-close');

  // Garde : pas de tétée, même par raccourci
  await G.page.goto(`${url}?action=tetee`);
  await G.page.waitForSelector('[data-testid=home]');
  await G.page.waitForTimeout(800);
  assert.equal(await G.page.locator('[data-testid=sheet-tetee]').count(), 0);
  await waitStatus(P.page, 'Synchronisé');
});

test('vibration de confirmation après une saisie (si disponible)', async () => {
  await P.page.evaluate(() => {
    window.__vibrations = [];
    navigator.vibrate = (p) => { window.__vibrations.push(p); return true; };
  });
  const id = await recordPipi(P.page);
  assert.deepEqual(await P.page.evaluate(() => window.__vibrations), [30]);
  assert.ok(await localEvent(P.page, id));
});

test('historique et réglages en mode nuit : aucun blanc (Pixel 7)', async () => {
  const N = await openApp(env, env.parent, 'N', { device: devices['Pixel 7'], theme: 'nuit' });
  await N.page.click('[data-testid=voir-historique]');
  await N.page.waitForSelector('[data-testid=tl-item]');
  await N.page.screenshot({ path: `${SHOTS}pixel-7-nuit-historique.png`, animations: 'disabled' });
  await checkNoWhite(N.page, 'historique nuit');
  await N.page.click('[data-testid=tl-item] button');
  await N.page.waitForTimeout(400);
  await checkNoWhite(N.page, 'modifier nuit');
  await N.page.click('.sheet-close');
  await N.page.click('[data-testid=screen-back]');
  await N.page.click('[data-testid=open-reglages]');
  await N.page.screenshot({ path: `${SHOTS}pixel-7-nuit-reglages.png`, animations: 'disabled' });
  await checkNoWhite(N.page, 'réglages nuit');
  await checkLayout(N.page, 'réglages nuit');
  await N.ctx.close();
});
