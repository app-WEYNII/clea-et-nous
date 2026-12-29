-- =====================================================================
-- Clea & Nous — les rendez-vous dans le calendrier du téléphone, par abonnement (v36).
-- APPLIQUÉE le 29 déc. 2026 (go de Luc), après l'essai à blanc (supabase/essais/calendrier_essai_a_blanc.sql,
-- 61/61). Reprise dans schema.sql (section 13) ; tests 332 à 392 de verif_rls (392/392).
--
-- Aucune saisie réécrite, aucune table, policy ni fonction existante modifiée. Deux ajouts :
--   1. calendar_links : un lien par compte et par foyer. Seule l'EMPREINTE (SHA-256) du jeton est
--      gardée ; le jeton est tiré par le téléphone et n'arrive jamais jusqu'à la base ;
--   2. calendrier_rdv : la seule fonction que l'Edge Function « calendrier » peut appeler.
--      Elle rend les RDV à venir : catégorie et heure, jamais les notes.
-- PARENTS SEULEMENT, comme les notifications : la garde ne crée ni ne voit aucun lien, et le lien
-- d'un compte qui n'est plus parent ne donne plus rien.
-- =====================================================================

-- Table occupée : on abandonne vite plutôt que de bloquer les téléphones.
set local lock_timeout = '5s';

-- 1. Un seul lien par compte : en créer un nouveau remplace l'empreinte, l'ancien ne donne plus rien.
--    Clé étrangère vers le membre, pas vers le compte : retiré du foyer, son lien disparaît avec lui.
create table if not exists public.calendar_links (
  household_id uuid not null,
  user_id      uuid not null default auth.uid(),
  token_hash   text not null constraint calendar_links_token_hash_check check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at   timestamptz not null default now(),          -- posé par trigger, jamais par le client
  primary key (household_id, user_id),
  foreign key (household_id, user_id) references public.household_members (household_id, user_id) on delete cascade
);
create unique index if not exists calendar_links_token_hash_idx on public.calendar_links (token_hash);

create or replace function private.calendar_links_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.created_at := now();
  return new;
end;
$$;
revoke all on function private.calendar_links_before_write() from public, anon, authenticated;
create or replace trigger calendar_links_before_write
  before insert or update on public.calendar_links
  for each row execute function private.calendar_links_before_write();

-- Chacun ne voit et ne gère que le sien, et seulement tant qu'il est parent de ce foyer.
alter table public.calendar_links enable row level security;
revoke all on public.calendar_links from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.calendar_links to authenticated;

drop policy if exists calendar_links_select on public.calendar_links;
create policy calendar_links_select on public.calendar_links
  for select to authenticated using (user_id = (select auth.uid()) and private.is_parent(household_id));
drop policy if exists calendar_links_insert on public.calendar_links;
create policy calendar_links_insert on public.calendar_links
  for insert to authenticated
  with check (user_id = (select auth.uid()) and private.is_parent(household_id));
drop policy if exists calendar_links_update on public.calendar_links;
create policy calendar_links_update on public.calendar_links
  for update to authenticated
  using (user_id = (select auth.uid()) and private.is_parent(household_id))
  with check (user_id = (select auth.uid()) and private.is_parent(household_id));
drop policy if exists calendar_links_delete on public.calendar_links;
create policy calendar_links_delete on public.calendar_links
  for delete to authenticated using (user_id = (select auth.uid()) and private.is_parent(household_id));

-- 2. Les RDV du foyer pour cette empreinte. null : lien inconnu, remplacé, ou d'un compte
--    qui n'est plus parent (le rôle est relu à chaque appel) ; [] : aucun RDV à venir.
--    La différence compte : un calendrier vide effacerait les RDV du téléphone.
--    Un RDV reste une heure après son début : c'est la durée affichée dans le calendrier.
--    Rien d'autre que ces quatre valeurs : ni notes, ni commentaire, ni auteur, ni prénom.
create or replace function public.calendrier_rdv(p_empreinte text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', e.id, 'categorie', e.data->>'categorie', 'debut', e.started_at, 'modifie', e.updated_at)
             order by e.started_at, e.id), '[]'::jsonb)
      from public.events e
     where e.household_id = l.household_id
       and e.type = 'rdv'
       and e.deleted_at is null
       and e.started_at > now() - interval '1 hour')
    from public.calendar_links l
    join public.household_members m
      on m.household_id = l.household_id and m.user_id = l.user_id and m.role = 'parent'
   where l.token_hash = p_empreinte
$$;
revoke all on function public.calendrier_rdv(text) from public, anon, authenticated;
grant execute on function public.calendrier_rdv(text) to service_role;
