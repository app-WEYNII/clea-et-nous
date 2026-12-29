// Clea & Nous — l'abonnement au calendrier pendant les e2e. Foyer « TEST e2e » uniquement.
//
// E2E_CALENDRIER=simule : la table calendar_links est gardée en mémoire, et le fichier est produit par le vrai
// code de la fonction « calendrier », lancé ici, avec les RDV du foyer de test. A servi AVANT la migration
// 20261229_calendrier. Sans la variable (cas normal) : la vraie table et la vraie fonction en ligne. Les droits ne sont
// jamais simulés : ils se vérifient en SQL (essai à blanc, verif_rls).

import assert from 'node:assert/strict';
import { rest, restWrite, TEST_HOUSEHOLD } from './helpers.mjs';
import { createHandler } from '../../supabase/functions/calendrier/traitement.js';

export const SIMULE = process.env.E2E_CALENDRIER === 'simule';

const userOf = (req) => JSON.parse(Buffer.from(req.headers().authorization.split('.')[1], 'base64url')).sub;
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };

/** @param {() => object} session session du parent de test, pour lire les RDV */
export function calendarServer(session) {
  const rows = new Map(); // compte → { token_hash, created_at }

  async function links(route) {
    const req = route.request();
    if (req.method() === 'OPTIONS') { await route.fulfill({ status: 204, headers: cors }); return; }
    const user = userOf(req);
    if (req.method() === 'GET') { await route.fulfill({ json: rows.has(user) ? [rows.get(user)] : [], headers: cors }); return; }
    save(user, req.postDataJSON());
    await route.fulfill({ status: 201, headers: cors });
  }
  const save = (user, row) => {
    assert.deepEqual([row.user_id, row.household_id], [user, TEST_HOUSEHOLD]);
    rows.set(user, { token_hash: row.token_hash, created_at: new Date().toISOString() });
  };

  // La fonction, avec une fausse base qui répond comme public.calendrier_rdv.
  const handler = createHandler({
    env: () => 'https://base.invalid',
    fetch: async (_url, init) => {
      const { p_empreinte } = JSON.parse(init.body);
      if (![...rows.values()].some((r) => r.token_hash === p_empreinte)) return Response.json(null);
      const since = encodeURIComponent(new Date(Date.now() - 3_600_000).toISOString());
      const events = await rest(session(), `events?household_id=eq.${TEST_HOUSEHOLD}&type=eq.rdv&deleted_at=is.null&started_at=gt.${since}&order=started_at&select=id,data,started_at,updated_at`);
      return Response.json(events.map((e) => ({ id: e.id, categorie: e.data.categorie, precision: e.data.categorie === 'autre' ? e.data.precision ?? null : null, debut: e.started_at, modifie: e.updated_at })));
    },
  });

  return {
    /** À passer à openApp({ prepare }). */
    prepare: async (ctx) => { if (SIMULE) await ctx.route('**/rest/v1/calendar_links*', links); },
    /** Le fichier servi à cette adresse https, comme le lirait l'app Calendrier. → { status, text } */
    read: async (url) => {
      const res = SIMULE ? await handler(new Request(url)) : await fetch(url);
      return { status: res.status, text: await res.text() };
    },
    /** Enregistre ce qu'un téléphone envoie, sans lui répondre (réponse perdue en route). */
    write: async (req) => {
      if (SIMULE) save(userOf(req), req.postDataJSON());
      else assert.ok((await fetch(req.url(), { method: 'POST', headers: await req.allHeaders(), body: req.postData() })).ok);
    },
    /** Ligne d'un compte : { token_hash, created_at } ou undefined. */
    link: async (s) => (SIMULE ? rows.get(s.user.id) : (await rest(s, 'calendar_links?select=token_hash,created_at'))[0]),
    clean: async (...sessions) => {
      rows.clear();
      if (!SIMULE) for (const s of sessions) await restWrite(s, 'DELETE', `calendar_links?user_id=eq.${s.user.id}`);
    },
  };
}
