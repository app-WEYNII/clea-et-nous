// Clea & Nous — abonnement au calendrier des RDV (v36) : le lien secret de ce compte.
// L'app Calendrier du téléphone relit toute seule une adresse servie par la fonction « calendrier »
// (supabase/functions/calendrier) : les RDV à venir, titre et heure seulement.
// - parents seulement (règles du serveur) : le lien d'un compte qui n'est plus parent ne donne plus rien ;
// - un lien par compte ; le jeton est tiré ici, le serveur n'en garde que l'empreinte (SHA-256) : il ne
//   peut donc pas le redonner. Le téléphone qui l'a créé le garde, jusqu'à la déconnexion ;
// - en créer un nouveau remplace l'empreinte : l'ancien lien ne donne plus rien.

import { supabase } from './auth.js';
import { SUPABASE_URL } from '../config.js';

const KEY = 'clea-et-nous-calendrier'; // { userId, householdId, tokens: [le dernier, …] }

const hex = (bytes) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
/** Empreinte d'un jeton : la même que la fonction « calendrier ». */
const fingerprint = async (token) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));

const keep = (ctx, tokens) => localStorage.setItem(KEY, JSON.stringify({ userId: ctx.userId, householdId: ctx.householdId, tokens }));
function kept(ctx) {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null');
    return v?.userId === ctx.userId && v.householdId === ctx.householdId ? v.tokens : [];
  } catch { return []; }
}

/** Erreur du serveur, ou pas de réseau (status 0). */
const failure = ({ error, status }) => new Error(status ? `Refusé par le serveur : ${error.message}` : 'Pas de connexion : réessaie avec du réseau.');

/**
 * Adresse du calendrier. https : à copier ; webcal : l'iPhone propose directement de s'abonner.
 * Pas webcals: : d'autres projets signalent qu'iOS le refuse (décision de Luc, 29 déc. 2026).
 */
export const feedUrl = (token) => `${SUPABASE_URL}/functions/v1/calendrier/${token}.ics`;
export const webcalUrl = (token) => feedUrl(token).replace(/^https:/, 'webcal:');

/**
 * Le lien de ce compte, vu de ce téléphone.
 * @returns {Promise<{ state: 'aucun'|'ici'|'ailleurs', token?: string, createdAt?: string }>}
 *   ailleurs : un lien existe, mais ce téléphone ne le connaît pas.
 */
export async function linkState(ctx) {
  const res = await supabase.from('calendar_links').select('token_hash, created_at')
    .eq('household_id', ctx.householdId).eq('user_id', ctx.userId).maybeSingle();
  if (res.error) throw failure(res);
  if (!res.data) return { state: 'aucun' };
  const createdAt = res.data.created_at;
  for (const token of kept(ctx)) {
    if (await fingerprint(token) === res.data.token_hash) return { state: 'ici', token, createdAt };
  }
  return { state: 'ailleurs', createdAt };
}

/** Crée le lien de ce compte ; l'ancien, s'il existe, s'arrête aussitôt. */
export async function newLink(ctx) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  // Gardé AVANT l'envoi, avec les précédents : si la réponse se perd en route, linkState dira lequel est le bon.
  keep(ctx, [token, ...kept(ctx)]);
  const res = await supabase.from('calendar_links')
    .upsert({ household_id: ctx.householdId, user_id: ctx.userId, token_hash: await fingerprint(token) }, { onConflict: 'household_id,user_id' });
  if (res.error) throw failure(res);
  keep(ctx, [token]);
}

/** Déconnexion : ce téléphone oublie le lien. L'abonnement déjà fait dans Calendrier continue. */
export const forgetLink = () => localStorage.removeItem(KEY);
