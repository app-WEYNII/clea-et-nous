// Obtient une session Supabase pour un compte de TEST (mot de passe), via l'API REST Auth.
// Utilisé uniquement par les tests : l'app elle-même ne connaît que la connexion par code.
import { SUPABASE_URL, SUPABASE_KEY } from '../../config.js';

export async function passwordSession(email, password) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`Connexion de test refusée (${res.status}) : ${body.msg || body.error_description || body.message}`);
  // Format attendu par supabase-js dans le stockage : access_token, refresh_token, expires_at, user…
  if (!body.expires_at) body.expires_at = Math.floor(Date.now() / 1000) + body.expires_in;
  return body;
}

// Appel REST direct (vérifications côté serveur dans les tests), avec le jeton d'un compte de test.
export async function rest(session, path) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.access_token}` },
  });
  if (!res.ok) throw new Error(`REST ${path} → ${res.status} ${await res.text()}`);
  return res.json();
}
