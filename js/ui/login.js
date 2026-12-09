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

  const error = h('p', { class: 'form-error', role: 'alert', 'data-testid': 'login-error' });
  const showError = (msg) => { error.textContent = msg || ''; };

  const busy = (btn, on, label) => {
    btn.disabled = on;
    btn.textContent = on ? 'Patientez…' : label;
  };

  function stepEmail() {
    const input = h('input', {
      type: 'email', name: 'email', id: 'login-email', required: true, value: email,
      autocomplete: 'email', inputmode: 'email', autocapitalize: 'off', spellcheck: 'false',
    });
    const submit = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Recevoir le code');
    const form = h('form', { class: 'login-form', novalidate: true },
      h('label', { for: 'login-email' }, 'Votre adresse e-mail'),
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
        showError(err.message);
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
      class: 'code-input',
    });
    const submit = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Valider');
    const resend = h('button', { type: 'button', class: 'btn btn-link' }, 'Renvoyer le code');
    const change = h('button', { type: 'button', class: 'btn btn-link' }, "Changer d'adresse");

    const form = h('form', { class: 'login-form', novalidate: true },
      h('p', { class: 'login-hint' }, 'Code envoyé à ', h('strong', {}, email), '.'),
      h('label', { for: 'login-code' }, 'Code reçu par e-mail'),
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
        showError(err.message);
        busy(submit, false, 'Valider');
        input.select();
      }
    });
    resend.addEventListener('click', async () => {
      showError('');
      try { await sendCode(email); showError('Nouveau code envoyé.'); }
      catch (err) { showError(err.message); }
    });
    change.addEventListener('click', () => { showError(''); stepEmail(); });

    screen(form);
    input.focus();
  }

  function screen(form) {
    root.replaceChildren(h('section', { class: 'login', 'data-testid': 'login' },
      h('h2', {}, 'Connexion'),
      form));
  }

  stepEmail();
}
