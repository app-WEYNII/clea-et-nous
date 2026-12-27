-- =====================================================================
-- Essai à blanc de 20261227_souvenirs_videos.sql (généré depuis ce fichier).
-- Un seul bloc DO : migration + foyer de TEST + 40 tests, puis une exception VOLONTAIRE qui
-- renvoie les résultats et annule TOUT (ni contrainte, ni fonction, ni bucket, ni foyer ne reste).
-- La contrainte est posée sur la vraie table : les souvenirs existants la passent donc aussi.
-- Exécuté le 27 déc. 2026 : 40/40, 0 écart, les 143 souvenirs existants relus ; base vérifiée identique après.
-- =====================================================================
do $essai$
declare
  P uuid := gen_random_uuid();  G uuid := gen_random_uuid();  O uuid := gen_random_uuid();
  hh uuid := gen_random_uuid(); b uuid := gen_random_uuid();
  sv_p uuid := gen_random_uuid(); sv_g uuid := gen_random_uuid(); sv_a uuid := gen_random_uuid(); sv_c uuid := gen_random_uuid();
  ph_x uuid := gen_random_uuid(); ph_y uuid := gen_random_uuid();
  t text[]; res text; i int := 0; ecarts int := 0;
  out text := 'ESSAI À BLANC — vidéos dans les souvenirs';
begin
  select out || E'\nSouvenirs existants, relus par la nouvelle règle : ' || count(*) into out from public.events where type = 'souvenir';

  -- ===== Migration =====
-- Table occupée : on abandonne vite plutôt que de bloquer les téléphones.
set local lock_timeout = '5s';

-- 1. Forme d'un souvenir. Seul data.photos change : chaque élément est
--      une photo { id, v, legende? }, ou
--      une vidéo { id, v, legende?, type : "video", duree : nombre de secondes, plus de 0 et 11 au plus }
--    (l'app coupe à 10 s ; un peu de marge pour l'arrondi). Tout autre type est refusé.
--    @.type.type() d'abord : jsonpath déplie les tableaux, ["video"] == "video" serait vrai.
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
         and jsonb_array_length(jsonb_path_query_array(data->'photos', '$[*] ? (@.type == "video")')) <= 5
         and not jsonb_path_exists(data->'photos', 'strict $[*] ? (@.type() != "object")')
         and jsonb_array_length(data->'photos') = jsonb_array_length(jsonb_path_query_array(data->'photos',
           '$[*] ? (@.id.type() == "string"
                    && @.id like_regex "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"
                    && @.v.type() == "string" && @.v like_regex "^.{1,40}$"
                    && (!exists(@.type)
                        || (@.type.type() == "string" && @.type == "video" && @.duree.type() == "number" && @.duree > 0 && @.duree <= 11))
                    && (!exists(@.legende) || @.legende == null
                        || (@.legende.type() == "string" && @.legende like_regex "^.{0,100}$" flag "s")))'))
       when 'null' then true
       else data->'photos' is null end),
  false));

-- 2. Bucket PRIVÉ des vidéos : MP4 seulement, 6 Mo au plus par fichier.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('souvenirs-videos', 'souvenirs-videos', false, 6291456, array['video/mp4'])
on conflict (id) do update
  set public = false, file_size_limit = 6291456, allowed_mime_types = array['video/mp4'];

-- 3. Le souvenir visé par « <household_id>/<event_id>_<video_id>.mp4 », et rien d'autre.
create or replace function private.souvenir_video_event(object_name text)
returns table (household_id uuid, created_by uuid, deleted_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select e.household_id, e.created_by, e.deleted_at
    from public.events e
   where object_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp4$'
     and e.id = substring(object_name from 38 for 36)::uuid
     and e.household_id = substring(object_name from 1 for 36)::uuid
     and e.type = 'souvenir'
$$;
revoke all on function private.souvenir_video_event(text) from public, anon;
grant execute on function private.souvenir_video_event(text) to authenticated;

drop policy if exists souvenirs_videos_select on storage.objects;
create policy souvenirs_videos_select on storage.objects
  for select to authenticated
  using (bucket_id = 'souvenirs-videos' and exists (
    select 1 from private.souvenir_video_event(name) s where private.is_member(s.household_id)));

drop policy if exists souvenirs_videos_insert on storage.objects;
create policy souvenirs_videos_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'souvenirs-videos' and exists (
    select 1 from private.souvenir_video_event(name) s
     where s.deleted_at is null
       and private.is_member(s.household_id)
       and (s.created_by = (select auth.uid()) or private.is_parent(s.household_id))));

drop policy if exists souvenirs_videos_update on storage.objects;
create policy souvenirs_videos_update on storage.objects
  for update to authenticated
  using (bucket_id = 'souvenirs-videos' and exists (
    select 1 from private.souvenir_video_event(name) s
     where s.deleted_at is null
       and private.is_member(s.household_id)
       and (s.created_by = (select auth.uid()) or private.is_parent(s.household_id))))
  with check (bucket_id = 'souvenirs-videos' and exists (
    select 1 from private.souvenir_video_event(name) s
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

  foreach t slice 1 in array array[
    -- [ rôle | test | ordre SQL | lecture du résultat (en postgres), ou '' | attendu ]
    -- {p} {g} {a} : souvenirs du parent, de la garde, ancien format ; {x} {y} : photos ou vidéos ;
    -- {f} : une photo valide ; {v} : une vidéo valide
    ['P', 'Parent : souvenir avec une photo et deux vidéos', $q$insert into public.events (id, household_id, baby_id, type, started_at, data) values ('{p}', '{hh}', '{b}', 'souvenir', now(), '{"titre":"Premiers pas","photos":[{"id":"{x}","legende":"Avant","v":"1"},{"id":"{y}","type":"video","duree":8.3,"legende":"Trois pas !","v":"1"},{v}]}')$q$, '', 'accepté'],
    ['G', 'Garde : souvenir avec une vidéo, choisie en couverture', $q$insert into public.events (id, household_id, baby_id, type, started_at, data) values ('{g}', '{hh}', '{b}', 'souvenir', now(), '{"titre":"Au parc","photos":[{f},{"id":"{x}","type":"video","duree":10,"v":"1"}],"couverture":"{x}"}')$q$, '', 'accepté'],
    ['P', 'Ancien format : une photo (photo_path) toujours acceptée', $q$insert into public.events (id, household_id, baby_id, type, started_at, data) values ('{a}', '{hh}', '{b}', 'souvenir', now(), '{"titre":"Premier bain","photo_path":"{hh}/{a}.jpg","photo_v":"1"}')$q$, '', 'accepté'],
    ['P', 'Ancien souvenir : une vidéo ajoutée, photo_path intact', $q$update public.events set data = data || '{"photos":[{v}]}' where id = '{a}'$q$, $q$select (data->>'photo_path' = '{hh}/{a}.jpg') || ' ' || (data->'photos'->0->>'type') from public.events where id = '{a}'$q$, 'true video'],
    ['P', 'Photos seules : 20, comme avant', $q$insert into public.events (household_id, baby_id, type, started_at, data) select '{hh}', '{b}', 'souvenir', now(), jsonb_build_object('titre', 'x', 'photos', jsonb_agg('{f}'::jsonb)) from generate_series(1, 20)$q$, '', 'accepté'],
    ['P', '5 vidéos', $q$insert into public.events (household_id, baby_id, type, started_at, data) select '{hh}', '{b}', 'souvenir', now(), jsonb_build_object('titre', 'x', 'photos', jsonb_agg('{v}'::jsonb)) from generate_series(1, 5)$q$, '', 'accepté'],
    ['P', '6 vidéos', $q$insert into public.events (household_id, baby_id, type, started_at, data) select '{hh}', '{b}', 'souvenir', now(), jsonb_build_object('titre', 'x', 'photos', jsonb_agg('{v}'::jsonb)) from generate_series(1, 6)$q$, '', 'refusé (23514)'],
    ['P', '15 photos et 5 vidéos', $q$insert into public.events (household_id, baby_id, type, started_at, data) select '{hh}', '{b}', 'souvenir', now(), jsonb_build_object('titre', 'x', 'photos', jsonb_agg(case when k <= 5 then '{v}'::jsonb else '{f}'::jsonb end)) from generate_series(1, 20) k$q$, '', 'accepté'],
    ['P', '16 photos et 5 vidéos : 21 éléments', $q$insert into public.events (household_id, baby_id, type, started_at, data) select '{hh}', '{b}', 'souvenir', now(), jsonb_build_object('titre', 'x', 'photos', jsonb_agg(case when k <= 5 then '{v}'::jsonb else '{f}'::jsonb end)) from generate_series(1, 21) k$q$, '', 'refusé (23514)'],
    ['P', 'Vidéo sans durée', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{f},{"id":"{x}","type":"video","v":"1"}]}')$q$, '', 'refusé (23514)'],
    ['P', 'Vidéo : durée en texte', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{"id":"{x}","type":"video","duree":"8","v":"1"}]}')$q$, '', 'refusé (23514)'],
    ['P', 'Vidéo : durée nulle (0)', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{"id":"{x}","type":"video","duree":0,"v":"1"}]}')$q$, '', 'refusé (23514)'],
    ['P', 'Vidéo : 11,5 secondes', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{"id":"{x}","type":"video","duree":11.5,"v":"1"}]}')$q$, '', 'refusé (23514)'],
    ['P', 'Type inconnu', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{"id":"{x}","type":"son","duree":8,"v":"1"}]}')$q$, '', 'refusé (23514)'],
    ['P', 'Type null', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{"id":"{x}","type":null,"duree":8,"v":"1"}]}')$q$, '', 'refusé (23514)'],
    ['P', 'Type dans un tableau : ["video"]', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{"id":"{x}","type":["video"],"duree":8,"v":"1"}]}')$q$, '', 'refusé (23514)'],
    ['P', 'Vidéo sans id', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{"type":"video","duree":8,"v":"1"}]}')$q$, '', 'refusé (23514)'],
    ['P', 'Vidéo : légende de 101 caractères', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), jsonb_build_object('titre', 'x', 'photos', jsonb_build_array('{v}'::jsonb || jsonb_build_object('legende', repeat('é', 101)))))$q$, '', 'refusé (23514)'],
    ['G', 'Garde : ajouter une vidéo au souvenir du parent', $q$update public.events set data = jsonb_set(data, '{photos,3}', '{v}') where id = '{p}'$q$, $q$select jsonb_array_length(data->'photos')::text from public.events where id = '{p}'$q$, '3'],
    ['P', 'Parent : légender la vidéo de la garde', $q$update public.events set data = jsonb_set(data, '{photos,1,legende}', '"Papi"') where id = '{g}'$q$, $q$select (data->'photos'->1->>'legende') || ' ' || (data->'photos'->1->>'duree') from public.events where id = '{g}'$q$, 'Papi 10'],
    ['P', 'Bucket : privé, MP4 seulement, 6 Mo', $q$select 1$q$, $q$select public || ' ' || file_size_limit || ' ' || allowed_mime_types::text from storage.buckets where id = 'souvenirs-videos'$q$, 'false 6291456 {video/mp4}'],
    ['G', 'Garde : déposer la vidéo de son souvenir', $q$insert into storage.objects (bucket_id, name) values ('souvenirs-videos', '{hh}/{g}_{x}.mp4')$q$, '', 'accepté'],
    ['G', 'Garde : déposer sa vignette, avec celles des photos', $q$insert into storage.objects (bucket_id, name) values ('souvenirs', '{hh}/{g}_{x}_mini.jpg')$q$, '', 'accepté'],
    ['G', 'Garde : déposer une vidéo dans le souvenir du parent', $q$insert into storage.objects (bucket_id, name) values ('souvenirs-videos', '{hh}/{p}_{x}.mp4')$q$, '', 'refusé (42501)'],
    ['P', 'Parent : déposer une vidéo dans son souvenir', $q$insert into storage.objects (bucket_id, name) values ('souvenirs-videos', '{hh}/{p}_{y}.mp4')$q$, '', 'accepté'],
    ['P', 'Parent : déposer une vidéo dans le souvenir de la garde', $q$insert into storage.objects (bucket_id, name) values ('souvenirs-videos', '{hh}/{g}_{y}.mp4')$q$, '', 'accepté'],
    ['G', 'Garde : remplacer la vidéo de son souvenir', $q$update storage.objects set metadata = '{"par":"garde"}' where bucket_id = 'souvenirs-videos' and name = '{hh}/{g}_{x}.mp4'$q$, $q$select coalesce(metadata->>'par', 'inchangée') from storage.objects where bucket_id = 'souvenirs-videos' and name = '{hh}/{g}_{x}.mp4'$q$, 'garde'],
    ['G', 'Garde : remplacer la vidéo du parent', $q$update storage.objects set metadata = '{"par":"garde"}' where bucket_id = 'souvenirs-videos' and name = '{hh}/{p}_{y}.mp4'$q$, $q$select coalesce(metadata->>'par', 'inchangée') from storage.objects where bucket_id = 'souvenirs-videos' and name = '{hh}/{p}_{y}.mp4'$q$, 'inchangée'],
    ['G', 'Garde : lire toutes les vidéos du foyer', $q$select set_config('verif.lu', count(*)::text, true) from storage.objects where bucket_id = 'souvenirs-videos'$q$, $q$select current_setting('verif.lu')$q$, '3'],
    ['O', 'Hors foyer : lire les vidéos', $q$select set_config('verif.lu', count(*)::text, true) from storage.objects where bucket_id = 'souvenirs-videos'$q$, $q$select current_setting('verif.lu')$q$, '0'],
    ['O', 'Hors foyer : déposer une vidéo', $q$insert into storage.objects (bucket_id, name) values ('souvenirs-videos', '{hh}/{p}_{hh}.mp4')$q$, '', 'refusé (42501)'],
    ['G', 'Garde : supprimer la vidéo de son souvenir (SQL direct)', $q$delete from storage.objects where bucket_id = 'souvenirs-videos' and name = '{hh}/{g}_{x}.mp4'$q$, '', 'refusé (42501)'],
    ['P', 'Nom : vidéo dans le bucket des photos', $q$insert into storage.objects (bucket_id, name) values ('souvenirs', '{hh}/{p}_{x}.mp4')$q$, '', 'refusé (42501)'],
    ['P', 'Nom : photo dans le bucket des vidéos', $q$insert into storage.objects (bucket_id, name) values ('souvenirs-videos', '{hh}/{p}_{x}.jpg')$q$, '', 'refusé (42501)'],
    ['P', 'Nom : sans id de vidéo', $q$insert into storage.objects (bucket_id, name) values ('souvenirs-videos', '{hh}/{p}.mp4')$q$, '', 'refusé (42501)'],
    ['P', 'Nom : suffixe en trop', $q$insert into storage.objects (bucket_id, name) values ('souvenirs-videos', '{hh}/{p}_{x}_mini.mp4')$q$, '', 'refusé (42501)'],
    ['P', 'Nom : dossier d''un autre foyer', $q$insert into storage.objects (bucket_id, name) values ('souvenirs-videos', '{x}/{p}_{x}.mp4')$q$, '', 'refusé (42501)'],
    ['P', 'Nom : une couche n''est pas un souvenir', $q$insert into storage.objects (bucket_id, name) values ('souvenirs-videos', '{hh}/{c}_{x}.mp4')$q$, '', 'refusé (42501)'],
    ['P', 'Photos : dépôt inchangé (photo et vignette)', $q$insert into storage.objects (bucket_id, name) values ('souvenirs', '{hh}/{p}_{x}.jpg'), ('souvenirs', '{hh}/{p}_{x}_mini.jpg')$q$, '', 'accepté'],
    ['P', 'Parent : supprimer son souvenir, puis y déposer une vidéo', $q$do $d$ begin update public.events set deleted_at = now() where id = '{p}'; insert into storage.objects (bucket_id, name) values ('souvenirs-videos', '{hh}/{p}_{b}.mp4'); end $d$$q$, '', 'refusé (42501)']
  ]::text[] loop
    i := i + 1;
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', case t[1] when 'P' then P when 'G' then G else O end, 'role', 'authenticated')::text, true);
      set local role authenticated;
      execute replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(t[3], '{hh}', hh::text), '{b}', b::text), '{p}', sv_p::text), '{g}', sv_g::text), '{a}', sv_a::text), '{c}', sv_c::text), '{x}', ph_x::text), '{y}', ph_y::text), '{f}', '{"id":"' || gen_random_uuid() || '","v":"2026-12-27T10:00:00.000Z"}'), '{v}', '{"id":"' || gen_random_uuid() || '","type":"video","duree":8.3,"v":"2026-12-27T10:00:00.000Z"}');
      res := 'accepté';
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
    if res = 'accepté' and t[4] <> '' then execute replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(t[4], '{hh}', hh::text), '{b}', b::text), '{p}', sv_p::text), '{g}', sv_g::text), '{a}', sv_a::text), '{c}', sv_c::text), '{x}', ph_x::text), '{y}', ph_y::text), '{f}', '{"id":"' || gen_random_uuid() || '","v":"2026-12-27T10:00:00.000Z"}'), '{v}', '{"id":"' || gen_random_uuid() || '","type":"video","duree":8.3,"v":"2026-12-27T10:00:00.000Z"}') into res; end if;
    if res is distinct from t[5] then ecarts := ecarts + 1; end if;
    out := out || E'\n' || i || ' | ' || t[2] || ' | attendu : ' || t[5] || ' | obtenu : ' || coalesce(res, 'null')
           || case when res = t[5] then ' | OK' else ' | ÉCART' end;
  end loop;

  out := out || E'\n' || 'ÉCARTS : ' || ecarts;
  raise exception '%', out using errcode = 'P0001';  -- annule TOUT
end;
$essai$;
