// Clea & Nous — utilitaires communs des tests de bout en bout.
// Tout se passe dans le foyer de TEST « TEST e2e » avec les comptes de test.

import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import { chromium, devices } from 'playwright';
import { loadEnv } from './env.mjs';
import { passwordSession, rest } from './session.mjs';
import { startServer } from './server.mjs';
import { AUTH_STORAGE_KEY, SUPABASE_URL, SUPABASE_KEY } from '../../config.js';
import { parisDay, parisWallToMs, shiftDay } from '../../js/calc.js';

export const TEST_HOUSEHOLD = 'e2e00000-0000-4000-8000-000000000001';
export const TIMEOUT = 15_000;
export const SHOTS = fileURLToPath(new URL('../../test-results/', import.meta.url));
export { devices, rest };

/**
 * Sessions de test, serveur local, navigateur ; vérifie l'isolement du foyer de test.
 * @param {string} [channel] 'chrome' : le Google Chrome installé (le Chromium de Playwright n'a ni H.264 ni AAC)
 * @param {Function} [patch] modifie un fichier servi par le serveur de test (server.mjs)
 */
export async function setup(channel, patch) {
  const env = loadEnv();
  const parent = await passwordSession(env.E2E_PARENT_EMAIL, env.E2E_PASSWORD);
  const garde = await passwordSession(env.E2E_GARDE_EMAIL, env.E2E_PASSWORD);

  // Garde-fou : chaque compte de test n'appartient qu'au foyer de test.
  for (const [s, role] of [[parent, 'parent'], [garde, 'garde']]) {
    const mine = await rest(s, `household_members?select=household_id,role&user_id=eq.${s.user.id}`);
    assert.deepEqual(mine, [{ household_id: TEST_HOUSEHOLD, role }],
      `le compte ${s.user.email} doit appartenir uniquement au foyer de test`);
  }
  mkdirSync(SHOTS, { recursive: true });
  const server = await startServer(0, patch);
  // Navigateur en français : l'option locale ne règle que navigator.language et Intl ;
  // les champs natifs (heure, date) suivent la langue de Chromium lui-même.
  const browser = await chromium.launch({ channel, args: ['--lang=fr-FR'] });
  return { parent, garde, server, browser };
}

/** Requête REST d'écriture avec le jeton d'un compte de test. */
export async function restWrite(session, method, path, body) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: SUPABASE_KEY, Authorization: `Bearer ${session.access_token}`,
      'Content-Type': 'application/json', Prefer: 'return=minimal',
    },
    body: JSON.stringify(body),
  });
  assert.ok(res.ok, `${method} ${path} → ${res.status} ${await res.text()}`);
}

/**
 * Suppression douce de tous les events actifs du foyer de test. Les réponses et réactions
 * ne peuvent être retirées que par leur auteur (règle du serveur) : chaque session passée
 * retire les siennes.
 */
export async function cleanTestHousehold(parentSession, ...authors) {
  const at = new Date().toISOString();
  const base = `events?household_id=eq.${TEST_HOUSEHOLD}&deleted_at=is.null`;
  await restWrite(parentSession, 'PATCH', `${base}&type=not.in.(reponse,reaction)`, { deleted_at: at });
  for (const s of [parentSession, ...authors]) {
    await restWrite(s, 'PATCH', `${base}&type=in.(reponse,reaction)&created_by=eq.${s.user.id}`, { deleted_at: at });
  }
}

/**
 * Ouvre l'app connectée avec une session de test.
 * @param {object} opts { device, theme: 'jour'|'nuit'|'auto', prepare: (ctx) => Promise avant l'ouverture,
 *   serviceWorkers: 'allow' pour garder le vrai service worker (notifications) }
 */
export async function openApp(env, session, label, { device = {}, theme = 'jour', prepare = null, serviceWorkers = 'block' } = {}) {
  const { defaultBrowserType, ...deviceOptions } = device; // option propre à @playwright/test
  const ctx = await env.browser.newContext({
    ...deviceOptions,
    serviceWorkers,              // bloqué par défaut : le SW gênerait l'interception réseau des tests
    locale: 'fr-FR',
    timezoneId: 'Europe/Paris',
  });
  await ctx.addInitScript(([key, value, mode]) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, value);
    if (mode && !localStorage.getItem('clea-et-nous-theme')) localStorage.setItem('clea-et-nous-theme', mode);
  }, [AUTH_STORAGE_KEY, JSON.stringify(session), theme]);
  await prepare?.(ctx);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.error(`[${label}] pageerror`, e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.error(`[${label}] console`, m.text()); });
  page.on('dialog', (d) => d.accept());
  await page.goto(env.server.url);
  await page.waitForSelector('[data-testid=home]', { timeout: TIMEOUT });
  await waitStatus(page, 'Synchronisé');
  // Garde-fou : le contexte chargé est celui du foyer de test.
  const hh = await page.evaluate(async () => {
    const db = await new Promise((r) => { const q = indexedDB.open('clea-et-nous'); q.onsuccess = () => r(q.result); });
    return new Promise((r) => { const q = db.transaction('meta').objectStore('meta').get('context'); q.onsuccess = () => r(q.result?.value?.householdId); });
  });
  assert.equal(hh, TEST_HOUSEHOLD, `${label} n'est pas sur le foyer de test`);
  await page.evaluate(() => { window.__sansRechargement = true; });
  return { ctx, page };
}

/**
 * Fausse journée : le test se passe hier à partir de 15 h (Paris), quelle que soit l'heure du lancement.
 * Les saisies « il y a N minutes » restent ainsi dans la journée affichée, même lancées juste après minuit.
 * Hier et non aujourd'hui : une heure à venir ferait expirer la session de test. L'horloge avance
 * (contrairement à setFixedTime) : les chronos tournent, un rechargement de la page garde l'heure.
 * `now` : l'heure de cette journée, à utiliser à la place de Date.now() pour les saisies ;
 * `prepare` : option d'openApp, met le téléphone à la même heure.
 */
export function fakeDay(hour = 15) {
  const day = shiftDay(parisDay(Date.now()), -1);
  const shift = Date.now() - parisWallToMs(day.y, day.mo, day.d, hour, 0);
  const now = () => Date.now() - shift;
  return { now, prepare: (ctx) => ctx.clock.install({ time: now() }) };
}

export const notReloaded = (page) => page.evaluate(() => window.__sansRechargement === true);

export function waitStatus(page, text) {
  return page.waitForFunction(
    (t) => document.getElementById('sync-status')?.textContent.includes(t),
    text, { timeout: TIMEOUT });
}

/** Écran « Tétée en cours » ouvert (depuis la carte de l'accueil s'il ne l'est pas déjà). */
export async function openChrono(page) {
  if (!(await page.isVisible('[data-testid=screen-tetee]'))) await page.click('[data-testid=chrono]');
  await page.waitForSelector('[data-testid=chrono-screen]', { timeout: TIMEOUT });
}

/** Terminer la tétée en cours depuis l'écran du chrono. */
export async function stopTetee(page) {
  await openChrono(page);
  await page.click('[data-testid=chrono-stop]');
  await page.waitForSelector('[data-testid=screen-tetee]', { state: 'detached', timeout: TIMEOUT });
}

/**
 * Un doigt sur l'écran : vrais événements tactiles (le navigateur décide lui-même de faire défiler,
 * d'annuler le geste ou de produire un click), contrairement à page.mouse.
 */
export async function finger(page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  let at = { x: 0, y: 0 };
  return {
    async down(x, y) { at = { x, y }; await send('touchStart', [at]); },
    async to(x, y, steps = 8) {
      const from = at;
      for (let k = 1; k <= steps; k++) {
        at = { x: from.x + ((x - from.x) * k) / steps, y: from.y + ((y - from.y) * k) / steps };
        await send('touchMove', [at]);
      }
    },
    async up() { await send('touchEnd', []); },
    async cancel() { await send('touchCancel', []); },
  };
}

/** Point de l'écran où se lit la position k (0 à 1) d'un anneau, à r px de son centre. */
export const ringPoint = (page, root, k, r) => page.evaluate(([sel, at, radius]) => {
  const svg = document.querySelector(`${sel} svg.ring`);
  const box = svg.getBoundingClientRect();
  const [x0, y0] = svg.getAttribute('viewBox').split(' ').map(Number);
  const a = ((at * 270 - 135) * Math.PI) / 180;
  return [box.left - x0 + radius * Math.sin(a), box.top - y0 - radius * Math.cos(a)];
}, [root, k, r]);

export const waitRealtime = (page) =>
  page.waitForSelector('#sync-status[data-realtime="on"]', { timeout: TIMEOUT });

/** Events locaux (IndexedDB), hors supprimés. */
export function localEvents(page) {
  return page.evaluate(async () => {
    const db = await new Promise((r) => { const q = indexedDB.open('clea-et-nous'); q.onsuccess = () => r(q.result); });
    const all = await new Promise((r) => { const q = db.transaction('events').objectStore('events').getAll(); q.onsuccess = () => r(q.result); });
    return all.filter((e) => !e.deleted_at);
  });
}

export async function localEvent(page, id) {
  return (await localEvents(page)).find((e) => e.id === id);
}

/**
 * Attend un état du téléphone, sans délai fixe : `pred(events)` vrai sur les events locaux
 * (supprimés compris) ET outbox vide. L'event et son entrée d'outbox sont écrits dans la même
 * transaction : une fois l'état local atteint, une outbox vide garantit que le serveur a reçu
 * tous les envois, dans l'ordre (aucun état intermédiaire ne peut passer pour l'état final).
 * `pred` est sérialisé et exécuté dans la page.
 */
export async function waitSettled(page, pred, arg) {
  // page.evaluate attend la promesse (page.waitForFunction, non : une promesse y compte comme vraie).
  const check = () => page.evaluate(async ([src, a]) => {
    const db = await new Promise((r) => { const q = indexedDB.open('clea-et-nous'); q.onsuccess = () => r(q.result); });
    const tx = db.transaction(['events', 'outbox']);
    const get = (q) => new Promise((r) => { q.onsuccess = () => r(q.result); });
    const [events, pending] = await Promise.all([get(tx.objectStore('events').getAll()), get(tx.objectStore('outbox').count())]);
    db.close();
    return pending === 0 && Boolean((0, eval)(src)(events, a));
  }, [pred.toString(), arg]);
  const deadline = Date.now() + TIMEOUT;
  while (!(await check())) {
    assert.ok(Date.now() < deadline, 'waitSettled : état local ou outbox vide jamais atteint');
    await new Promise((ok) => setTimeout(ok, 100));
  }
}

/** Attend qu'un event soit (ou ne soit plus) présent en local. */
export async function waitLocal(page, id, present = true, ms = TIMEOUT) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const has = (await localEvents(page)).some((e) => e.id === id);
    if (has === present) return;
    await page.waitForTimeout(150);
  }
  assert.fail(`event ${id} ${present ? 'absent' : 'toujours présent'} après ${ms} ms`);
}

/** Identifiant de la saisie annoncée par le toast (différent du précédent). */
async function toastEventId(page, previous) {
  await page.waitForFunction(
    (p) => { const t = document.querySelector('[data-testid=toast]'); return t && t.dataset.eventId !== p; },
    previous, { timeout: TIMEOUT });
  return page.getAttribute('[data-testid=toast]', 'data-event-id');
}

const currentToastId = (page) => page.evaluate(() => document.querySelector('[data-testid=toast]')?.dataset.eventId || '');

/** Couche → Pipi (2 taps). Renvoie l'id de la saisie. */
export async function recordPipi(page) {
  const prev = await currentToastId(page);
  await page.click('[data-testid=action-couche]');
  await page.click('[data-testid=couche-pipi]');
  return toastEventId(page, prev);
}

/** Feuille Biberon : dans la barre chez la garde ; par « Repas » chez les parents (par « + » pendant une tétée). */
export async function openBiberon(page) {
  if (await page.isVisible('[data-testid=action-biberon]')) { await page.click('[data-testid=action-biberon]'); return; }
  const running = await page.getAttribute('[data-testid=action-repas]', 'data-state') === 'en-cours';
  await page.click(running ? '[data-testid=action-plus]' : '[data-testid=action-repas]');
  await page.click(running ? '[data-testid=plus-biberon]' : '[data-testid=repas-biberon]');
}

/** Biberon → quantité. */
export async function recordBiberon(page, ml, lait) {
  const prev = await currentToastId(page);
  await openBiberon(page);
  if (lait) await page.click(`[data-testid=lait-${lait}]`);
  await page.click(`[data-testid=biberon-${ml}]`);
  return toastEventId(page, prev);
}

export async function recordCaca(page) {
  const prev = await currentToastId(page);
  await page.click('[data-testid=action-couche]');
  await page.click('[data-testid=couche-caca]');
  return toastEventId(page, prev);
}

/**
 * Pas de défilement horizontal, tous les boutons visibles d'au moins 44 px (zones de tap, DESIGN.md).
 * Mesure la page ET les cadres qui défilent : l'accueil (#app) et chaque écran ouvert (.screen).
 * Depuis la v21, la page elle-même ne défile plus : la mesurer seule ne verrait rien.
 * scrollWidth compte aussi ce que cache un overflow-x: hidden : le garde-fou de style.css
 * empêche le glissement, il ne masque pas le débordement ici.
 */
export async function checkLayout(page, name) {
  const r = await page.evaluate(() => {
    // Pour le message : les éléments qui dépassent à droite, sauf ceux qu'un parent coupe ou fait
    // défiler, et sauf les bandeaux fixes (ils ne défilent pas avec le cadre).
    const culprits = (frame) => {
      const right = frame.getBoundingClientRect().left + frame.clientWidth - frame.scrollLeft; // même s'il a déjà glissé
      const cut = (el) => {
        for (let p = el; p && p !== frame; p = p.parentElement) {
          const s = getComputedStyle(p);
          if (s.position === 'fixed' || (p !== el && s.overflowX !== 'visible')) return true;
        }
        return false;
      };
      return [...frame.querySelectorAll('*')]
        .filter((el) => el.getBoundingClientRect().right > right + 0.5 && !cut(el)).slice(0, 3)
        .map((el) => `${el.tagName.toLowerCase()}${el.classList.length ? `.${[...el.classList].join('.')}` : ''} (${Math.round(el.getBoundingClientRect().width)} px, « ${el.textContent.trim().slice(0, 20)} »)`);
    };
    return {
      page: document.documentElement.scrollWidth - window.innerWidth,
      cadres: [...document.querySelectorAll('#app, .home-scroll, .dock, .screen')]
        .map((f) => ({ cadre: f.dataset.testid || `#${f.id}`, px: f.scrollWidth - f.clientWidth, coupables: culprits(f) }))
        .filter((f) => f.px > 0),
      petits: [...document.querySelectorAll('button')]
        .filter((b) => b.offsetParent && getComputedStyle(b).visibility !== 'hidden')
        .map((b) => [b.textContent.trim(), Math.round(b.getBoundingClientRect().height)])
        .filter(([, hgt]) => hgt < 44),
    };
  });
  assert.ok(r.page <= 0, `${name} : défilement horizontal de ${r.page} px`);
  assert.equal(r.cadres.length, 0, `${name} : ${r.cadres.map((f) => `${f.cadre} déborde de ${f.px} px [${f.coupables.join(', ')}]`).join(' ; ')}`);
  assert.deepEqual(r.petits, [], `${name} : boutons de moins de 44 px`);
}

/** Mode nuit : aucun texte ni fond clair (aucun canal au-dessus de 225). */
export async function checkNoWhite(page, name) {
  const bright = await page.evaluate(() => {
    const rgb = (c) => (c.match(/[\d.]+/g) || []).map(Number);
    const isBright = (c) => { const [r, g, b, a = 1] = rgb(c); return a > 0.05 && r > 225 && g > 225 && b > 225; };
    const out = [];
    for (const el of document.querySelectorAll('body, body *')) {
      if (!el.getClientRects().length) continue;
      const s = getComputedStyle(el);
      for (const prop of ['color', 'backgroundColor', 'borderTopColor']) {
        if (prop === 'borderTopColor' && parseFloat(s.borderTopWidth) === 0) continue;
        if (prop === 'color' && !el.textContent.trim()) continue;
        if (isBright(s[prop])) out.push(`${el.tagName.toLowerCase()}.${el.className} ${prop}=${s[prop]}`);
      }
    }
    return out.slice(0, 10);
  });
  assert.deepEqual(bright, [], `${name} : éléments clairs en mode nuit`);
}

/** L'app est pour la famille : aucune mention médicale nulle part à l'écran. */
export async function checkNoDisclaimer(page, name) {
  const txt = await page.evaluate(() => document.body.innerText);
  assert.doesNotMatch(txt, /Indicateurs informatifs|professionnel de santé/, `${name} : mention médicale affichée`);
}

// ── Chronos (tétée) et grande carte du dodo : attentes sur un état, jamais sur un délai fixe ──
// Sur une machine chargée, le minuteur de la page peut prendre du retard sans que le chrono
// soit faux : on attend l'état voulu (jusqu'à TIMEOUT) au lieu de lire après un délai.
const chronoFn = ([sel, min, start, tol]) => {
  const t = document.querySelector(sel)?.textContent || '';
  const shown = t.split(':').map(Number).reduce((acc, n) => acc * 60 + n, 0);
  if (start == null) return shown >= min;
  return Math.abs(shown - (Date.now() - start) / 1000) <= tol;
};
/** Le chrono `sel` affiche au moins `min` secondes. */
export const waitChronoAtLeast = (page, sel, min) =>
  page.waitForFunction(chronoFn, [sel, min, null, 0], { timeout: TIMEOUT });
/** Le chrono `sel` affiche, à 1,5 s près, le temps écoulé depuis `startMs` (heure enregistrée
 *  sur le serveur), mesuré dans la page au même instant que la lecture. */
export const waitChronoSince = (page, sel, startMs) =>
  page.waitForFunction(chronoFn, [sel, 0, startMs, 1.5], { timeout: TIMEOUT });

/** La grande carte « … dort » de l'accueil (v40) ; data-id : le sommeil en cours. */
export const DORT = '[data-testid=sleep][data-state=dort]';
/** La grande carte montre le dodo commencé à `startMs` : son heure, et le temps écoulé à la minute, comparé dans la page au même instant. */
export const waitDodoSince = (page, startMs) => page.waitForFunction(([sel, start]) => {
  const text = (c) => (document.querySelector(`${sel} ${c}`)?.textContent || '').replace(/\s/g, ' ');
  const clock = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(start);
  const [, h, m] = /^(?:(\d+) h ?)?(\d+)?/.exec(text('.cd-duree'));
  const late = Math.floor((Date.now() - start) / 60000) - (Number(h || 0) * 60 + Number(m || 0));
  return text('.cd-depuis') === `depuis ${clock}` && late >= 0 && late <= 1; // l'accueil se redessine toutes les 30 s
}, [DORT, startMs], { timeout: TIMEOUT });
