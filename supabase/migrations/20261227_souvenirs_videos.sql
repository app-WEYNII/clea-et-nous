-- =====================================================================
-- Clea & Nous — courtes vidéos dans les souvenirs. APPLIQUÉE le 27 déc. 2026 (go de Luc), après
-- l'essai à blanc (supabase/essais/souvenirs_videos_essai_a_blanc.sql, 40/40) et avant la mise en
-- ligne de la v30. verif_rls : 214/214. Reprise dans schema.sql.
--
-- Aucune donnée réécrite, aucun droit existant modifié. Seule restriction nouvelle : une clé « type »
-- autre que "video" dans un élément de photos est refusée (elle était ignorée ; aucun n'en avait) :
--   1. events_souvenir_check connaît les vidéos : un élément de data.photos avec type « video » et sa
--      durée ; 5 au plus. Photos et anciens souvenirs : exactement les mêmes règles qu'avant ;
--   2. un nouveau bucket PRIVÉ « souvenirs-videos » (MP4, 6 Mo) ;
--   3. ses droits, les mêmes que pour les photos : lecture par les membres du foyer ; dépôt et
--      remplacement par l'auteur du souvenir ou un parent, souvenir vivant ; aucune suppression.
-- Les vignettes des vidéos vont avec celles des photos (bucket « souvenirs », même forme de nom).
-- =====================================================================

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
