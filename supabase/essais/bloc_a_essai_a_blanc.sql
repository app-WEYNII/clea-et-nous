-- =====================================================================
-- Essai à blanc du bloc A (généré depuis _proposition/20261211_bloc_a_sante.sql).
-- Un seul bloc DO : migration + foyer de TEST + 26 tests, puis une exception
-- VOLONTAIRE qui renvoie les résultats et annule TOUT (rien ne reste en base).
-- =====================================================================
do $essai$
declare
  P  uuid := gen_random_uuid();
  G  uuid := gen_random_uuid();
  hh uuid := gen_random_uuid();
  b  uuid := gen_random_uuid();
  rem uuid := gen_random_uuid();
  s1 uuid := gen_random_uuid();
  j1 uuid := gen_random_uuid();
  e_couche uuid;
  res text;
  out text := 'ESSAI À BLANC — bloc A';
  ecarts int := 0;
begin
  -- ===== Migration bloc A =====
alter table public.events drop constraint if exists events_type_check;
alter table public.events add constraint events_type_check
  check (type in ('couche', 'tetee', 'biberon', 'tirage', 'sommeil', 'croissance',
                  'temperature', 'medicament', 'rdv', 'soin', 'note', 'reponse', 'reaction',
                  'reveil', 'rappel_saute'));

alter table public.events drop constraint if exists events_sante_check;
alter table public.events add constraint events_sante_check check (coalesce(
  case type
    when 'temperature' then
      case when jsonb_typeof(data->'celsius') = 'number'
           then (data->'celsius')::numeric between 30 and 45 else false end
    when 'medicament' then
      length(btrim(coalesce(data->>'nom', ''))) between 1 and 100
      and coalesce(length(data->>'dose'), 0) <= 100
      and coalesce(data->>'reminder_id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', true)
    when 'rdv' then
      data->>'categorie' in ('pediatre', 'pmi', 'vaccin', 'autre')
      and coalesce(length(data->>'notes'), 0) <= 1000
    when 'soin' then
      data->>'soin' in ('bain', 'cordon', 'ongles')
    when 'rappel_saute' then
      coalesce(data->>'reminder_id', '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    else true
  end, false));

create unique index if not exists events_one_rappel_saute_par_jour on public.events
  ((data->>'reminder_id'), ((started_at at time zone 'Europe/Paris')::date))
  where type = 'rappel_saute' and deleted_at is null;

alter table public.reminders drop constraint if exists reminders_sante_check;
alter table public.reminders add constraint reminders_sante_check check (
  length(btrim(label)) between 1 and 100
  and coalesce(length(dose), 0) <= 100);

if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'reminders') then
    alter publication supabase_realtime add table public.reminders;
  end if;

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

  -- ===== Foyer de TEST (dans la même transaction) =====
  insert into auth.users (id, instance_id, aud, role, email) values
    (P, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'essai-parent@example.invalid'),
    (G, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'essai-garde@example.invalid');
  insert into public.households (id, name) values (hh, 'TEST essai à blanc');
  insert into public.babies (id, household_id, first_name) values (b, hh, 'Bébé test');
  insert into public.household_members values (hh, P, 'parent', 'Parent test'), (hh, G, 'garde', 'Garde test');

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'couche', now(), '{"pipi":true,"caca":false}') returning id into e_couche;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;

  out := out || E'\n' || 1 || ' | ' || 'Couche (témoin)' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data, id) values (hh, b, 'sommeil', now() - interval '1 hour', '{"kind":"sieste","kind_manuel":false}', s1);
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;

  out := out || E'\n' || 2 || ' | ' || 'Sommeil en cours' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'reveil', now() - interval '10 minutes', jsonb_build_object('cible', s1));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;

  out := out || E'\n' || 3 || ' | ' || 'Réveil pendant ce sommeil' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'temperature', now(), '{"celsius":37.8}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;

  out := out || E'\n' || 4 || ' | ' || 'Température 37,8 °C' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'temperature', now(), '{"celsius":46}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;

  out := out || E'\n' || 5 || ' | ' || 'Température 46 °C (hors limites)' || ' | attendu : ' || 'refusé (23514)' || ' | obtenu : ' || res
         || case when res = 'refusé (23514)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23514)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'temperature', now(), '{"celsius":"38"}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;

  out := out || E'\n' || 6 || ' | ' || 'Température "38" en texte' || ' | attendu : ' || 'refusé (23514)' || ' | obtenu : ' || res
         || case when res = 'refusé (23514)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23514)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'temperature', now(), '{}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;

  out := out || E'\n' || 7 || ' | ' || 'Température sans valeur' || ' | attendu : ' || 'refusé (23514)' || ' | obtenu : ' || res
         || case when res = 'refusé (23514)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23514)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.reminders (id, household_id, baby_id, label, dose, time_of_day, active) values (rem, hh, b, 'Vitamine D', '1 goutte', '09:00', true);
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;

  out := out || E'\n' || 8 || ' | ' || 'Parent : créer le rappel « Vitamine D »' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.reminders (household_id, baby_id, label, time_of_day, active) values (hh, b, 'Test', '10:00', true);
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;

  out := out || E'\n' || 9 || ' | ' || 'Garde : créer un rappel' || ' | attendu : ' || 'refusé (42501)' || ' | obtenu : ' || res
         || case when res = 'refusé (42501)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (42501)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'medicament', now(), jsonb_build_object('nom','Vitamine D','dose','1 goutte','reminder_id', rem));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;

  out := out || E'\n' || 10 || ' | ' || 'Médicament avec rappel du foyer' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'medicament', now(), '{"nom":"Doliprane","dose":"2,5 ml"}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;

  out := out || E'\n' || 11 || ' | ' || 'Médicament sans rappel (clé absente)' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'medicament', now(), '{"nom":"Doliprane","dose":"2,5 ml","reminder_id":null}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;

  out := out || E'\n' || 12 || ' | ' || 'Médicament, reminder_id null (garde)' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'medicament', now(), jsonb_build_object('nom','X','reminder_id', gen_random_uuid()));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;

  out := out || E'\n' || 13 || ' | ' || 'Médicament, rappel inexistant' || ' | attendu : ' || 'refusé (23503)' || ' | obtenu : ' || res
         || case when res = 'refusé (23503)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23503)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'medicament', now(), '{"nom":"  ","dose":"1"}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;

  out := out || E'\n' || 14 || ' | ' || 'Médicament sans nom' || ' | attendu : ' || 'refusé (23514)' || ' | obtenu : ' || res
         || case when res = 'refusé (23514)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23514)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data, id) values (hh, b, 'rappel_saute', now(), jsonb_build_object('reminder_id', rem), j1);
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;

  out := out || E'\n' || 15 || ' | ' || '« Pas aujourd''hui » n° 1 (garde)' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'rappel_saute', now(), jsonb_build_object('reminder_id', rem));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;

  out := out || E'\n' || 16 || ' | ' || '« Pas aujourd''hui » n° 2, même jour (parent)' || ' | attendu : ' || 'refusé (23505)' || ' | obtenu : ' || res
         || case when res = 'refusé (23505)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23505)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'rappel_saute', now(), '{}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;

  out := out || E'\n' || 17 || ' | ' || '« Pas aujourd''hui » sans rappel' || ' | attendu : ' || 'refusé (23514)' || ' | obtenu : ' || res
         || case when res = 'refusé (23514)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23514)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = jsonb_build_object('reminder_id', gen_random_uuid()) where id = j1;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  if res = 'accepté' then select case when data->>'reminder_id' = rem::text then 'accepté, rappel inchangé' else 'accepté, rappel CHANGÉ' end into res from public.events where id = j1; end if;
  out := out || E'\n' || 18 || ' | ' || 'Parent change le rappel visé du n° 1' || ' | attendu : ' || 'accepté, rappel inchangé' || ' | obtenu : ' || res
         || case when res = 'accepté, rappel inchangé' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté, rappel inchangé' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set type = 'rappel_saute', data = jsonb_build_object('reminder_id', rem) where id = e_couche;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  if res = 'accepté' then select case when type = 'couche' then 'accepté, reste une couche' else 'accepté, type = ' || type end into res from public.events where id = e_couche; end if;
  out := out || E'\n' || 19 || ' | ' || 'Parent transforme la couche en « Pas aujourd''hui »' || ' | attendu : ' || 'accepté, reste une couche' || ' | obtenu : ' || res
         || case when res = 'accepté, reste une couche' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté, reste une couche' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = now() where id = j1;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;

  out := out || E'\n' || 20 || ' | ' || 'Garde annule son n° 1 (Annuler)' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'rappel_saute', now(), jsonb_build_object('reminder_id', rem));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;

  out := out || E'\n' || 21 || ' | ' || '« Pas aujourd''hui » refait après annulation' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'rdv', now() + interval '3 days', '{"notes":"test"}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;

  out := out || E'\n' || 22 || ' | ' || 'RDV sans catégorie' || ' | attendu : ' || 'refusé (23514)' || ' | obtenu : ' || res
         || case when res = 'refusé (23514)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23514)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'rdv', now() + interval '3 days', '{"categorie":"pediatre"}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;

  out := out || E'\n' || 23 || ' | ' || 'RDV pédiatre dans 3 jours (garde)' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'soin', now(), '{"soin":"massage"}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;

  out := out || E'\n' || 24 || ' | ' || 'Soin inconnu' || ' | attendu : ' || 'refusé (23514)' || ' | obtenu : ' || res
         || case when res = 'refusé (23514)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23514)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'soin', now(), '{"soin":"bain"}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;

  out := out || E'\n' || 25 || ' | ' || 'Soin « bain » (garde)' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set ended_at = now() where id = s1;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  if res = 'accepté' then select case when ended_at is not null then 'accepté, sommeil terminé' else 'accepté, sommeil NON terminé' end into res from public.events where id = s1; end if;
  out := out || E'\n' || 26 || ' | ' || 'Non-régression bloc 0 : la garde termine le sommeil du parent' || ' | attendu : ' || 'accepté, sommeil terminé' || ' | obtenu : ' || res
         || case when res = 'accepté, sommeil terminé' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté, sommeil terminé' then ecarts := ecarts + 1; end if;

  out := out || E'\n' || 'ÉCARTS : ' || ecarts;
  raise exception '%', out using errcode = 'P0001';  -- annule TOUT
end;
$essai$;
