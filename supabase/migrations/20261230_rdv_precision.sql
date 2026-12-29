-- =====================================================================
-- Clea & Nous — le nom d'un rendez-vous « autre » (v38) : data.precision, par exemple « ostéopathe ».
-- APPLIQUÉE le 29 déc. 2026 (go de Luc), après l'essai à blanc (supabase/essais/rdv_precision_essai_a_blanc.sql,
-- 79/79). Reprise dans schema.sql ; tests 393 à 468 de verif_rls (468/468).
--
-- Aucune saisie réécrite ; aucune table, policy ni donnée modifiée. Quatre changements :
--   1. events_sante_check accepte data.precision sur un RDV (tout le reste de la règle est identique) ;
--   2. private.rdv_titre : nouvelle, le titre d'un RDV ;
--   3. private.push_dues : la notification porte ce titre (une ligne changée) ;
--   4. public.calendrier_rdv : rend une cinquième valeur, precision, pour l'abonnement.
-- Un RDV sans precision donne partout la même chose qu'avant. Les notes ne sortent toujours pas.
-- =====================================================================

-- Table occupée : on abandonne vite plutôt que de bloquer les téléphones.
set local lock_timeout = '5s';

-- 1. La règle. La base ne refuse pas une precision sur un RDV « pédiatre » : un téléphone resté en v37
--    qui change la catégorie la laisse en place, et sa saisie serait perdue. Elle est ignorée.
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
      -- reminder_id : absent, JSON null (->> donne NULL) ou UUID valide.
      and coalesce(data->>'reminder_id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', true)
    when 'rdv' then
      data->>'categorie' in ('pediatre', 'pmi', 'vaccin', 'autre')
      and coalesce(length(data->>'notes'), 0) <= 1000
      -- precision : absente, ou un texte de 60 caractères au plus, sans retour à la ligne ni autre
      -- caractère de contrôle. Lue pour « autre » seulement (private.rdv_titre, calendrier_rdv).
      and case when not data ? 'precision' then true
               when jsonb_typeof(data->'precision') = 'string'
                 then length(data->>'precision') <= 60
                      and data->>'precision' !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'
               else false end
    when 'soin' then
      data->>'soin' in ('bain', 'cordon', 'ongles')
    when 'rappel_saute' then
      coalesce(data->>'reminder_id', '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    else true
  end, false));

-- 2. Le titre d'un RDV.
-- Même règle que rdvTitle (js/calc.js) et rdvTitle (functions/calendrier/traitement.js) : les changer ensemble.
create or replace function private.rdv_titre(p_data jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_data->>'categorie'
    when 'pediatre' then 'RDV pédiatre'
    when 'pmi' then 'RDV PMI'
    when 'vaccin' then 'RDV vaccin'
    -- « ostéopathe » → « RDV ostéopathe » ; « RDV » ou « rendez-vous » déjà écrit devant : pas deux fois.
    when 'autre' then coalesce('RDV ' || nullif(btrim(regexp_replace(btrim(p_data->>'precision'),
      '^(rdv|rendez[- ]vous)([ :-]+|$)', '', 'i')), ''), 'Rendez-vous')
    else 'Rendez-vous' end
$$;
revoke all on function private.rdv_titre(jsonb) from public, anon, authenticated;

-- 3. Notifications : identique, sauf le titre du RDV.
create or replace function private.push_dues(p_now timestamptz default now())
returns table (household_id uuid, cle text, tag text, titre text, texte text, ouvrir text, ttl integer)
language sql
stable
security definer
set search_path = ''
as $$
  with jour as (
    select (p_now at time zone 'Europe/Paris')::date as j
  ),
  -- A. Rappels : créneaux du jour en heure murale (08:00, 10:00… jusqu'à la fin comprise).
  creneaux as (
    select distinct on (r.id) r.id, r.household_id, r.baby_id, r.label, r.dose, jour.j, c.h
      from public.reminders r
      cross join jour
      cross join lateral (
        select jour.j + r.time_of_day as h
        union
        select g from generate_series(jour.j + r.time_of_day, jour.j + r.end_time,
                                      make_interval(hours => nullif(r.repeat_hours, 0)::int)) as g
      ) as c
     where r.active
       and r.time_of_day is not null
       and (c.h at time zone 'Europe/Paris') between p_now - interval '20 minutes' and p_now
     order by r.id, c.h desc
  )
  select c.household_id,
         'rappel:' || c.id || ':' || to_char(c.h, 'YYYY-MM-DD"T"HH24:MI'),
         'rappel-' || c.id,
         c.label || ' : pas encore notée aujourd''hui',
         concat_ws(' · ', 'Rappel de ' || to_char(c.h, 'HH24:MI'), nullif(btrim(c.dose), '')),
         'rappel:' || c.id,
         600
    from creneaux c
   where not exists (
     select 1 from public.events e
      where e.household_id = c.household_id
        and e.baby_id = c.baby_id
        and e.deleted_at is null
        -- Même jour de Paris. Une prise datée d'un peu plus tard (téléphone en avance) compte aussi.
        and (e.started_at at time zone 'Europe/Paris')::date = c.j
        and (
          -- isTakeOf (calc.js) : le rappel d'abord, sinon le nom normalisé.
          (e.type = 'medicament' and (
             e.data->>'reminder_id' = c.id::text
             or (private.nom_normalise(e.data->>'nom') <> ''
                 and private.nom_normalise(e.data->>'nom') = private.nom_normalise(c.label))))
          -- « Pas aujourd'hui »
          or (e.type = 'rappel_saute' and e.data->>'reminder_id' = c.id::text)))
  union all
  -- B. Rendez-vous : la veille à 19:00, puis 1 h avant. L'heure du RDV est dans la clé : déplacé,
  --    il est annoncé de nouveau. Jamais ses notes.
  select e.household_id,
         'rdv:' || e.id || ':' || m.quoi || ':' || extract(epoch from e.started_at)::bigint,
         'rdv-' || e.id,
         case when mur.t::date = jour.j then 'Aujourd''hui ' else 'Demain ' end || to_char(mur.t, 'HH24:MI') || ' · '
           || private.rdv_titre(e.data),
         case when m.quoi = 'heure' then 'Dans moins d''une heure' else '' end,
         'rdv:' || e.id,
         m.ttl
    from public.events e
    cross join jour
    cross join lateral (select e.started_at at time zone 'Europe/Paris' as t) as mur
    cross join lateral (values
      ('veille', ((mur.t::date - 1) + time '19:00') at time zone 'Europe/Paris', 3600),
      ('heure',  e.started_at - interval '1 hour', 1800)) as m(quoi, a, ttl)
   where e.type = 'rdv'
     and e.deleted_at is null
     and e.started_at > p_now
     and e.started_at < p_now + interval '32 hours'
     and m.a between p_now - interval '20 minutes' and p_now
$$;
revoke all on function private.push_dues(timestamptz) from public, anon, authenticated;

-- 4. Abonnement. precision : null si le RDV n'est pas « autre », ou n'en a pas.
--    Toujours ni notes, ni commentaire, ni auteur, ni prénom.
create or replace function public.calendrier_rdv(p_empreinte text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', e.id, 'categorie', e.data->>'categorie', 'debut', e.started_at, 'modifie', e.updated_at,
             'precision', case when e.data->>'categorie' = 'autre' then e.data->>'precision' end)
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
