// Clea & Nous — captures de chaque écran (iPhone 13 et Pixel 7, jour et nuit, navigateur en fr-FR),
// à comparer aux maquettes de design/maquettes. Chaque écran est aussi vérifié : pas de
// défilement horizontal, zones de tap ≥ 44 px, et la nuit aucun blanc.
// Foyer « TEST e2e » uniquement ; données remises à zéro avant chaque série.
// Tout se passe hier à partir de 15 h (fakeDay) : même journée type à toute heure du lancement.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, waitStatus, checkLayout, checkNoWhite, finger, ringPoint, fakeDay, openBiberon,
  TEST_HOUSEHOLD, TIMEOUT, SHOTS,
} from './helpers.mjs';

const jour = fakeDay();
let env;
let original;
let babyId;
let birthAt; // celle de la fiche de test, remise à la fin
const MIN = 60_000;
const paris = (ms) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(new Date(ms));
const iso = (ms) => new Date(ms).toISOString();

before(async () => {
  env = await setup();
  [original] = await rest(env.parent, `households?select=night_start,night_end,feeding_alert_hours&id=eq.${TEST_HOUSEHOLD}`);
  [{ id: babyId, birth_at: birthAt }] = await rest(env.parent, `babies?select=id,birth_at&household_id=eq.${TEST_HOUSEHOLD}`);
});

after(async () => {
  if (env?.parent) {
    await cleanTestHousehold(env.parent, env.garde).catch(() => {});
    await restWrite(env.parent, 'DELETE', `reminders?household_id=eq.${TEST_HOUSEHOLD}`).catch(() => {});
    if (babyId) await restWrite(env.parent, 'PATCH', `babies?id=eq.${babyId}`, { birth_at: birthAt }).catch(() => {});
    if (original) await restWrite(env.parent, 'PATCH', `households?id=eq.${TEST_HOUSEHOLD}`, original).catch(() => {});
  }
  await env?.browser?.close();
  await env?.server?.close();
});

/** Une journée type, proche des maquettes : tétée il y a 2 h 10, couche il y a 1 h 05… */
async function seed(night) {
  await cleanTestHousehold(env.parent, env.garde);
  const now = jour.now();
  // Plage nuit du foyer : contient l'heure actuelle la nuit (réveils de la carte Sommeil), l'exclut le jour.
  const range = night
    ? { night_start: paris(now - 3 * 60 * MIN), night_end: paris(now + 5 * 60 * MIN) }
    : { night_start: paris(now + 60 * MIN), night_end: paris(now + 120 * MIN) };
  await restWrite(env.parent, 'PATCH', `households?id=eq.${TEST_HOUSEHOLD}`, { ...range, feeding_alert_hours: 3 });

  await restWrite(env.parent, 'PATCH', `babies?id=eq.${babyId}`, { birth_at: iso(now - 18 * 1440 * MIN), birth_weight_g: 3250, birth_length_cm: 49.5 });
  const ev = async (type, start, end, data, session = env.parent) => {
    const id = crypto.randomUUID();
    await restWrite(session, 'POST', 'events', {
      id, household_id: TEST_HOUSEHOLD, baby_id: babyId, type,
      started_at: iso(start), ended_at: end == null ? null : iso(end), data,
    });
    return id;
  };
  const t0 = now - 148 * MIN;
  const irritee = await ev('couche', now - 200 * MIN, null, { pipi: true, caca: false, commentaire: 'Un peu irritée, crème mise' }, env.garde);
  // Un fil : le parent répond, la garde lui répond (citation).
  const merci = await ev('reponse', now - 30 * MIN, null, { cible: irritee, texte: 'Merci, je regarde ce soir' });
  await ev('reponse', now - 20 * MIN, null, { cible: irritee, texte: 'Ça va déjà mieux', reponse_a: merci }, env.garde);
  await ev('note', now - 170 * MIN, null, { texte: 'Premier vrai sourire, en regardant Papa', premiere_fois: false }, env.garde);
  await ev('sommeil', now - 190 * MIN, now - 150 * MIN, { kind: night ? 'nuit' : 'sieste', kind_manuel: false });
  await ev('tetee', t0, t0 + 18 * MIN, {
    segments: [{ sein: 'D', start: iso(t0), end: iso(t0 + 8 * MIN) }, { sein: 'G', start: iso(t0 + 8 * MIN), end: iso(t0 + 18 * MIN) }],
  });
  await ev('biberon', now - 100 * MIN, null, { ml: 60, lait: 'maternel' }, env.garde);
  await ev('couche', now - 65 * MIN, null, { pipi: true, caca: true, couleur: 'jaune' });
  await ev('sommeil', now - 120 * MIN, now - 45 * MIN, { kind: night ? 'nuit' : 'sieste', kind_manuel: false });
  // Carte Santé : une température, la vitamine D donnée, un RDV dans 19 jours.
  await restWrite(env.parent, 'DELETE', `reminders?household_id=eq.${TEST_HOUSEHOLD}`);
  const vitd = crypto.randomUUID();
  await restWrite(env.parent, 'POST', 'reminders', {
    id: vitd, household_id: TEST_HOUSEHOLD, baby_id: babyId, label: 'Vitamine D', dose: '1 goutte', time_of_day: '00:00', active: true,
  });
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' });
  await ev('medicament', now - 180 * MIN, null, { nom: 'Vitamine D', dose: '1 goutte', reminder_id: vitd });
  await ev('temperature', now - 300 * MIN, null, { celsius: 37.2 });
  await ev('rdv', Date.parse(`${day.format(new Date(now + 19 * 86_400_000))}T17:15:00+01:00`), null, { categorie: 'pediatre', notes: 'Vaccins des 2 mois' });
}

async function shot(page, file, label, theme) {
  await page.waitForTimeout(350); // fin des animations d'ouverture
  await page.screenshot({ path: `${SHOTS}${file}.png`, animations: 'disabled' });
  await checkLayout(page, label);
  if (theme === 'nuit') await checkNoWhite(page, label);
}

/** Un doigt lit l'anneau (tenu pendant la capture), sur le repère de la dernière couche. */
async function shotReading(page, root, r, ...args) {
  await page.evaluate((s) => document.querySelector(`${s} svg.ring`).scrollIntoView({ block: 'center' }), root);
  const k = await page.evaluate((s) => {
    const deg = document.querySelector(`${s} [data-ring=pipi]`)?.getAttribute('transform').match(/-?[\d.]+/)[0];
    return deg == null ? 0.3 : (Number(deg) + 135) / 270;
  }, root);
  const f = await finger(page);
  await f.down(...await ringPoint(page, root, Math.max(0, k - 0.06), r));
  await f.to(...await ringPoint(page, root, k, r));
  await page.waitForSelector(`${root} svg.ring[data-lecture]`, { timeout: TIMEOUT });
  await shot(page, ...args);
  await f.up();
  await page.waitForSelector(`${root} svg.ring:not([data-lecture])`, { timeout: TIMEOUT });
}

const closeSheet = (p) => p.click('.sheet-close');
const back = async (p) => {
  await p.click('[data-testid=screen-back]');
  await p.waitForSelector('.screen', { state: 'detached' });
};

for (const name of ['iPhone 13', 'Pixel 7']) {
  for (const theme of ['jour', 'nuit']) {
    test(`captures ${name} ${theme}`, async () => {
      // App installée (écran d'accueil) : plein écran, comme les maquettes, et non la fenêtre de Safari.
      const { defaultBrowserType, ...profile } = devices[name];
      const device = { ...profile, viewport: profile.screen };
      const prefix = `${name.replace(/\s/g, '-').toLowerCase()}-${theme}`;
      await seed(theme === 'nuit');

      // ---------- parent ----------
      const P = await openApp(env, env.parent, `${name} ${theme}`, { device, theme, prepare: jour.prepare });
      const p = P.page;
      assert.equal(await p.getAttribute('html', 'data-theme'), theme);
      await p.waitForSelector('[data-testid=next-breast]', { timeout: TIMEOUT });
      await p.waitForSelector('[data-testid=hc-med][data-ok=true]', { timeout: TIMEOUT }); // carte Santé remplie
      await p.waitForFunction(() => /Pédiatre/.test(document.querySelector('[data-testid=hc-rdv]')?.ariaLabel || ''), null, { timeout: TIMEOUT });
      await shot(p, `${prefix}-01-accueil`, `${name} ${theme} accueil`, theme);
      await shotReading(p, '.card-today', 58, `${prefix}-01c-accueil-lecture`, `${name} ${theme} accueil, lecture de l'anneau`, theme);
      await p.evaluate(() => document.querySelector('.home-scroll').scrollTo(0, 0));
      // L'accueil défile dans son cadre (.home-scroll), jamais la page (iOS 26 : sinon le contenu passe
      // sous l'heure) ni #app ; le bloc du bas est à côté (voir bloc-bas.e2e).
      const sc = await p.evaluate(() => {
        const app = document.getElementById('app');
        const zone = document.querySelector('.home-scroll');
        const bar = document.querySelector('.actionbar [data-testid=action-couche]').getBoundingClientRect();
        const hit = document.elementFromPoint(bar.left + bar.width / 2, bar.top + bar.height / 2);
        return {
          page: document.scrollingElement.scrollHeight - innerHeight,
          frame: `${getComputedStyle(app).position} ${getComputedStyle(app).overflowY} ${getComputedStyle(zone).overflowY}`,
          overflow: zone.scrollHeight - zone.clientHeight,
          barOnTop: Boolean(hit?.closest('[data-testid=action-couche]')),
        };
      });
      assert.ok(sc.page <= 0, `la page ne défile pas (${name} ${theme}) : ${JSON.stringify(sc)}`);
      assert.equal(sc.frame, 'fixed hidden auto', `l'accueil défile dans .home-scroll (${name} ${theme})`);
      // iPhone 13 (844 px) : la journée type dépasse l'écran, c'est bien .home-scroll qui défile.
      if (name === 'iPhone 13') assert.ok(sc.overflow > 0, `.home-scroll défile (${theme}) : ${JSON.stringify(sc)}`);
      assert.ok(sc.barOnTop, 'rien par-dessus la barre d\'actions');
      if (await p.locator('[data-testid=avatar] img').count()) { // photo posée par echanges-photo.e2e
        await p.click('[data-testid=avatar]');
        await p.waitForSelector('[data-testid=photo-plein-ecran] img');
        await shot(p, `${prefix}-01b-photo`, `${name} ${theme} photo en grand`, theme);
        await p.click('[data-testid=photo-plein-ecran]');
        await p.waitForSelector('[data-testid=photo-plein-ecran]', { state: 'detached' });
      }

      await p.click('[data-testid=action-repas]');
      await shot(p, `${prefix}-02-repas`, `${name} ${theme} feuille Repas`, theme);
      // Lancée sur G, puis un changement de sein pour avoir deux temps.
      await p.click('[data-testid=tetee-start-G]');
      await p.waitForSelector('[data-testid=chrono-screen]');
      await p.waitForTimeout(1500);
      await p.click('[data-testid=tt-side-D]');
      await p.waitForSelector('[data-testid=tt-side-D][data-on=true]');
      await p.evaluate(() => document.querySelector('[data-testid=toast]')?.remove());
      await p.waitForTimeout(1200);
      await shot(p, `${prefix}-03-tetee-en-cours`, `${name} ${theme} tétée en cours`, theme);
      await back(p);
      await shot(p, `${prefix}-04-accueil-tetee`, `${name} ${theme} accueil tétée en cours`, theme);
      await p.click('[data-testid=chrono]');
      await p.click('[data-testid=chrono-stop]');
      await p.waitForSelector('[data-testid=toast]');
      await p.click('[data-testid=toast-undo]'); // la tétée reprend…
      await p.waitForSelector('[data-testid=chrono]');
      // …et on la supprime pour revenir à l'état semé.
      const tid = await p.getAttribute('[data-testid=chrono]', 'data-id');
      await waitStatus(p, 'Synchronisé');
      await restWrite(env.parent, 'PATCH', `events?id=eq.${tid}`, { deleted_at: new Date().toISOString() });
      await p.waitForSelector('[data-testid=hero]', { timeout: TIMEOUT });
      await p.evaluate(() => document.querySelector('[data-testid=toast]')?.remove());

      await p.click('[data-testid=action-couche]');
      await shot(p, `${prefix}-05-couche`, `${name} ${theme} couche`, theme);
      await p.click('[data-testid=when-autre]');
      await shot(p, `${prefix}-05b-couche-autre`, `${name} ${theme} couche autre heure`, theme);
      await p.click('[data-testid=couche-caca]');
      await p.waitForSelector('[data-testid=couleur-jaune]');
      await shot(p, `${prefix}-06-couche-details`, `${name} ${theme} détails couche`, theme);
      await p.click('[data-testid=details-ok]');
      await shot(p, `${prefix}-07-toast`, `${name} ${theme} toast`, theme);
      await p.click('[data-testid=toast-time]');
      await shot(p, `${prefix}-08-toast-heure`, `${name} ${theme} toast heure`, theme);
      await p.click('[data-testid=toast-shift-5]');

      await openBiberon(p);
      await shot(p, `${prefix}-09-biberon`, `${name} ${theme} biberon`, theme);
      await closeSheet(p);

      await p.click('[data-testid=action-plus]');
      await shot(p, `${prefix}-10-plus`, `${name} ${theme} plus`, theme);
      await p.click('[data-testid=plus-tirage]');
      await shot(p, `${prefix}-11-tire-lait`, `${name} ${theme} tire-lait`, theme);
      await closeSheet(p);
      await p.click('[data-testid=action-plus]');
      await p.click('[data-testid=plus-tetee-passee]');
      await shot(p, `${prefix}-12-tetee-passee`, `${name} ${theme} tétée passée`, theme);
      await closeSheet(p);
      await p.click('[data-testid=action-plus]');
      await p.click('[data-testid=plus-note]');
      await p.fill('[data-testid=note-texte]', 'A bien bu, rot facile');
      await shot(p, `${prefix}-12b-note`, `${name} ${theme} note`, theme);
      await closeSheet(p);

      await p.click('[data-testid=action-dodo]');
      await p.waitForSelector('[data-testid=sleep][data-state=dort]');
      await p.waitForSelector('[data-testid=toast]');
      await shot(p, `${prefix}-13b-toast-dodo`, `${name} ${theme} toast dodo`, theme);
      await p.click('[data-testid=toast-time]');           // endormie depuis 30 min : une vraie durée sur la capture
      await p.click('[data-testid=toast-shift-30]');
      await p.waitForFunction(() => /30\smin/.test(document.querySelector('[data-testid=sleep]').textContent), null, { timeout: TIMEOUT });
      await p.evaluate(() => document.querySelector('[data-testid=toast]')?.remove());
      await shot(p, `${prefix}-13-accueil-dort`, `${name} ${theme} accueil dort`, theme);
      await p.click('[data-testid=sleep]');
      await p.waitForSelector('[data-testid=dodo-24h]');
      await shot(p, `${prefix}-14-sommeil`, `${name} ${theme} sommeil`, theme);
      await back(p);

      await p.click('[data-testid=open-historique]');
      await p.waitForSelector('[data-testid=tl-item]');
      await shot(p, `${prefix}-15-journee`, `${name} ${theme} journée`, theme);
      await shotReading(p, '.screen', 90, `${prefix}-15e-journee-lecture`, `${name} ${theme} journée, lecture de l'anneau`, theme);
      await p.evaluate(() => document.querySelector('.screen').scrollTo(0, 10_000));
      await shot(p, `${prefix}-15b-journee-bas`, `${name} ${theme} journée (bas)`, theme);
      await p.locator('[data-testid=reponse-citation]').first().scrollIntoViewIfNeeded();
      await shot(p, `${prefix}-15d-fil`, `${name} ${theme} fil avec citation`, theme);
      await p.click('[data-testid=tl-item][data-type=note] .tl-btn');
      await p.waitForSelector('[data-testid=note-complete]');
      await shot(p, `${prefix}-15c-note`, `${name} ${theme} note (lecture)`, theme);
      await closeSheet(p);
      await p.click('[data-testid=tl-item][data-type=biberon] button');
      await shot(p, `${prefix}-16-modifier`, `${name} ${theme} modifier`, theme);
      await closeSheet(p);
      await back(p);

      await p.click('[data-testid=open-reglages]');
      await shot(p, `${prefix}-17-reglages`, `${name} ${theme} réglages`, theme);
      await p.evaluate(() => document.querySelector('.screen').scrollTo(0, 10_000));
      await shot(p, `${prefix}-18-reglages-bas`, `${name} ${theme} réglages (bas)`, theme);
      await back(p);

      // Statistiques : onglet Stats, puis le détail de chaque carte (haut et bas de page)
      const bottom = () => p.evaluate(() => document.querySelector('.screen').scrollTo(0, 10_000));
      await p.click('[data-testid=open-stats]');
      await p.waitForSelector('[data-testid=qui]');
      await shot(p, `${prefix}-22-stats`, `${name} ${theme} stats`, theme);
      await bottom();
      await shot(p, `${prefix}-22b-stats-bas`, `${name} ${theme} stats (bas)`, theme);
      await back(p);
      for (const [card, id, n] of [['hero', 'repas', 23], ['sleep', 'sommeil', 24], ['last-couche', 'couches', 25]]) {
        await p.click(`[data-testid=${card}]`);
        await p.waitForSelector(`[data-testid=screen-stats-${id}] svg`);
        await shot(p, `${prefix}-${n}-stats-${id}`, `${name} ${theme} stats ${id}`, theme);
        await bottom();
        await shot(p, `${prefix}-${n}b-stats-${id}-bas`, `${name} ${theme} stats ${id} (bas)`, theme);
        await back(p);
      }

      // Santé (bloc A) : menu « + » avec les tuiles, saisie de température, écran Santé
      await p.click('[data-testid=action-plus]');
      await p.waitForSelector('[data-testid=sheet-plus] [data-testid=soin-bain]');
      await shot(p, `${prefix}-26-plus-sante`, `${name} ${theme} menu + (santé)`, theme);
      await p.click('[data-testid=sante-temperature]');
      await p.fill('[data-testid=temp-valeur]', '38,2');
      await shot(p, `${prefix}-27-temperature`, `${name} ${theme} température`, theme);
      await p.click('[data-testid=temp-save]');
      await p.waitForSelector('[data-testid=toast]');
      await p.evaluate(() => document.querySelector('[data-testid=toast]')?.remove());
      await p.click('[data-testid=action-plus]');
      await p.click('[data-testid=plus-sante]');
      await p.waitForSelector('[data-testid=sante-temp]');
      await shot(p, `${prefix}-28-sante`, `${name} ${theme} écran Santé`, theme);
      // Calendrier (D3) : le mois, puis le jour du RDV (depuis « Prochains RDV »).
      await p.click('[data-testid=sante-calendrier]');
      await p.waitForSelector('[data-testid=cal-mois]');
      await shot(p, `${prefix}-29-calendrier`, `${name} ${theme} calendrier`, theme);
      await p.click('[data-testid=cal-prochain] button');
      await p.waitForSelector('[data-testid=cal-jour] [data-testid=cal-rdv]');
      await shot(p, `${prefix}-29b-calendrier-rdv`, `${name} ${theme} calendrier, jour du RDV`, theme);
      await p.click('[data-testid=cal-rdv] [data-testid=agenda-ajouter]');
      await p.waitForSelector('[data-testid=sheet-agenda]');
      await shot(p, `${prefix}-29d-agenda`, `${name} ${theme} ajouter à mon agenda`, theme);
      await closeSheet(p);
      await p.evaluate(() => document.querySelector('.screen').scrollTo(0, 10_000));
      await shot(p, `${prefix}-29c-calendrier-bas`, `${name} ${theme} calendrier (bas)`, theme);
      await back(p);
      await waitStatus(p, 'Synchronisé');
      await P.ctx.close();

      // ---------- garde ----------
      const G = await openApp(env, env.garde, `${name} ${theme} garde`, { device, theme, prepare: jour.prepare });
      const g = G.page;
      await g.waitForSelector('[data-testid=hero]');
      assert.equal(await g.locator('[data-testid=next-breast]').count(), 0);
      await shot(g, `${prefix}-19-garde-accueil`, `${name} ${theme} accueil garde`, theme);
      await g.click('[data-testid=open-reglages]');
      await shot(g, `${prefix}-20-garde-appareil`, `${name} ${theme} appareil garde`, theme);
      // Diagnostic de l'écran (D1) : Chromium n'a pas d'encoche, la marge du haut vaut 0.
      await G.ctx.close();

      // ---------- connexion ----------
      const ctx = await env.browser.newContext({ ...device, serviceWorkers: 'block', locale: 'fr-FR', timezoneId: 'Europe/Paris' });
      await ctx.addInitScript((m) => localStorage.setItem('clea-et-nous-theme', m), theme);
      const l = await ctx.newPage();
      await l.goto(env.server.url);
      await l.waitForSelector('[data-testid=login]');
      await shot(l, `${prefix}-21-connexion`, `${name} ${theme} connexion`, theme);
      await ctx.close();
    });
  }
}
