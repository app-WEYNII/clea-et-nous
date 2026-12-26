// Clea & Nous — photos de souvenirs pendant les e2e.
//
// - Par défaut : le vrai Storage (bucket « souvenirs », foyer de TEST).
// - E2E_STORAGE=simule : les fichiers au NOUVEAU format (<souvenir>_<photo>.jpg) sont gardés en
//   mémoire, partagés entre les téléphones du test. Pour essayer l'app avant que la migration
//   20261226_souvenirs_photos soit appliquée (le vrai bucket les refuserait). L'ancien format va
//   toujours au vrai Storage. Les droits ne sont PAS simulés : ils sont vérifiés en SQL
//   (essai à blanc, verif_rls).
// - Dans les deux cas : refuse(test) fait refuser certains envois, comme le ferait le serveur.

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const NOUVEAU = new RegExp(`^${UUID}/${UUID}_${UUID}(_mini)?\\.jpg$`);
export const SIMULE = process.env.E2E_STORAGE === 'simule';

export function photoStorage() {
  const files = new Map(); // chemin → base64 (mode simulé)
  const sent = [];         // chemins des envois demandés, dans l'ordre
  let refused = () => false;

  const handle = (_source, { method, path, b64 }) => {
    if (method !== 'GET') {
      sent.push(path);
      if (refused(path)) return { status: 400, body: { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' } };
    }
    if (!SIMULE || !NOUVEAU.test(path)) return { reel: true };
    if (method !== 'GET') { files.set(path, b64); return { status: 200, body: { Key: `souvenirs/${path}`, Id: 'simule' } }; }
    return files.has(path) ? { status: 200, b64: files.get(path) } : { status: 400, body: { statusCode: '404', error: 'not_found', message: 'Object not found' } };
  };

  return {
    sent,
    refuse: (test) => { refused = test || (() => false); },
    /** À brancher sur chaque contexte, avant l'ouverture de la page. */
    async install(ctx) {
      await ctx.exposeBinding('__photosTest', handle);
      await ctx.addInitScript(() => {
        const real = window.fetch.bind(window);
        window.fetch = async (input, init = {}) => {
          const url = typeof input === 'string' ? input : input.url || String(input);
          const m = url.match(/\/storage\/v1\/object\/(?:authenticated\/)?souvenirs\/([^?]+\.jpg)/);
          if (!m || !navigator.onLine) return real(input, init);
          const method = (init.method || 'GET').toUpperCase();
          let b64 = null;
          if (method !== 'GET') {
            const file = init.body instanceof FormData ? [...init.body.values()].find((x) => x instanceof Blob) : new Blob([init.body]);
            const bytes = new Uint8Array(await file.arrayBuffer());
            let s = '';
            for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
            b64 = btoa(s);
          }
          const r = await window.__photosTest({ method, path: decodeURIComponent(m[1]), b64 });
          if (r.reel) return real(input, init);
          return r.b64
            ? new Response(Uint8Array.from(atob(r.b64), (c) => c.charCodeAt(0)), { status: 200, headers: { 'content-type': 'image/jpeg' } })
            : new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
        };
      });
    },
  };
}
