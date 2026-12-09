-- =====================================================================
-- Clea & Nous — fixture des tests de bout en bout
-- Crée un foyer « TEST e2e » SÉPARÉ du vrai foyer, un bébé de test et
-- deux comptes de test (parent + garde) avec mot de passe.
-- Rejouable : met à jour le mot de passe si les comptes existent déjà.
--
-- Remplacer __E2E_PASSWORD_HASH__ par la sortie de :
--   node tests/e2e/hash-password.mjs
-- (hash bcrypt du mot de passe de .env.test : le mot de passe en clair
-- n'apparaît jamais ici ni dans la base).
-- Les e-mails en .invalid ne peuvent recevoir aucun message.
-- =====================================================================

do $$
declare
  pw_hash   constant text := '__E2E_PASSWORD_HASH__';
  hh        constant uuid := 'e2e00000-0000-4000-8000-000000000001';
  bebe      constant uuid := 'e2e00000-0000-4000-8000-000000000002';
  u_parent  constant uuid := 'e2e00000-0000-4000-8000-0000000000a1';
  u_garde   constant uuid := 'e2e00000-0000-4000-8000-0000000000a2';
  u record;
begin
  for u in
    select * from (values
      (u_parent, 'e2e-parent@clea-test.invalid'),
      (u_garde,  'e2e-garde@clea-test.invalid')
    ) as t(id, email)
  loop
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change,
      email_change_token_current, phone_change, phone_change_token, reauthentication_token
    ) values (
      '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email,
      pw_hash, now(),
      '{"provider":"email","providers":["email"]}', '{}', now(), now(),
      '', '', '', '', '', '', '', ''
    )
    on conflict (id) do update set encrypted_password = excluded.encrypted_password, updated_at = now();

    insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (u.id::text, u.id,
            jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
            'email', now(), now(), now())
    on conflict (provider_id, provider) do nothing;
  end loop;

  insert into public.households (id, name) values (hh, 'TEST e2e')
    on conflict (id) do nothing;
  insert into public.babies (id, household_id, first_name) values (bebe, hh, 'Bébé test')
    on conflict (id) do nothing;
  insert into public.household_members (household_id, user_id, role, display_name) values
    (hh, u_parent, 'parent', 'Parent test'),
    (hh, u_garde,  'garde',  'Garde test')
    on conflict (household_id, user_id) do nothing;
end;
$$;
