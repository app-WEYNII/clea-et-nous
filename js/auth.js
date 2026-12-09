// Clea & Nous — connexion par code à 6 chiffres reçu par e-mail.
// Pas de lien magique : sur iPhone il ouvrirait Safari et non la PWA installée.
// Inscription fermée : shouldCreateUser: false.

import { SUPABASE_URL, SUPABASE_KEY, AUTH_STORAGE_KEY } from '../config.js';
import { authErrorMessage, isTransientAuthError } from './auth-errors.js';

/** Erreur affichable : message en français + détail technique facultatif. */
export class LoginError extends Error {
  constructor({ message, detail }) {
    super(message);
    this.detail = detail;
  }
}

function toLoginError(error, action) {
  return new LoginError(authErrorMessage(error, action));
}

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
  let error;
  try {
    ({ error } = await supabase.auth.signInWithOtp({
      email,
      options: { shouldCreateUser: false },
    }));
  } catch (err) {
    error = err;
  }
  if (error) throw toLoginError(error, 'send');
  localStorage.setItem(LAST_EMAIL_KEY, email);
}

/** Vérifie le code reçu ; ouvre la session en cas de succès. */
export async function verifyCode(email, code) {
  let data, error;
  try {
    ({ data, error } = await supabase.auth.verifyOtp({
      email: email.trim().toLowerCase(),
      token: code.replace(/\D/g, ''),
      type: 'email',
    }));
  } catch (err) {
    error = err;
  }
  if (error) throw toLoginError(error, 'verify');
  requestPersistentStorage();
  return data.session;
}

/**
 * Session au démarrage.
 * @returns {Promise<{ session: object|null, networkError: boolean }>}
 *   networkError = true si la session existe peut-être mais n'a pas pu être
 *   renouvelée (réseau coupé ou serveur indisponible) : l'app démarre alors
 *   sur les données locales.
 */
export async function getStartupSession() {
  try {
    const { data, error } = await supabase.auth.getSession();
    if (data?.session) return { session: data.session, networkError: false };
    return { session: null, networkError: !!error && isTransientAuthError(error) };
  } catch (err) {
    return { session: null, networkError: isTransientAuthError(err) };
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

