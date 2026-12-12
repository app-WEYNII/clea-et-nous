-- =====================================================================
-- Clea & Nous — V3, bloc E : journal et souvenirs. PROPOSITION, NON APPLIQUÉE.
-- À appliquer seulement après l'essai à blanc (supabase/essais/bloc_e_essai_a_blanc.sql)
-- et le « go » de Luc.
--
-- Strictement additive :
--   1. le type « souvenir » rejoint events_type_check (contrainte supprimée puis recréée
--      avec la liste complète, dans la même transaction, comme au bloc 0) ;
--   2. events_souvenir_check : forme d'un souvenir ;
--   3. bucket PRIVÉ « souvenirs » (JPEG, 500 Ko au plus) ;
--   4. private.souvenir_photo_event(name) + 3 policies Storage (lecture, dépôt, remplacement).
-- Aucun trigger ni policy existant n'est modifié. La règle générale du trigger
-- events_before_write donne déjà « la garde ajoute des souvenirs et ne modifie que les
-- siens » (sur la saisie d'un autre, un membre non parent ne change que data.commentaire,
-- donc ni le titre, ni le texte, ni la photo).
-- Aucune policy de suppression sur le bucket : la photo d'un souvenir supprimé reste au
-- stockage (décision du 12 déc. 2026, même principe que la suppression douce).
-- =====================================================================

-- 1. Type « souvenir »
alter table public.events drop constraint if exists events_type_check;
alter table public.events add constraint events_type_check
  check (type in ('couche', 'tetee', 'biberon', 'tirage', 'sommeil', 'croissance',
                  'temperature', 'medicament', 'rdv', 'soin', 'note', 'reponse', 'reaction',
                  'reveil', 'rappel_saute', 'souvenir'));

-- 2. Forme d'un souvenir : { titre, texte?, photo_path?, photo_v? }
--    titre : texte de 1 à 100 caractères (espaces retirés) ;
--    texte : absent, JSON null ou texte de 2000 caractères au plus ;
--    photo_path : absent, JSON null ou exactement « <household_id>/<id>.jpg » (la vignette,
--    « <id>_mini.jpg », s'en déduit) ; photo_v : clé de cache libre (non vérifiée).
--    CASE sur jsonb_typeof avant toute lecture ; coalesce(…, false) : un CHECK à NULL serait ACCEPTÉ.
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

-- 3. Bucket privé des photos de souvenirs.
--    <household_id>/<event_id>.jpg (≤ 1600 px, ~300 Ko) et <household_id>/<event_id>_mini.jpg
--    (vignette ≤ 400 px, ~40 Ko), compressées sur le téléphone. Plafond du bucket : 500 Ko.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('souvenirs', 'souvenirs', false, 512000, array['image/jpeg'])
on conflict (id) do update
  set public = false, file_size_limit = 512000, allowed_mime_types = array['image/jpeg'];

-- 4. Le souvenir visé par un chemin de fichier, s'il existe : son foyer et son auteur.
--    Seuls les chemins exacts « <household_id>/<event_id>.jpg » et « …_mini.jpg » d'un
--    event de type souvenir du même foyer sont reconnus ; sinon aucune ligne.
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

-- Lecture : tout membre du foyer du souvenir (supprimé compris : le fichier reste).
-- Dépôt / remplacement (upsert = select + insert + update) : souvenir vivant, et son auteur
-- ou un parent du foyer (la garde ne met une photo que sur ses propres souvenirs).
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
