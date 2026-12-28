// Clea & Nous — notifications pendant les e2e. AUCUN envoi réel, jamais.
//
// - toujours simulés : l'abonnement auprès d'Apple ou Google (PushManager, impossible dans un navigateur de
//   test) et la fonction « notifier » (« Envoyer un essai ») ; les messages reçus sont remis au vrai
//   service worker par le protocole de Chrome (deliver) ;
// - E2E_PUSH=simule : en plus, la table push_subscriptions et les deux nouvelles colonnes de reminders sont
//   gardées en mémoire. Sert à tester AVANT la migration 20261228_notifications. Les droits ne sont pas
//   simulés : ils se vérifient en SQL (essai à blanc, verif_rls).

import { VAPID_PUBLIC_KEY } from '../../config.js';

export const SIMULE = process.env.E2E_PUSH === 'simule';
/** Une clé publique quelconque, tant que les vraies n'existent pas. */
const TEST_KEY = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';

/** Pour setup() : le serveur de test donne une clé à l'app si config.js n'en a pas encore. */
export const patchConfig = (rel, body) => (rel === 'config.js' && !VAPID_PUBLIC_KEY
  ? body.toString().replace("VAPID_PUBLIC_KEY = ''", `VAPID_PUBLIC_KEY = '${TEST_KEY}'`) : null);

const userOf = (req) => {
  const jwt = (req.headers().authorization || '').split('.')[1];
  return jwt ? JSON.parse(Buffer.from(jwt, 'base64url')).sub : null;
};

export function pushServer() {
  const rows = [];           // push_subscriptions
  const extra = new Map();   // id du rappel → { repeat_hours, end_time }
  const trials = [];         // appels de « Envoyer un essai »
  let answer = () => ({ status: 200, body: { ok: true } });

  const match = (row, params) => [...params].every(([k, v]) => {
    if (v.startsWith('eq.')) return String(row[k]) === v.slice(3);
    if (v.startsWith('neq.')) return String(row[k]) !== v.slice(4);
    return true;
  });
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };

  async function subscriptions(route) {
    const req = route.request();
    if (req.method() === 'OPTIONS') { await route.fulfill({ status: 204, headers: cors }); return; }
    const user = userOf(req);
    const params = new URL(req.url()).searchParams;
    const mine = rows.filter((r) => r.user_id === user && match(r, params));
    if (req.method() === 'GET') { await route.fulfill({ json: mine, headers: cors }); return; }
    if (req.method() === 'DELETE') {
      for (const r of mine) rows.splice(rows.indexOf(r), 1);
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    const row = req.postDataJSON();
    if (rows.some((r) => r.endpoint === row.endpoint && !(r.user_id === user && r.device_id === row.device_id))) {
      await route.fulfill({ status: 409, json: { code: '23505', message: 'duplicate key value' }, headers: cors });
      return;
    }
    const old = rows.findIndex((r) => r.user_id === user && r.device_id === row.device_id);
    if (old >= 0) rows[old] = row; else rows.push(row);
    await route.fulfill({ status: 201, headers: cors });
  }

  async function reminders(route) {
    const req = route.request();
    const init = {};
    let kept = {};
    if (['POST', 'PATCH'].includes(req.method())) {
      const { repeat_hours, end_time, ...rest } = req.postDataJSON();
      kept = { ...(repeat_hours != null && { repeat_hours }), ...(end_time && { end_time: `${end_time}:00` }) };
      init.postData = JSON.stringify(rest);
    }
    const res = await route.fetch(init);
    const add = (r) => {
      extra.set(r.id, { repeat_hours: 2, end_time: '22:00:00', ...extra.get(r.id), ...kept });
      return { ...r, ...extra.get(r.id) };
    };
    const body = await res.json().catch(() => null);
    if (!res.ok() || !body) { await route.fulfill({ response: res }); return; }
    await route.fulfill({ response: res, json: Array.isArray(body) ? body.map(add) : add(body) });
  }

  return {
    rows,
    trials,
    /** Réponse de la fonction « notifier » aux prochains essais. */
    answer: (fn) => { answer = fn || (() => ({ status: 200, body: { ok: true } })); },
    /** À passer à openApp({ prepare }). installed : app ouverte depuis l'écran d'accueil d'un iPhone. */
    prepare: ({ origin, permission = 'granted', installed = true }) => async (ctx) => {
      if (permission === 'granted') await ctx.grantPermissions(['notifications'], { origin });
      await ctx.addInitScript(([standalone, denied]) => {
        if (standalone) Object.defineProperty(navigator, 'standalone', { get: () => true });
        if (denied) {
          Object.defineProperty(Notification, 'permission', { get: () => localStorage.getItem('e2e-refuse') || 'default' });
          Notification.requestPermission = async () => { localStorage.setItem('e2e-refuse', 'denied'); return 'denied'; };
        }
        // Abonnement gardé dans le stockage du téléphone, comme le ferait le navigateur.
        const make = (o) => o && {
          endpoint: o.endpoint, options: { applicationServerKey: Uint8Array.from(o.key).buffer },
          toJSON: () => ({ endpoint: o.endpoint, keys: { p256dh: 'A'.repeat(87), auth: 'b'.repeat(22) } }),
          unsubscribe: async () => { localStorage.removeItem('e2e-abonnement'); return true; },
        };
        const read = () => JSON.parse(localStorage.getItem('e2e-abonnement') || 'null');
        PushManager.prototype.getSubscription = async () => make(read());
        PushManager.prototype.subscribe = async ({ userVisibleOnly, applicationServerKey }) => {
          if (!userVisibleOnly || applicationServerKey.length !== 65) throw new Error('abonnement mal demandé');
          if (!read()) localStorage.setItem('e2e-abonnement', JSON.stringify({ endpoint: `https://fcm.googleapis.com/fcm/send/e2e-${crypto.randomUUID()}`, key: [...applicationServerKey] }));
          return make(read());
        };
      }, [installed, permission === 'refuse']);
      await ctx.route('**/functions/v1/notifier', async (route) => {
        const req = route.request();
        if (req.method() === 'OPTIONS') { await route.fulfill({ status: 204, headers: cors }); return; }
        trials.push({ user: userOf(req), ...req.postDataJSON() });
        const { status, body } = answer(trials.length);
        await route.fulfill({ status, json: body, headers: cors });
      });
      if (SIMULE) {
        await ctx.route('**/rest/v1/push_subscriptions*', subscriptions);
        await ctx.route('**/rest/v1/reminders*', reminders);
      }
    },
  };
}

/** Remet un message au service worker de la page, comme l'aurait fait Apple ou Google. */
export async function deliver(page, payload) {
  const cdp = await page.context().newCDPSession(page);
  const id = new Promise((resolve) => {
    cdp.on('ServiceWorker.workerVersionUpdated', ({ versions }) => { for (const v of versions) if (v.status === 'activated') resolve(v.registrationId); });
  });
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.deliverPushMessage', {
    origin: new URL(page.url()).origin, registrationId: await id, data: typeof payload === 'string' ? payload : JSON.stringify(payload),
  });
  await cdp.detach();
}

/** Notifications affichées par l'app. */
export const shown = (page) => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications())
  .map((n) => ({ titre: n.title, texte: n.body, tag: n.tag, ouvrir: n.data?.ouvrir })));

/** Un tap sur la première notification affichée. */
export async function tap(ctx) {
  const [sw] = ctx.serviceWorkers();
  await sw.evaluate(async () => {
    const [n] = await self.registration.getNotifications();
    self.dispatchEvent(new NotificationEvent('notificationclick', { notification: n }));
  });
}
