-- =====================================================================
-- Clea & Nous — souvenirs à plusieurs photos légendées. PROPOSITION, NON APPLIQUÉE
-- (en attente du « go » de Luc). Essai à blanc : supabase/essais/souvenirs_photos_essai_a_blanc.sql.
-- Ordre au moment du go : cette migration D'ABORD, la mise en ligne de l'app ENSUITE (sinon le
-- bucket refuse les photos au nouveau nom, et l'app les signale comme non envoyées).
--
-- Strictement additive, aucune donnée réécrite :
--   1. events_souvenir_check accepte en plus data.photos et data.photo_legende ; tout ce qui
--      était accepté l'est encore (les souvenirs à une photo, photo_path, ne changent pas) ;
--   2. private.souvenir_photo_event reconnaît en plus « <household_id>/<event_id>_<photo_id>.jpg »
--      et sa vignette « …_mini.jpg ».
-- Ni policy, ni trigger, ni bucket modifié : les droits restent ceux du souvenir (la garde ne
-- touche qu'aux siens, aucune suppression de fichier).
-- =====================================================================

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
