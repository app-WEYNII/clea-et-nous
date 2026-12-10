// Clea & Nous — écran de connexion (code à 6 chiffres reçu par e-mail).

import { h } from './dom.js';
import { sendCode, verifyCode, lastEmail } from '../auth.js';

/**
 * Affiche l'écran de connexion dans `root`.
 * @param {HTMLElement} root
 * @param {() => void} onLoggedIn appelé une fois la session ouverte
 */
export function renderLogin(root, onLoggedIn) {
  let email = lastEmail();

  const error = h('div', { class: 'form-error', role: 'alert', 'data-testid': 'login-error' });
  /** Message en clair, et éventuellement le détail technique en petit dessous. */
  const showError = (msg, detail) => {
    error.replaceChildren(...(msg ? [
      h('p', { class: 'form-error-message', 'data-testid': 'login-error-message' }, msg),
      detail ? h('small', { class: 'form-error-detail', 'data-testid': 'login-error-detail' }, detail) : null,
    ] : []));
  };
  const showFailure = (err) => showError(err.message, err.detail);

  const busy = (btn, on, label) => {
    btn.disabled = on;
    btn.textContent = on ? 'Patientez…' : label;
  };

  function stepEmail() {
    const input = h('input', {
      type: 'email', name: 'email', id: 'login-email', class: 'input', required: true, value: email,
      autocomplete: 'email', inputmode: 'email', autocapitalize: 'off', spellcheck: 'false',
    });
    const submit = h('button', { type: 'submit', class: 'btn btn-primary btn-wide' }, 'Recevoir le code');
    const form = h('form', { class: 'login-form', novalidate: true },
      h('label', { class: 'field-label', for: 'login-email' }, 'Ton adresse e-mail'),
      input, error, submit);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      showError('');
      if (!input.value.includes('@')) { showError('Adresse e-mail invalide.'); return; }
      busy(submit, true, 'Recevoir le code');
      try {
        await sendCode(input.value);
        email = input.value.trim().toLowerCase();
        stepCode();
      } catch (err) {
        showFailure(err);
        busy(submit, false, 'Recevoir le code');
      }
    });
    screen(form);
    input.focus();
  }

  function stepCode() {
    const input = h('input', {
      type: 'text', name: 'code', id: 'login-code', required: true,
      inputmode: 'numeric', autocomplete: 'one-time-code', pattern: '[0-9]*', maxlength: '8',
      class: 'input code-input',
    });
    const submit = h('button', { type: 'submit', class: 'btn btn-primary btn-wide' }, 'Valider');
    const resend = h('button', { type: 'button', class: 'link-btn' }, 'Renvoyer le code');
    const change = h('button', { type: 'button', class: 'link-btn' }, "Changer d'adresse");

    const form = h('form', { class: 'login-form', novalidate: true },
      h('p', { class: 'login-hint' }, 'Code envoyé à ', h('strong', {}, email), '.'),
      h('label', { class: 'field-label', for: 'login-code' }, 'Code reçu par e-mail'),
      input, error, submit,
      h('div', { class: 'login-links' }, resend, change));

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      showError('');
      const code = input.value.replace(/\D/g, '');
      if (code.length < 6) { showError('Le code contient 6 chiffres.'); return; }
      busy(submit, true, 'Valider');
      try {
        await verifyCode(email, code);
        onLoggedIn();
      } catch (err) {
        showFailure(err);
        busy(submit, false, 'Valider');
        input.select();
      }
    });
    resend.addEventListener('click', async () => {
      showError('');
      try { await sendCode(email); showError('Nouveau code envoyé.'); }
      catch (err) { showFailure(err); }
    });
    change.addEventListener('click', () => { showError(''); stepEmail(); });

    screen(form);
    input.focus();
  }

  function screen(form) {
    root.replaceChildren(h('section', { class: 'login', 'data-testid': 'login' },
      h('div', { class: 'login-brand' },
        h('div', { class: 'avatar avatar-lg', 'aria-hidden': 'true' }, 'C'),
        h('h2', { class: 'login-title' }, 'Clea & Nous'),
        h('p', { class: 'login-sub' }, 'Le quotidien de Cléa, partagé en famille.')),
      h('div', { class: 'card card-form login-card' }, form)));
  }

  stepEmail();
}
