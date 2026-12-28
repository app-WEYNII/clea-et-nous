-- =====================================================================
-- Clea & Nous — notifications (bloc F, v33) : médicament pas encore noté, rendez-vous.
-- APPLIQUÉE le 28 déc. 2026 (go de Luc), après l'essai à blanc (supabase/essais/notifications_essai_a_blanc.sql,
-- 117/117). Reprise dans schema.sql (section 12) ; tests 215 à 331 de verif_rls (331/331).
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
