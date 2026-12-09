// Clea & Nous — connexion par code à 6 chiffres reçu par e-mail.
// Pas de lien magique : sur iPhone il ouvrirait Safari et non la PWA installée.
// Inscription fermée : shouldCreateUser: false.

import { SUPABASE_URL, SUPABASE_KEY, AUTH_STORAGE_KEY } from '../config.js';

// supabase-js est chargé en script classique (vendor/supabase.js) : global `supabase`.
export const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: {
    persistSession: true,       // session conservée dans localStorage
    autoRefreshToken: true,     // jeton renouvelé automatiquement
    detectSessionInUrl: false,  // aucune redirection d'authentification dans cette app
    storageKey: AUTH_STORAGE_KEY,
  },
});

const LAST_EMAIL_KEY = 'clea-et-nous-email';

export const lastEmail = () => localStorage.getItem(LAST_EMAIL_KEY) || '';

/** Envoie le code de connexion par e-mail. */
export async function sendCode(email) {
  email = email.trim().toLowerCase();
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: false },
  });
  if (error) throw new Error(frenchError(error));
  localStorage.setItem(LAST_EMAIL_KEY, email);
}

/** Vérifie le code reçu ; ouvre la session en cas de succès. */
export async function verifyCode(email, code) {
  const { data, error } = await supabase.auth.verifyOtp({
    email: email.trim().toLowerCase(),
    token: code.replace(/\D/g, ''),
    type: 'email',
  });
  if (error) throw new Error(frenchError(error));
  requestPersistentStorage();
  return data.session;
}

/**
 * Session au démarrage.
 * @returns {Promise<{ session: object|null, networkError: boolean }>}
 *   networkError = true si la session existe peut-être mais n'a pas pu être
 *   renouvelée faute de réseau (l'app démarre alors hors ligne).
 */
export async function getStartupSession() {
  try {
    const { data, error } = await supabase.auth.getSession();
    if (data?.session) return { session: data.session, networkError: false };
    return { session: null, networkError: !!error && isNetworkError(error) };
  } catch (err) {
    return { session: null, networkError: isNetworkError(err) };
  }
}

export async function signOut() {
  // scope local : ne déconnecte que cet appareil
  await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
}

/** Appelle cb() quand la session est perdue (jeton révoqué, déconnexion). */
export function onSignedOut(cb) {
  supabase.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') cb();
  });
}

/** Demande au navigateur de ne pas effacer les données locales (IndexedDB, session). */
export async function requestPersistentStorage() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) {
      await navigator.storage.persist();
    }
  } catch { /* non bloquant */ }
}

function isNetworkError(err) {
  return err?.name === 'AuthRetryableFetchError' || err?.status === 0
    || /fetch|network|load failed/i.test(err?.message || '');
}

function frenchError(error) {
  const code = error.code || '';
  const msg = error.message || '';
  if (isNetworkError(error)) return 'Pas de connexion internet. Réessayez quand le réseau revient.';
  if (error.status === 429 || code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit') {
    return 'Trop de demandes. Patientez une minute avant de réessayer.';
  }
  if (code === 'otp_expired' || /expired|invalid/i.test(msg)) return 'Code incorrect ou expiré.';
  if (code === 'otp_disabled' || code === 'signup_disabled' || /signups not allowed/i.test(msg)) {
    return "Cette adresse n'a pas accès à l'application.";
  }
  if (code === 'validation_failed' || /email/i.test(msg)) return 'Adresse e-mail invalide.';
  return `Erreur : ${msg || 'inconnue'}`;
}
