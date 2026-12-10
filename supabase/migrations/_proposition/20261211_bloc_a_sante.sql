-- =====================================================================
-- Clea & Nous — V2, bloc A : santé. PROPOSITION — NON APPLIQUÉE.
-- À appliquer seulement après le « go » explicite pour la migration. Ce dossier
-- _proposition/ ne contient QUE des brouillons : rien ici n'est appliqué ni repris dans schema.sql.
-- Additive, sauf l'exception déjà connue : events_type_check supprimée puis recréée dans
-- la même transaction pour AJOUTER « rappel_saute » (plus permissive, aucune donnée touchée).
-- État vérifié le 10 déc. 2026 : 0 saisie santé, 0 rappel → les CHECK sont validés sans risque.
-- =====================================================================

begin;

-- 1. Nouveau type « rappel_saute » : « Pas aujourd'hui » sur un rappel (visible par tous).
alter table public.events drop constraint if exists events_type_check;
alter table public.events add constraint events_type_check
  check (type in ('couche', 'tetee', 'biberon', 'tirage', 'sommeil', 'croissance',
                  'temperature', 'medicament', 'rdv', 'soin', 'note', 'reponse', 'reaction',
                  'reveil', 'rappel_saute'));

-- 2. Forme des données de santé (limites larges ; les limites fines restent dans l'app).
alter table public.events drop constraint if exists events_sante_check;
-- coalesce(…, false) : une clé absente donnerait NULL, et un CHECK à NULL est ACCEPTÉ.
alter table public.events add constraint events_sante_check check (coalesce(
  case type
    when 'temperature' then
      case when jsonb_typeof(data->'celsius') = 'number'
           then (data->'celsius')::numeric between 30 and 45 else false end
    when 'medicament' then
      length(btrim(coalesce(data->>'nom', ''))) between 1 and 100
      and coalesce(length(data->>'dose'), 0) <= 100
      and (not data ? 'reminder_id' or data->>'reminder_id' ~ '^[0-9a-f-]{36}$')
    when 'rdv' then
      data->>'categorie' in ('pediatre', 'pmi', 'vaccin', 'autre')
      and coalesce(length(data->>'notes'), 0) <= 1000
    when 'soin' then
      data->>'soin' in ('bain', 'cordon', 'ongles')
    when 'rappel_saute' then
      coalesce(data->>'reminder_id', '') ~ '^[0-9a-f-]{36}$'
    else true
  end, false));

-- 3. « Pas aujourd'hui » : un seul par rappel et par jour calendaire de Paris.
--    (timezone(text, timestamptz) est IMMUTABLE : indexable.)
create unique index if not exists events_one_rappel_saute_par_jour on public.events
  ((data->>'reminder_id'), ((started_at at time zone 'Europe/Paris')::date))
  where type = 'rappel_saute' and deleted_at is null;

-- 4. Rappels : libellé et dose bornés. (Rythme hebdomadaire écarté le 10 déc. 2026 :
--    une heure par jour ; colonne additive à prévoir si le besoin apparaît.)
alter table public.reminders drop constraint if exists reminders_sante_check;
alter table public.reminders add constraint reminders_sante_check check (
  length(btrim(label)) between 1 and 100
  and coalesce(length(dose), 0) <= 100);

-- 5. Realtime : un rappel créé ou modifié apparaît sur tous les téléphones.
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'reminders') then
    alter publication supabase_realtime add table public.reminders;
  end if;
end;
$$;

-- 6. Trigger events_before_write : version complète. Par rapport à la prod (bloc 0),
--    seuls les blocs marqués « BLOC A » sont nouveaux :
--    - « Pas aujourd'hui » : son type est figé (comme réponses et réactions), et aucune
--      autre saisie ne peut devenir un « Pas aujourd'hui » par modification ;
--    - son reminder_id ne change jamais ;
--    - un médicament lié à un rappel, ou un « Pas aujourd'hui », vise un rappel du MÊME
--      foyer et du MÊME bébé (sinon 23503). Fonction sans security definer : la lecture
--      de reminders passe par la RLS (un non-membre ne voit aucun rappel → 23503).
create or replace function private.events_before_write()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  pilotage boolean;
begin
  new.updated_at := now();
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

commit;
