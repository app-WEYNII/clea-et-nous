// Clea & Nous — classification des erreurs d'authentification (node --test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyAuthError, authErrorMessage, isTransientAuthError } from '../js/auth-errors.js';

// Reproductions des erreurs telles que supabase-js 2.120 les produit.
const retryable = (message, status) => ({ name: 'AuthRetryableFetchError', message, status });
const api = (message, status, code) => ({ name: 'AuthApiError', message, status, code });

test('coupure réseau : AuthRetryableFetchError avec status 0', () => {
  const err = retryable('TypeError: Failed to fetch', 0);
  assert.equal(classifyAuthError(err), 'network');
  assert.deepEqual(authErrorMessage(err, 'send'), {
    message: 'Pas de connexion internet. Réessaie quand le réseau revient.', detail: null,
  });
});

test('coupure réseau : exception fetch brute (Safari « Load failed »)', () => {
  assert.equal(classifyAuthError(new TypeError('Load failed')), 'network');
});

test('RÉGRESSION : erreur 500 (SMTP) ≠ coupure réseau, malgré la même classe d\'erreur', () => {
  const err = retryable('Error sending magic link email', 500);
  assert.equal(classifyAuthError(err), 'server');
  assert.deepEqual(authErrorMessage(err, 'send'), {
    message: "L'envoi du code a échoué, réessaie dans un instant.",
    detail: 'HTTP 500 · Error sending magic link email',
  });
});

test('RÉGRESSION : un message serveur contenant « email » n\'est pas une adresse invalide', () => {
  const err = api('Error sending magic link email', 500, 'unexpected_failure');
  assert.equal(classifyAuthError(err), 'server');
  assert.equal(authErrorMessage(err, 'send').detail, 'HTTP 500 · unexpected_failure · Error sending magic link email');
});

test('passerelle indisponible (504) : erreur serveur, message adapté à la vérification', () => {
  const err = retryable('Gateway Timeout', 504);
  assert.equal(classifyAuthError(err), 'server');
  assert.equal(authErrorMessage(err, 'verify').message, 'La vérification du code a échoué, réessaie dans un instant.');
});

test('trop de demandes (429)', () => {
  const err = api('For security purposes, you can only request this after 42 seconds.', 429, 'over_email_send_rate_limit');
  assert.equal(classifyAuthError(err), 'rate_limit');
  assert.equal(authErrorMessage(err, 'send').detail, null);
});

test('code expiré ou faux', () => {
  assert.equal(classifyAuthError(api('Token has expired or is invalid', 403, 'otp_expired')), 'bad_code');
});

test('adresse non autorisée (inscription fermée)', () => {
  assert.equal(classifyAuthError(api('Signups not allowed for otp', 422, 'otp_disabled')), 'not_allowed');
});

test('adresse mal formée', () => {
  assert.equal(classifyAuthError(api('Unable to validate email address: invalid format', 400, 'validation_failed')), 'bad_email');
});

test('erreur inconnue : message générique + détail', () => {
  const r = authErrorMessage(api('Quelque chose', 400, 'bizarre'), 'send');
  assert.equal(r.message, 'Une erreur inattendue est survenue.');
  assert.equal(r.detail, 'HTTP 400 · bizarre · Quelque chose');
});

test('démarrage : réseau coupé ET serveur indisponible ne déconnectent pas', () => {
  assert.ok(isTransientAuthError(retryable('TypeError: Failed to fetch', 0)));
  assert.ok(isTransientAuthError(retryable('Service Unavailable', 503)));
  assert.ok(!isTransientAuthError(api('Invalid Refresh Token: Refresh Token Not Found', 400, 'refresh_token_not_found')));
});
