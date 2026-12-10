-- =====================================================================
-- Clea & Nous — seed : création du foyer, de Cléa et rattachement des comptes
--
-- Mode d'emploi :
--   1. Créer les comptes dans Supabase (Authentication → Users → Add user, e-mail confirmé).
--   2. Récupérer leurs user_id :  select id, email from auth.users order by email;
--   3. Copier ce fichier en seed.sql (NON versionné), remplacer les placeholders.
--      Si tes parents partagent un compte, supprimer la ligne « Papi » (ou « Mamie »).
--   4. L'exécuter une fois (SQL editor ou MCP). Il est sans effet s'il a déjà été joué
--      (détecté via le compte du parent 1).
-- =====================================================================

do $$
declare
  -- ⚠️ Remplacer ces placeholders par les vrais user_id
  uid_papa  uuid := '00000000-0000-0000-0000-00000000000a';
  uid_maman uuid := '00000000-0000-0000-0000-00000000000b';
  uid_papi_mamie uuid := '00000000-0000-0000-0000-00000000000c';   -- compte partagé

  hh uuid;
begin
  if exists (select 1 from public.household_members where user_id = uid_papa) then
    raise notice 'Seed déjà appliqué : rien à faire.';
    return;
  end if;

  insert into public.households (name) values ('Famille de Cléa')
    returning id into hh;

  -- Date de naissance nulle pour l'instant (renseignée plus tard dans les réglages)
  insert into public.babies (household_id, first_name, birth_at)
    values (hh, 'Cléa', null);

  insert into public.household_members (household_id, user_id, role, display_name) values
    (hh, uid_papa,  'parent', 'Papa'),
    (hh, uid_maman, 'parent', 'Maman'),
    (hh, uid_papi_mamie, 'garde', 'Papi & Mamie');   -- un compte partagé
  -- Un autre membre « garde » s'ajoute plus tard : voir « Ajouter un compte » dans CLAUDE.md.

  raise notice 'Foyer créé : %', hh;
end;
$$;
