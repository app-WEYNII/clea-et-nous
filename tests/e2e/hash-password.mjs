// Affiche le hash bcrypt du mot de passe de test (.env.test), jamais le mot de passe lui-même.
// Usage : node tests/e2e/hash-password.mjs   → à coller dans supabase/test_fixture.sql
import bcrypt from 'bcryptjs';
import { loadEnv } from './env.mjs';

const { E2E_PASSWORD } = loadEnv();
console.log(bcrypt.hashSync(E2E_PASSWORD, 10));
