// Clea & Nous — notifications sur CE téléphone (Web Push) : s'abonner, se désabonner, essai.
// Le contenu et le moment des envois sont décidés par le serveur (private.push_dues, toutes les 5 min) ;
// l'affichage et le tap sont dans sw.js. Désactivées par défaut ; parents seulement.
// - iPhone : seulement dans l'app installée (iOS 16.4 et plus) ; l'autorisation se demande sur un tap ;
// - une ligne par compte et par téléphone dans push_subscriptions (RLS : chacun les siennes) ;
// - l'adresse d'abonnement change parfois toute seule : revérifiée à l'ouverture (checkPush).

import { supabase } from './auth.js';
import { VAPID_PUBLIC_KEY } from '../config.js';
import { parseTarget, reminderStatus, toMs } from './calc.js';

const DEVICE_KEY = 'clea-et-nous-appareil';        // identifiant de ce téléphone, gardé à la déconnexion
const WANTED_KEY = 'clea-et-nous-notifications';   // « 1 » : activées ici par quelqu'un
const CHECK_EVERY = 12 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

/** Erreur à montrer telle quelle. */
export class PushError extends Error {}

function deviceId() {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) { id = crypto.randomUUID(); localStorage.setItem(DEVICE_KEY, id); }
  return id;
}

const keyBytes = () => {
  const s = atob(VAPID_PUBLIC_KEY.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

/** Le service worker enregistré, s'il existe (attend au plus 5 s son installation), sinon null. */
async function registration() {
  if (!('serviceWorker' in navigator)) return null;
  const reg = await navigator.serviceWorker.getRegistration('./').catch(() => null);
  if (!reg) return null;
  if (reg.active) return reg;
  return Promise.race([navigator.serviceWorker.ready, new Promise((r) => { setTimeout(() => r(null), 5000); })]);
}

/**
 * Où en est ce téléphone.
 * @returns {Promise<{ state: 'installer'|'absent'|'bloque'|'non'|'oui', reg?: ServiceWorkerRegistration }>}
 *   installer : iPhone, app ouverte dans Safari ; absent : navigateur sans notifications ;
 *   bloque : refusées dans les réglages du téléphone.
 */
export async function pushState() {
  if (isIOS() && !installed()) return { state: 'installer' };
  if (!('PushManager' in window) || !('Notification' in window) || !VAPID_PUBLIC_KEY) return { state: 'absent' };
  const reg = await registration();
  if (!reg?.pushManager) return { state: 'absent' };
  if (Notification.permission === 'denied') return { state: 'bloque', reg };
  const sub = Notification.permission === 'granted' ? await reg.pushManager.getSubscription() : null;
  return { state: sub && localStorage.getItem(WANTED_KEY) ? 'oui' : 'non', reg };
}

const subscribe = (reg) => reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes() });

/** Enregistre l'abonnement de ce téléphone pour ce compte. */
async function register(ctx, sub) {
  const { endpoint, keys } = sub.toJSON();
  const row = {
    household_id: ctx.householdId, user_id: ctx.userId, device_id: deviceId(), endpoint, p256dh: keys.p256dh, auth: keys.auth,
  };
  // La même adresse sous un ancien identifiant de ce téléphone (stockage effacé) : l'ancienne ligne part.
  await supabase.from('push_subscriptions').delete().eq('endpoint', endpoint).neq('device_id', row.device_id);
  const { error, status } = await supabase.from('push_subscriptions').upsert(row, { onConflict: 'user_id,device_id' });
  return error ? Object.assign(error, { status }) : null;
}

/** Fait avec la clé actuelle du serveur ? (clé illisible par ce navigateur : on suppose que oui) */
function sameKey(sub) {
  const used = sub.options?.applicationServerKey;
  if (!used) return true;
  const a = new Uint8Array(used);
  return keyBytes().every((x, i) => x === a[i]);
}

/** Abonnement neuf : l'ancien est rendu au navigateur, qui donne une nouvelle adresse. */
async function renew(reg) {
  await (await reg.pushManager.getSubscription())?.unsubscribe();
  return subscribe(reg);
}

/**
 * Active les notifications ici. À appeler directement dans le tap (reg déjà connu) : l'iPhone n'accepte
 * la demande d'autorisation que dans la foulée du geste.
 */
export async function enablePush(ctx, reg) {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new PushError(permission === 'denied'
      ? 'Notifications refusées. Pour changer d\'avis : réglages du téléphone, Notifications, Clea & Nous.'
      : 'Autorisation non donnée.');
  }
  let sub;
  try {
    sub = await subscribe(reg);
  } catch (err) {
    // Un abonnement fait avec une ancienne clé du serveur : on repart de zéro.
    if (err?.name !== 'InvalidStateError') throw new PushError(`Abonnement impossible sur ce téléphone (${err?.message || err}).`);
    sub = await renew(reg);
  }
  let error = await register(ctx, sub);
  // Adresse encore rattachée à un autre compte (déconnexion sans réseau) : on en prend une neuve.
  if (error?.code === '23505') { sub = await renew(reg); error = await register(ctx, sub); }
  if (error) {
    await sub.unsubscribe().catch(() => {});
    throw new PushError(error.code === '23514' ? 'Ce navigateur n\'est pas pris en charge.'
      : !error.status ? 'Pas de connexion : les notifications ne sont pas activées.'
        : `Activation refusée : ${error.message}`);
  }
  localStorage.setItem(WANTED_KEY, '1');
}

/**
 * Désactive ici : la ligne du serveur d'abord, puis l'abonnement du téléphone. Sans réseau, l'adresse
 * abandonnée est refusée au prochain envoi (404 / 410) et le serveur supprime alors la ligne.
 */
export async function disablePush() {
  const wanted = localStorage.getItem(WANTED_KEY);
  localStorage.removeItem(WANTED_KEY);
  const reg = await registration();
  const sub = await reg?.pushManager?.getSubscription().catch(() => null);
  if (!wanted && !sub) return;
  await supabase.from('push_subscriptions').delete().eq('device_id', deviceId()).then(() => {}, () => {});
  await sub?.unsubscribe().catch(() => {});
  for (const n of await reg?.getNotifications?.().catch(() => []) || []) n.close();
}

let checkedAt = 0;

/**
 * À l'ouverture de l'app : si les notifications sont activées ici, l'abonnement existe-t-il encore, des
 * deux côtés ? iOS et Android le changent parfois sans prévenir ; le serveur supprime les expirés.
 */
export async function checkPush(ctx, { force = false } = {}) {
  if (!localStorage.getItem(WANTED_KEY) || !navigator.onLine) return;
  if (!force && Date.now() - checkedAt < CHECK_EVERY) return;
  const reg = await registration();
  if (!reg?.pushManager || Notification.permission !== 'granted') return;
  const { data, error } = await supabase.from('push_subscriptions').select('endpoint')
    .eq('user_id', ctx.userId).eq('device_id', deviceId()).maybeSingle();
  if (error) return;
  checkedAt = Date.now();
  let sub = await reg.pushManager.getSubscription();
  // Ligne absente alors qu'on était abonné : le serveur l'a retirée, l'adresse ne marche plus.
  // Clé du serveur changée (cles-vapid.mjs) : l'ancien abonnement serait refusé.
  if (!sub || !data || !sameKey(sub)) sub = await renew(reg);
  if (sub.endpoint !== data?.endpoint) await register(ctx, sub);
}

/** « Envoyer un essai » : la fonction envoie une vraie notification à ce téléphone. */
export async function sendTrial(ctx) {
  await checkPush(ctx, { force: true });
  const call = () => supabase.functions.invoke('notifier', { body: { appareil: deviceId() } });
  let { data, error } = await call();
  // Adresse expirée : le serveur vient de retirer la ligne. On en prend une neuve, et on recommence une fois.
  if (data?.erreur === 'expire') {
    await checkPush(ctx, { force: true });
    ({ data, error } = await call());
  }
  if (error) {
    const status = error.context?.status;
    throw new PushError(!status ? 'Pas de connexion : essai non envoyé.'
      : status === 404 ? 'Ce téléphone n\'est plus abonné : désactive puis réactive les notifications.'
        : `Essai non envoyé (erreur ${status}).`);
  }
  if (data?.ok) return;
  if (data?.erreur === 'expire') throw new PushError('L\'abonnement de ce téléphone a expiré : désactive puis réactive les notifications.');
  throw new PushError(`Le service de notifications a refusé l'essai (${data?.statut ?? 'pas de réponse'}).`);
}

/** Les notifications ont été activées sur ce téléphone. */
export const pushWanted = () => Boolean(localStorage.getItem(WANTED_KEY));

/**
 * Retire de l'écran ce qui n'est plus vrai : « pas encore notée » (notée ailleurs, « Pas aujourd'hui », la
 * veille) ; rendez-vous passé, supprimé ou repoussé.
 */
export async function tidyNotifications(reminders, events, nowMs) {
  const reg = await registration();
  for (const n of await reg?.getNotifications?.() || []) {
    const target = parseTarget(n.data?.ouvrir);
    if (!target) continue; // essai
    if (target.kind === 'rdv') {
      const at = toMs(events.find((e) => e.id === target.id && !e.deleted_at)?.started_at);
      if (!(at > nowMs && at < nowMs + 32 * HOUR)) n.close();
      continue;
    }
    const r = (reminders || []).find((x) => x.id === target.id && x.active);
    if (!r || reminderStatus(r, events, nowMs).state !== 'du') n.close();
  }
}
