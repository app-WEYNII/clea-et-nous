-- =====================================================================
-- Essai à blanc de _proposition/20261226_souvenirs_photos.sql (généré depuis ce fichier).
-- Un seul bloc DO : migration + foyer de TEST + 37 tests, puis une exception VOLONTAIRE qui
-- renvoie les résultats et annule TOUT (ni contrainte, ni fonction, ni foyer, ni fichier ne reste).
-- La contrainte est posée sur la vraie table : les souvenirs existants la passent donc aussi.
-- Exécuté le 26 déc. 2026 : 37/37 conformes, 0 écart ; base vérifiée intacte ensuite.
-- =====================================================================
do $essai$
declare
  P uuid := gen_random_uuid();  G uuid := gen_random_uuid();  O uuid := gen_random_uuid();
  hh uuid := gen_random_uuid(); b uuid := gen_random_uuid();
  sv_p uuid := gen_random_uuid(); sv_g uuid := gen_random_uuid(); sv_a uuid := gen_random_uuid(); sv_c uuid := gen_random_uuid();
  ph_x uuid := gen_random_uuid(); ph_y uuid := gen_random_uuid();
  t text[]; res text; i int := 0; ecarts int := 0;
  out text := 'ESSAI À BLANC — souvenirs à plusieurs photos';
begin
  -- ===== Migration =====
-- Table occupée : on abandonne vite plutôt que de bloquer les téléphones.
set local lock_timeout = '5s';

-- 1. Forme d'un souvenir : { titre, texte?, photos?, photo_path?, photo_v?, photo_legende? }
--    photos : absent, JSON null ou tableau de 20 éléments au plus, chacun
--      { id : UUID en minuscules, v : texte de 1 à 40 caractères, legende? : texte ≤ 100 ou null }.
--      Une sous-requête est interdite dans un CHECK : jsonb_path_query_array garde les éléments
--      VALIDES, leur nombre doit être celui du tableau (un élément douteux n'est pas compté, donc
--      refusé). jsonb_path_exists strict : un tableau imbriqué serait sinon déplié et accepté.
--    photo_path, photo_v : ancienne photo unique, inchangée ; photo_legende : sa légende (≤ 100).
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
       else data->'photo_path' is null end)
    and (case jsonb_typeof(data->'photo_legende')
       when 'string' then length(data->>'photo_legende') <= 100
       when 'null' then true
       else data->'photo_legende' is null end)
    and (case jsonb_typeof(data->'photos')
       when 'array' then
         jsonb_array_length(data->'photos') <= 20
         and not jsonb_path_exists(data->'photos', 'strict $[*] ? (@.type() != "object")')
         and jsonb_array_length(data->'photos') = jsonb_array_length(jsonb_path_query_array(data->'photos',
           '$[*] ? (@.id.type() == "string"
                    && @.id like_regex "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"
                    && @.v.type() == "string" && @.v like_regex "^.{1,40}$"
                    && (!exists(@.legende) || @.legende == null
                        || (@.legende.type() == "string" && @.legende like_regex "^.{0,100}$" flag "s")))'))
       when 'null' then true
       else data->'photos' is null end),
  false));

-- 2. Le souvenir visé par un nom de fichier : « <household_id>/<event_id>.jpg » (ancien format),
--    « <household_id>/<event_id>_<photo_id>.jpg », et leurs vignettes « …_mini.jpg ». Les deux
--    premiers identifiants restent aux mêmes places (1-36 et 38-73).
create or replace function private.souvenir_photo_event(object_name text)
returns table (household_id uuid, created_by uuid, deleted_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select e.household_id, e.created_by, e.deleted_at
    from public.events e
   where object_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?(_mini)?\.jpg$'
     and e.id = substring(object_name from 38 for 36)::uuid
     and e.household_id = substring(object_name from 1 for 36)::uuid
     and e.type = 'souvenir'
$$;
revoke all on function private.souvenir_photo_event(text) from public, anon;
grant execute on function private.souvenir_photo_event(text) to authenticated;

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

  foreach t slice 1 in array array[
    -- [ rôle | test | ordre SQL | lecture du résultat (en postgres), ou '' | attendu ]
    -- {p} {g} {a} : souvenirs du parent, de la garde, ancien format ; {x} {y} : photos ; {f} : {id, v} valide
    ['P', 'Parent : souvenir avec 3 photos, 2 légendées', $q$insert into public.events (id, household_id, baby_id, type, started_at, data) values ('{p}', '{hh}', '{b}', 'souvenir', now(), '{"titre":"Premier Noël","photos":[{"id":"{x}","legende":"Grand-père","v":"1"},{"id":"{y}","legende":"Tata","v":"1"},{f}]}')$q$, '', 'accepté'],
    ['G', 'Garde : souvenir avec une photo légendée', $q$insert into public.events (id, household_id, baby_id, type, started_at, data) values ('{g}', '{hh}', '{b}', 'souvenir', now(), '{"titre":"Au parc","photos":[{"id":"{x}","legende":"Papi 👴","v":"1"}]}')$q$, '', 'accepté'],
    ['P', 'Ancien format : une photo (photo_path) toujours acceptée', $q$insert into public.events (id, household_id, baby_id, type, started_at, data) values ('{a}', '{hh}', '{b}', 'souvenir', now(), '{"titre":"Premier bain","photo_path":"{hh}/{a}.jpg","photo_v":"1"}')$q$, '', 'accepté'],
    ['P', 'Ancien souvenir : légende et photos ajoutées, photo_path intact', $q$update public.events set data = data || '{"photo_legende":"Au lavabo","photos":[{f}]}' where id = '{a}'$q$, $q$select (data->>'photo_path' = '{hh}/{a}.jpg') || ' ' || jsonb_array_length(data->'photos') from public.events where id = '{a}'$q$, 'true 1'],
    ['P', '20 photos', $q$insert into public.events (household_id, baby_id, type, started_at, data) select '{hh}', '{b}', 'souvenir', now(), jsonb_build_object('titre', 'x', 'photos', jsonb_agg('{f}'::jsonb)) from generate_series(1, 20)$q$, '', 'accepté'],
    ['P', '21 photos', $q$insert into public.events (household_id, baby_id, type, started_at, data) select '{hh}', '{b}', 'souvenir', now(), jsonb_build_object('titre', 'x', 'photos', jsonb_agg('{f}'::jsonb)) from generate_series(1, 21)$q$, '', 'refusé (23514)'],
    ['P', 'Légende de 100 caractères', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), jsonb_build_object('titre', 'x', 'photos', jsonb_build_array('{f}'::jsonb || jsonb_build_object('legende', repeat('é', 100)))))$q$, '', 'accepté'],
    ['P', 'Légende de 101 caractères', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), jsonb_build_object('titre', 'x', 'photos', jsonb_build_array('{f}'::jsonb || jsonb_build_object('legende', repeat('é', 101)))))$q$, '', 'refusé (23514)'],
    ['P', 'Légende de l''ancienne photo : 101 caractères', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), jsonb_build_object('titre', 'x', 'photo_legende', repeat('é', 101)))$q$, '', 'refusé (23514)'],
    ['P', 'Légende null, liste vide, photos null', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{"id":"{x}","v":"1","legende":null}]}'), ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[]}'), ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":null}')$q$, '', 'accepté'],
    ['P', 'Photos : pas un tableau', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":{f}}')$q$, '', 'refusé (23514)'],
    ['P', 'Photos : tableau imbriqué', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[[{f}]]}')$q$, '', 'refusé (23514)'],
    ['P', 'Photos : un texte au milieu des photos', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{f},"x"]}')$q$, '', 'refusé (23514)'],
    ['P', 'Photo sans id', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{f},{"v":"1"}]}')$q$, '', 'refusé (23514)'],
    ['P', 'Photo : id qui n''est pas un UUID', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{"id":"../{x}","v":"1"}]}')$q$, '', 'refusé (23514)'],
    ['P', 'Photo sans v', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{"id":"{x}"}]}')$q$, '', 'refusé (23514)'],
    ['P', 'Photo : v en nombre', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{"id":"{x}","v":1}]}')$q$, '', 'refusé (23514)'],
    ['P', 'Photo : légende en nombre', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{"id":"{x}","v":"1","legende":5}]}')$q$, '', 'refusé (23514)'],
    ['G', 'Garde : ajouter une photo au souvenir du parent', $q$update public.events set data = jsonb_set(data, '{photos,3}', '{f}') where id = '{p}'$q$, $q$select jsonb_array_length(data->'photos')::text from public.events where id = '{p}'$q$, '3'],
    ['G', 'Garde : changer une légende du souvenir du parent', $q$update public.events set data = jsonb_set(data, '{photos,0,legende}', '"Changée"') where id = '{p}'$q$, $q$select data->'photos'->0->>'legende' from public.events where id = '{p}'$q$, 'Grand-père'],
    ['G', 'Garde : ajouter une photo à son souvenir', $q$update public.events set data = jsonb_set(data, '{photos,1}', '{f}') where id = '{g}'$q$, $q$select jsonb_array_length(data->'photos')::text from public.events where id = '{g}'$q$, '2'],
    ['P', 'Parent : légender une photo du souvenir de la garde', $q$update public.events set data = jsonb_set(data, '{photos,0,legende}', '"Papi"') where id = '{g}'$q$, $q$select data->'photos'->0->>'legende' from public.events where id = '{g}'$q$, 'Papi'],
    ['G', 'Garde : déposer une photo de son souvenir et sa vignette', $q$insert into storage.objects (bucket_id, name) values ('souvenirs', '{hh}/{g}_{x}.jpg'), ('souvenirs', '{hh}/{g}_{x}_mini.jpg')$q$, '', 'accepté'],
    ['G', 'Garde : déposer une photo du souvenir du parent', $q$insert into storage.objects (bucket_id, name) values ('souvenirs', '{hh}/{p}_{x}.jpg')$q$, '', 'refusé (42501)'],
    ['P', 'Parent : déposer deux photos de son souvenir', $q$insert into storage.objects (bucket_id, name) values ('souvenirs', '{hh}/{p}_{x}.jpg'), ('souvenirs', '{hh}/{p}_{y}.jpg')$q$, '', 'accepté'],
    ['P', 'Parent : déposer une photo du souvenir de la garde', $q$insert into storage.objects (bucket_id, name) values ('souvenirs', '{hh}/{g}_{y}.jpg')$q$, '', 'accepté'],
    ['P', 'Ancien nom de fichier : photo et vignette toujours acceptées', $q$insert into storage.objects (bucket_id, name) values ('souvenirs', '{hh}/{a}.jpg'), ('souvenirs', '{hh}/{a}_mini.jpg')$q$, '', 'accepté'],
    ['G', 'Garde : remplacer une photo de son souvenir', $q$update storage.objects set metadata = '{"par":"garde"}' where name = '{hh}/{g}_{x}.jpg'$q$, $q$select coalesce(metadata->>'par', 'inchangée') from storage.objects where name = '{hh}/{g}_{x}.jpg'$q$, 'garde'],
    ['G', 'Garde : remplacer une photo du souvenir du parent', $q$update storage.objects set metadata = '{"par":"garde"}' where name = '{hh}/{p}_{x}.jpg'$q$, $q$select coalesce(metadata->>'par', 'inchangée') from storage.objects where name = '{hh}/{p}_{x}.jpg'$q$, 'inchangée'],
    ['G', 'Garde : lire toutes les photos du foyer', $q$select set_config('verif.lu', count(*)::text, true) from storage.objects where bucket_id = 'souvenirs'$q$, $q$select current_setting('verif.lu')$q$, '7'],
    ['O', 'Hors foyer : lire les photos', $q$select set_config('verif.lu', count(*)::text, true) from storage.objects where bucket_id = 'souvenirs'$q$, $q$select current_setting('verif.lu')$q$, '0'],
    ['O', 'Hors foyer : déposer une photo', $q$insert into storage.objects (bucket_id, name) values ('souvenirs', '{hh}/{p}_{hh}.jpg')$q$, '', 'refusé (42501)'],
    ['P', 'Nom : id de photo qui n''est pas un UUID', $q$insert into storage.objects (bucket_id, name) values ('souvenirs', '{hh}/{p}_x.jpg')$q$, '', 'refusé (42501)'],
    ['P', 'Nom : suffixe en trop', $q$insert into storage.objects (bucket_id, name) values ('souvenirs', '{hh}/{p}_{x}_{y}.jpg')$q$, '', 'refusé (42501)'],
    ['P', 'Nom : dossier d''un autre foyer', $q$insert into storage.objects (bucket_id, name) values ('souvenirs', '{x}/{p}_{x}.jpg')$q$, '', 'refusé (42501)'],
    ['P', 'Nom : une couche n''est pas un souvenir', $q$insert into storage.objects (bucket_id, name) values ('souvenirs', '{hh}/{c}_{x}.jpg')$q$, '', 'refusé (42501)'],
    ['P', 'Parent : supprimer son souvenir, puis y déposer une photo', $q$do $d$ begin update public.events set deleted_at = now() where id = '{p}'; insert into storage.objects (bucket_id, name) values ('souvenirs', '{hh}/{p}_{b}.jpg'); end $d$$q$, '', 'refusé (42501)']
  ]::text[] loop
    i := i + 1;
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', case t[1] when 'P' then P when 'G' then G else O end, 'role', 'authenticated')::text, true);
      set local role authenticated;
      execute replace(replace(replace(replace(replace(replace(replace(replace(replace(t[3],
          '{hh}', hh::text), '{b}', b::text), '{p}', sv_p::text), '{g}', sv_g::text), '{a}', sv_a::text), '{c}', sv_c::text),
          '{x}', ph_x::text), '{y}', ph_y::text), '{f}', '{"id":"' || gen_random_uuid() || '","v":"2026-12-26T10:00:00.000Z"}');
      res := 'accepté';
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
    if res = 'accepté' and t[4] <> '' then execute replace(replace(replace(replace(replace(replace(replace(replace(replace(t[4],
          '{hh}', hh::text), '{b}', b::text), '{p}', sv_p::text), '{g}', sv_g::text), '{a}', sv_a::text), '{c}', sv_c::text),
          '{x}', ph_x::text), '{y}', ph_y::text), '{f}', '{"id":"' || gen_random_uuid() || '","v":"2026-12-26T10:00:00.000Z"}') into res; end if;
    if res is distinct from t[5] then ecarts := ecarts + 1; end if;
    out := out || E'\n' || i || ' | ' || t[2] || ' | attendu : ' || t[5] || ' | obtenu : ' || coalesce(res, 'null')
           || case when res = t[5] then ' | OK' else ' | ÉCART' end;
  end loop;

  out := out || E'\n' || 'ÉCARTS : ' || ecarts;
  raise exception '%', out using errcode = 'P0001';  -- annule TOUT
end;
$essai$;
