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
alter table public.events add constraint events_sante_check check (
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
  end);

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

-- 6. Trigger events_before_write : ajout d'UN bloc (le reste du corps est inchangé ; la
--    version complète sera dans schema.sql). Un médicament lié à un rappel, ou un
--    « Pas aujourd'hui », vise un rappel du MÊME foyer et du MÊME bébé ; le reminder_id
--    d'un « Pas aujourd'hui » ne change jamais.
--
--   if new.type in ('medicament', 'rappel_saute') and coalesce(new.data->>'reminder_id', '') <> ''
--      and (tg_op = 'INSERT' or new.data->>'reminder_id' is distinct from old.data->>'reminder_id')
--      and not exists (
--        select 1 from public.reminders r
--        where r.id::text = new.data->>'reminder_id'
--          and r.household_id = new.household_id
--          and r.baby_id = new.baby_id)
--   then
--     raise exception 'Rappel introuvable dans ce foyer' using errcode = '23503';
--   end if;
--   if tg_op = 'UPDATE' and old.type = 'rappel_saute' then
--     new.data := (coalesce(new.data, '{}'::jsonb) - 'reminder_id')
--                 || jsonb_build_object('reminder_id', old.data->'reminder_id');
--   end if;

commit;
