-- =====================================================================
-- Essai à blanc de 20261228_notifications.sql (généré depuis ce fichier).
-- Un seul bloc DO : migration + foyers de TEST + 117 tests, puis une exception VOLONTAIRE qui
-- renvoie les résultats et annule TOUT (ni extension, ni tâche cron, ni secret, ni foyer ne reste).
-- Aucun envoi possible : pg_net ne fait partir une requête qu'une fois la transaction validée.
-- Exécuté le 28 déc. 2026 : 117/117.
-- Heures figées (mars et octobre 2027) : aucun rappel ni rendez-vous réel n'est concerné.
-- =====================================================================
do $essai$
declare
  P uuid := gen_random_uuid();  G uuid := gen_random_uuid();  O uuid := gen_random_uuid();
  hh uuid := gen_random_uuid(); b uuid := gen_random_uuid(); b3 uuid := gen_random_uuid();
  hh2 uuid := gen_random_uuid(); b2 uuid := gen_random_uuid();
  M uuid := gen_random_uuid(); ids jsonb; k text; x text; t text[]; res text; i int := 0; ecarts int := 0;
  out text := 'ESSAI À BLANC — notifications';
begin
  -- ===== Migration =====
-- =====================================================================
-- Clea & Nous — notifications (bloc F, v33) : médicament pas encore noté, rendez-vous.
-- PROPOSITION : NON appliquée. Essai à blanc : supabase/essais/notifications_essai_a_blanc.sql.
--
-- Aucune saisie réécrite, aucun droit existant modifié (push_subscriptions était vide et fermée).
--   1. reminders : répétition (2 h par défaut) et heure de fin (22:00) ;
--   2. push_subscriptions : ouverte aux PARENTS, chacun ne voit et ne gère que les siennes ;
--   3. private.push_log : le journal d'envoi, jamais deux fois la même sur le même téléphone ;
--   4. ce qui est à envoyer maintenant (calculé à chaque passage, heure de Paris) ;
--   5. les deux seules fonctions que l'Edge Function « notifier » peut appeler ;
--   6. le passage toutes les 5 min (pg_cron), qui n'appelle la fonction (pg_net) que s'il y a
--      quelque chose à envoyer, et le ménage de la nuit.
--
-- Secrets : aucun ici. Le secret d'appel est tiré au hasard par Postgres et reste dans le Vault ;
-- la clé VAPID privée est un secret de l'Edge Function, posé dans le tableau de bord.
-- =====================================================================

-- Table occupée : on abandonne vite plutôt que de bloquer les téléphones.
set local lock_timeout = '5s';

create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;
create extension if not exists pg_net with schema extensions;

-- 1. Rappels : time_of_day est l'heure de début ; repeat_hours = 0 : une seule notification.
--    Un téléphone resté en v32 ne connaît pas ces colonnes : les valeurs par défaut s'appliquent.
--    Une fin avant le début n'est pas refusée ici (l'app la refuse) : seule la première part.
alter table public.reminders add column if not exists repeat_hours smallint not null default 2;
alter table public.reminders add column if not exists end_time time not null default '22:00';
alter table public.reminders drop constraint if exists reminders_repeat_check;
alter table public.reminders add constraint reminders_repeat_check check (repeat_hours between 0 and 4);

-- 2. Abonnements, réservés aux parents (décision du 28 déc. 2026) : la garde ne peut ni s'abonner, ni recevoir.
--    Un par compte et par téléphone (device_id, créé par l'app, gardé sur le téléphone).
--    Adresse : seulement les services d'Apple, Google, Mozilla et Microsoft (la fonction n'écrit
--    donc jamais ailleurs, quoi qu'on enregistre ici). Clés : 65 et 16 octets en base64url.
alter table public.push_subscriptions add column if not exists device_id uuid not null;
alter table public.push_subscriptions add column if not exists updated_at timestamptz not null default now();
alter table public.push_subscriptions alter column user_id set default auth.uid();
create unique index if not exists push_subscriptions_user_device on public.push_subscriptions (user_id, device_id);
create index if not exists push_subscriptions_household_idx on public.push_subscriptions (household_id);
alter table public.push_subscriptions drop constraint if exists push_subscriptions_forme_check;
alter table public.push_subscriptions add constraint push_subscriptions_forme_check check (
  length(endpoint) <= 1000
  and endpoint ~ '^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com)/[!-~]+$'
  and p256dh ~ '^[A-Za-z0-9_-]{87}$'
  and auth ~ '^[A-Za-z0-9_-]{22}$');

create or replace function private.push_subscriptions_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function private.push_subscriptions_before_write() from public, anon, authenticated;
create or replace trigger push_subscriptions_before_write
  before insert or update on public.push_subscriptions
  for each row execute function private.push_subscriptions_before_write();

-- La policy restrictive du 10 déc. 2026 bloquerait toute autre policy : elle disparaît.
drop policy if exists push_subscriptions_aucun_acces on public.push_subscriptions;
grant select, insert, update, delete on public.push_subscriptions to authenticated;

drop policy if exists push_subscriptions_select on public.push_subscriptions;
create policy push_subscriptions_select on public.push_subscriptions
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists push_subscriptions_insert on public.push_subscriptions;
create policy push_subscriptions_insert on public.push_subscriptions
  for insert to authenticated
  with check (user_id = (select auth.uid()) and private.is_parent(household_id));
drop policy if exists push_subscriptions_update on public.push_subscriptions;
create policy push_subscriptions_update on public.push_subscriptions
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and private.is_parent(household_id));
drop policy if exists push_subscriptions_delete on public.push_subscriptions;
create policy push_subscriptions_delete on public.push_subscriptions
  for delete to authenticated using (user_id = (select auth.uid()));

-- 3. Journal d'envoi, dans le schéma privé (invisible de l'API). Une ligne = une notification
--    réservée pour un téléphone ; ni titre ni texte, seulement sa clé (« rappel:<id>:<jour et heure> »).
create table if not exists private.push_log (
  id              bigint generated always as identity primary key,
  household_id    uuid not null references public.households(id) on delete cascade,
  user_id         uuid not null references auth.users(id) on delete cascade,
  device_id       uuid not null,
  subscription_id uuid not null,
  cle             text not null,
  statut          integer,                              -- réponse du service de push ; null : pas de réponse
  created_at      timestamptz not null default now()
);
create unique index if not exists push_log_une_fois on private.push_log (device_id, cle);
alter table private.push_log enable row level security;
revoke all on private.push_log from public, anon, authenticated, service_role;

-- 4. Nom de médicament comparable : la même règle que normName (calc.js), sans majuscules, accents
--    ni espaces. Diacritiques : ceux de JavaScript (\p{Diacritic}) jusqu'à U+058F (latin, grec, cyrillique).
create or replace function private.nom_normalise(p_nom text)
returns text
language sql
immutable
set search_path = ''
as $$
  select regexp_replace(lower(regexp_replace(normalize(coalesce(p_nom, ''), NFD),
    '[\u005e\u0060\u00a8\u00af\u00b4\u00b7\u00b8\u02b0-\u034e\u0350-\u0357\u035d-\u0362\u0374\u0375\u037a\u0384\u0385\u0483-\u0487\u0559\u1ab0-\u1aff\u1dc0-\u1dff]', '', 'g')),
    '[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]', '', 'g')
$$;
revoke all on function private.nom_normalise(text) from public, anon, authenticated;

-- Ce qui est dû à p_now, pour tous les foyers. Un créneau vaut 20 min : au-delà, il est perdu
-- (pas de rattrapage). Tout est recalculé à chaque passage : un RDV déplacé ou supprimé suit.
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
           || case e.data->>'categorie' when 'pediatre' then 'RDV pédiatre' when 'pmi' then 'RDV PMI'
                                        when 'vaccin' then 'RDV vaccin' else 'Rendez-vous' end,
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

-- Une ligne par téléphone abonné (parent du foyer, aujourd'hui) et par notification pas encore envoyée.
-- Deux comptes sur un même téléphone : le dernier abonnement seulement.
create or replace function private.push_a_envoyer(p_now timestamptz default now())
returns table (household_id uuid, user_id uuid, device_id uuid, subscription_id uuid, endpoint text, p256dh text, auth text,
               cle text, tag text, titre text, texte text, ouvrir text, ttl integer)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct on (s.device_id, d.cle)
         s.household_id, s.user_id, s.device_id, s.id, s.endpoint, s.p256dh, s.auth,
         d.cle, d.tag, d.titre, d.texte, d.ouvrir, d.ttl
    from private.push_dues(p_now) d
    join public.push_subscriptions s on s.household_id = d.household_id
    join public.household_members m on m.household_id = s.household_id and m.user_id = s.user_id and m.role = 'parent'
   where not exists (select 1 from private.push_log l where l.device_id = s.device_id and l.cle = d.cle)
   order by s.device_id, d.cle, s.updated_at desc
$$;
revoke all on function private.push_a_envoyer(timestamptz) from public, anon, authenticated;

-- Réserve puis rend ce qui est à envoyer : l'index unique du journal départage deux appels simultanés.
create or replace function private.push_reserver(p_now timestamptz default now())
returns table (envoi bigint, endpoint text, p256dh text, auth text, tag text, titre text, texte text, ouvrir text, ttl integer)
language sql
volatile
security definer
set search_path = ''
as $$
  with a as materialized (
    select * from private.push_a_envoyer(p_now)
  ),
  pris as (
    insert into private.push_log (household_id, user_id, device_id, subscription_id, cle)
    select a.household_id, a.user_id, a.device_id, a.subscription_id, a.cle from a
    on conflict (device_id, cle) do nothing
    returning id, device_id, cle
  )
  select pris.id, a.endpoint, a.p256dh, a.auth, a.tag, a.titre, a.texte, a.ouvrir, a.ttl
    from pris
    join a on a.device_id = pris.device_id and a.cle = pris.cle
$$;
revoke all on function private.push_reserver(timestamptz) from public, anon, authenticated;

-- 5. Secret d'appel : 32 octets tirés au hasard ici même, gardés dans le Vault. L'Edge Function ne le
--    connaît pas : elle transmet celui qu'elle reçoit, et la base compare.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'push_appel') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'push_appel',
                                'Clea & Nous : appel de la fonction notifier par pg_cron');
  end if;
end;
$$;

create or replace function private.push_appel_valide(p_secret text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from vault.decrypted_secrets s
                  where s.name = 'push_appel' and length(p_secret) = 64 and s.decrypted_secret = p_secret)
$$;
revoke all on function private.push_appel_valide(text) from public, anon, authenticated;

-- Les deux seules fonctions de l'Edge Function (clé service_role, jamais un téléphone).
create or replace function public.push_prendre(p_secret text)
returns table (envoi bigint, endpoint text, p256dh text, auth text, tag text, titre text, texte text, ouvrir text, ttl integer)
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not private.push_appel_valide(p_secret) then
    raise exception 'Appel refusé' using errcode = '42501';
  end if;
  return query select * from private.push_reserver(now());
end;
$$;

-- p_resultats : [{ envoi, statut, endpoint }], statut = code HTTP du service de push.
create or replace function public.push_resultats(p_secret text, p_resultats jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not private.push_appel_valide(p_secret) then
    raise exception 'Appel refusé' using errcode = '42501';
  end if;
  -- Abonnement expiré : supprimé, sauf si le téléphone en a déjà enregistré un nouveau.
  delete from public.push_subscriptions s
   using private.push_log l, jsonb_to_recordset(p_resultats) as r(envoi bigint, statut integer, endpoint text)
   where l.id = r.envoi and r.statut in (404, 410)
     and s.id = l.subscription_id and s.endpoint = r.endpoint;
  -- Pas pris par le service (trop de demandes, panne) : réservation rendue, nouvel essai au passage
  -- suivant, dans la limite des 20 min du créneau.
  delete from private.push_log l
   using jsonb_to_recordset(p_resultats) as r(envoi bigint, statut integer, endpoint text)
   where l.id = r.envoi and (r.statut = 429 or r.statut >= 500);
  update private.push_log l
     set statut = r.statut
    from jsonb_to_recordset(p_resultats) as r(envoi bigint, statut integer, endpoint text)
   where l.id = r.envoi;
end;
$$;
revoke all on function public.push_prendre(text), public.push_resultats(text, jsonb) from public, anon, authenticated;
grant execute on function public.push_prendre(text), public.push_resultats(text, jsonb) to service_role;

-- 6. Le passage : rien à envoyer, aucun appel. Renvoie le numéro de la requête pg_net, ou null.
create or replace function private.push_tick(p_now timestamptz default now())
returns bigint
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from private.push_a_envoyer(p_now)) then
    return null;
  end if;
  return net.http_post(
    url := 'https://ctddwfmvetoootnmzcib.supabase.co/functions/v1/notifier',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-appel-secret',
      (select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'push_appel')),
    timeout_milliseconds := 30000);
end;
$$;
revoke all on function private.push_tick(timestamptz) from public, anon, authenticated;

-- Ménage : pg_cron note chaque passage et n'efface jamais rien lui-même.
create or replace function private.push_menage()
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  delete from cron.job_run_details where end_time < now() - interval '7 days';
  delete from private.push_log where created_at < now() - interval '60 days';
$$;
revoke all on function private.push_menage() from public, anon, authenticated;

do $$
begin
  perform cron.schedule('clea-notifications', '*/5 * * * *', 'select private.push_tick()');
  perform cron.schedule('clea-notifications-menage', '17 3 * * *', 'select private.push_menage()');
end;
$$;

  -- ===== Foyers de TEST (dans la même transaction) =====
  insert into auth.users (id, instance_id, aud, role, email) values
    (P, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'essai-parent@example.invalid'),
    (G, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'essai-garde@example.invalid'),
    (O, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'essai-dehors@example.invalid');
  insert into public.households (id, name) values (hh, 'TEST essai à blanc'), (hh2, 'TEST essai à blanc 2');
  insert into public.babies (id, household_id, first_name) values (b, hh, 'Bébé test'), (b3, hh, 'Jumeau test'), (b2, hh2, 'Bébé test 2');
  insert into auth.users (id, instance_id, aud, role, email)
    values (M, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'essai-parent2@example.invalid');
  insert into public.household_members values (hh, P, 'parent', 'Parent test'), (hh, M, 'parent', 'Parent test 2'), (hh, G, 'garde', 'Garde test');
  -- {nom} → identifiant : {r} rappel, {e} saisie, {d1} à {d3} téléphones.
  ids := jsonb_build_object('hh', hh, 'hh2', hh2, 'b', b, 'b2', b2, 'b3', b3, 'P', P, 'M', M, 'G', G, 'O', O, 'r', gen_random_uuid(),
    'e', gen_random_uuid(), 'd1', gen_random_uuid(), 'd2', gen_random_uuid(), 'd3', gen_random_uuid());

  -- Rôle (P parent, M deuxième parent, G garde, O hors foyer, A sans connexion, V Edge Function, S base), test, action, lecture, attendu.
  -- Abréviations, développées plus bas. Actions : {RAZ} remise à zéro ; #E remise à zéro puis une saisie ; #S régler le
  -- rappel ; #A abonner ; #C préparer un compte rendu du service de push ; #G le transmettre.
  -- Lectures : #D rappels dus (heure de Paris) ; #N combien ; #U combien (heure UTC) ; #V RDV dus ; #R réserver ; #J état.
  foreach t slice 1 in array array[
    ['P', 'Rappel créé par un téléphone en v32 (sans les nouvelles colonnes)', $q$insert into public.reminders (id, household_id, baby_id, label, dose, time_of_day, active) values ('{r}', '{hh}', '{b}', 'Vitamine D', '1 goutte', '08:00', true)$q$, $q$select repeat_hours || ' h, ' || end_time from public.reminders where id = '{r}'$q$, '2 h, 22:00:00'],
    ['P', 'Répétition de 5 h', '#S repeat_hours = 5', '', 'refusé (23514)'],
    ['P', 'Répétition vide', '#S repeat_hours = null', '', 'refusé (23502)'],
    ['G', 'Garde : changer la répétition', '#S repeat_hours = 4', $q$select repeat_hours::text from public.reminders where id = '{r}'$q$, '2'],
    ['S', 'Créneau 07:59:59 (une seconde avant)', '', '#D 2027-03-10 07:59:59', 'rien'],
    ['S', $q$Créneau 08:00 (à l'heure)$q$, '', '#D 2027-03-10 08:00', $q$Vitamine D : pas encore notée aujourd'hui | Rappel de 08:00 · 1 goutte$q$],
    ['S', 'Créneau 08:20 (20 min de retard)', '', '#D 2027-03-10 08:20', $q$Vitamine D : pas encore notée aujourd'hui | Rappel de 08:00 · 1 goutte$q$],
    ['S', 'Créneau 08:20:01 (plus de 20 min : perdu)', '', '#D 2027-03-10 08:20:01', 'rien'],
    ['S', 'Créneau 09:00 (entre deux)', '', '#D 2027-03-10 09:00', 'rien'],
    ['S', 'Créneau 10:05 (2e)', '', '#D 2027-03-10 10:05', $q$Vitamine D : pas encore notée aujourd'hui | Rappel de 10:00 · 1 goutte$q$],
    ['S', 'Créneau 12:00 (3e)', '', '#D 2027-03-10 12:00', $q$Vitamine D : pas encore notée aujourd'hui | Rappel de 12:00 · 1 goutte$q$],
    ['S', 'Créneau 22:00 (fin comprise)', '', '#D 2027-03-10 22:00', $q$Vitamine D : pas encore notée aujourd'hui | Rappel de 22:00 · 1 goutte$q$],
    ['S', 'Créneau 23:59 (après la fin)', '', '#D 2027-03-10 23:59', 'rien'],
    ['S', 'Clé, étiquette, destination, durée de vie', '', $q$select concat_ws(' ', cle, tag, ouvrir, ttl) from private.push_dues('2027-03-10 10:05 Europe/Paris') where household_id = '{hh}'$q$, 'rappel:{r}:2027-03-10T10:00 rappel-{r} rappel:{r} 600'],
    ['S', 'Jamais répéter : 8 h', '#S repeat_hours = 0', '#N 2027-03-10 08:05', '1'],
    ['S', 'Jamais répéter : 10 h', '', '#N 2027-03-10 10:05', '0'],
    ['S', $q$Toutes les 3 h jusqu'à 19 h : 17 h$q$, $q$#S repeat_hours = 3, end_time = '19:00'$q$, '#N 2027-03-10 17:00', '1'],
    ['S', $q$Toutes les 3 h jusqu'à 19 h : 20 h$q$, '', '#N 2027-03-10 20:00', '0'],
    ['S', 'Début 23 h, fin 22 h (créé en v32) : une seule', $q$#S repeat_hours = 2, end_time = '22:00', time_of_day = '23:00'$q$, '#D 2027-03-10 23:05', $q$Vitamine D : pas encore notée aujourd'hui | Rappel de 23:00 · 1 goutte$q$],
    ['S', 'Sans heure', '#S time_of_day = null', '#N 2027-03-10 08:00', '0'],
    ['S', 'Rappel désactivé', $q$#S time_of_day = '08:00', active = false$q$, '#N 2027-03-10 08:00', '0'],
    ['S', $q$Changement d'heure : veille de l'été, 8 h = 7 h UTC$q$, '{RAZ}', '#U 2027-03-27 07:00', '1'],
    ['S', $q$Changement d'heure : passage à l'été, 8 h = 6 h UTC$q$, '{RAZ}', '#U 2027-03-28 06:00', '1'],
    ['S', $q$Changement d'heure : passage à l'été, 7 h UTC = 9 h$q$, '{RAZ}', '#U 2027-03-28 07:00', '0'],
    ['S', $q$Changement d'heure : veille de l'hiver, 8 h = 6 h UTC$q$, '{RAZ}', '#U 2027-10-30 06:00', '1'],
    ['S', $q$Changement d'heure : passage à l'hiver, 8 h = 7 h UTC$q$, '{RAZ}', '#U 2027-10-31 07:00', '1'],
    ['S', $q$Changement d'heure : passage à l'hiver, 6 h UTC = 7 h$q$, '{RAZ}', '#U 2027-10-31 06:00', '0'],
    ['S', 'Prise par le rappel (autre nom)', '#E medicament|2027-03-10 08:10|{"nom":"Autre nom","reminder_id":"{r}"}', '#N 2027-03-10 10:00', '0'],
    ['S', 'Prise par le nom : majuscules, accents, espaces', '#E medicament|2027-03-10 08:10|{"nom":" VITÀMINE  d"}', '#N 2027-03-10 10:00', '0'],
    ['S', 'Prise notée : de nouveau le lendemain', '', '#N 2027-03-11 08:00', '1'],
    ['S', 'Prise supprimée : ne compte plus', $q$update public.events set deleted_at = now() where id = '{e}'$q$, '#N 2027-03-10 10:00', '1'],
    ['S', 'Prise de la veille à 23:59', '#E medicament|2027-03-09 23:59|{"nom":"Vitamine D"}', '#N 2027-03-10 08:00', '1'],
    ['S', 'Prise de 00:01', '#E medicament|2027-03-10 00:01|{"nom":"Vitamine D"}', '#N 2027-03-10 08:00', '0'],
    ['S', 'Autre médicament', '#E medicament|2027-03-10 08:10|{"nom":"Fer"}', '#N 2027-03-10 10:00', '1'],
    ['S', $q$Prise d'un autre bébé$q$, '#E medicament|2027-03-10 08:10|{"nom":"Vitamine D"}|b3', '#N 2027-03-10 10:00', '1'],
    ['S', $q$Prise d'un autre foyer$q$, '#E medicament|2027-03-10 08:10|{"nom":"Vitamine D"}|b2|hh2', '#N 2027-03-10 10:00', '1'],
    ['S', $q$« Pas aujourd'hui »$q$, $q$delete from public.events where id = '{e}'; #E rappel_saute|2027-03-10 08:10|{"reminder_id":"{r}"}$q$, '#N 2027-03-10 10:00', '0'],
    ['S', $q$« Pas aujourd'hui » : de nouveau le lendemain$q$, '', '#N 2027-03-11 08:00', '1'],
    ['S', 'Même nom : Doliprane = dolipràne', '', $q$select (private.nom_normalise('Doliprane') = private.nom_normalise('dolipràne'))::text$q$, 'true'],
    ['S', 'Même nom : Uvéstérol D = UVESTEROL d', '', $q$select (private.nom_normalise('Uvéstérol D') = private.nom_normalise('UVESTEROL d'))::text$q$, 'true'],
    ['S', 'Même nom : Fer  (gouttes) = fer (Gouttes)', '', $q$select (private.nom_normalise('Fer  (gouttes)') = private.nom_normalise('fer (Gouttes)'))::text$q$, 'true'],
    ['S', 'RDV de 10:30, le 09 à 18:59', '#E rdv|2027-03-10 10:30|{"categorie":"pediatre","notes":"SECRET"}', '#V 2027-03-09 18:59', 'rien'],
    ['S', 'RDV de 10:30, le 09 à 19:00', '', '#V 2027-03-09 19:00', 'Demain 10:30 · RDV pédiatre | '],
    ['S', 'RDV de 10:30, le 09 à 19:20', '', '#V 2027-03-09 19:20', 'Demain 10:30 · RDV pédiatre | '],
    ['S', 'RDV de 10:30, le 09 à 19:21', '', '#V 2027-03-09 19:21', 'rien'],
    ['S', 'RDV de 10:30, le 10 à 09:29', '', '#V 2027-03-10 09:29', 'rien'],
    ['S', 'RDV de 10:30, le 10 à 09:30', '', '#V 2027-03-10 09:30', $q$Aujourd'hui 10:30 · RDV pédiatre | Dans moins d'une heure$q$],
    ['S', 'RDV de 10:30, le 10 à 09:51', '', '#V 2027-03-10 09:51', 'rien'],
    ['S', 'RDV de 10:30, le 10 à 10:30', '', '#V 2027-03-10 10:30', 'rien'],
    ['S', 'RDV : les notes ne sortent jamais', '', $q$select (to_jsonb(d)::text like '%SECRET%')::text from private.push_dues('2027-03-09 19:00 Europe/Paris') d where household_id = '{hh}' and cle like 'rdv%'$q$, 'false'],
    ['S', 'RDV déplacé : nouvelle heure', $q$update public.events set started_at = '2027-03-12 11:15 Europe/Paris' where id = '{e}'$q$, '#V 2027-03-11 19:00', 'Demain 11:15 · RDV pédiatre | '],
    ['S', $q$RDV déplacé : plus rien à l'ancienne$q$, '', '#V 2027-03-10 09:30', 'rien'],
    ['S', 'RDV supprimé', $q$update public.events set deleted_at = now() where id = '{e}'$q$, '#V 2027-03-11 19:00', 'rien'],
    ['S', 'RDV à 00:30 : 1 h avant, encore « demain »', '#E rdv|2027-03-10 00:30|{"categorie":"vaccin","notes":"SECRET"}', '#V 2027-03-09 23:30', $q$Demain 00:30 · RDV vaccin | Dans moins d'une heure$q$],
    ['S', 'RDV « autre »', '#E rdv|2027-03-10 10:30|{"categorie":"autre","notes":"SECRET"}', '#V 2027-03-09 19:00', 'Demain 10:30 · Rendez-vous | '],
    ['S', $q$RDV le jour du passage à l'été$q$, '#E rdv|2027-03-28 10:30|{"categorie":"pmi","notes":"SECRET"}', '#V 2027-03-27 19:00', 'Demain 10:30 · RDV PMI | '],
    ['P', 'Parent : abonner son téléphone', '#A P|d1|https://web.push.apple.com/p1', '', 'accepté'],
    ['M', 'Deuxième parent : abonner son téléphone', '#A M|d2|https://fcm.googleapis.com/fcm/send/m1', '', 'accepté'],
    ['G', $q$Garde : s'abonner$q$, '#A G|d3|https://fcm.googleapis.com/fcm/send/garde', '', 'refusé (42501)'],
    ['P', 'Parent : ne voit que le sien', $q$select set_config('verif.lu', count(*)::text, true) from public.push_subscriptions$q$, $q$select current_setting('verif.lu')$q$, '1'],
    ['M', 'Deuxième parent : ne voit que le sien', $q$select set_config('verif.lu', count(*)::text, true) from public.push_subscriptions$q$, $q$select current_setting('verif.lu')$q$, '1'],
    ['G', 'Garde : ne voit rien', $q$select set_config('verif.lu', count(*)::text, true) from public.push_subscriptions$q$, $q$select current_setting('verif.lu')$q$, '0'],
    ['O', 'Hors foyer : ne voit rien', $q$select set_config('verif.lu', count(*)::text, true) from public.push_subscriptions$q$, $q$select current_setting('verif.lu')$q$, '0'],
    ['A', 'Sans connexion : lire', $q$select set_config('verif.lu', count(*)::text, true) from public.push_subscriptions$q$, '', 'refusé (42501)'],
    ['G', $q$Garde : abonner au nom d'un parent$q$, '#A P|d3|https://fcm.googleapis.com/fcm/send/x', '', 'refusé (42501)'],
    ['M', $q$Deuxième parent : abonner au nom de l'autre$q$, '#A P|d3|https://fcm.googleapis.com/fcm/send/x', '', 'refusé (42501)'],
    ['O', $q$Hors foyer : s'abonner à ce foyer$q$, '#A O|d3|https://fcm.googleapis.com/fcm/send/x', '', 'refusé (42501)'],
    ['M', $q$Deuxième parent : changer celui de l'autre$q$, $q$update public.push_subscriptions set endpoint = 'https://fcm.googleapis.com/fcm/send/vole' where device_id = '{d1}'$q$, $q$select endpoint from public.push_subscriptions where device_id = '{d1}'$q$, 'https://web.push.apple.com/p1'],
    ['M', $q$Deuxième parent : donner le sien à l'autre$q$, $q$update public.push_subscriptions set user_id = '{P}' where device_id = '{d2}'$q$, '', 'refusé (42501)'],
    ['M', $q$Deuxième parent : supprimer celui de l'autre$q$, $q$delete from public.push_subscriptions where device_id = '{d1}'$q$, $q$select count(*)::text from public.push_subscriptions where device_id = '{d1}'$q$, '1'],
    ['M', 'Nouvelle adresse, même téléphone : remplacée', '#A M|d2|https://fcm.googleapis.com/fcm/send/m2|on conflict (user_id, device_id) do update set endpoint = excluded.endpoint', $q$select string_agg(endpoint, ' ') from public.push_subscriptions where user_id = '{M}'$q$, 'https://fcm.googleapis.com/fcm/send/m2'],
    ['M', 'Adresse déjà prise par un autre compte', '#A M|d3|https://web.push.apple.com/p1', '', 'refusé (23505)'],
    ['M', 'Adresse refusée : autre site', '#A M|d3|https://exemple.invalid/x', '', 'refusé (23514)'],
    ['M', 'Adresse refusée : sans https', '#A M|d3|http://fcm.googleapis.com/x', '', 'refusé (23514)'],
    ['M', 'Adresse refusée : faux domaine', '#A M|d3|https://fcm.googleapis.com.exemple.invalid/x', '', 'refusé (23514)'],
    ['M', 'Adresse refusée : domaine dans le chemin', '#A M|d3|https://exemple.invalid/fcm.googleapis.com/x', '', 'refusé (23514)'],
    ['M', 'Adresse refusée : identifiant et port', '#A M|d3|https://a@fcm.googleapis.com:80/x', '', 'refusé (23514)'],
    ['M', 'Adresse refusée : domaine voisin', '#A M|d3|https://xpush.apple.com/x', '', 'refusé (23514)'],
    ['P', 'Parent : push_prendre', $q$select * from public.push_prendre('x')$q$, '', 'refusé (42501)'],
    ['P', 'Parent : push_resultats', $q$select public.push_resultats('x', '[]')$q$, '', 'refusé (42501)'],
    ['A', 'Sans connexion : push_prendre', $q$select * from public.push_prendre('x')$q$, '', 'refusé (42501)'],
    ['A', 'Sans connexion : push_resultats', $q$select public.push_resultats('x', '[]')$q$, '', 'refusé (42501)'],
    ['P', 'Parent : lire le journal', 'select * from private.push_log', '', 'refusé (42501)'],
    ['P', 'Parent : lancer un passage', 'select private.push_tick()', '', 'refusé (42501)'],
    ['P', $q$Parent : lire le secret d'appel$q$, 'select * from vault.decrypted_secrets', '', 'refusé (42501)'],
    ['P', 'Parent : lire les tâches cron', 'select * from cron.job', '', 'refusé (42501)'],
    ['V', 'Edge Function : mauvais secret', $q$select * from public.push_prendre(repeat('0', 64))$q$, '', 'refusé (42501)'],
    ['V', 'Edge Function : sans secret', 'select * from public.push_prendre(null)', '', 'refusé (42501)'],
    ['S', 'Envoi de 8 h : une fois par téléphone', '{RAZ}', '#R 2027-03-10 08:00', '2'],
    ['S', 'Passage de 8 h 05 : rien de nouveau', '', '#R 2027-03-10 08:05', '0'],
    ['S', 'Créneau de 10 h : les deux', '', '#R 2027-03-10 10:00', '2'],
    ['S', 'Même téléphone, deux comptes : une seule fois', '{RAZ}; #A P|d2|https://fcm.googleapis.com/fcm/send/partage', $q$select count(*) || ' dont ' || count(*) filter (where endpoint = 'https://fcm.googleapis.com/fcm/send/partage' or endpoint = 'https://fcm.googleapis.com/fcm/send/m2') || ' sur ce téléphone' from private.push_reserver('2027-03-10 08:00 Europe/Paris')$q$, '2 dont 1 sur ce téléphone'],
    ['S', 'Membre retiré du foyer : plus rien', $q${RAZ}; delete from public.push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/partage'; delete from public.household_members where user_id = '{M}'$q$, '#R 2027-03-10 08:00', '1'],
    ['S', 'Parent devenu garde : plus rien', $q${RAZ}; insert into public.household_members values ('{hh}', '{M}', 'garde', 'Parent test 2')$q$, '#R 2027-03-10 08:00', '1'],
    ['S', '(redevenu parent)', $q$update public.household_members set role = 'parent' where user_id = '{M}'$q$, $q$select count(*)::text from public.push_subscriptions where household_id = '{hh}'$q$, '2'],
    ['S', 'Abonnement de garde déjà présent : ne reçoit rien', '{RAZ}; #A G|d3|https://fcm.googleapis.com/fcm/send/garde', $q$select count(*) || ' dont ' || count(*) filter (where endpoint = 'https://fcm.googleapis.com/fcm/send/garde') || ' pour la garde' from private.push_reserver('2027-03-10 08:00 Europe/Paris')$q$, '2 dont 0 pour la garde'],
    ['S', 'Abonnement de garde seul dans le foyer : aucun appel', $q${RAZ}; update public.household_members set role = 'garde' where household_id = '{hh}'$q$, $q$select coalesce(private.push_tick('2027-03-10 08:00 Europe/Paris')::text, 'aucun')$q$, 'aucun'],
    ['S', '(parents remis)', $q$update public.household_members set role = 'parent' where user_id in ('{P}', '{M}')$q$, $q$select count(*)::text from public.household_members where household_id = '{hh}' and role = 'parent'$q$, '2'],
    ['G', 'Garde : modifier un abonnement déjà présent', $q$update public.push_subscriptions set endpoint = 'https://fcm.googleapis.com/fcm/send/garde2' where device_id = '{d3}'$q$, '', 'refusé (42501)'],
    ['G', 'Garde : retirer un abonnement déjà présent', $q$delete from public.push_subscriptions where device_id = '{d3}'$q$, $q$select count(*)::text from public.push_subscriptions where device_id = '{d3}'$q$, '0'],
    ['S', 'Rappel dû maintenant, vrai secret chargé', $q${RAZ}; #S time_of_day = date_trunc('minute', now() at time zone 'Europe/Paris')::time, repeat_hours = 0; select set_config('verif.secret', decrypted_secret, true) from vault.decrypted_secrets where name = 'push_appel'$q$, $q$select length(current_setting('verif.secret'))::text$q$, '64'],
    ['S', 'Passage : un seul appel, vers notifier, avec le secret', 'select private.push_tick()', $q$select count(*) || ' ' || bool_and(url = 'https://ctddwfmvetoootnmzcib.supabase.co/functions/v1/notifier') || ' ' || bool_and(headers->>'x-appel-secret' = current_setting('verif.secret')) from net.http_request_queue$q$, '1 true true'],
    ['S', 'Passage sans rien à envoyer : aucun appel', '', $q$select coalesce(private.push_tick('2027-03-10 02:00 Europe/Paris')::text, 'aucun')$q$, 'aucun'],
    ['V', 'Edge Function : prend les envois', $q$select set_config('verif.lu', count(*)::text, true) from public.push_prendre(current_setting('verif.secret'))$q$, $q$select current_setting('verif.lu')$q$, '2'],
    ['V', 'Edge Function : 2e appel, rien', $q$select set_config('verif.lu', count(*)::text, true) from public.push_prendre(current_setting('verif.secret'))$q$, $q$select current_setting('verif.lu')$q$, '0'],
    ['S', '(service en panne)', '#C 503', '', 'accepté'],
    ['V', '503 : réservation rendue', '#G', '#J', '1 abonnement, 0 au journal, statut -'],
    ['V', '503 : nouvel essai au passage suivant', $q$select set_config('verif.lu', count(*)::text, true) from public.push_prendre(current_setting('verif.secret'))$q$, $q$select current_setting('verif.lu')$q$, '1'],
    ['S', '(pas de réponse)', '#C null', '', 'accepté'],
    ['V', 'Pas de réponse : peut-être reçue, pas renvoyée', '#G', '#J', '1 abonnement, 1 au journal, statut -'],
    ['S', '(410, adresse changée depuis)', '#C 410 x', '', 'accepté'],
    ['V', $q$410 sur l'ancienne adresse : le nouvel abonnement reste$q$, '#G', '#J', '1 abonnement, 1 au journal, statut 410'],
    ['S', '(410, adresse actuelle)', '#C 410', '', 'accepté'],
    ['V', 'Abonnement expiré : supprimé', '#G', '#J', '0 abonnement, 1 au journal, statut 410'],
    ['P', 'Parent : se désabonner', $q$delete from public.push_subscriptions where device_id = '{d1}'$q$, $q$select count(*)::text from public.push_subscriptions where household_id = '{hh}'$q$, '0'],
    ['S', 'Tâches cron', '', $q$select string_agg(jobname || ' ' || schedule, ', ' order by jobname) from cron.job$q$, 'clea-notifications */5 * * * *, clea-notifications-menage 17 3 * * *'],
    ['S', 'Ménage', 'select private.push_menage()', '', 'accepté']
  ]::text[] loop
    i := i + 1;
    x := '';
    foreach k in array regexp_split_to_array(t[3], '; (?=[#a-z{])') loop
      x := x || case left(k, 2)
        when '#E' then format($q$ {RAZ}; insert into public.events (id, household_id, baby_id, type, started_at, data, created_by) values ('{e}', '{%s}', '{%s}', '%s', '%s Europe/Paris', '%s', '{P}');$q$,
          coalesce(nullif(split_part(k, '|', 5), ''), 'hh'), coalesce(nullif(split_part(k, '|', 4), ''), 'b'), substr(split_part(k, '|', 1), 4), split_part(k, '|', 2), split_part(k, '|', 3))
        when '#S' then format($q$ update public.reminders set %s where id = '{r}';$q$, substr(k, 4))
        when '#A' then format($q$ insert into public.push_subscriptions (household_id, user_id, device_id, endpoint, p256dh, auth) values ('{hh}', '{%s}', '{%s}', '%s', repeat('A', 87), repeat('b', 22)) %s;$q$,
          substr(split_part(k, '|', 1), 4), split_part(k, '|', 2), split_part(k, '|', 3), split_part(k, '|', 4))
        when '#C' then format($q$ select set_config('verif.r', jsonb_agg(jsonb_build_object('envoi', l.id, 'statut', %s, 'endpoint', s.endpoint || '%s'))::text, true) from private.push_log l join public.push_subscriptions s on s.id = l.subscription_id where l.device_id = '{d2}';$q$, split_part(k, ' ', 2), split_part(k, ' ', 3))
        when '#G' then $q$ select public.push_resultats(current_setting('verif.secret'), current_setting('verif.r')::jsonb);$q$
        else k || ';' end;
    end loop;
    t[3] := replace(x, '{RAZ}', $q$delete from public.events where household_id in ('{hh}', '{hh2}'); delete from private.push_log where household_id = '{hh}'; update public.reminders set active = true, time_of_day = '08:00', repeat_hours = 2, end_time = '22:00' where id = '{r}'$q$);
    k := substr(t[4], 4);
    t[4] := case left(t[4], 2)
      when '#D' then format($q$select coalesce(string_agg(titre || ' | ' || texte, ' + '), 'rien') from private.push_dues('%s Europe/Paris') where household_id = '{hh}' and cle like 'rappel%%'$q$, k)
      when '#V' then format($q$select coalesce(string_agg(titre || ' | ' || texte, ' + '), 'rien') from private.push_dues('%s Europe/Paris') where household_id = '{hh}' and cle like 'rdv%%'$q$, k)
      when '#N' then format($q$select count(*)::text from private.push_dues('%s Europe/Paris') where household_id = '{hh}'$q$, k)
      when '#U' then format($q$select count(*)::text from private.push_dues('%s UTC') where household_id = '{hh}'$q$, k)
      when '#R' then format($q$select count(*)::text from private.push_reserver('%s Europe/Paris')$q$, k)
      when '#J' then $q$select (select count(*) from public.push_subscriptions where device_id = '{d2}') || ' abonnement, ' || (select count(*) || ' au journal, statut ' || coalesce(max(statut)::text, '-') from private.push_log where device_id = '{d2}')$q$
      else t[4] end;
    for k in select jsonb_object_keys(ids) loop
      t[3] := replace(t[3], '{' || k || '}', ids->>k); t[4] := replace(t[4], '{' || k || '}', ids->>k); t[5] := replace(t[5], '{' || k || '}', ids->>k);
    end loop;
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', case t[1] when 'P' then P when 'M' then M when 'G' then G when 'O' then O end, 'role', 'authenticated')::text, true);
      if t[1] in ('P', 'M', 'G', 'O') then set local role authenticated; elsif t[1] = 'A' then set local role anon; elsif t[1] = 'V' then set local role service_role; end if;
      if t[3] <> ';' then execute t[3]; end if;
      res := 'accepté';
    exception when others then res := 'refusé (' || sqlstate || ')' || case when t[5] like 'refusé%' then '' else ' ' || sqlerrm end;
    end;
    reset role;
    if res = 'accepté' and t[4] <> '' then execute t[4] into res; end if;
    if res is distinct from t[5] then ecarts := ecarts + 1; end if;
    out := out || E'\n' || i || ' | ' || t[2] || ' | ' || coalesce(res, 'null') || case when res = t[5] then ' | OK' else ' | ÉCART, attendu : ' || t[5] end;
  end loop;

  out := out || E'\n' || 'TESTS : ' || i || ' · ÉCARTS : ' || ecarts;
  raise exception '%', out using errcode = 'P0001';  -- annule TOUT
end;
$essai$;
