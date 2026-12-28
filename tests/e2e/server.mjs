// Serveur statique de test : sert la racine du repo sous /clea-et-nous/ (comme GitHub Pages).
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
const PREFIX = '/clea-et-nous/';
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png',
};
// Jamais servis, même en local.
// (le dossier supabase/ à la racine, mais pas vendor/supabase.js)
const FORBIDDEN = /(^|[\\/])(\.env[^\\/]*|\.git|node_modules)([\\/]|$)|^supabase[\\/]/;

/** Démarre le serveur ; port 0 = port libre au hasard. patch(chemin, contenu) : modifie un fichier servi. */
export function startServer(port = 0, patch = null) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (!url.pathname.startsWith(PREFIX)) { res.writeHead(404).end(); return; }
    let rel = decodeURIComponent(url.pathname.slice(PREFIX.length)) || 'index.html';
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(ROOT, rel);
    if (!file.startsWith(ROOT + path.sep) || FORBIDDEN.test(rel)) { res.writeHead(403).end(); return; }
    try {
      let body = await readFile(file);
      if (patch) body = patch(rel, body) ?? body;
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(body);
    } catch { res.writeHead(404).end('404'); }
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => {
    resolve({ url: `http://127.0.0.1:${server.address().port}${PREFIX}`, close: () => new Promise((r) => server.close(r)) });
  }));
}

// Lancement direct : node tests/e2e/server.mjs [port]
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  startServer(Number(process.argv[2] || 8765)).then(({ url }) => console.log(url));
}
