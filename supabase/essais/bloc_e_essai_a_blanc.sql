-- =====================================================================
-- Essai à blanc du bloc E (généré depuis _proposition/20261212_bloc_e_souvenirs.sql).
-- Un seul bloc DO : migration + foyer de TEST + 33 tests, puis une exception
-- VOLONTAIRE qui renvoie les résultats et annule TOUT (rien ne reste en base : ni
-- contrainte, ni bucket, ni policy, ni foyer, ni fichier).
-- Exécuté le 12 déc. 2026 : 32/33 conformes ; le n° 29 (suppression d'une photo en SQL direct)
-- est refusé 42501 par le trigger Supabase storage.protect_objects_delete, avant même la
-- RLS : attendu corrigé en « refusé (42501) ». Par l'API, aucune policy delete : rien n'est supprimé.
-- =====================================================================
do $essai$
declare
  P  uuid := gen_random_uuid();
  G  uuid := gen_random_uuid();
  O  uuid := gen_random_uuid();
  hh uuid := gen_random_uuid();
  b  uuid := gen_random_uuid();
  sv_p uuid := gen_random_uuid();  -- souvenir du parent
  sv_g uuid := gen_random_uuid();  -- souvenir de la garde
  sv_c uuid := gen_random_uuid();  -- couche du parent (un chemin qui n'est pas un souvenir)
  nb int;
  res text;
  out text := 'ESSAI À BLANC — bloc E';
  ecarts int := 0;
begin
  -- ===== Migration bloc E =====
alter table public.events drop constraint if exists events_type_check;
alter table public.events add constraint events_type_check
  check (type in ('couche', 'tetee', 'biberon', 'tirage', 'sommeil', 'croissance',
                  'temperature', 'medicament', 'rdv', 'soin', 'note', 'reponse', 'reaction',
                  'reveil', 'rappel_saute', 'souvenir'));

alter table public.events drop constraint if exists events_souvenir_check;
alter table public.events add constraint events_souvenir_check check (
  type <> 'souvenir' or coalesce(
    (case jsonb_typeof(data->'titre')
       when 'string' then length(btrim(data->>'titre')) between 1 and 100
       else false end)
    and (case jsonb_typeof(data->'texte')
       when 'string' then length(data->>'texte') <= 2000
       when 'null' then true
       else data->'texte' is null end)
    and (case jsonb_typeof(data->'photo_path')
       when 'string' then data->>'photo_path' = household_id::text || '/' || id::text || '.jpg'
       when 'null' then true
       else data->'photo_path' is null end),
  false));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('souvenirs', 'souvenirs', false, 512000, array['image/jpeg'])
on conflict (id) do update
  set public = false, file_size_limit = 512000, allowed_mime_types = array['image/jpeg'];

create or replace function private.souvenir_photo_event(object_name text)
returns table (household_id uuid, created_by uuid, deleted_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select e.household_id, e.created_by, e.deleted_at
    from public.events e
   where object_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(_mini)?\.jpg$'
     and e.id = substring(object_name from 38 for 36)::uuid
     and e.household_id = substring(object_name from 1 for 36)::uuid
     and e.type = 'souvenir'
$$;
revoke all on function private.souvenir_photo_event(text) from public, anon;
grant execute on function private.souvenir_photo_event(text) to authenticated;

drop policy if exists souvenirs_select on storage.objects;
create policy souvenirs_select on storage.objects
  for select to authenticated
  using (bucket_id = 'souvenirs' and exists (
    select 1 from private.souvenir_photo_event(name) s where private.is_member(s.household_id)));

drop policy if exists souvenirs_insert on storage.objects;
create policy souvenirs_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'souvenirs' and exists (
    select 1 from private.souvenir_photo_event(name) s
     where s.deleted_at is null
       and private.is_member(s.household_id)
       and (s.created_by = (select auth.uid()) or private.is_parent(s.household_id))));

drop policy if exists souvenirs_update on storage.objects;
create policy souvenirs_update on storage.objects
  for update to authenticated
  using (bucket_id = 'souvenirs' and exists (
    select 1 from private.souvenir_photo_event(name) s
     where s.deleted_at is null
       and private.is_member(s.household_id)
       and (s.created_by = (select auth.uid()) or private.is_parent(s.household_id))))
  with check (bucket_id = 'souvenirs' and exists (
    select 1 from private.souvenir_photo_event(name) s
     where s.deleted_at is null
       and private.is_member(s.household_id)
       and (s.created_by = (select auth.uid()) or private.is_parent(s.household_id))));

  -- ===== Foyer de TEST (dans la même transaction) =====
  insert into auth.users (id, instance_id, aud, role, email) values
    (P, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'essai-parent@example.invalid'),
    (G, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'essai-garde@example.invalid'),
    (O, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'essai-dehors@example.invalid');
  insert into public.households (id, name) values (hh, 'TEST essai à blanc');
  insert into public.babies (id, household_id, first_name) values (b, hh, 'Bébé test');
  insert into public.household_members values (hh, P, 'parent', 'Parent test'), (hh, G, 'garde', 'Garde test');
  insert into public.events (id, household_id, baby_id, type, started_at, data, created_by)
    values (sv_c, hh, b, 'couche', now(), '{"pipi":true,"caca":false}', P);

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (id, household_id, baby_id, type, started_at, data) values (sv_p, hh, b, 'souvenir', now(), jsonb_build_object('titre', 'Premier sourire', 'texte', 'Au réveil', 'photo_path', hh || '/' || sv_p || '.jpg'));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 1 || ' | ' || 'Parent : souvenir avec titre, texte et photo' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (id, household_id, baby_id, type, started_at, data) values (sv_g, hh, b, 'souvenir', now(), '{"titre":"Premier bain chez Papi"}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 2 || ' | ' || 'Garde : souvenir avec un titre seul' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'souvenir', now(), '{"texte":"x"}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 3 || ' | ' || 'Souvenir sans titre' || ' | attendu : ' || 'refusé (23514)' || ' | obtenu : ' || res
         || case when res = 'refusé (23514)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23514)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'souvenir', now(), '{"titre":"   "}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 4 || ' | ' || 'Souvenir au titre vide' || ' | attendu : ' || 'refusé (23514)' || ' | obtenu : ' || res
         || case when res = 'refusé (23514)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23514)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'souvenir', now(), jsonb_build_object('titre', repeat('a', 101)));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 5 || ' | ' || 'Souvenir au titre de 101 caractères' || ' | attendu : ' || 'refusé (23514)' || ' | obtenu : ' || res
         || case when res = 'refusé (23514)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23514)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'souvenir', now(), '{"titre":5}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 6 || ' | ' || 'Souvenir au titre numérique' || ' | attendu : ' || 'refusé (23514)' || ' | obtenu : ' || res
         || case when res = 'refusé (23514)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23514)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'souvenir', now(), jsonb_build_object('titre', 'x', 'texte', repeat('a', 2001)));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 7 || ' | ' || 'Souvenir au texte de 2001 caractères' || ' | attendu : ' || 'refusé (23514)' || ' | obtenu : ' || res
         || case when res = 'refusé (23514)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23514)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'souvenir', now(), jsonb_build_object('titre', 'x', 'photo_path', hh || '/autre.jpg'));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 8 || ' | ' || 'Souvenir dont la photo est à un autre chemin' || ' | attendu : ' || 'refusé (23514)' || ' | obtenu : ' || res
         || case when res = 'refusé (23514)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23514)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', O, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'souvenir', now(), '{"titre":"x"}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 9 || ' | ' || 'Hors foyer : souvenir dans le foyer' || ' | attendu : ' || 'refusé (42501)' || ' | obtenu : ' || res
         || case when res = 'refusé (42501)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (42501)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = data || '{"titre":"Changé"}' where id = sv_p;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  if res = 'accepté' then select case when data->>'titre' = 'Premier sourire' then 'titre inchangé' else 'MODIFIÉ' end into res from public.events where id = sv_p; end if;
  out := out || E'\n' || 10 || ' | ' || 'Garde : changer le titre du souvenir du parent' || ' | attendu : ' || 'titre inchangé' || ' | obtenu : ' || res
         || case when res = 'titre inchangé' then ' | OK' else ' | ÉCART' end;
  if res <> 'titre inchangé' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = data || '{"commentaire":"Trop beau"}' where id = sv_p;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  if res = 'accepté' then select case when data->>'commentaire' = 'Trop beau' and data->>'titre' = 'Premier sourire' then 'commenté' else 'NON commenté' end into res from public.events where id = sv_p; end if;
  out := out || E'\n' || 11 || ' | ' || 'Garde : commenter le souvenir du parent' || ' | attendu : ' || 'commenté' || ' | obtenu : ' || res
         || case when res = 'commenté' then ' | OK' else ' | ÉCART' end;
  if res <> 'commenté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'reponse', now(), jsonb_build_object('cible', sv_p, 'texte', 'Magnifique'));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 12 || ' | ' || 'Garde : répondre au souvenir du parent' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'reaction', now(), jsonb_build_object('cible', sv_p, 'emoji', '❤️'));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 13 || ' | ' || 'Garde : réagir au souvenir du parent' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = now() where id = sv_p;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  if res = 'accepté' then select case when deleted_at is null then 'toujours présent' else 'SUPPRIMÉ' end into res from public.events where id = sv_p; end if;
  out := out || E'\n' || 14 || ' | ' || 'Garde : supprimer le souvenir du parent' || ' | attendu : ' || 'toujours présent' || ' | obtenu : ' || res
         || case when res = 'toujours présent' then ' | OK' else ' | ÉCART' end;
  if res <> 'toujours présent' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = data || '{"texte":"Ajouté par Papa"}' where id = sv_g;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  if res = 'accepté' then select case when data->>'texte' = 'Ajouté par Papa' then 'modifié' else 'NON modifié' end into res from public.events where id = sv_g; end if;
  out := out || E'\n' || 15 || ' | ' || 'Parent : corriger le souvenir de la garde' || ' | attendu : ' || 'modifié' || ' | obtenu : ' || res
         || case when res = 'modifié' then ' | OK' else ' | ÉCART' end;
  if res <> 'modifié' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = data || jsonb_build_object('photo_path', hh || '/' || sv_g || '.jpg') where id = sv_g;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  if res = 'accepté' then select case when data->>'photo_path' = hh || '/' || sv_g || '.jpg' then 'photo notée' else 'NON notée' end into res from public.events where id = sv_g; end if;
  out := out || E'\n' || 16 || ' | ' || 'Garde : ajouter une photo à son souvenir (photo_path)' || ' | attendu : ' || 'photo notée' || ' | obtenu : ' || res
         || case when res = 'photo notée' then ' | OK' else ' | ÉCART' end;
  if res <> 'photo notée' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into storage.objects (bucket_id, name) values ('souvenirs', hh || '/' || sv_g || '.jpg');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 17 || ' | ' || 'Garde : déposer la photo de son souvenir' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into storage.objects (bucket_id, name) values ('souvenirs', hh || '/' || sv_g || '_mini.jpg');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 18 || ' | ' || 'Garde : déposer la vignette de son souvenir' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into storage.objects (bucket_id, name) values ('souvenirs', hh || '/' || sv_p || '.jpg');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 19 || ' | ' || 'Garde : déposer la photo du souvenir du parent' || ' | attendu : ' || 'refusé (42501)' || ' | obtenu : ' || res
         || case when res = 'refusé (42501)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (42501)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into storage.objects (bucket_id, name) values ('souvenirs', hh || '/' || sv_p || '.jpg');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 20 || ' | ' || 'Parent : déposer la photo de son souvenir' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update storage.objects set metadata = '{"v":2}' where bucket_id = 'souvenirs' and name = hh || '/' || sv_g || '.jpg';
    get diagnostics nb = row_count;
    res := '' || nb || ' remplacée(s)';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 21 || ' | ' || 'Garde : remplacer la photo de son souvenir' || ' | attendu : ' || '1 remplacée(s)' || ' | obtenu : ' || res
         || case when res = '1 remplacée(s)' then ' | OK' else ' | ÉCART' end;
  if res <> '1 remplacée(s)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update storage.objects set metadata = '{"v":2}' where bucket_id = 'souvenirs' and name = hh || '/' || sv_p || '.jpg';
    get diagnostics nb = row_count;
    res := '' || nb || ' remplacée(s)';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 22 || ' | ' || 'Garde : remplacer la photo du parent' || ' | attendu : ' || '0 remplacée(s)' || ' | obtenu : ' || res
         || case when res = '0 remplacée(s)' then ' | OK' else ' | ÉCART' end;
  if res <> '0 remplacée(s)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update storage.objects set metadata = '{"v":3}' where bucket_id = 'souvenirs' and name = hh || '/' || sv_g || '.jpg';
    get diagnostics nb = row_count;
    res := '' || nb || ' remplacée(s)';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 23 || ' | ' || 'Parent : remplacer la photo de la garde' || ' | attendu : ' || '1 remplacée(s)' || ' | obtenu : ' || res
         || case when res = '1 remplacée(s)' then ' | OK' else ' | ÉCART' end;
  if res <> '1 remplacée(s)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into nb from storage.objects where bucket_id = 'souvenirs';
    res := 'lit ' || nb || '';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 24 || ' | ' || 'Garde : lire les photos de souvenirs du foyer' || ' | attendu : ' || 'lit 3' || ' | obtenu : ' || res
         || case when res = 'lit 3' then ' | OK' else ' | ÉCART' end;
  if res <> 'lit 3' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', O, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into nb from storage.objects where bucket_id = 'souvenirs';
    res := 'lit ' || nb || '';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 25 || ' | ' || 'Hors foyer : lire les photos de souvenirs' || ' | attendu : ' || 'lit 0' || ' | obtenu : ' || res
         || case when res = 'lit 0' then ' | OK' else ' | ÉCART' end;
  if res <> 'lit 0' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into storage.objects (bucket_id, name) values ('souvenirs', hh || '/' || sv_c || '.jpg');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 26 || ' | ' || 'Parent : photo au chemin d''une couche' || ' | attendu : ' || 'refusé (42501)' || ' | obtenu : ' || res
         || case when res = 'refusé (42501)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (42501)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into storage.objects (bucket_id, name) values ('souvenirs', hh || '/autre.jpg');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 27 || ' | ' || 'Parent : photo à un chemin inventé' || ' | attendu : ' || 'refusé (42501)' || ' | obtenu : ' || res
         || case when res = 'refusé (42501)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (42501)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into storage.objects (bucket_id, name) values ('souvenirs', gen_random_uuid() || '/' || sv_p || '_mini.jpg');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 28 || ' | ' || 'Parent : photo sous le dossier d''un autre foyer' || ' | attendu : ' || 'refusé (42501)' || ' | obtenu : ' || res
         || case when res = 'refusé (42501)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (42501)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    delete from storage.objects where bucket_id = 'souvenirs' and name = hh || '/' || sv_g || '.jpg';
    get diagnostics nb = row_count;
    res := '' || nb || ' supprimée(s)';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 29 || ' | ' || 'Garde : supprimer la photo de son souvenir (SQL direct)' || ' | attendu : ' || 'refusé (42501)' || ' | obtenu : ' || res
         || case when res = 'refusé (42501)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (42501)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = now() where id = sv_p; insert into storage.objects (bucket_id, name) values ('souvenirs', hh || '/' || sv_p || '_mini.jpg');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 30 || ' | ' || 'Parent : photo d’un souvenir supprimé' || ' | attendu : ' || 'refusé (42501)' || ' | obtenu : ' || res
         || case when res = 'refusé (42501)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (42501)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'note', now(), '{"texte":"ok","premiere_fois":false}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 31 || ' | ' || 'Non-régression : note de la garde' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'croissance', now(), '{"poids_g":3450}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 32 || ' | ' || 'Non-régression : pesée du parent' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into storage.objects (bucket_id, name) values ('avatars', hh || '/' || b || '.jpg');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 33 || ' | ' || 'Non-régression : la garde ne dépose pas la photo du bébé' || ' | attendu : ' || 'refusé (42501)' || ' | obtenu : ' || res
         || case when res = 'refusé (42501)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (42501)' then ecarts := ecarts + 1; end if;

  out := out || E'\n' || 'ÉCARTS : ' || ecarts;
  raise exception '%', out using errcode = 'P0001';  -- annule TOUT
end;
$essai$;
