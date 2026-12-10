-- =====================================================================
-- Essai à blanc du bloc B (généré depuis _proposition/20261210_bloc_b_croissance.sql).
-- Un seul bloc DO : migration + foyer de TEST + 25 tests, puis une exception
-- VOLONTAIRE qui renvoie les résultats et annule TOUT (rien ne reste en base).
-- =====================================================================
do $essai$
declare
  P  uuid := gen_random_uuid();
  G  uuid := gen_random_uuid();
  hh uuid := gen_random_uuid();
  b  uuid := gen_random_uuid();
  m_p uuid := gen_random_uuid();
  m_g uuid := gen_random_uuid();
  e_couche uuid := gen_random_uuid();
  res text;
  out text := 'ESSAI À BLANC — bloc B';
  ecarts int := 0;
begin
  -- ===== Migration bloc B =====
alter table public.events drop constraint if exists events_croissance_check;
alter table public.events add constraint events_croissance_check check (
  type <> 'croissance' or coalesce(
    (case jsonb_typeof(data->'poids_g')
       when 'number' then (data->'poids_g')::numeric between 200 and 40000
                          and (data->'poids_g')::numeric = trunc((data->'poids_g')::numeric)
       when 'null' then true
       else data->'poids_g' is null end)
    and (case jsonb_typeof(data->'taille_cm')
       when 'number' then (data->'taille_cm')::numeric between 20 and 150
       when 'null' then true
       else data->'taille_cm' is null end)
    and (case jsonb_typeof(data->'perimetre_cm')
       when 'number' then (data->'perimetre_cm')::numeric between 15 and 80
       when 'null' then true
       else data->'perimetre_cm' is null end)
    and 'number' in (jsonb_typeof(data->'poids_g'), jsonb_typeof(data->'taille_cm'), jsonb_typeof(data->'perimetre_cm')),
  false));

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
    insert into public.events (household_id, baby_id, type, started_at, data, id) values (hh, b, 'croissance', now(), '{"poids_g":3450}', m_p);
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 1 || ' | ' || 'Pesée 3,450 kg (parent)' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data, id) values (hh, b, 'croissance', now(), '{"poids_g":3600,"taille_cm":52.5,"perimetre_cm":36}', m_g);
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 2 || ' | ' || 'Mesure complète (garde)' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'croissance', now(), '{}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 3 || ' | ' || 'Mesure vide {}' || ' | attendu : ' || 'refusé (23514)' || ' | obtenu : ' || res
         || case when res = 'refusé (23514)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23514)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'croissance', now(), '{"commentaire":"rien"}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 4 || ' | ' || 'Commentaire seul, aucune mesure' || ' | attendu : ' || 'refusé (23514)' || ' | obtenu : ' || res
         || case when res = 'refusé (23514)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23514)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'croissance', now(), '{"poids_g":"3450"}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 5 || ' | ' || 'Poids "3450" en texte' || ' | attendu : ' || 'refusé (23514)' || ' | obtenu : ' || res
         || case when res = 'refusé (23514)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23514)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'croissance', now(), '{"poids_g":3450.5}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 6 || ' | ' || 'Poids non entier 3450,5 g' || ' | attendu : ' || 'refusé (23514)' || ' | obtenu : ' || res
         || case when res = 'refusé (23514)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23514)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'croissance', now(), '{"poids_g":150}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 7 || ' | ' || 'Poids 150 g (hors limites)' || ' | attendu : ' || 'refusé (23514)' || ' | obtenu : ' || res
         || case when res = 'refusé (23514)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23514)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'croissance', now(), '{"poids_g":45000}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 8 || ' | ' || 'Poids 45 kg (hors limites)' || ' | attendu : ' || 'refusé (23514)' || ' | obtenu : ' || res
         || case when res = 'refusé (23514)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23514)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'croissance', now(), '{"taille_cm":200}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 9 || ' | ' || 'Taille 200 cm (hors limites)' || ' | attendu : ' || 'refusé (23514)' || ' | obtenu : ' || res
         || case when res = 'refusé (23514)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23514)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'croissance', now(), '{"perimetre_cm":90}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 10 || ' | ' || 'Périmètre crânien 90 cm (hors limites)' || ' | attendu : ' || 'refusé (23514)' || ' | obtenu : ' || res
         || case when res = 'refusé (23514)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23514)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'croissance', now(), '{"perimetre_cm":"36"}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 11 || ' | ' || 'Périmètre crânien "36" en texte' || ' | attendu : ' || 'refusé (23514)' || ' | obtenu : ' || res
         || case when res = 'refusé (23514)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23514)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'croissance', now(), '{"poids_g":null,"taille_cm":50}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 12 || ' | ' || 'Poids JSON null + taille 50 cm' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'croissance', now(), '{"poids_g":null}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 13 || ' | ' || 'Poids JSON null seul' || ' | attendu : ' || 'refusé (23514)' || ' | obtenu : ' || res
         || case when res = 'refusé (23514)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23514)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = '{"poids_g":4000}' where id = m_p;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  if res = 'accepté' then select case when (data->>'poids_g')::int = 3450 then 'accepté, poids inchangé' else 'accepté, poids MODIFIÉ' end from public.events where id = m_p into res; end if;
  out := out || E'\n' || 14 || ' | ' || 'Garde : changer le poids de la pesée du parent' || ' | attendu : ' || 'accepté, poids inchangé' || ' | obtenu : ' || res
         || case when res = 'accepté, poids inchangé' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté, poids inchangé' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = data || '{"commentaire":"belle prise"}' where id = m_p;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  if res = 'accepté' then select case when data->>'commentaire' = 'belle prise' and (data->>'poids_g')::int = 3450 then 'accepté, commentaire posé' else 'accepté, ' || data::text end from public.events where id = m_p into res; end if;
  out := out || E'\n' || 15 || ' | ' || 'Garde : commenter la pesée du parent' || ' | attendu : ' || 'accepté, commentaire posé' || ' | obtenu : ' || res
         || case when res = 'accepté, commentaire posé' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté, commentaire posé' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = now() where id = m_p;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  if res = 'accepté' then select case when deleted_at is null then 'accepté, toujours là' else 'accepté, SUPPRIMÉE' end from public.events where id = m_p into res; end if;
  out := out || E'\n' || 16 || ' | ' || 'Garde : supprimer la pesée du parent' || ' | attendu : ' || 'accepté, toujours là' || ' | obtenu : ' || res
         || case when res = 'accepté, toujours là' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté, toujours là' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = '{"poids_g":3620,"taille_cm":52.5,"perimetre_cm":36}' where id = m_g;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  if res = 'accepté' then select case when (data->>'poids_g')::int = 3620 then 'accepté, modifiée' else 'accepté, NON modifiée' end from public.events where id = m_g into res; end if;
  out := out || E'\n' || 17 || ' | ' || 'Garde : corriger sa propre mesure' || ' | attendu : ' || 'accepté, modifiée' || ' | obtenu : ' || res
         || case when res = 'accepté, modifiée' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté, modifiée' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = data || '{"perimetre_cm":36.5}' where id = m_g;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  if res = 'accepté' then select case when (data->>'perimetre_cm')::numeric = 36.5 then 'accepté, modifiée' else 'accepté, NON modifiée' end from public.events where id = m_g into res; end if;
  out := out || E'\n' || 18 || ' | ' || 'Parent : corriger la mesure de la garde' || ' | attendu : ' || 'accepté, modifiée' || ' | obtenu : ' || res
         || case when res = 'accepté, modifiée' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté, modifiée' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = '{"poids_g":10}' where id = m_p;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 19 || ' | ' || 'Parent : rendre sa pesée invalide (poids 10 g)' || ' | attendu : ' || 'refusé (23514)' || ' | obtenu : ' || res
         || case when res = 'refusé (23514)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23514)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = now() where id = m_g;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  if res = 'accepté' then select case when deleted_at is not null then 'accepté, supprimée' else 'accepté, NON supprimée' end from public.events where id = m_g into res; end if;
  out := out || E'\n' || 20 || ' | ' || 'Garde : supprimer sa propre mesure' || ' | attendu : ' || 'accepté, supprimée' || ' | obtenu : ' || res
         || case when res = 'accepté, supprimée' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté, supprimée' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data, id) values (hh, b, 'couche', now(), '{"pipi":true,"caca":false}', e_couche);
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 21 || ' | ' || 'Non-régression : couche' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set type = 'croissance' where id = e_couche;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 22 || ' | ' || 'Parent : changer cette couche en croissance (sans mesure)' || ' | attendu : ' || 'refusé (23514)' || ' | obtenu : ' || res
         || case when res = 'refusé (23514)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23514)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'temperature', now(), '{"celsius":37.8}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 23 || ' | ' || 'Non-régression bloc A : température 37,8 °C' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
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
  out := out || E'\n' || 24 || ' | ' || 'Non-régression bloc A : température 46 °C' || ' | attendu : ' || 'refusé (23514)' || ' | obtenu : ' || res
         || case when res = 'refusé (23514)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (23514)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'note', now(), '{"texte":"ok","premiere_fois":false}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  out := out || E'\n' || 25 || ' | ' || 'Non-régression : note de la garde' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  out := out || E'\n' || 'ÉCARTS : ' || ecarts;
  raise exception '%', out using errcode = 'P0001';  -- annule TOUT
end;
$essai$;
