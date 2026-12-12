-- =====================================================================
-- Essai à blanc de la cascade (généré depuis _proposition/20261212_cascade_suppression.sql).
-- Un seul bloc DO : migration + foyer de TEST + 17 tests, puis une exception
-- VOLONTAIRE qui renvoie les résultats et annule TOUT (rien ne reste en base).
-- Tout l'essai tient dans UNE transaction : now() y est constant. La réaction « retirée avant,
-- à part » porte donc un deleted_at / closed_at explicites (1er janv.), comme si elle avait été
-- retirée dans une autre transaction.
-- Exécuté le 12 déc. 2026 : 17/17 conformes ; vérifié ensuite que rien n'est resté
-- (trigger de prod inchangé, ni fonction ni trigger de cascade, ni foyer ni comptes d'essai).
-- =====================================================================
do $essai$
declare
  P  uuid := gen_random_uuid();
  G  uuid := gen_random_uuid();
  hh uuid := gen_random_uuid();
  b  uuid := gen_random_uuid();
  cb uuid := gen_random_uuid();       -- bébé à part (aucun sommeil en cours ailleurs)
  cs_s uuid := gen_random_uuid();     -- sommeil du parent (terminé)
  cs_r uuid := gen_random_uuid();     -- réveil de la garde sur cs_s
  cs_rx uuid := gen_random_uuid();    -- réaction du parent sur ce réveil
  cs_n uuid := gen_random_uuid();     -- note de la garde
  cs_rep uuid := gen_random_uuid();   -- réponse du parent sur cs_n
  cs_rea uuid := gen_random_uuid();   -- réaction du parent sur cs_n
  cs_old uuid := gen_random_uuid();   -- réaction du parent sur cs_n, retirée avant, à part
  cs_n2 uuid := gen_random_uuid();    -- note du parent
  cs_repg uuid := gen_random_uuid();  -- réponse de la garde sur cs_n2
  cs_reag uuid := gen_random_uuid();  -- réaction ❤️ de la garde sur cs_n2
  cs_reag2 uuid := gen_random_uuid(); -- nouvelle ❤️ de la garde, posée pendant la suppression
  cs_s2 uuid := gen_random_uuid();    -- sommeil en cours du parent
  cs_r2 uuid := gen_random_uuid();    -- réveil ouvert du parent sur cs_s2
  res text;
  out text := 'ESSAI À BLANC — cascade';
  ecarts int := 0;
begin
  -- ===== Migration =====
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

  -- ===== Foyer de TEST (dans la même transaction) =====
  insert into auth.users (id, instance_id, aud, role, email) values
    (P, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'essai-parent@example.invalid'),
    (G, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'essai-garde@example.invalid');
  insert into public.households (id, name) values (hh, 'TEST essai à blanc');
  insert into public.babies (id, household_id, first_name) values (b, hh, 'Bébé test');
  insert into public.household_members values (hh, P, 'parent', 'Parent test'), (hh, G, 'garde', 'Garde test');
  perform set_config('request.jwt.claims', '{}', true);
  insert into public.babies (id, household_id, first_name) values (cb, hh, 'Bébé cascade');
  insert into public.events (id, household_id, baby_id, type, started_at, ended_at, deleted_at, closed_at, data, created_by) values
    (cs_s,   hh, cb, 'sommeil',  now() - interval '3 hours', now() - interval '1 hour', null, null, '{"kind":"sieste","kind_manuel":false}', P),
    (cs_n,   hh, cb, 'note',     now(), null, null, null, '{"texte":"Elle a souri","premiere_fois":false}', G),
    (cs_n2,  hh, cb, 'note',     now(), null, null, null, '{"texte":"Bain ce soir","premiere_fois":false}', P),
    (cs_s2,  hh, cb, 'sommeil',  now() - interval '30 minutes', null, null, null, '{"kind":"sieste","kind_manuel":false}', P);
  insert into public.events (id, household_id, baby_id, type, started_at, ended_at, deleted_at, closed_at, data, created_by) values
    (cs_r,    hh, cb, 'reveil',   now() - interval '2 hours', now() - interval '110 minutes', null, null, jsonb_build_object('cible', cs_s), G),
    (cs_rep,  hh, cb, 'reponse',  now(), null, null, null, jsonb_build_object('cible', cs_n, 'texte', 'Trop mignon'), P),
    (cs_rea,  hh, cb, 'reaction', now(), null, null, null, jsonb_build_object('cible', cs_n, 'emoji', '❤️'), P),
    (cs_old,  hh, cb, 'reaction', now(), null, '2026-01-01 00:00:00+00'::timestamptz, '2026-01-01 00:00:00+00'::timestamptz, jsonb_build_object('cible', cs_n, 'emoji', '😂'), P),
    (cs_repg, hh, cb, 'reponse',  now(), null, null, null, jsonb_build_object('cible', cs_n2, 'texte', 'On pourra venir ?'), G),
    (cs_reag, hh, cb, 'reaction', now(), null, null, null, jsonb_build_object('cible', cs_n2, 'emoji', '❤️'), G),
    (cs_r2,   hh, cb, 'reveil',   now() - interval '5 minutes', null, null, null, jsonb_build_object('cible', cs_s2), P);
  insert into public.events (id, household_id, baby_id, type, started_at, data, created_by) values
    (cs_rx, hh, cb, 'reaction', now(), jsonb_build_object('cible', cs_r, 'emoji', '👍'), P);

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = '2026-12-12 10:00:00+00'::timestamptz where id = cs_s;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  if res = 'accepté' then select case when (select deleted_at from public.events where id = cs_r) = '2026-12-12 10:00:00+00'::timestamptz and (select deleted_at from public.events where id = cs_rx) = '2026-12-12 10:00:00+00'::timestamptz then 'réveil et réaction retirés' else 'NON retirés' end into res; end if;
  out := out || E'\n' || 1 || ' | ' || 'Parent : supprimer son sommeil retire le réveil de la garde et sa réaction' || ' | attendu : ' || 'réveil et réaction retirés' || ' | obtenu : ' || res
         || case when res = 'réveil et réaction retirés' then ' | OK' else ' | ÉCART' end;
  if res <> 'réveil et réaction retirés' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = null where id = cs_s;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  if res = 'accepté' then select case when (select deleted_at is null from public.events where id = cs_s) and (select deleted_at is null from public.events where id = cs_r) and (select deleted_at is null from public.events where id = cs_rx) then 'tout est revenu' else 'PAS revenu' end into res; end if;
  out := out || E'\n' || 2 || ' | ' || 'Parent : Annuler remet le sommeil, le réveil et la réaction' || ' | attendu : ' || 'tout est revenu' || ' | obtenu : ' || res
         || case when res = 'tout est revenu' then ' | OK' else ' | ÉCART' end;
  if res <> 'tout est revenu' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = '2026-12-12 11:00:00+00'::timestamptz where id = cs_n;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  if res = 'accepté' then select case when not (select deleted_at is null from public.events where id = cs_rep) and not (select deleted_at is null from public.events where id = cs_rea) then 'réponse et réaction retirées' else 'NON retirées' end into res; end if;
  out := out || E'\n' || 3 || ' | ' || 'Garde : supprimer sa note retire la réponse et la réaction du parent' || ' | attendu : ' || 'réponse et réaction retirées' || ' | obtenu : ' || res
         || case when res = 'réponse et réaction retirées' then ' | OK' else ' | ÉCART' end;
  if res <> 'réponse et réaction retirées' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    perform 1;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  if res = 'accepté' then select case when (select updated_at from public.events where id = cs_rep) = now() and (select closed_at from public.events where id = cs_rea) = now() then 'updated_at = now()' else 'updated_at ANCIEN' end into res; end if;
  out := out || E'\n' || 4 || ' | ' || 'Cascade : updated_at posé sur les lignes retirées (sync delta)' || ' | attendu : ' || 'updated_at = now()' || ' | obtenu : ' || res
         || case when res = 'updated_at = now()' then ' | OK' else ' | ÉCART' end;
  if res <> 'updated_at = now()' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    perform 1;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  if res = 'accepté' then select case when (select deleted_at from public.events where id = cs_old) = '2026-01-01 00:00:00+00'::timestamptz then 'inchangée' else 'MODIFIÉE' end into res; end if;
  out := out || E'\n' || 5 || ' | ' || 'Cascade : une réaction retirée avant, à part, n’est pas touchée' || ' | attendu : ' || 'inchangée' || ' | obtenu : ' || res
         || case when res = 'inchangée' then ' | OK' else ' | ÉCART' end;
  if res <> 'inchangée' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = null where id = cs_n;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  if res = 'accepté' then select case when (select deleted_at is null from public.events where id = cs_rep) and (select deleted_at is null from public.events where id = cs_rea) and not (select deleted_at is null from public.events where id = cs_old) then 'remises, l’ancienne non' else 'INATTENDU' end into res; end if;
  out := out || E'\n' || 6 || ' | ' || 'Garde : Annuler remet la réponse et la réaction, pas celle retirée avant' || ' | attendu : ' || 'remises, l’ancienne non' || ' | obtenu : ' || res
         || case when res = 'remises, l’ancienne non' then ' | OK' else ' | ÉCART' end;
  if res <> 'remises, l’ancienne non' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = '2026-01-01 00:00:00+00'::timestamptz where id = cs_n; update public.events set deleted_at = null where id = cs_n;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  if res = 'accepté' then select case when not (select deleted_at is null from public.events where id = cs_old) and (select deleted_at is null from public.events where id = cs_rep) then 'reste retirée' else 'RESSUSCITÉE' end into res; end if;
  out := out || E'\n' || 7 || ' | ' || 'Garde : imiter l’heure d’une réaction retirée ne la fait pas revivre' || ' | attendu : ' || 'reste retirée' || ' | obtenu : ' || res
         || case when res = 'reste retirée' then ' | OK' else ' | ÉCART' end;
  if res <> 'reste retirée' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = '2026-12-12 10:00:00+00'::timestamptz where id = cs_n2;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  if res = 'accepté' then select case when (select deleted_at is null from public.events where id = cs_n2) and (select deleted_at is null from public.events where id = cs_repg) then 'note et réponse intactes' else 'TOUCHÉES' end into res; end if;
  out := out || E'\n' || 8 || ' | ' || 'Garde : supprimer la note du parent (neutralisé) : rien en cascade' || ' | attendu : ' || 'note et réponse intactes' || ' | obtenu : ' || res
         || case when res = 'note et réponse intactes' then ' | OK' else ' | ÉCART' end;
  if res <> 'note et réponse intactes' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = now() where id = cs_rep;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  out := out || E'\n' || 9 || ' | ' || 'Garde : retirer directement la réponse du parent' || ' | attendu : ' || 'refusé (42501)' || ' | obtenu : ' || res
         || case when res = 'refusé (42501)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (42501)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = data || '{"texte":"x"}' where id = cs_rep;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  out := out || E'\n' || 10 || ' | ' || 'Garde : modifier le texte de la réponse du parent' || ' | attendu : ' || 'refusé (42501)' || ' | obtenu : ' || res
         || case when res = 'refusé (42501)' then ' | OK' else ' | ÉCART' end;
  if res <> 'refusé (42501)' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = '2026-12-12 10:00:00+00'::timestamptz where id = cs_n2;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  if res = 'accepté' then select case when not (select deleted_at is null from public.events where id = cs_repg) and not (select deleted_at is null from public.events where id = cs_reag) then 'retirées' else 'NON retirées' end into res; end if;
  out := out || E'\n' || 11 || ' | ' || 'Parent : supprimer sa note retire la réponse et la réaction de la garde' || ' | attendu : ' || 'retirées' || ' | obtenu : ' || res
         || case when res = 'retirées' then ' | OK' else ' | ÉCART' end;
  if res <> 'retirées' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (id, household_id, baby_id, type, started_at, data) values (cs_reag2, hh, cb, 'reaction', now(), jsonb_build_object('cible', cs_n2, 'emoji', '❤️'));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  out := out || E'\n' || 12 || ' | ' || 'Garde : réagir ❤️ de nouveau pendant que la note est supprimée' || ' | attendu : ' || 'accepté' || ' | obtenu : ' || res
         || case when res = 'accepté' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = null where id = cs_n2;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  if res = 'accepté' then select case when (select deleted_at is null from public.events where id = cs_n2) and (select deleted_at is null from public.events where id = cs_repg) and (select deleted_at is null from public.events where id = cs_reag2) and not (select deleted_at is null from public.events where id = cs_reag) then 'accepté, une seule ❤️' else 'INATTENDU' end into res; end if;
  out := out || E'\n' || 13 || ' | ' || 'Parent : Annuler sa note, la nouvelle ❤️ de la garde garde sa place' || ' | attendu : ' || 'accepté, une seule ❤️' || ' | obtenu : ' || res
         || case when res = 'accepté, une seule ❤️' then ' | OK' else ' | ÉCART' end;
  if res <> 'accepté, une seule ❤️' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = now() where id = cs_repg;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  if res = 'accepté' then select case when not (select deleted_at is null from public.events where id = cs_repg) then 'retirée' else 'NON retirée' end into res; end if;
  out := out || E'\n' || 14 || ' | ' || 'Garde : supprimer sa propre réponse (seule, sans cascade)' || ' | attendu : ' || 'retirée' || ' | obtenu : ' || res
         || case when res = 'retirée' then ' | OK' else ' | ÉCART' end;
  if res <> 'retirée' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set ended_at = now() where id = cs_s2;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  if res = 'accepté' then select case when (select ended_at from public.events where id = cs_s2) is not null then 'terminé' else 'NON terminé' end into res; end if;
  out := out || E'\n' || 15 || ' | ' || 'Non-régression : la garde termine le sommeil en cours du parent' || ' | attendu : ' || 'terminé' || ' | obtenu : ' || res
         || case when res = 'terminé' then ' | OK' else ' | ÉCART' end;
  if res <> 'terminé' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = now() where id = cs_s2;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  if res = 'accepté' then select case when (select deleted_at is null from public.events where id = cs_s2) and (select deleted_at is null from public.events where id = cs_r2) then 'toujours présent' else 'SUPPRIMÉ' end into res; end if;
  out := out || E'\n' || 16 || ' | ' || 'Non-régression : la garde ne supprime pas le sommeil du parent' || ' | attendu : ' || 'toujours présent' || ' | obtenu : ' || res
         || case when res = 'toujours présent' then ' | OK' else ' | ÉCART' end;
  if res <> 'toujours présent' then ecarts := ecarts + 1; end if;

  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = now() where id = cs_r2;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  if res = 'accepté' then select case when not (select deleted_at is null from public.events where id = cs_r2) then 'retiré' else 'NON retiré' end into res; end if;
  out := out || E'\n' || 17 || ' | ' || 'Non-régression : la garde retire le réveil ouvert qu’elle pilote' || ' | attendu : ' || 'retiré' || ' | obtenu : ' || res
         || case when res = 'retiré' then ' | OK' else ' | ÉCART' end;
  if res <> 'retiré' then ecarts := ecarts + 1; end if;

  out := out || E'\n' || 'ÉCARTS : ' || ecarts;
  raise exception '%', out using errcode = 'P0001';  -- annule TOUT
end;
$essai$;
