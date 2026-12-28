// Clea & Nous — configuration Supabase.
// Clé « publishable » (équivalent moderne de la clé anon) : publique par conception,
// la sécurité repose entièrement sur les policies RLS.
// NE JAMAIS mettre ici une clé secrète (sb_secret_… ou service_role).

export const SUPABASE_URL = 'https://ctddwfmvetoootnmzcib.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_4mcQCf7maAPnahc6xR0XAA_EnnDS1zB';

// Clé de stockage de la session (localStorage).
export const AUTH_STORAGE_KEY = 'clea-et-nous-auth';

// Notifications (Web Push) : clé PUBLIQUE du serveur, écrite par supabase/outils/cles-vapid.mjs.
// La clé privée n'est que dans les secrets de l'Edge Function « notifier » (VAPID_KEYS).
export const VAPID_PUBLIC_KEY = 'BMScBhlWkNzEFWiN79V-lxXXvM72pnhvzp4EM5XFSR15pckjn-j_eAxB9HF3poBNPsIdfuXsFGo6R_waPTM-XQg';
