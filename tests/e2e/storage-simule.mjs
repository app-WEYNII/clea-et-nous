// Clea & Nous — fichiers des souvenirs pendant les e2e.
//
// - Par défaut : le vrai Storage (buckets « souvenirs » et « souvenirs-videos », foyer de TEST).
// - E2E_STORAGE=simule : les VIDÉOS (.mp4) sont gardées en mémoire, partagées entre les téléphones du
//   test : c'est ce qui permet de tester avant la migration qui crée leur bucket. Les photos et toutes
//   les vignettes vont au vrai Storage. Les droits ne sont PAS simulés : ils sont vérifiés en SQL
//   (essai à blanc, verif_rls).
// - Dans les deux cas : refuse(test) fait refuser certains envois, comme le ferait le serveur ;
//   sent et read gardent les chemins envoyés et téléchargés, dans l'ordre.

import { SUPABASE_URL, SUPABASE_KEY } from '../../config.js';

export const SIMULE = process.env.E2E_STORAGE === 'simule';
const isVideo = (path) => path.endsWith('.mp4');

export function photoStorage() {
  const files = new Map(); // chemin → base64 (mode simulé)
  const sent = [];
  const read = [];
  let refused = () => false;

  const handle = (_source, { method, path, b64, prefix }) => {
    if (prefix != null) { // liste du bucket des vidéos
      if (!SIMULE) return { reel: true };
      const list = [...files].filter(([p]) => p.startsWith(`${prefix}/`)).map(([p, data]) => ({ id: p, name: p.slice(prefix.length + 1), metadata: { size: Buffer.from(data, 'base64').length } }));
      return { status: 200, body: list };
    }
    (method === 'GET' ? read : sent).push(path);
    if (method !== 'GET' && refused(path)) return { status: 400, body: { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' } };
    if (!SIMULE || !isVideo(path)) return { reel: true };
    if (method !== 'GET') { files.set(path, b64); return { status: 200, body: { Key: `souvenirs-videos/${path}`, Id: 'simule' } }; }
    return files.has(path) ? { status: 200, b64: files.get(path) } : { status: 400, body: { statusCode: '404', error: 'not_found', message: 'Object not found' } };
  };

  return {
    sent,
    read,
    refuse: (test) => { refused = test || (() => false); },
    /** Dépose un fichier avec les droits d'une session, comme l'aurait fait un autre téléphone. */
    async put(session, path, buffer) {
      if (SIMULE && isVideo(path)) { files.set(path, buffer.toString('base64')); return; }
      const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${isVideo(path) ? 'souvenirs-videos' : 'souvenirs'}/${path}`, {
        method: 'POST',
        headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.access_token}`, 'x-upsert': 'true', 'Content-Type': isVideo(path) ? 'video/mp4' : 'image/jpeg' },
        body: buffer,
      });
      if (!res.ok) throw new Error(`dépôt de ${path} → ${res.status} ${await res.text()}`);
    },
    /** Un fichier tel qu'il est sur le serveur. */
    async get(session, path) {
      if (SIMULE && isVideo(path)) return Buffer.from(files.get(path) || '', 'base64');
      const res = await fetch(`${SUPABASE_URL}/storage/v1/object/authenticated/${isVideo(path) ? 'souvenirs-videos' : 'souvenirs'}/${path}`, {
        headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.access_token}` },
      });
      if (!res.ok) throw new Error(`lecture de ${path} → ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    },
    /** À brancher sur chaque contexte, avant l'ouverture de la page. */
    async install(ctx) {
      await ctx.exposeBinding('__photosTest', handle);
      await ctx.addInitScript(() => {
        const real = window.fetch.bind(window);
        const json = (r) => new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
        window.fetch = async (input, init = {}) => {
          const url = typeof input === 'string' ? input : input.url || String(input);
          if (!navigator.onLine) return real(input, init);
          if (/\/storage\/v1\/object\/list\/souvenirs-videos$/.test(url)) {
            const r = await window.__photosTest({ prefix: JSON.parse(init.body).prefix });
            return r.reel ? real(input, init) : json(r);
          }
          const m = url.match(/\/storage\/v1\/object\/(?:authenticated\/)?souvenirs(?:-videos)?\/([^?]+\.(?:jpg|mp4))/);
          if (!m) return real(input, init);
          const method = (init.method || 'GET').toUpperCase();
          let b64 = null;
          if (method !== 'GET' && m[1].endsWith('.mp4')) {
            const file = init.body instanceof FormData ? [...init.body.values()].find((x) => x instanceof Blob) : new Blob([init.body]);
            const bytes = new Uint8Array(await file.arrayBuffer());
            let s = '';
            for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
            b64 = btoa(s);
          }
          const r = await window.__photosTest({ method, path: decodeURIComponent(m[1]), b64 });
          if (r.reel) return real(input, init);
          return r.b64
            ? new Response(Uint8Array.from(atob(r.b64), (c) => c.charCodeAt(0)), { status: 200, headers: { 'content-type': 'video/mp4' } })
            : json(r);
        };
      });
    },
  };
}
