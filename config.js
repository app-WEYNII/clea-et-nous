// Clea & Nous — configuration Supabase.
// Clé « publishable » (équivalent moderne de la clé anon) : publique par conception,
// la sécurité repose entièrement sur les policies RLS.
// NE JAMAIS mettre ici une clé secrète (sb_secret_… ou service_role).

export const SUPABASE_URL = 'https://ctddwfmvetoootnmzcib.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_4mcQCf7maAPnahc6xR0XAA_EnnDS1zB';

// Clé de stockage de la session (localStorage).
export const AUTH_STORAGE_KEY = 'clea-et-nous-auth';
