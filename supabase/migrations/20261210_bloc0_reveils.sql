-- =====================================================================
-- Clea & Nous — V2, bloc 0 : réveils pendant un sommeil, pilotage du sommeil par la garde.
-- Migration ADDITIVE (appliquée le 10 déc. 2026 via le MCP Supabase, projet clea-et-nous).
-- Seule exception validée : events_type_check est supprimée puis recréée, dans la même
-- transaction, pour AJOUTER le type « reveil » (la contrainte devient plus permissive ;
-- aucune donnée n'est touchée).
-- Le même contenu est intégré à schema.sql (script complet et rejouable).
-- =====================================================================

begin;

-- 1. Nouveau type « reveil » : un réveil pendant un sommeil, sans le clore.
alter table public.events drop constraint if exists events_type_check;
alter table public.events add constraint events_type_check
  check (type in ('couche', 'tetee', 'biberon', 'tirage', 'sommeil', 'croissance',
                  'temperature', 'medicament', 'rdv', 'soin', 'note', 'reponse', 'reaction',
                  'reveil'));

-- 2. Un réveil vise un sommeil (data.cible ; même foyer et même bébé, vérifié par le trigger).
alter table public.events drop constraint if exists events_reveil_check;
alter table public.events add constraint events_reveil_check
  check (type <> 'reveil' or coalesce(data->>'cible', '') <> '');

-- 3. Un seul réveil ouvert (pas encore rendormie) par sommeil.
create unique index if not exists events_one_reveil_ouvert on public.events ((data->>'cible'))
  where type = 'reveil' and ended_at is null and deleted_at is null;

-- 4. closed_at : heure SERVEUR du dernier changement de ended_at ou de deleted_at.
--    Sert à la fenêtre de 15 min pendant laquelle la garde peut corriger (Annuler,
--    Modifier l'heure) un sommeil ou un réveil saisi par un autre. ended_at ne convient
--    pas : on peut l'avancer (« −30 min »), la fenêtre serait déjà dépassée.
alter table public.events add column if not exists closed_at timestamptz;

-- 5. Trigger : voir le commentaire de chaque bloc.
create or replace function private.events_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  pilotage boolean;
begin
  -- Horloge du serveur uniquement : c'est la référence de la sync delta.
  new.updated_at := now();
  if tg_op = 'UPDATE' then
    -- Ces champs ne changent jamais après la création.
    new.created_by   := old.created_by;
    new.created_at   := old.created_at;
    new.household_id := old.household_id;

    if old.type in ('reponse', 'reaction') then
      -- Réponses et réactions : seul leur auteur les modifie ou les retire, parents compris.
      -- Leur type, leur cible et le message qu'elles citent (reponse_a) ne changent jamais.
      if (select auth.uid()) is not null and old.created_by is distinct from (select auth.uid()) then
        raise exception 'Seul son auteur peut modifier ou retirer une réponse ou une réaction'
          using errcode = '42501';
      end if;
      new.type    := old.type;
      new.baby_id := old.baby_id;
      new.data    := (coalesce(new.data, '{}'::jsonb) - 'cible' - 'reponse_a')
                     || jsonb_build_object('cible', old.data->'cible')
                     || case when old.data ? 'reponse_a'
                          then jsonb_build_object('reponse_a', old.data->'reponse_a')
                          else '{}'::jsonb end;
    else
      -- Une saisie ne devient pas une réponse ou une réaction.
      if new.type in ('reponse', 'reaction') then
        new.type := old.type;
      end if;

      -- Un membre non parent (garde) sur la saisie d'un autre : il ne peut que la
      -- commenter. Tout le reste reprend sa valeur d'origine (la RLS ne sait pas
      -- restreindre une seule clé d'un jsonb). Sans utilisateur (postgres, service) : rien.
      -- Exception « pilotage » : un sommeil ou un réveil EN COURS, ou fermé / retiré depuis
      -- moins de 15 min (closed_at, heure serveur) : la garde peut l'arrêter ou le rouvrir
      -- (ended_at), changer sieste / nuit (sommeil), retirer ou remettre un réveil (deleted_at).
      if (select auth.uid()) is not null
         and old.created_by is distinct from (select auth.uid())
         and not private.is_parent(old.household_id) then
        pilotage := old.type in ('sommeil', 'reveil')
          and ((old.ended_at is null and old.deleted_at is null)
               or old.closed_at > now() - interval '15 minutes');
        new.baby_id    := old.baby_id;
        new.type       := old.type;
        new.started_at := old.started_at;
        if not pilotage then
          new.ended_at := old.ended_at;
        end if;
        if not (pilotage and old.type = 'reveil') then
          new.deleted_at := old.deleted_at;
        end if;
        new.data := (old.data - 'commentaire'
                     - case when pilotage and old.type = 'sommeil' then array['kind', 'kind_manuel'] else '{}'::text[] end)
          || case when pilotage and old.type = 'sommeil'
               then jsonb_strip_nulls(jsonb_build_object('kind', new.data->'kind', 'kind_manuel', new.data->'kind_manuel'))
               else '{}'::jsonb end
          || case when coalesce(new.data->>'commentaire', '') = '' then '{}'::jsonb
               else jsonb_build_object('commentaire', new.data->>'commentaire') end;
      end if;

      -- Le sommeil visé par un réveil ne change jamais.
      if old.type = 'reveil' then
        new.data := (coalesce(new.data, '{}'::jsonb) - 'cible') || jsonb_build_object('cible', old.data->'cible');
      end if;
    end if;
  end if;

  if tg_op = 'INSERT' then
    -- Création d'une réponse / réaction : elle vise une saisie (ni réponse, ni réaction) du
    -- même foyer. La lecture passe par la RLS : on ne voit que les saisies de son foyer.
    if new.type in ('reponse', 'reaction') then
      if not exists (
        select 1 from public.events c
        where c.id::text = new.data->>'cible'
          and c.household_id = new.household_id
          and c.type not in ('reponse', 'reaction')
      ) then
        raise exception 'Saisie visée introuvable dans ce foyer' using errcode = '23503';
      end if;
      -- Réponse à une réponse : le fil reste à plat sous la saisie ; data.reponse_a cite
      -- une réponse du même fil (même cible, même foyer).
      if new.type = 'reponse' and coalesce(new.data->>'reponse_a', '') <> '' and not exists (
        select 1 from public.events r
        where r.id::text = new.data->>'reponse_a'
          and r.type = 'reponse'
          and r.household_id = new.household_id
          and r.data->>'cible' = new.data->>'cible'
      ) then
        raise exception 'Réponse citée introuvable dans ce fil' using errcode = '23503';
      end if;
    end if;
    -- Un réveil vise un sommeil du même foyer et du même bébé.
    if new.type = 'reveil' and not exists (
      select 1 from public.events s
      where s.id::text = new.data->>'cible'
        and s.household_id = new.household_id
        and s.baby_id = new.baby_id
        and s.type = 'sommeil'
    ) then
      raise exception 'Sommeil visé introuvable' using errcode = '23503';
    end if;
  end if;

  -- closed_at : posé par le serveur quand ended_at ou deleted_at change (après les
  -- restrictions ci-dessus). Un client ne peut pas le choisir ; postgres / service : libre.
  if tg_op = 'INSERT' then
    if (select auth.uid()) is not null then
      new.closed_at := case when new.ended_at is not null or new.deleted_at is not null then now() end;
    end if;
  elsif new.ended_at is distinct from old.ended_at or new.deleted_at is distinct from old.deleted_at then
    new.closed_at := now();
  elsif (select auth.uid()) is not null then
    new.closed_at := old.closed_at;
  end if;
  return new;
end;
$$;

revoke all on function private.events_before_write() from public, anon, authenticated;

commit;
