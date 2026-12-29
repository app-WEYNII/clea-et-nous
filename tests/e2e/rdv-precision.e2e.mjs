// Clea & Nous — v38 : le nom d'un RDV « autre » (data.precision). Foyer « TEST e2e » uniquement.
// A : parent, iPhone 13 ; G : garde, Pixel 7. Tout se passe hier à partir de 15 h (fakeDay).
// - « Quel rendez-vous ? » seulement avec « Autre », à la saisie et à la modification ;
// - le nom partout : toast, accueil, Santé, calendrier, Journée, agenda, abonnement, impression, export ;
// - « RDV » déjà écrit : pas deux fois ; vide : « Rendez-vous » ; autre catégorie : plus de précision ;
// - 360, 375 et 390 px, texte agrandi, jour et nuit.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  setup, openApp, cleanTestHousehold, rest, restWrite, devices, waitRealtime, waitSettled, fakeDay,
  checkLayout, checkNoWhite, TEST_HOUSEHOLD, TIMEOUT, SHOTS,
} from './helpers.mjs';
import { calendarServer } from './calendrier-simule.mjs';
import { parisDay, shiftDay, dayKey } from '../../js/calc.js';

const jour = fakeDay(15);
const cal = calendarServer(() => env.parent);
let env, A, G, babyId;

const DEMAIN = dayKey(shiftDay(parisDay(jour.now()), 1));
const sp = (t) => (t || '').replace(/[\u00a0\u202f]/g, ' ').trim();
const waitText = (page, sel, re) => page.waitForFunction(([s, src]) => {
  const all = [...document.querySelectorAll(s)].map((e) => `${e.ariaLabel || ''} ${e.textContent}`.replace(/[\u00a0\u202f]/g, ' '));
  return all.some((t) => new RegExp(src).test(t));
}, [sel, re.source], { timeout: TIMEOUT }).catch(async (e) => { throw new Error(`${sel} : ${re} — ${sp(await page.locator(sel).first().textContent({ timeout: 500 }).catch(() => 'absent'))} (${e.name})`); });
const back = async (page) => { await page.click('[data-testid=screen-back]'); await page.waitForSelector('.screen', { state: 'detached' }); };
const newRdv = async (page) => { await page.click('[data-testid=action-plus]'); await page.click('[data-testid=sante-rdv]'); await page.waitForSelector('[data-testid=sheet-rdv]'); };
const rdvs = () => rest(env.parent, `events?household_id=eq.${TEST_HOUSEHOLD}&type=eq.rdv&deleted_at=is.null&select=id,data,created_by&order=created_at`);
/** Attend que la dernière modification soit partie, puis lit le RDV sur le serveur. */
const stored = async (page, id, want) => {
  await waitSettled(page, (events, [i, w]) => JSON.stringify(events.find((e) => e.id === i)?.data?.precision ?? null) === w, [id, JSON.stringify(want)]);
  return (await rdvs()).find((e) => e.id === id).data;
};

before(async () => {
  env = await setup();
  await cleanTestHousehold(env.parent, env.garde);
  await cal.clean(env.parent, env.garde);
  [{ id: babyId }] = await rest(env.parent, `babies?household_id=eq.${TEST_HOUSEHOLD}&select=id&order=created_at`);
  const prepare = async (ctx) => { await jour.prepare(ctx); await cal.prepare(ctx); };
  [A, G] = await Promise.all([
    openApp(env, env.parent, 'A', { device: devices['iPhone 13'], prepare }),
    openApp(env, env.garde, 'G', { device: devices['Pixel 7'], prepare }),
  ]);
  for (const x of [A, G]) { x.page.setDefaultTimeout(8000); await waitRealtime(x.page); }
});

after(async () => {
  if (env?.parent) {
    await cleanTestHousehold(env.parent, env.garde).catch(() => {});
    await cal.clean(env.parent, env.garde).catch(() => {});
  }
  await env?.browser?.close();
  await env?.server?.close();
});

let osteo;

test('saisie : « Quel rendez-vous ? » avec « Autre » seulement ; le nom sur l\'accueil, dans Santé et le calendrier', async () => {
  const p = A.page;
  await newRdv(p);
  const field = p.locator('[data-testid=rdv-precision]');
  assert.equal(await field.isVisible(), false, 'pédiatre : pas de champ');
  await p.click('[data-testid=rdv-cat-autre]');
  assert.equal(await field.isVisible(), true);
  assert.equal(await p.getByLabel('Quel rendez-vous ?').getAttribute('data-testid'), 'rdv-precision', 'le champ a son nom');
  assert.equal(await p.getAttribute('[data-testid=rdv-precision]', 'maxlength'), '60');
  assert.equal(await p.textContent('#rdv-precision-aide'), 'Visible dans le calendrier et les notifications');
  await p.fill('[data-testid=rdv-precision]', ' ostéopathe ');
  await p.fill('[data-testid=rdv-date]', DEMAIN);
  await p.fill('[data-testid=rdv-heure]', '10:30');
  await p.fill('[data-testid=rdv-notes]', 'NOTES SECRETES');
  await checkLayout(p, 'saisie d\'un RDV');
  await p.screenshot({ path: `${SHOTS}v38-iphone-13-jour-saisie.png`, animations: 'disabled' });
  await p.click('[data-testid=rdv-save]');
  await waitText(p, '[data-testid=toast-text]', /RDV ostéopathe noté · demain 10:30/);
  for (const x of [A, G]) await waitText(x.page, '[data-testid=hc-rdv]', /Prochain RDV : 10:30, demain, Ostéopathe/);
  [osteo] = await rdvs();
  assert.deepEqual(osteo.data, { categorie: 'autre', precision: 'ostéopathe', notes: 'NOTES SECRETES' });

  await p.click('[data-testid=action-plus]');
  await p.click('[data-testid=plus-sante]');
  await waitText(p, '[data-testid=sante-rdv]', /ostéopathe · demain 10:30/);
  await back(p);
  await G.page.click('[data-testid=hc-rdv]');
  await waitText(G.page, '[data-testid=cal-rdv]', /RDV ostéopathe · 10:30/);
  await waitText(G.page, '[data-testid=cal-prochain]', /Ostéopathe · demain 10:30/);
  await checkLayout(G.page, 'calendrier');
});

test('un seul RDV vers l\'agenda, et l\'abonnement : le nom, jamais les notes ; l\'astuce sur iPhone', async () => {
  const g = G.page;
  await g.click('[data-testid=agenda-ajouter]');
  await waitText(g, '[data-testid=sheet-agenda]', /Bébé test · RDV ostéopathe · demain 10:30/);
  const [download] = await Promise.all([g.waitForEvent('download'), g.click('[data-testid=agenda-fichier]')]);
  assert.equal(download.suggestedFilename(), `rdv-osteopathe-${DEMAIN}.ics`);
  assert.match(readFileSync(await download.path(), 'utf8'), /SUMMARY:Bébé test · RDV ostéopathe\r\n/);
  await back(g);

  const p = A.page;
  await p.click('[data-testid=open-reglages]');
  await p.click('[data-testid=reg-abonnement]');
  await p.waitForSelector('[data-testid=sheet-abonnement] .sheet-body[data-state=ici]', { timeout: TIMEOUT });
  assert.ok(sp(await p.textContent('[data-testid=sheet-abonnement]')).includes('Pour voir un changement tout de suite : Calendrier › Calendriers, puis tire la liste vers le bas.'));
  await checkLayout(p, 'abonnement');
  await p.screenshot({ path: `${SHOTS}v38-iphone-13-jour-abonnement.png`, animations: 'disabled' });
  const url = (await p.getAttribute('[data-testid=abo-ouvrir]', 'href')).replace('webcal:', 'https:');
  // Le vrai présent, pas celui du test : un RDV dans deux jours, au nom qui essaie d'en ajouter un autre.
  const id = crypto.randomUUID();
  await restWrite(env.parent, 'POST', 'events', {
    id, household_id: TEST_HOUSEHOLD, baby_id: babyId, type: 'rdv', started_at: new Date(Date.now() + 2 * 86_400_000).toISOString(),
    data: { categorie: 'autre', precision: 'RDV kiné, salle 2; END:VEVENT \\n BEGIN:VEVENT 👶', notes: 'NOTES SECRETES' },
  });
  const { status, text } = await cal.read(url);
  assert.equal(status, 200);
  const flat = text.replace(/\r\n /g, '');
  assert.ok(flat.includes('SUMMARY:RDV kiné\\, salle 2\\; END:VEVENT \\\\n BEGIN:VEVENT 👶\r\n'), flat);
  assert.doesNotMatch(flat, /SECRET|Bébé/);
  assert.equal(flat.split('\r\n').filter((l) => l === 'BEGIN:VEVENT').length, flat.split('\r\n').filter((l) => l.startsWith('UID:')).length);
  await restWrite(env.parent, 'PATCH', `events?id=eq.${id}`, { deleted_at: new Date().toISOString() });
  await p.click('[data-testid=sheet-abonnement] .sheet-close');
  await back(p);
});

test('modification : le nom est repris ; « RDV » pas doublé ; autre catégorie, puis vide', async () => {
  const p = A.page;
  const edit = async () => { await p.click('[data-testid=hc-rdv]'); await p.click(`[data-testid=cal-rdv][data-id="${osteo.id}"] button`); await p.waitForSelector('[data-testid=sheet-edit]'); };
  const field = p.locator('[data-testid=edit-rdv-precision]');
  await edit();
  assert.equal(await field.inputValue(), 'ostéopathe');
  await p.click('[data-testid=edit-rdv-cat-pmi]');
  assert.equal(await field.isVisible(), false);
  await p.click('[data-testid=edit-rdv-cat-autre]');
  assert.equal(await field.inputValue(), 'ostéopathe', 'rien n\'est perdu en changeant d\'avis');
  await field.fill('RDV chez l\'ostéo, 2e étage');
  await checkLayout(p, 'modification d\'un RDV');
  await p.click('[data-testid=edit-save]');
  await waitText(p, '[data-testid=cal-rdv]', /RDV chez l'ostéo, 2e étage · 10:30/);
  assert.doesNotMatch(await p.textContent('[data-testid=cal-rdv]'), /RDV RDV/);
  assert.equal((await stored(p, osteo.id, 'RDV chez l\'ostéo, 2e étage')).notes, 'NOTES SECRETES');
  await back(p);

  await edit();
  await p.click('[data-testid=edit-rdv-cat-pmi]');
  await p.click('[data-testid=edit-save]');
  await waitText(p, '[data-testid=cal-rdv]', /RDV PMI · 10:30/);
  assert.deepEqual(await stored(p, osteo.id, null), { categorie: 'pmi', notes: 'NOTES SECRETES' });
  await back(p);

  await edit();
  await p.click('[data-testid=edit-rdv-cat-autre]');
  assert.equal(await field.inputValue(), '');
  await p.click('[data-testid=edit-save]');
  await waitText(p, '[data-testid=cal-rdv]', /Rendez-vous · 10:30/);
  await waitText(p, '[data-testid=cal-prochain]', /Rendez-vous · demain 10:30/);
  await back(p);
  await waitText(p, '[data-testid=hc-rdv]', /demain, Rendez-vous/);
});

test('garde : note le sien ; RDV passé dans la Journée, l\'impression et l\'export', async () => {
  const g = G.page;
  await newRdv(g);
  await g.click('[data-testid=rdv-cat-autre]');
  await g.fill('[data-testid=rdv-precision]', 'rendez-vous kiné');
  await g.fill('[data-testid=rdv-date]', dayKey(parisDay(jour.now())));
  await g.fill('[data-testid=rdv-heure]', '09:15');
  await g.click('[data-testid=rdv-save]');
  await waitText(g, '[data-testid=toast-text]', /RDV kiné noté/);
  for (const x of [A, G]) {
    await waitText(x.page, '[data-testid=recent][data-type=rdv]', /RDV kiné/);
    await x.page.click('[data-testid=voir-historique]');
    await waitText(x.page, '[data-testid=tl-item][data-type=rdv]', /RDV kiné.*par Garde test/);
    await back(x.page);
  }
  const p = A.page;
  await p.click('[data-testid=open-reglages]');
  await p.click('[data-testid=reg-impression]');
  await waitText(p, '[data-testid=impr-rdv]', /kiné · /);
  await waitText(p, '[data-testid=impr-rdv]', /À venir · rendez-vous/);
  await back(p);
  await p.click('[data-testid=open-reglages]');
  await p.evaluate(() => Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true }));
  const [download] = await Promise.all([p.waitForEvent('download'), p.click('[data-testid=reg-export]')]);
  const { saisies } = JSON.parse(readFileSync(await download.path(), 'utf8'));
  assert.deepEqual(saisies.filter((e) => e.type === 'rdv').map((e) => e.data.precision ?? null).sort(), [null, 'rendez-vous kiné'].sort());
});

test('nom collé avec tabulation, retour à la ligne et insécables : une seule ligne propre, à la création et à la modification', async () => {
  const g = G.page;
  const collé = '\t\u00a0RDV\u00a0kiné,\tDr\u202fMartin\r\nsalle\u00a0\u00a02 \t';
  const propre = 'RDV kiné, Dr Martin salle 2';
  await G.ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(env.server.url).origin });
  /** Un vrai collage (Ctrl+V), puis l'état du champ juste avant d'enregistrer. */
  const paste = async (sel) => {
    await g.evaluate((t) => navigator.clipboard.writeText(t), collé);
    await g.fill(sel, '');
    await g.focus(sel);
    await g.keyboard.press('ControlOrMeta+V');
    assert.match(await g.inputValue(sel), /\t.*\u00a0/, 'le champ contient bien ce qui a été collé');
  };
  await newRdv(g);
  await g.click('[data-testid=rdv-cat-autre]');
  await paste('[data-testid=rdv-precision]');
  await g.fill('[data-testid=rdv-date]', dayKey(shiftDay(parisDay(jour.now()), 3)));
  await g.fill('[data-testid=rdv-heure]', '11:00');
  await g.click('[data-testid=rdv-save]');
  await waitText(g, '[data-testid=toast-text]', /RDV kiné, Dr Martin salle 2 noté/);
  // waitSettled : la saisie est partie, rien n'attend dans la file.
  await waitSettled(g, (events, p) => events.some((e) => e.data?.precision === p), propre);
  const id = (await rdvs()).find((e) => e.data.precision === propre)?.id;
  assert.ok(id, 'enregistré par la base');

  await g.click('[data-testid=hc-rdv]');
  await g.click(`[data-testid=cal-prochain][data-id="${id}"] button`);
  const edit = async () => { await g.click(`[data-testid=cal-rdv][data-id="${id}"] button`); await g.waitForSelector('[data-testid=sheet-edit]'); };
  await edit();
  await g.fill('[data-testid=edit-rdv-precision]', 'ORL');
  await g.click('[data-testid=edit-save]');
  await stored(g, id, 'ORL');
  await edit();
  await paste('[data-testid=edit-rdv-precision]');
  await g.click('[data-testid=edit-save]');
  assert.deepEqual(await stored(g, id, propre), { categorie: 'autre', precision: propre });
  // Que des espaces : comme un champ vide.
  await edit();
  await g.fill('[data-testid=edit-rdv-precision]', '\t\u00a0 ');
  await g.click('[data-testid=edit-save]');
  assert.deepEqual(await stored(g, id, null), { categorie: 'autre' });
  assert.equal(await g.locator('[data-testid=notice]').count(), 0, 'aucun refus du serveur');
  await back(g);
  await restWrite(env.garde, 'PATCH', `events?id=eq.${id}`, { deleted_at: new Date().toISOString() });
});

test('360, 375 et 390 px, texte agrandi, jour et nuit : le nom le plus long tient', async () => {
  const long = 'Consultation échographie des hanches, clinique des Œillets 2e';
  const precision = long.slice(0, 60);
  await restWrite(env.parent, 'POST', 'events', {
    id: crypto.randomUUID(), household_id: TEST_HOUSEHOLD, baby_id: babyId, type: 'rdv', started_at: new Date(jour.now() + 3_600_000).toISOString(), data: { categorie: 'autre', precision },
  });
  await Promise.all([[360, 'nuit', env.garde], [375, 'jour', env.parent], [390, 'nuit', env.parent]].map(async ([w, theme, who]) => {
    const X = await openApp(env, who, `${w}`, { device: { ...devices['iPhone 13'], viewport: { width: w, height: 700 }, screen: { width: w, height: 700 } }, theme, prepare: jour.prepare });
    const p = X.page;
    p.setDefaultTimeout(8000);
    await p.addStyleTag({ content: '.sheet, .screen { font-size: 130% } .input, .field-label, .field-hint, .cal-t, .cal-s { font-size: 21px !important }' });
    await waitText(p, '[data-testid=hc-rdv]', /Consultation échographie/);
    await p.click('[data-testid=hc-rdv]');
    await waitText(p, '[data-testid=cal-rdv]', new RegExp(`RDV ${precision}`));
    await checkLayout(p, `calendrier ${w} ${theme}`);
    if (theme === 'nuit') await checkNoWhite(p, `calendrier ${w}`);
    await p.click('[data-testid=cal-ajouter-rdv]');
    await p.click('[data-testid=rdv-cat-autre]');
    await p.fill('[data-testid=rdv-precision]', precision);
    await checkLayout(p, `saisie ${w} ${theme}`);
    if (theme === 'nuit') await checkNoWhite(p, `saisie ${w}`);
    await p.screenshot({ path: `${SHOTS}v38-${w}-${theme}-saisie.png`, animations: 'disabled' });
    await X.ctx.close();
  }));
});

test('la base refuse un retour à la ligne et plus de 60 caractères, même hors de l\'app', async () => {
  const post = (precision) => restWrite(env.parent, 'POST', 'events', {
    id: crypto.randomUUID(), household_id: TEST_HOUSEHOLD, baby_id: babyId, type: 'rdv', started_at: new Date().toISOString(), data: { categorie: 'autre', precision },
  });
  for (const bad of ['ostéo\nEND:VEVENT', 'ostéo\rEND:VEVENT', 'x'.repeat(61), 12, null]) await assert.rejects(post(bad), /23514/, JSON.stringify(bad));
});
