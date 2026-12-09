// Clea & Nous — classification des erreurs d'authentification (fonctions PURES, testées).
//
// Attention : supabase-js lève la même classe AuthRetryableFetchError pour une
// coupure réseau (status 0) ET pour une erreur serveur 5xx (status ≥ 500).
// Seul le status permet de les distinguer, jamais le nom de l'erreur.

/**
 * @param {object} error erreur supabase-js (AuthError) ou exception fetch
 * @returns {'network'|'server'|'rate_limit'|'bad_code'|'not_allowed'|'bad_email'|'other'}
 */
export function classifyAuthError(error) {
  const status = typeof error?.status === 'number' ? error.status : undefined;
  const code = error?.code || '';
  const msg = error?.message || '';

  // Requête jamais aboutie : status 0, ou exception fetch brute (sans status).
  if (status === 0) return 'network';
  if (status === undefined && (error?.name === 'TypeError' || /failed to fetch|networkerror|load failed/i.test(msg))) {
    return 'network';
  }
  if (status >= 500) return 'server';
  if (status === 429 || code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit') return 'rate_limit';
  if (code === 'otp_expired' || code === 'invalid_otp' || /token has expired or is invalid/i.test(msg)) return 'bad_code';
  if (code === 'otp_disabled' || code === 'signup_disabled' || code === 'user_not_found'
      || /signups not allowed/i.test(msg)) return 'not_allowed';
  if (code === 'email_address_invalid' || code === 'validation_failed') return 'bad_email';
  return 'other';
}

/** Coupure réseau ou serveur indisponible : la session n'est pas forcément perdue. */
export function isTransientAuthError(error) {
  const kind = classifyAuthError(error);
  return kind === 'network' || kind === 'server';
}

/**
 * Message à afficher.
 * @param {object} error
 * @param {'send'|'verify'} action envoi du code ou vérification
 * @returns {{ message: string, detail: string|null }} detail = information technique, affichée en petit
 */
export function authErrorMessage(error, action) {
  const kind = classifyAuthError(error);
  const detail = technicalDetail(error);
  switch (kind) {
    case 'network':
      return { message: 'Pas de connexion internet. Réessaie quand le réseau revient.', detail: null };
    case 'server':
      return {
        message: action === 'send'
          ? "L'envoi du code a échoué, réessaie dans un instant."
          : 'La vérification du code a échoué, réessaie dans un instant.',
        detail,
      };
    case 'rate_limit':
      return { message: 'Trop de demandes. Patiente une minute avant de réessayer.', detail: null };
    case 'bad_code':
      return { message: 'Code incorrect ou expiré.', detail: null };
    case 'not_allowed':
      return { message: "Cette adresse n'a pas accès à l'application.", detail: null };
    case 'bad_email':
      return { message: 'Adresse e-mail invalide.', detail: null };
    default:
      return { message: 'Une erreur inattendue est survenue.', detail };
  }
}

/** « HTTP 500 · unexpected_failure · Error sending magic link email » */
function technicalDetail(error) {
  const parts = [];
  if (error?.status) parts.push(`HTTP ${error.status}`);
  if (error?.code) parts.push(error.code);
  if (error?.message) parts.push(error.message);
  return parts.length ? parts.join(' · ') : null;
}
