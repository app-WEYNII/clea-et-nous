-- =====================================================================
-- Clea & Nous — correctif hors phase : suppression en cascade. PROPOSITION, NON APPLIQUÉE.
-- À appliquer seulement après l'essai à blanc (supabase/essais/cascade_essai_a_blanc.sql)
-- et le « go » de Luc.
--
-- Supprimer une saisie (suppression douce) retire aussi ce qui s'y rattache :
--   - un sommeil : ses réveils (et, par ricochet, leurs réactions) ;
--   - toute saisie : ses réponses et ses réactions.
-- « Annuler » (deleted_at remis à null) remet exactement ce que la suppression a retiré.
-- Tout se fait sur le serveur, dans la transaction de la suppression : chaque téléphone
-- reçoit les lignes retirées par la sync delta et le Realtime (updated_at posé par le trigger).
-- Aucune modification de l'app n'est nécessaire.
--
-- 1. private.events_before_write : une seule addition, le bloc « CASCADE » au début.
--    Le reste est identique à la version en prod (vérifié le 12 déc. 2026).
-- 2. private.events_cascade + trigger AFTER UPDATE events_cascade.
-- =====================================================================

create or replace function private.events_before_write()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  pilotage boolean;
begin
  new.updated_at := now();

  -- CASCADE : une suppression (ou sa restauration) propagée par private.events_cascade.
  -- Seulement depuis ce trigger (pg_trigger_depth() > 1 : jamais pour une requête d'un
  -- téléphone), seulement sur un réveil, une réponse ou une réaction, et seulement si
  -- deleted_at est la seule colonne qui change. Elle passe outre « seul son auteur » et les
  -- droits de la garde : supprimer une saisie retire tout ce qui s'y rattache.
  if tg_op = 'UPDATE' and pg_trigger_depth() > 1
     and old.type in ('reveil', 'reponse', 'reaction')
     and (to_jsonb(new) - array['deleted_at', 'updated_at', 'closed_at'])
         = (to_jsonb(old) - array['deleted_at', 'updated_at', 'closed_at']) then
    new.closed_at := case when new.deleted_at is distinct from old.deleted_at then now() else old.closed_at end;
    return new;
  end if;
  if tg_op = 'UPDATE' then
    new.created_by   := old.created_by;
    new.created_at   := old.created_at;
    new.household_id := old.household_id;

    if old.type in ('reponse', 'reaction') then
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
      if new.type in ('reponse', 'reaction') then
        new.type := old.type;
      end if;
      -- BLOC A : le type d'un « Pas aujourd'hui » est figé, dans les deux sens.
      if old.type = 'rappel_saute' or new.type = 'rappel_saute' then
        new.type := old.type;
      end if;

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

      if old.type = 'reveil' then
        new.data := (coalesce(new.data, '{}'::jsonb) - 'cible') || jsonb_build_object('cible', old.data->'cible');
      end if;
      -- BLOC A : le rappel visé par un « Pas aujourd'hui » ne change jamais.
      if old.type = 'rappel_saute' then
        new.data := (coalesce(new.data, '{}'::jsonb) - 'reminder_id')
                    || jsonb_build_object('reminder_id', old.data->'reminder_id');
      end if;
    end if;
  end if;

  if tg_op = 'INSERT' then
    if new.type in ('reponse', 'reaction') then
      if not exists (
        select 1 from public.events c
        where c.id::text = new.data->>'cible'
          and c.household_id = new.household_id
          and c.type not in ('reponse', 'reaction')
      ) then
        raise exception 'Saisie visée introuvable dans ce foyer' using errcode = '23503';
      end if;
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

  -- BLOC A : le rappel visé (à la création, ou s'il change) appartient au même foyer et
  -- au même bébé. Placé après la neutralisation : new.data est ici la valeur finale.
  if new.type in ('medicament', 'rappel_saute')
     and coalesce(new.data->>'reminder_id', '') <> ''
     and (tg_op = 'INSERT' or new.data->>'reminder_id' is distinct from old.data->>'reminder_id')
     and not exists (
       select 1 from public.reminders r
       where r.id::text = new.data->>'reminder_id'
         and r.household_id = new.household_id
         and r.baby_id = new.baby_id)
  then
    raise exception 'Rappel introuvable dans ce foyer' using errcode = '23503';
  end if;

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
$function$;

create or replace function private.events_cascade()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if old.deleted_at is null then
    -- Suppression : tout ce qui vise la saisie et vit encore prend le même deleted_at.
    update public.events c
       set deleted_at = new.deleted_at
     where c.household_id = new.household_id
       and c.type in ('reveil', 'reponse', 'reaction')
       and c.data->>'cible' = new.id::text
       and c.deleted_at is null;
  else
    -- Restauration (« Annuler ») ou nouvelle heure de suppression : seulement ce que CETTE
    -- suppression a retiré : même deleted_at et même closed_at (heure serveur de la
    -- transaction, qu'aucun téléphone ne choisit). Ce qui avait été retiré avant, à part,
    -- reste retiré. À la restauration, une réaction ou un réveil ouvert recréé entre-temps
    -- garde sa place (les index uniques sont respectés, rien n'échoue).
    update public.events c
       set deleted_at = new.deleted_at
     where c.household_id = new.household_id
       and c.type in ('reveil', 'reponse', 'reaction')
       and c.data->>'cible' = new.id::text
       and c.deleted_at = old.deleted_at
       and c.closed_at = old.closed_at
       and (new.deleted_at is not null or not (
             (c.type = 'reaction' and exists (
                select 1 from public.events d
                 where d.type = 'reaction' and d.deleted_at is null
                   and d.created_by = c.created_by
                   and d.data->>'cible' = c.data->>'cible'
                   and d.data->>'emoji' = c.data->>'emoji'))
          or (c.type = 'reveil' and c.ended_at is null and exists (
                select 1 from public.events d
                 where d.type = 'reveil' and d.ended_at is null and d.deleted_at is null
                   and d.data->>'cible' = c.data->>'cible'))));
  end if;
  return null;
end;
$function$;
revoke all on function private.events_cascade() from public, anon, authenticated;

create or replace trigger events_cascade
  after update on public.events
  for each row
  when (old.deleted_at is distinct from new.deleted_at and new.type not in ('reponse', 'reaction'))
  execute function private.events_cascade();
