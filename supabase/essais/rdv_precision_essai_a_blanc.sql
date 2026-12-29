-- =====================================================================
-- Essai à blanc de 20261230_rdv_precision.sql (généré depuis ce fichier).
-- Un seul bloc DO : migration + deux foyers de TEST + 79 tests, puis une exception VOLONTAIRE qui
-- renvoie les résultats et annule TOUT (ni règle, ni fonction, ni foyer, ni compte ne reste).
-- Les 3 premiers tests comparent, sur les vraies données et sans les afficher (une empreinte), ce que
-- donnent les notifications et l'abonnement avant et après : un RDV sans précision ne change pas.
-- =====================================================================
do $essai$
declare
  P uuid := gen_random_uuid();  G uuid := gen_random_uuid();  O uuid := gen_random_uuid();
  hh uuid := gen_random_uuid(); b uuid := gen_random_uuid();
  hh2 uuid := gen_random_uuid(); b2 uuid := gen_random_uuid();
  quand timestamptz; ids jsonb; k text; t text[]; res text; i int := 0; ecarts int := 0;
  avant text[]; apres text[];
  out text := 'ESSAI À BLANC — précision des RDV';
begin
  -- Avant : les notifications de 10 jours, et les liens d'abonnement en service.
  avant := array[
    (select count(*) || ' ' || md5(string_agg(d::text, '|' order by x, d.cle)) from generate_series(now() - interval '2 days', now() + interval '8 days', interval '20 minutes') x, private.push_dues(x) d),
    (select count(*) || ' ' || md5(string_agg(public.calendrier_rdv(token_hash)::text, '|' order by token_hash)) from public.calendar_links)];

  -- ===== Migration =====
-- =====================================================================
-- Clea & Nous — le nom d'un rendez-vous « autre » (v38) : data.precision, par exemple « ostéopathe ».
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
  -- ===== Fin de la migration =====

  apres := array[
    (select count(*) || ' ' || md5(string_agg(d::text, '|' order by x, d.cle)) from generate_series(now() - interval '2 days', now() + interval '8 days', interval '20 minutes') x, private.push_dues(x) d),
    (select count(*) || ' ' || md5(string_agg((select coalesce(jsonb_agg(z.r - 'precision' order by z.n), '[]') from jsonb_array_elements(public.calendrier_rdv(token_hash)) with ordinality as z(r, n))::text, '|' order by token_hash)) from public.calendar_links)];
  foreach t slice 1 in array array[
    ['Notifications des vrais foyers sur 10 jours : identiques', avant[1], apres[1]],
    ['Liens d''abonnement en service : mêmes RDV', avant[2], apres[2]],
    ['Aucune saisie réécrite', '0', (select count(*)::text from public.events where updated_at = now())]
  ] loop
    i := i + 1;
    if t[2] is distinct from t[3] then ecarts := ecarts + 1; end if;
    out := out || E'\n' || i || ' | ' || t[1] || ' | ' || coalesce(split_part(t[3], ' ', 1), 'null') || case when t[2] is not distinct from t[3] then ' | OK' else ' | ÉCART' end;
  end loop;

  insert into auth.users (id, instance_id, aud, role, email) values
    (P, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'essai-parent@example.invalid'),
    (G, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'essai-garde@example.invalid'),
    (O, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'essai-dehors@example.invalid');
  insert into public.households (id, name) values (hh, 'TEST essai à blanc'), (hh2, 'TEST essai à blanc 2');
  insert into public.babies (id, household_id, first_name) values (b, hh, 'Bébé test'), (b2, hh2, 'Bébé test 2');
  insert into public.household_members values (hh, P, 'parent', 'Parent test'), (hh, G, 'garde', 'Garde test'), (hh2, O, 'parent', 'Autre test');
  quand := ((now() at time zone 'Europe/Paris')::date + 2 + time '10:30') at time zone 'Europe/Paris';
  ids := jsonb_build_object('hh', hh, 'b', b, 'P', P, 'G', G, 'O', O, 'h1', md5(P::text) || md5(G::text), 'quand', quand,
    'veille', ((quand at time zone 'Europe/Paris')::date - 1 + time '19:00') at time zone 'Europe/Paris', 'heure', quand - interval '1 hour',
    'e1', gen_random_uuid(), 'e2', gen_random_uuid(), 'e3', gen_random_uuid(), 'e4', gen_random_uuid(), 'e5', gen_random_uuid());
  -- P parent, G garde, O parent d'un autre foyer, A sans connexion, V l'Edge Function (service_role), S postgres.
  -- #R id|données : noter un RDV (x : id au hasard, daté d'un an) ; #E type|données : une autre saisie ; #P id : relire
  -- sa précision ; #T données : son titre ; #D instant : notifications dues ; #F : ce que reçoit l'Edge Function.
  foreach t slice 1 in array array[
    ['P', 'Parent : « autre » avec une précision', '#R e1|{"categorie":"autre","precision":"ostéopathe","notes":"SECRET"}', '#P e1', 'ostéopathe'],
    ['G', 'Garde : « autre » avec une précision', '#R e2|{"categorie":"autre","precision":"RDV kiné"}', '#P e2', 'RDV kiné'],
    ['P', 'Sans précision : comme avant', '#R e3|{"categorie":"autre"}', '#P e3', 'aucune'],
    ['P', 'Pédiatre, une précision restée là (téléphone pas à jour) : acceptée', '#R e4|{"categorie":"pediatre","precision":"SECRET"}', '#P e4', 'SECRET'],
    ['P', '60 caractères', '#R x|{"categorie":"autre","precision":"éééééééééééééééééééééééééééééééééééééééééééééééééééééééééééé"}', '', 'accepté'],
    ['P', '61 caractères', '#R x|{"categorie":"autre","precision":"ééééééééééééééééééééééééééééééééééééééééééééééééééééééééééééé"}', '', 'refusé (23514)'],
    ['P', '60 émojis', '#R x|{"categorie":"autre","precision":"👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶👶"}', '', 'accepté'],
    ['P', 'Texte vide', '#R x|{"categorie":"autre","precision":""}', '', 'accepté'],
    ['P', 'Virgule, point-virgule, barre oblique inverse, guillemets', $q$#R e5|{"categorie":"autre","precision":"a, b; c\\d \"e\" 'f'"}$q$, '#P e5', 'a, b; c\d "e" ''f'''],
    ['P', '(ce RDV est supprimé)', $q$update public.events set deleted_at = now() where id = '{e5}'$q$, '', 'accepté'],
    ['P', 'Refusé : retour à la ligne (LF)', '#R x|{"categorie":"autre","precision":"ostéo\nEND:VEVENT"}', '', 'refusé (23514)'],
    ['P', 'Refusé : retour à la ligne (CR)', '#R x|{"categorie":"autre","precision":"ostéo\rEND:VEVENT"}', '', 'refusé (23514)'],
    ['P', 'Refusé : retour à la ligne (CRLF)', '#R x|{"categorie":"autre","precision":"ostéo\r\nEND:VEVENT"}', '', 'refusé (23514)'],
    ['P', 'Refusé : tabulation', '#R x|{"categorie":"autre","precision":"ostéo\tEND:VEVENT"}', '', 'refusé (23514)'],
    ['P', 'Refusé : tabulation verticale', '#R x|{"categorie":"autre","precision":"ostéo\u000bEND:VEVENT"}', '', 'refusé (23514)'],
    ['P', 'Refusé : U+0085', '#R x|{"categorie":"autre","precision":"ostéoEND:VEVENT"}', '', 'refusé (23514)'],
    ['P', 'Refusé : U+2028', '#R x|{"categorie":"autre","precision":"ostéo END:VEVENT"}', '', 'refusé (23514)'],
    ['P', 'Refusé : U+2029', '#R x|{"categorie":"autre","precision":"ostéo END:VEVENT"}', '', 'refusé (23514)'],
    ['P', 'Refusé : U+007F', '#R x|{"categorie":"autre","precision":"ostéoEND:VEVENT"}', '', 'refusé (23514)'],
    ['P', 'Refusé : nombre', '#R x|{"categorie":"autre","precision":12}', '', 'refusé (23514)'],
    ['P', 'Refusé : null', '#R x|{"categorie":"autre","precision":null}', '', 'refusé (23514)'],
    ['P', 'Refusé : liste', '#R x|{"categorie":"autre","precision":["ostéopathe"]}', '', 'refusé (23514)'],
    ['P', 'Refusé : objet', '#R x|{"categorie":"autre","precision":{"a":1}}', '', 'refusé (23514)'],
    ['P', 'Règle inchangée : catégorie inconnue', '#R x|{"categorie":"dentiste"}', '', 'refusé (23514)'],
    ['P', 'Règle inchangée : sans catégorie', '#R x|{"precision":"ostéopathe"}', '', 'refusé (23514)'],
    ['P', 'Règle inchangée : notes de 1001 caractères', '#R x|{"categorie":"pmi","notes":"nnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnn"}', '', 'refusé (23514)'],
    ['P', 'Règle inchangée : notes de 1000 caractères', '#R x|{"categorie":"pmi","notes":"nnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnn"}', '', 'accepté'],
    ['P', 'Règle inchangée : temperature {"celsius":38.5}', '#E temperature|{"celsius":38.5}', '', 'accepté'],
    ['P', 'Règle inchangée : temperature {"celsius":46}', '#E temperature|{"celsius":46}', '', 'refusé (23514)'],
    ['P', 'Règle inchangée : temperature {}', '#E temperature|{}', '', 'refusé (23514)'],
    ['P', 'Règle inchangée : medicament {"nom":"Vitamine D","dose":"2 gouttes"}', '#E medicament|{"nom":"Vitamine D","dose":"2 gouttes"}', '', 'accepté'],
    ['P', 'Règle inchangée : medicament {"nom":" "}', '#E medicament|{"nom":" "}', '', 'refusé (23514)'],
    ['P', 'Règle inchangée : soin {"soin":"bain"}', '#E soin|{"soin":"bain"}', '', 'accepté'],
    ['P', 'Règle inchangée : soin {"soin":"coiffure"}', '#E soin|{"soin":"coiffure"}', '', 'refusé (23514)'],
    ['P', 'Règle inchangée : rappel_saute {}', '#E rappel_saute|{}', '', 'refusé (23514)'],
    ['P', 'Règle inchangée : couche {"pipi":true,"caca":false}', '#E couche|{"pipi":true,"caca":false}', '', 'accepté'],
    ['G', 'Garde : la sienne se modifie', $q$update public.events set data = data || '{"precision":"kiné"}' where id = '{e2}'$q$, '#P e2', 'kiné'],
    ['G', 'Garde : celle d''un parent ne change pas', $q$update public.events set data = data || '{"precision":"PIRATE"}' where id = '{e1}'$q$, '#P e1', 'ostéopathe'],
    ['P', 'Parent : modifie celle de la garde', $q$update public.events set data = data || '{"precision":"RDV kiné"}' where id = '{e2}'$q$, '#P e2', 'RDV kiné'],
    ['P', 'Modifier : même règle', $q$update public.events set data = data || '{"precision":"a\nb"}' where id = '{e1}'$q$, '', 'refusé (23514)'],
    ['O', 'Hors foyer : noter ici', '#R x|{"categorie":"autre","precision":"PIRATE"}', '', 'refusé (42501)'],
    ['O', 'Hors foyer : modifier', $q$update public.events set data = data || '{"precision":"PIRATE"}' where id = '{e1}'$q$, '#P e1', 'ostéopathe'],
    ['S', 'Titre : (absente)', '', '#T {"categorie":"autre"}', 'Rendez-vous'],
    ['S', 'Titre : ""', '', '#T {"categorie":"autre","precision":""}', 'Rendez-vous'],
    ['S', 'Titre : "   "', '', '#T {"categorie":"autre","precision":"   "}', 'Rendez-vous'],
    ['S', 'Titre : "ostéopathe"', '', '#T {"categorie":"autre","precision":"ostéopathe"}', 'RDV ostéopathe'],
    ['S', 'Titre : "  ostéopathe "', '', '#T {"categorie":"autre","precision":"  ostéopathe "}', 'RDV ostéopathe'],
    ['S', 'Titre : "ORL"', '', '#T {"categorie":"autre","precision":"ORL"}', 'RDV ORL'],
    ['S', 'Titre : "Dr Martin"', '', '#T {"categorie":"autre","precision":"Dr Martin"}', 'RDV Dr Martin'],
    ['S', 'Titre : "RDV ostéopathe"', '', '#T {"categorie":"autre","precision":"RDV ostéopathe"}', 'RDV ostéopathe'],
    ['S', 'Titre : "rdv ostéopathe"', '', '#T {"categorie":"autre","precision":"rdv ostéopathe"}', 'RDV ostéopathe'],
    ['S', 'Titre : "RDV : ostéopathe"', '', '#T {"categorie":"autre","precision":"RDV : ostéopathe"}', 'RDV ostéopathe'],
    ['S', 'Titre : "Rdv - ostéopathe"', '', '#T {"categorie":"autre","precision":"Rdv - ostéopathe"}', 'RDV ostéopathe'],
    ['S', 'Titre : "rendez-vous ostéopathe"', '', '#T {"categorie":"autre","precision":"rendez-vous ostéopathe"}', 'RDV ostéopathe'],
    ['S', 'Titre : "Rendez vous ostéopathe"', '', '#T {"categorie":"autre","precision":"Rendez vous ostéopathe"}', 'RDV ostéopathe'],
    ['S', 'Titre : "RDV"', '', '#T {"categorie":"autre","precision":"RDV"}', 'Rendez-vous'],
    ['S', 'Titre : "rendez-vous"', '', '#T {"categorie":"autre","precision":"rendez-vous"}', 'Rendez-vous'],
    ['S', 'Titre : "rdvostéo"', '', '#T {"categorie":"autre","precision":"rdvostéo"}', 'RDV rdvostéo'],
    ['S', 'Titre : "chez RDV Santé"', '', '#T {"categorie":"autre","precision":"chez RDV Santé"}', 'RDV chez RDV Santé'],
    ['S', 'Titre : "écho 👶🏽 hanches"', '', '#T {"categorie":"autre","precision":"écho 👶🏽 hanches"}', 'RDV écho 👶🏽 hanches'],
    ['S', 'Titre : les autres catégories', '', $q$select string_agg(private.rdv_titre(jsonb_build_object('categorie', c, 'precision', 'SECRET')), ', ' order by o) from unnest(array['pediatre', 'pmi', 'vaccin', null]) with ordinality as x(c, o)$q$, 'RDV pédiatre, RDV PMI, RDV vaccin, Rendez-vous'],
    ['S', 'Notification, la veille à 19 h', '', '#D {veille}', 'Demain 10:30 · RDV kiné / Demain 10:30 · RDV ostéopathe / Demain 10:30 · RDV pédiatre / Demain 10:30 · Rendez-vous'],
    ['S', 'Notification, une heure avant', '', '#D {heure}', 'Aujourd''hui 10:30 · RDV kiné / Aujourd''hui 10:30 · RDV ostéopathe / Aujourd''hui 10:30 · RDV pédiatre / Aujourd''hui 10:30 · Rendez-vous'],
    ['S', 'Notification : jamais les notes ni une précision ignorée', '', $q$select bool_or(d::text ~ 'SECRET')::text from private.push_dues('{veille}') d where d.household_id = '{hh}'$q$, 'false'],
    ['S', '(clés d''envoi)', $q$select set_config('verif.lu', (select string_agg(cle, ' ' order by cle) from private.push_dues('{veille}') where household_id = '{hh}'), true)$q$, '', 'accepté'],
    ['P', '(le parent change la précision)', $q$update public.events set data = data || '{"precision":"ORL"}' where id = '{e1}'$q$, '#P e1', 'ORL'],
    ['S', 'Précision changée : le titre suit, même clé, donc pas de 2e notification', '', $q$select (string_agg(cle, ' ' order by cle) = current_setting('verif.lu') and bool_or(titre = 'Demain 10:30 · RDV ORL'))::text from private.push_dues('{veille}') where household_id = '{hh}'$q$, 'true'],
    ['P', '(lien du parent)', $q$insert into public.calendar_links (household_id, user_id, token_hash) values ('{hh}', '{P}', '{h1}')$q$, '', 'accepté'],
    ['V', 'Abonnement : la précision pour « autre » seulement', '#F', $q$select string_agg((r->>'categorie') || ' ' || coalesce(r->>'precision', '(null)'), ', ' order by r->>'categorie', r->>'precision') from jsonb_array_elements(current_setting('verif.lu')::jsonb) r$q$, 'autre ORL, autre RDV kiné, autre (null), pediatre (null)'],
    ['V', 'Abonnement : cinq valeurs par RDV, rien d''autre', '#F', $q$select string_agg(distinct k, ', ' order by k) from jsonb_array_elements(current_setting('verif.lu')::jsonb) r, jsonb_object_keys(r) k$q$, 'categorie, debut, id, modifie, precision'],
    ['V', 'Abonnement : jamais les notes, une précision ignorée, l''auteur ni le prénom', '#F', $q$select (current_setting('verif.lu') ~ 'SECRET|test|{P}|{G}|{b}|{hh}')::text$q$, 'false'],
    ['P', 'Parent : appeler rdv_titre', $q$select private.rdv_titre('{}')$q$, '', 'refusé (42501)'],
    ['G', 'Garde : appeler rdv_titre', $q$select private.rdv_titre('{}')$q$, '', 'refusé (42501)'],
    ['A', 'Sans connexion : appeler rdv_titre', $q$select private.rdv_titre('{}')$q$, '', 'refusé (42501)'],
    ['V', 'Edge Function : appeler rdv_titre', $q$select private.rdv_titre('{}')$q$, '', 'refusé (42501)'],
    ['S', 'Exécution : calendrier_rdv pour l''Edge Function seulement, push_dues et rdv_titre pour personne', '', $q$select string_agg(f || ' ' || concat_ws(' ', has_function_privilege('anon', f, 'execute'), has_function_privilege('authenticated', f, 'execute'), has_function_privilege('service_role', f, 'execute')), ', ' order by o) from unnest(array['public.calendrier_rdv(text)', 'private.push_dues(timestamptz)', 'private.rdv_titre(jsonb)']) with ordinality as x(f, o)$q$, 'public.calendrier_rdv(text) f f t, private.push_dues(timestamptz) f f f, private.rdv_titre(jsonb) f f f']
  ]::text[] loop
    i := i + 1;
    t[3] := case left(t[3], 2)
      when '#R' then format('insert into public.events (id, household_id, baby_id, type, started_at, data) values (%s, %L, %L, %L, %s, %L)',
        case when split_part(t[3], '|', 1) = '#R x' then 'gen_random_uuid()' else quote_literal('{' || substr(split_part(t[3], '|', 1), 4) || '}') end,
        hh, b, 'rdv', case when split_part(t[3], '|', 1) = '#R x' then 'now() - interval ''1 year''' else quote_literal('{quand}') end, substr(t[3], strpos(t[3], '|') + 1))
      when '#E' then format('insert into public.events (id, household_id, baby_id, type, started_at, data) values (gen_random_uuid(), %L, %L, %L, now() - interval ''1 year'', %L)',
        hh, b, substr(split_part(t[3], '|', 1), 4), substr(t[3], strpos(t[3], '|') + 1))
      when '#F' then $q$select set_config('verif.lu', coalesce(public.calendrier_rdv('{h1}')::text, 'inconnu'), true)$q$
      else t[3] end;
    t[4] := case left(t[4], 2)
      when '#P' then format($q$select coalesce(data->>'precision', 'aucune') from public.events where id = '{%s}'$q$, substr(t[4], 4))
      when '#T' then format('select private.rdv_titre(%L)', substr(t[4], 4))
      when '#D' then format($q$select string_agg(titre, ' / ' order by titre collate "C") from private.push_dues('%s') where household_id = '{hh}'$q$, substr(t[4], 4))
      else t[4] end;
    for k in select jsonb_object_keys(ids) loop
      t[3] := replace(t[3], '{' || k || '}', ids->>k); t[4] := replace(t[4], '{' || k || '}', ids->>k);
    end loop;
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', case t[1] when 'P' then P when 'G' then G when 'O' then O end, 'role', 'authenticated')::text, true);
      if t[1] in ('P', 'G', 'O') then set local role authenticated; elsif t[1] = 'A' then set local role anon; elsif t[1] = 'V' then set local role service_role; end if;
      if t[3] <> '' then execute t[3]; end if;
      res := 'accepté';
      reset role;
      if t[4] <> '' then execute t[4] into res; end if;
    exception when others then res := 'refusé (' || sqlstate || ')' || case when t[5] like 'refusé%' then '' else ' ' || sqlerrm end;
    end;
    reset role;
    if res is distinct from t[5] then ecarts := ecarts + 1; end if;
    out := out || E'\n' || i || ' | ' || t[2] || ' | ' || coalesce(res, 'null') || case when res = t[5] then ' | OK' else ' | ÉCART, attendu : ' || t[5] end;
  end loop;

  out := out || E'\n' || 'TESTS : ' || i || ' · ÉCARTS : ' || ecarts;
  raise exception '%', out using errcode = 'P0001';  -- annule TOUT
end;
$essai$;
