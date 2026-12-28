-- =====================================================================
-- Essai à blanc de 20261229_calendrier.sql (généré depuis ce fichier).
-- Un seul bloc DO : migration + deux foyers de TEST + 61 tests, puis une exception VOLONTAIRE qui
-- renvoie les résultats et annule TOUT (ni table, ni fonction, ni foyer, ni compte ne reste).
-- Exécuté le 29 déc. 2026 sur la base (Luc devant l'écran) : 61 tests, 0 écart, rien n'est resté.
-- =====================================================================
do $essai$
declare
  P uuid := gen_random_uuid();  G uuid := gen_random_uuid();  O uuid := gen_random_uuid();
  hh uuid := gen_random_uuid(); b uuid := gen_random_uuid(); b3 uuid := gen_random_uuid();
  hh2 uuid := gen_random_uuid(); b2 uuid := gen_random_uuid();
  ids jsonb; k text; t text[]; res text; i int := 0; ecarts int := 0;
  out text := 'ESSAI À BLANC — calendrier';
begin
  -- ===== Migration =====
-- =====================================================================
-- Clea & Nous — les rendez-vous dans le calendrier du téléphone, par abonnement (v34).
-- PROPOSITION : NON appliquée. Essai à blanc : supabase/essais/calendrier_essai_a_blanc.sql.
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
  -- ===== Fin de la migration =====

  insert into auth.users (id, instance_id, aud, role, email) values
    (P, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'essai-parent@example.invalid'),
    (G, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'essai-garde@example.invalid'),
    (O, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'essai-dehors@example.invalid');
  insert into public.households (id, name) values (hh, 'TEST essai à blanc'), (hh2, 'TEST essai à blanc 2');
  insert into public.babies (id, household_id, first_name) values (b, hh, 'Bébé test'), (b3, hh, 'Jumeau test'), (b2, hh2, 'Bébé test 2');
  insert into public.household_members values (hh, P, 'parent', 'Parent test'), (hh, G, 'garde', 'Garde test'), (hh2, O, 'parent', 'Autre test');
  ids := jsonb_build_object('hh', hh, 'hh2', hh2, 'b', b, 'b2', b2, 'b3', b3, 'P', P, 'G', G, 'O', O,
    'h1', repeat('1', 64), 'h2', repeat('2', 64), 'h3', repeat('3', 64), 'h4', repeat('4', 64), 'h5', repeat('5', 64),
    'e1', gen_random_uuid(), 'e2', gen_random_uuid(), 'e3', gen_random_uuid(), 'e4', gen_random_uuid(), 'e5', gen_random_uuid(), 'e6', gen_random_uuid());
  -- P parent, G garde, O parent d'un autre foyer, A sans connexion, V l'Edge Function (service_role), S postgres.
  -- #L compte|empreinte : créer le lien ou le remplacer, comme l'app ; #N : compter les liens visibles ;
  -- #F : ce que la fonction reçoit pour cette empreinte ; #V : ce qui a été lu ; #I : les RDV lus.
  foreach t slice 1 in array array[
    ['P', 'Parent : créer son lien', '#L P|{h1}', $q$select token_hash = '{h1}' from public.calendar_links where user_id = '{P}'$q$, 'true'],
    ['G', 'Garde : créer un lien', '#L G|{h2}', '', 'refusé (42501)'],
    ['G', 'Garde : créer un lien, écriture directe', $q$insert into public.calendar_links (household_id, user_id, token_hash) values ('{hh}', '{G}', '{h2}')$q$, '', 'refusé (42501)'],
    ['G', 'Garde : voir un lien', '#N', '#V', '0'],
    ['G', 'Garde : créer au nom du parent', '#L P|{h4}', '', 'refusé (42501)'],
    ['P', '(la garde devient parent)', $q$update public.household_members set role = 'parent' where household_id = '{hh}' and user_id = '{G}'$q$, $q$select role from public.household_members where household_id = '{hh}' and user_id = '{G}'$q$, 'parent'],
    ['G', '2e parent : créer le sien', '#L G|{h2}', $q$select count(*)::text from public.calendar_links where household_id = '{hh}'$q$, '2'],
    ['O', 'Parent d''un autre foyer : créer le sien, dans son foyer', $q$insert into public.calendar_links (household_id, token_hash) values ('{hh2}', '{h3}')$q$, $q$select user_id = '{O}' from public.calendar_links where household_id = '{hh2}'$q$, 'true'],
    ['P', 'Parent : ne voit que le sien', '#N', '#V', '1'],
    ['G', '2e parent : ne voit que le sien', '#N', '#V', '1'],
    ['O', 'Autre foyer : ne voit que le sien', '#N', '#V', '1'],
    ['A', 'Sans connexion : lire', '#N', '', 'refusé (42501)'],
    ['A', 'Sans connexion : créer', '#L P|{h4}', '', 'refusé (42501)'],
    ['G', '2e parent : créer au nom de l''autre', '#L P|{h4}', '', 'refusé (42501)'],
    ['O', 'Hors foyer : créer un lien vers ce foyer', '#L O|{h4}', '', 'refusé (42501)'],
    ['O', 'Hors foyer : la même, écriture directe', $q$insert into public.calendar_links (household_id, user_id, token_hash) values ('{hh}', '{O}', '{h4}')$q$, '', 'refusé (42501)'],
    ['O', 'Hors foyer : déplacer son lien vers ce foyer', $q$update public.calendar_links set household_id = '{hh}' where user_id = '{O}'$q$, '', 'refusé (42501)'],
    ['G', '2e parent : changer le lien de l''autre', $q$update public.calendar_links set token_hash = '{h4}' where user_id = '{P}'$q$, $q$select token_hash = '{h1}' from public.calendar_links where user_id = '{P}'$q$, 'true'],
    ['G', '2e parent : donner le sien à l''autre', $q$update public.calendar_links set user_id = '{P}' where user_id = '{G}'$q$, '', 'refusé (42501)'],
    ['G', '2e parent : tout changer, sans filtre : le sien seulement', $q$update public.calendar_links set token_hash = '{h5}'$q$, $q$select string_agg(token_hash, ' ' order by token_hash) = '{h1} {h3} {h5}' from public.calendar_links where household_id in ('{hh}', '{hh2}')$q$, 'true'],
    ['G', '2e parent : tout supprimer, sans filtre : le sien seulement', 'delete from public.calendar_links', $q$select string_agg(token_hash, ' ' order by token_hash) = '{h1} {h3}' from public.calendar_links where household_id in ('{hh}', '{hh2}')$q$, 'true'],
    ['G', '(lien du 2e parent recréé)', '#L G|{h2}', '', 'accepté'],
    ['P', 'Empreinte trop courte', $q$update public.calendar_links set token_hash = repeat('a', 63) where user_id = '{P}'$q$, '', 'refusé (23514)'],
    ['P', 'Empreinte en majuscules', $q$update public.calendar_links set token_hash = repeat('A', 64) where user_id = '{P}'$q$, '', 'refusé (23514)'],
    ['P', 'Empreinte vide (null)', $q$update public.calendar_links set token_hash = null where user_id = '{P}'$q$, '', 'refusé (23502)'],
    ['P', 'Empreinte déjà prise', $q$update public.calendar_links set token_hash = '{h2}' where user_id = '{P}'$q$, '', 'refusé (23505)'],
    ['P', 'Date de création : celle du serveur', $q$update public.calendar_links set created_at = '2020-01-01' where user_id = '{P}'$q$, $q$select created_at = now() from public.calendar_links where user_id = '{P}'$q$, 'true'],
    ['S', 'Colonnes : une empreinte, jamais le jeton', '', $q$select string_agg(column_name, ', ' order by ordinal_position) from information_schema.columns where table_schema = 'public' and table_name = 'calendar_links'$q$, 'household_id, user_id, token_hash, created_at'],
    ['S', 'Table absente du Realtime', '', $q$select count(*)::text from pg_publication_tables where tablename = 'calendar_links'$q$, '0'],
    ['S', 'Aucun droit pour anon ni service_role ; pas de TRUNCATE', '', $q$select concat_ws(' ', has_table_privilege('anon', 'public.calendar_links', 'select, insert, update, delete, truncate'), has_table_privilege('service_role', 'public.calendar_links', 'select, insert, update, delete, truncate'), has_table_privilege('authenticated', 'public.calendar_links', 'truncate, references, trigger'))$q$, 'f f f'],
    ['V', 'Aucun RDV : liste vide', '#F h1', '#V', '[]'],
    ['S', '(saisies de test)', $q$insert into public.events (id, household_id, baby_id, type, started_at, data, created_by) values
      ('{e1}', '{hh}', '{b}', 'rdv', now() + interval '3 days', '{"categorie":"pediatre","notes":"SECRET","commentaire":"SECRET"}', '{P}'),
      ('{e2}', '{hh}', '{b3}', 'rdv', now() + interval '1 day', '{"categorie":"autre","notes":"SECRET","fait_par":"{G}"}', '{G}'),
      ('{e3}', '{hh}', '{b}', 'rdv', now() - interval '59 minutes', '{"categorie":"pmi"}', '{P}'),
      ('{e4}', '{hh}', '{b}', 'rdv', now() - interval '61 minutes', '{"categorie":"pmi"}', '{P}'),
      ('{e5}', '{hh}', '{b}', 'couche', now(), '{"pipi":true,"caca":false}', '{P}'),
      ('{e6}', '{hh2}', '{b2}', 'rdv', now() + interval '2 days', '{"categorie":"vaccin","notes":"SECRET"}', '{O}')$q$, '', 'accepté'],
    ['V', 'Lien du parent : RDV en cours et à venir, dans l''ordre', '#F h1', '#I', 'pmi, autre, pediatre'],
    ['V', 'Lien du 2e parent : les mêmes', '#F h2', '#I', 'pmi, autre, pediatre'],
    ['V', 'Lien de l''autre foyer : les siens seulement', '#F h3', '#I', 'vaccin'],
    ['V', 'Jamais les notes, le commentaire, l''auteur ni le prénom', '#F h1', $q$select (current_setting('verif.lu') ~ 'SECRET|test|{P}|{G}|{b}|{hh}')::text$q$, 'false'],
    ['V', 'Quatre valeurs par RDV, rien d''autre', '#F h1', $q$select string_agg(distinct k, ', ' order by k) from jsonb_array_elements(current_setting('verif.lu')::jsonb) r, jsonb_object_keys(r) k$q$, 'categorie, debut, id, modifie'],
    ['V', 'Heure et dernière modification exactes', '#F h1', $q$select bool_and((r->>'debut')::timestamptz = e.started_at and (r->>'modifie')::timestamptz = e.updated_at)::text from jsonb_array_elements(current_setting('verif.lu')::jsonb) r join public.events e on e.id = (r->>'id')::uuid$q$, 'true'],
    ['P', '(RDV déplacé au lendemain de l''autre, un autre supprimé)', $q$update public.events set started_at = now() + interval '12 hours' where id = '{e1}'; update public.events set deleted_at = now() where id = '{e2}'$q$, '', 'accepté'],
    ['V', 'RDV déplacé et RDV supprimé : le calendrier suit', '#F h1', $q$select string_agg((r->>'categorie') || ' ' || round(extract(epoch from (r->>'debut')::timestamptz - now()) / 3600)::text, ', ' order by o) from jsonb_array_elements(current_setting('verif.lu')::jsonb) with ordinality as x(r, o)$q$, 'pmi -1, pediatre 12'],
    ['V', 'Lien inconnu : null, pas une liste vide', '#F h5', '#V', 'inconnu'],
    ['V', 'Sans empreinte', $q$select set_config('verif.lu', coalesce(public.calendrier_rdv(null)::text, 'inconnu'), true)$q$, '#V', 'inconnu'],
    ['P', 'Nouveau lien : remplace l''ancien', '#L P|{h4}', $q$select count(*)::text from public.calendar_links where user_id = '{P}'$q$, '1'],
    ['V', 'Ancien lien : ne donne plus rien', '#F h1', '#V', 'inconnu'],
    ['V', 'Nouveau lien : les RDV', '#F h4', '#I', 'pmi, pediatre'],
    ['P', '(le 2e parent redevient garde)', $q$update public.household_members set role = 'garde' where household_id = '{hh}' and user_id = '{G}'$q$, $q$select role from public.household_members where household_id = '{hh}' and user_id = '{G}'$q$, 'garde'],
    ['V', 'Plus parent : son lien ne donne plus rien', '#F h2', '#V', 'inconnu'],
    ['V', 'Le lien de l''autre parent continue', '#F h4', '#I', 'pmi, pediatre'],
    ['G', 'Plus parent : ne voit plus son lien', '#N', '#V', '0'],
    ['G', 'Plus parent : en créer un nouveau', '#L G|{h5}', '', 'refusé (42501)'],
    ['G', 'Plus parent : en créer un nouveau, écriture directe', $q$insert into public.calendar_links (household_id, user_id, token_hash) values ('{hh}', '{G}', '{h5}')$q$, '', 'refusé (42501)'],
    ['G', 'Plus parent : le changer ne fait rien', $q$update public.calendar_links set token_hash = '{h5}'$q$, $q$select token_hash = '{h2}' from public.calendar_links where user_id = '{G}'$q$, 'true'],
    ['G', 'Plus parent : le supprimer ne fait rien', 'delete from public.calendar_links', $q$select token_hash = '{h2}' from public.calendar_links where user_id = '{G}'$q$, 'true'],
    ['P', 'Parent : appeler calendrier_rdv, même avec son empreinte', $q$select public.calendrier_rdv('{h4}')$q$, '', 'refusé (42501)'],
    ['A', 'Sans connexion : appeler calendrier_rdv', $q$select public.calendrier_rdv('{h4}')$q$, '', 'refusé (42501)'],
    ['V', 'Edge Function : lire la table des liens', 'select * from public.calendar_links', '', 'refusé (42501)'],
    ['V', 'Edge Function : lire les saisies', 'select * from public.events', '', 'refusé (42501)'],
    ['P', 'Parent : retirer ce membre du foyer', $q$delete from public.household_members where household_id = '{hh}' and user_id = '{G}'$q$, $q$select count(*)::text from public.calendar_links where user_id = '{G}'$q$, '0'],
    ['V', 'Membre retiré : son lien ne donne plus rien', '#F h2', '#V', 'inconnu'],
    ['S', 'Membre remis, parent : l''ancien lien ne revient pas', $q$insert into public.household_members values ('{hh}', '{G}', 'parent', 'Garde test'); select set_config('verif.lu', coalesce(public.calendrier_rdv('{h2}')::text, 'inconnu'), true)$q$, '#V', 'inconnu'],
    ['P', 'Parent : supprimer son lien', $q$delete from public.calendar_links where user_id = '{P}'$q$, $q$select count(*)::text from public.calendar_links where household_id = '{hh}'$q$, '0']
  ]::text[] loop
    i := i + 1;
    t[3] := case left(t[3], 2)
      when '#L' then format($q$insert into public.calendar_links (household_id, user_id, token_hash) values ('{hh}', '{%s}', '%s') on conflict (household_id, user_id) do update set token_hash = excluded.token_hash$q$,
        substr(split_part(t[3], '|', 1), 4), split_part(t[3], '|', 2))
      when '#N' then $q$select set_config('verif.lu', count(*)::text, true) from public.calendar_links$q$
      when '#F' then format($q$select set_config('verif.lu', coalesce(public.calendrier_rdv('{%s}')::text, 'inconnu'), true)$q$, substr(t[3], 4))
      else t[3] end;
    t[4] := case t[4]
      when '#V' then $q$select current_setting('verif.lu')$q$
      when '#I' then $q$select string_agg(r->>'categorie', ', ' order by o) from jsonb_array_elements(current_setting('verif.lu')::jsonb) with ordinality as x(r, o)$q$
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
