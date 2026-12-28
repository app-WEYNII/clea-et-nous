// Clea & Nous — crée les clés VAPID des notifications. À lancer UNE fois : node supabase/outils/cles-vapid.mjs
// - la clé publique est écrite dans config.js (publique par nature : l'app s'en sert pour s'abonner) ;
// - le secret VAPID_KEYS (« <publique>.<privée> ») va UNIQUEMENT dans le presse-papiers : il n'est ni
//   affiché, ni écrit dans un fichier. À coller dans Supabase › Edge Functions › Secrets.
// Relancer le script change les clés : chaque téléphone se réabonne tout seul à la prochaine ouverture
// de l'app, mais seulement une fois config.js en ligne ET le nouveau secret collé.

import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const CONFIG = new URL('../../config.js', import.meta.url);
const LINE = /export const VAPID_PUBLIC_KEY = '([^']*)';/;

const config = readFileSync(CONFIG, 'utf8');
const existing = config.match(LINE);
if (!existing) throw new Error('VAPID_PUBLIC_KEY introuvable dans config.js');
if (existing[1] && !process.argv.includes('--remplacer')) {
  console.log('Des clés existent déjà (config.js). Pour les changer : ajouter --remplacer.');
  process.exit(1);
}

const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const publicKey = Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url');
const { d } = await crypto.subtle.exportKey('jwk', pair.privateKey);

// Le presse-papiers d'abord : s'il échoue, config.js ne change pas.
const [cmd, ...args] = { win32: ['clip'], darwin: ['pbcopy'] }[process.platform] || ['xclip', '-selection', 'clipboard'];
const copied = spawnSync(cmd, args, { input: `${publicKey}.${d}` });
if (copied.status !== 0) {
  console.error('Presse-papiers indisponible : rien n\'a été changé.');
  process.exit(1);
}
writeFileSync(CONFIG, config.replace(LINE, `export const VAPID_PUBLIC_KEY = '${publicKey}';`));

console.log(`Clé publique écrite dans config.js : ${publicKey}`);
console.log('Le secret VAPID_KEYS est dans le presse-papiers : colle-le dans Supabase, puis copie autre chose pour l\'effacer.');
