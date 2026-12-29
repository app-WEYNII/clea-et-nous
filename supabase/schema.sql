-- =====================================================================
-- Clea & Nous — schéma complet de la base (Supabase / Postgres 17)
-- Script REJOUABLE : peut être exécuté plusieurs fois sans erreur ni perte.
-- Ne contient aucune donnée : voir seed.example.sql.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. Schéma privé pour les fonctions d'autorisation
--    (non exposé par l'API : les fonctions ne sont pas appelables en RPC)
-- ---------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

-- ---------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------

create table if not exists public.households (
  id                  uuid primary key default gen_random_uuid(),
  name                text not null,
  night_start         time not null default '20:00',
  night_end           time not null default '07:00',
  feeding_alert_hours numeric(3,1) not null default 3
                      check (feeding_alert_hours > 0 and feeding_alert_hours <= 12),
  created_at          timestamptz not null default now()
);

create table if not exists public.household_members (
  household_id uuid not null references public.households(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  role         text not null,
  display_name text not null check (char_length(display_name) between 1 and 30),
  primary key (household_id, user_id)
);
-- Recherche des foyers d'un utilisateur (la PK commence par household_id)
create index if not exists household_members_user_idx on public.household_members (user_id);

create table if not exists public.babies (
  id              uuid primary key default gen_random_uuid(),
  household_id    uuid not null references public.households(id) on delete cascade,
  first_name      text not null,
  birth_at        timestamptz,
  birth_weight_g  integer check (birth_weight_g > 0),
  birth_length_cm numeric(4,1) check (birth_length_cm > 0),
  created_at      timestamptz not null default now(),
  -- Photo (Storage, bucket privé « avatars ») : chemin <household_id>/<baby_id>.jpg, et
  -- l'heure du dernier changement, qui sert de clé de cache sur les téléphones.
  photo_path      text,
  photo_updated_at timestamptz,
  -- Cible des clés étrangères composites : un event / rappel ne peut pas
  -- viser le bébé d'un autre foyer.
  unique (household_id, id)
);
-- Base déjà créée : colonnes ajoutées ensuite (script rejouable).
alter table public.babies add column if not exists photo_path text;
alter table public.babies add column if not exists photo_updated_at timestamptz;
-- Le chemin de la photo est imposé : <household_id>/<baby_id>.jpg.
alter table public.babies drop constraint if exists babies_photo_path_check;
alter table public.babies add constraint babies_photo_path_check
  check (photo_path is null or photo_path = household_id::text || '/' || id::text || '.jpg');

create table if not exists public.events (
  id           uuid primary key default gen_random_uuid(),  -- normalement fourni par le client (crypto.randomUUID)
  household_id uuid not null,
  baby_id      uuid not null,
  type         text not null,
  started_at   timestamptz not null,
  ended_at     timestamptz,
  data         jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  created_by   uuid not null default auth.uid() references auth.users(id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),          -- posé par trigger, jamais par le client
  deleted_at   timestamptz,                                 -- suppression douce uniquement
  closed_at    timestamptz,                                 -- trigger : dernier changement de ended_at / deleted_at
  constraint events_baby_fk foreign key (household_id, baby_id)
    references public.babies (household_id, id),
  constraint events_ended_after_started check (ended_at is null or ended_at >= started_at)
);

-- Base déjà créée : colonnes ajoutées ensuite (script rejouable).
alter table public.events add column if not exists closed_at timestamptz;

create table if not exists public.reminders (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  baby_id      uuid not null,
  label        text not null,
  dose         text,
  time_of_day  time,
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  constraint reminders_baby_fk foreign key (household_id, baby_id)
    references public.babies (household_id, id) on delete cascade
);

-- Notifications : complétée et ouverte aux parents dans la section 12.
create table if not exists public.push_subscriptions (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  endpoint     text not null unique,
  p256dh       text not null,
  auth         text not null,
  created_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 2. Contraintes CHECK évolutives (supprimées puis recréées pour rester rejouables)
-- ---------------------------------------------------------------------
alter table public.household_members drop constraint if exists household_members_role_check;
alter table public.household_members add constraint household_members_role_check
  check (role in ('parent', 'garde'));

alter table public.events drop constraint if exists events_type_check;
alter table public.events add constraint events_type_check
  check (type in ('couche', 'tetee', 'biberon', 'tirage', 'sommeil', 'croissance',
                  'temperature', 'medicament', 'rdv', 'soin', 'note', 'reponse', 'reaction',
                  'reveil', 'rappel_saute', 'souvenir'));

-- Réveil pendant un sommeil (sans le clore) : data.cible = id du sommeil (même foyer,
-- même bébé, vérifié par le trigger).
alter table public.events drop constraint if exists events_reveil_check;
alter table public.events add constraint events_reveil_check
  check (type <> 'reveil' or coalesce(data->>'cible', '') <> '');

-- Réponses et réactions : data.cible = id de la saisie visée (même foyer, vérifié par le
-- trigger) ; réponse de 1 à 500 caractères ; réaction parmi 6 émojis fixes.
alter table public.events drop constraint if exists events_social_check;
alter table public.events add constraint events_social_check check (
  case type
    when 'reponse' then coalesce(data->>'cible', '') <> ''
      and length(btrim(coalesce(data->>'texte', ''))) between 1 and 500
    when 'reaction' then coalesce(data->>'cible', '') <> ''
      and data->>'emoji' in ('❤️', '😂', '😮', '😢', '👍', '🙏')
    else true
  end);

-- Commentaire court sur une saisie (data.commentaire), écrit par n'importe quel membre.
alter table public.events drop constraint if exists events_commentaire_check;
alter table public.events add constraint events_commentaire_check
  check (coalesce(length(data->>'commentaire'), 0) <= 500);

-- Santé (V2, bloc A) : forme des données, limites larges (les limites fines sont dans l'app).
-- coalesce(…, false) : une clé absente donnerait NULL, et un CHECK à NULL est ACCEPTÉ.
-- reminder_id d'un médicament : absent, JSON null ou UUID ; obligatoire pour « Pas aujourd'hui ».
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

-- Rappels : libellé et dose bornés.
alter table public.reminders drop constraint if exists reminders_sante_check;
alter table public.reminders add constraint reminders_sante_check check (
  length(btrim(label)) between 1 and 100
  and coalesce(length(dose), 0) <= 100);

-- Croissance (V2, bloc B) : { poids_g?, taille_cm?, perimetre_cm? }, au moins une valeur numérique.
-- Limites LARGES (fines dans l'app) : poids entier 200 à 40 000 g, taille 20 à 150 cm, PC 15 à 80 cm.
-- Clé absente ou JSON null = non renseignée. CASE sur jsonb_typeof AVANT toute conversion (l'ordre
-- d'un AND n'est pas garanti) ; coalesce(…, false) : un CHECK à NULL serait ACCEPTÉ.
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

-- Journal (V3, bloc E). Forme d'un souvenir : { titre, texte?, photos?, photo_path?, photo_v?, photo_legende? }
--    titre : texte de 1 à 100 caractères (espaces retirés) ; texte : ≤ 2000 caractères ou absent ;
--    photo_path : exactement « <household_id>/<id>.jpg ». CASE sur jsonb_typeof avant toute lecture ;
--    coalesce(…, false) : un CHECK à NULL serait ACCEPTÉ.
--    photos : absent, JSON null ou tableau de 20 éléments au plus, chacun
--      { id : UUID en minuscules, v : texte de 1 à 40 caractères, legende? : texte ≤ 100 ou null }.
--      Une vidéo a deux clés de plus : type "video" (tout autre type est refusé) et duree, nombre de
--      secondes, plus de 0 et 11 au plus (l'app coupe à 10 s) ; 5 vidéos au plus.
--      @.type.type() d'abord : jsonpath déplie les tableaux, ["video"] == "video" serait vrai.
--      Une sous-requête est interdite dans un CHECK : jsonb_path_query_array garde les éléments
--      VALIDES, leur nombre doit être celui du tableau (un élément douteux n'est pas compté, donc
--      refusé). jsonb_path_exists strict : un tableau imbriqué serait sinon déplié et accepté.
--    photo_path, photo_v : ancienne photo unique, inchangée ; photo_legende : sa légende (≤ 100).
--    Non contrôlées ici (l'app ignore une valeur inconnue) : couverture (photo choisie), photo_rang
--    (place de l'ancienne photo parmi les autres).
alter table public.events drop constraint if exists events_souvenir_check;
alter table public.events add constraint events_souvenir_check check (
  type <> 'souvenir' or coalesce(
    (case jsonb_typeof(data->'titre')
       when 'string' then length(btrim(data->>'titre')) between 1 and 100
       else false end)
    and (case jsonb_typeof(data->'texte')
       when 'string' then length(data->>'texte') <= 2000
       when 'null' then true
       else data->'texte' is null end)
    and (case jsonb_typeof(data->'photo_path')
       when 'string' then data->>'photo_path' = household_id::text || '/' || id::text || '.jpg'
       when 'null' then true
       else data->'photo_path' is null end)
    and (case jsonb_typeof(data->'photo_legende')
       when 'string' then length(data->>'photo_legende') <= 100
       when 'null' then true
       else data->'photo_legende' is null end)
    and (case jsonb_typeof(data->'photos')
       when 'array' then
         jsonb_array_length(data->'photos') <= 20
         and jsonb_array_length(jsonb_path_query_array(data->'photos', '$[*] ? (@.type == "video")')) <= 5
         and not jsonb_path_exists(data->'photos', 'strict $[*] ? (@.type() != "object")')
         and jsonb_array_length(data->'photos') = jsonb_array_length(jsonb_path_query_array(data->'photos',
           '$[*] ? (@.id.type() == "string"
                    && @.id like_regex "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"
                    && @.v.type() == "string" && @.v like_regex "^.{1,40}$"
                    && (!exists(@.type)
                        || (@.type.type() == "string" && @.type == "video" && @.duree.type() == "number" && @.duree > 0 && @.duree <= 11))
                    && (!exists(@.legende) || @.legende == null
                        || (@.legende.type() == "string" && @.legende like_regex "^.{0,100}$" flag "s")))'))
       when 'null' then true
       else data->'photos' is null end),
  false));

-- ---------------------------------------------------------------------
-- 3. Index
-- ---------------------------------------------------------------------
-- Sync delta : events modifiés depuis le dernier passage
create index if not exists events_household_updated_idx on public.events (household_id, updated_at);
-- Derniers events d'un type pour un bébé (accueil, historique)
create index if not exists events_baby_type_started_idx on public.events (baby_id, type, started_at desc);
-- Une seule tétée en cours par bébé
create unique index if not exists events_one_tetee_en_cours on public.events (baby_id)
  where type = 'tetee' and ended_at is null and deleted_at is null;
-- Un seul sommeil en cours par bébé
-- Une réaction par personne, par saisie et par émoji (un nouveau tap la retire : suppression douce)
create unique index if not exists events_one_reaction on public.events
  (created_by, (data->>'cible'), (data->>'emoji'))
  where type = 'reaction' and deleted_at is null;
create unique index if not exists events_one_sommeil_en_cours on public.events (baby_id)
  where type = 'sommeil' and ended_at is null and deleted_at is null;
-- Un seul réveil ouvert (pas encore rendormie) par sommeil
create unique index if not exists events_one_reveil_ouvert on public.events ((data->>'cible'))
  where type = 'reveil' and ended_at is null and deleted_at is null;
-- « Pas aujourd'hui » : un seul par rappel et par jour calendaire de Paris
-- (timezone(text, timestamptz) est IMMUTABLE : indexable)
create unique index if not exists events_one_rappel_saute_par_jour on public.events
  ((data->>'reminder_id'), ((started_at at time zone 'Europe/Paris')::date))
  where type = 'rappel_saute' and deleted_at is null;

create index if not exists reminders_baby_idx on public.reminders (household_id, baby_id);

-- ---------------------------------------------------------------------
-- 4. Trigger events : updated_at serveur + champs figés
-- ---------------------------------------------------------------------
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

create or replace trigger events_before_write
  before insert or update on public.events
  for each row execute function private.events_before_write();

-- Suppression en cascade (correctif hors phase, 12 déc. 2026) : supprimer une saisie retire
-- ses réveils, réponses et réactions ; « Annuler » remet exactement ce qu'elle a retiré
-- (même deleted_at et même closed_at serveur). Voir le bloc « CASCADE » ci-dessus.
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

-- ---------------------------------------------------------------------
-- 5. Fonctions d'autorisation (security definer : lisent household_members
--    sans repasser par sa RLS, ce qui évite la récursion)
-- ---------------------------------------------------------------------
create or replace function private.is_member(hh uuid)
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.household_members m
    where m.household_id = hh and m.user_id = (select auth.uid())
  );
$$;

create or replace function private.is_parent(hh uuid)
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.household_members m
    where m.household_id = hh and m.user_id = (select auth.uid()) and m.role = 'parent'
  );
$$;

revoke all on function private.is_member(uuid), private.is_parent(uuid) from public, anon;
grant execute on function private.is_member(uuid), private.is_parent(uuid) to authenticated;
revoke all on function private.events_before_write() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 6. Droits (le projet n'accorde plus rien par défaut : tout est explicite)
--    anon : aucun accès. authenticated : le strict nécessaire, filtré par la RLS.
-- ---------------------------------------------------------------------
revoke all on public.households, public.household_members, public.babies,
              public.events, public.reminders, public.push_subscriptions
  from anon, authenticated;

grant select, update                 on public.households        to authenticated;
grant select, insert, update, delete on public.household_members to authenticated;
grant select, insert, update         on public.babies            to authenticated;
grant select, insert, update         on public.events            to authenticated;  -- jamais delete
grant select, insert, update, delete on public.reminders         to authenticated;
-- push_subscriptions : section 12.

-- ---------------------------------------------------------------------
-- 7. Row Level Security
-- ---------------------------------------------------------------------
alter table public.households         enable row level security;
alter table public.household_members  enable row level security;
alter table public.babies             enable row level security;
alter table public.events             enable row level security;
alter table public.reminders          enable row level security;
alter table public.push_subscriptions enable row level security;

-- households : lecture si membre, modification si parent (création par le seed uniquement)
drop policy if exists households_select on public.households;
create policy households_select on public.households
  for select to authenticated using (private.is_member(id));

drop policy if exists households_update on public.households;
create policy households_update on public.households
  for update to authenticated using (private.is_parent(id)) with check (private.is_parent(id));

-- household_members : lecture si membre, écriture si parent
drop policy if exists household_members_select on public.household_members;
create policy household_members_select on public.household_members
  for select to authenticated using (private.is_member(household_id));

drop policy if exists household_members_insert on public.household_members;
create policy household_members_insert on public.household_members
  for insert to authenticated with check (private.is_parent(household_id));

drop policy if exists household_members_update on public.household_members;
create policy household_members_update on public.household_members
  for update to authenticated
  using (private.is_parent(household_id)) with check (private.is_parent(household_id));

drop policy if exists household_members_delete on public.household_members;
create policy household_members_delete on public.household_members
  for delete to authenticated using (private.is_parent(household_id));

-- babies : lecture si membre, écriture si parent
drop policy if exists babies_select on public.babies;
create policy babies_select on public.babies
  for select to authenticated using (private.is_member(household_id));

drop policy if exists babies_insert on public.babies;
create policy babies_insert on public.babies
  for insert to authenticated with check (private.is_parent(household_id));

drop policy if exists babies_update on public.babies;
create policy babies_update on public.babies
  for update to authenticated
  using (private.is_parent(household_id)) with check (private.is_parent(household_id));

-- reminders : lecture si membre, écriture si parent
drop policy if exists reminders_select on public.reminders;
create policy reminders_select on public.reminders
  for select to authenticated using (private.is_member(household_id));

drop policy if exists reminders_insert on public.reminders;
create policy reminders_insert on public.reminders
  for insert to authenticated with check (private.is_parent(household_id));

drop policy if exists reminders_update on public.reminders;
create policy reminders_update on public.reminders
  for update to authenticated
  using (private.is_parent(household_id)) with check (private.is_parent(household_id));

drop policy if exists reminders_delete on public.reminders;
create policy reminders_delete on public.reminders
  for delete to authenticated using (private.is_parent(household_id));

-- events
drop policy if exists events_select on public.events;
create policy events_select on public.events
  for select to authenticated using (private.is_member(household_id));

drop policy if exists events_insert on public.events;
create policy events_insert on public.events
  for insert to authenticated
  with check (
    private.is_member(household_id)
    and created_by = (select auth.uid())
  );

-- Tout membre peut mettre à jour une saisie du foyer (commentaire) ; le trigger
-- events_before_write limite la garde au commentaire sur les saisies des autres.
-- Parent : tout ; garde : ses propres saisies (notes comprises) en entier.
-- La suppression douce passe par cette policy (update de deleted_at).
drop policy if exists events_update on public.events;
create policy events_update on public.events
  for update to authenticated
  using (private.is_member(household_id))
  with check (private.is_member(household_id));
-- Aucune policy delete : DELETE est impossible (et non accordé).

-- push_subscriptions : ses policies sont dans la section 12.

-- ---------------------------------------------------------------------
-- 8. Realtime
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['events', 'babies', 'households', 'reminders'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------
-- 9. Storage : photo du bébé (bucket PRIVÉ « avatars »)
--    Chemin <household_id>/<baby_id>.jpg ; JPEG de 100 Ko au plus (compressé sur le
--    téléphone). Lecture : membres du foyer. Écriture : parents. Aucune suppression.
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 102400, array['image/jpeg'])
on conflict (id) do update
  set public = false, file_size_limit = 102400, allowed_mime_types = array['image/jpeg'];

-- Foyer d'une photo d'après son chemin, si ce chemin est bien celui d'un bébé ; sinon null.
create or replace function private.avatar_household(object_name text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select b.household_id from public.babies b
  where object_name = b.household_id::text || '/' || b.id::text || '.jpg'
$$;
revoke all on function private.avatar_household(text) from public, anon;
grant execute on function private.avatar_household(text) to authenticated;

-- upload avec upsert : select + insert + update (doc Supabase Storage).
drop policy if exists avatars_select on storage.objects;
create policy avatars_select on storage.objects
  for select to authenticated
  using (bucket_id = 'avatars' and private.is_member(private.avatar_household(name)));

drop policy if exists avatars_insert on storage.objects;
create policy avatars_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and private.is_parent(private.avatar_household(name)));

drop policy if exists avatars_update on storage.objects;
create policy avatars_update on storage.objects
  for update to authenticated
  using (bucket_id = 'avatars' and private.is_parent(private.avatar_household(name)))
  with check (bucket_id = 'avatars' and private.is_parent(private.avatar_household(name)));

-- ---------------------------------------------------------------------
-- 10. Storage : photos des souvenirs (V3, bloc E ; bucket PRIVÉ « souvenirs »)
--     <household_id>/<event_id>_<photo_id>.jpg (une photo par fichier ; ancien format :
--     <household_id>/<event_id>.jpg), ≤ 1600 px, ~300 Ko, et …_mini.jpg (vignette ≤ 400 px,
--     ~40 Ko), compressées sur le téléphone ; plafond 500 Ko. Lecture : membres du foyer.
--     Dépôt / remplacement : auteur du souvenir ou parent, souvenir vivant. Aucune suppression :
--     le fichier reste quand le souvenir est supprimé (décision du 12 déc. 2026).
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('souvenirs', 'souvenirs', false, 512000, array['image/jpeg'])
on conflict (id) do update
  set public = false, file_size_limit = 512000, allowed_mime_types = array['image/jpeg'];

-- Le souvenir visé par un nom de fichier : « <household_id>/<event_id>.jpg » (ancien format),
--    « <household_id>/<event_id>_<photo_id>.jpg », et leurs vignettes « …_mini.jpg ». Les deux
--    premiers identifiants restent aux mêmes places (1-36 et 38-73).
create or replace function private.souvenir_photo_event(object_name text)
returns table (household_id uuid, created_by uuid, deleted_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select e.household_id, e.created_by, e.deleted_at
    from public.events e
   where object_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?(_mini)?\.jpg$'
     and e.id = substring(object_name from 38 for 36)::uuid
     and e.household_id = substring(object_name from 1 for 36)::uuid
     and e.type = 'souvenir'
$$;
revoke all on function private.souvenir_photo_event(text) from public, anon;
grant execute on function private.souvenir_photo_event(text) to authenticated;

-- Lecture : tout membre du foyer du souvenir (supprimé compris : le fichier reste).
-- Dépôt / remplacement (upsert = select + insert + update) : souvenir vivant, et son auteur
-- ou un parent du foyer (la garde ne met une photo que sur ses propres souvenirs).
drop policy if exists souvenirs_select on storage.objects;
create policy souvenirs_select on storage.objects
  for select to authenticated
  using (bucket_id = 'souvenirs' and exists (
    select 1 from private.souvenir_photo_event(name) s where private.is_member(s.household_id)));

drop policy if exists souvenirs_insert on storage.objects;
create policy souvenirs_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'souvenirs' and exists (
    select 1 from private.souvenir_photo_event(name) s
     where s.deleted_at is null
       and private.is_member(s.household_id)
       and (s.created_by = (select auth.uid()) or private.is_parent(s.household_id))));

drop policy if exists souvenirs_update on storage.objects;
create policy souvenirs_update on storage.objects
  for update to authenticated
  using (bucket_id = 'souvenirs' and exists (
    select 1 from private.souvenir_photo_event(name) s
     where s.deleted_at is null
       and private.is_member(s.household_id)
       and (s.created_by = (select auth.uid()) or private.is_parent(s.household_id))))
  with check (bucket_id = 'souvenirs' and exists (
    select 1 from private.souvenir_photo_event(name) s
     where s.deleted_at is null
       and private.is_member(s.household_id)
       and (s.created_by = (select auth.uid()) or private.is_parent(s.household_id))));

-- ---------------------------------------------------------------------
-- 11. Storage : courtes vidéos des souvenirs (bucket PRIVÉ « souvenirs-videos »)
--     <household_id>/<event_id>_<video_id>.mp4, compressées sur le téléphone (~3 Mo) ; MP4 seulement,
--     plafond 6 Mo. Mêmes droits que les photos, aucune suppression. Leurs vignettes …_mini.jpg vont
--     avec celles des photos (bucket « souvenirs »).
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('souvenirs-videos', 'souvenirs-videos', false, 6291456, array['video/mp4'])
on conflict (id) do update
  set public = false, file_size_limit = 6291456, allowed_mime_types = array['video/mp4'];

-- 3. Le souvenir visé par « <household_id>/<event_id>_<video_id>.mp4 », et rien d'autre.
create or replace function private.souvenir_video_event(object_name text)
returns table (household_id uuid, created_by uuid, deleted_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select e.household_id, e.created_by, e.deleted_at
    from public.events e
   where object_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp4$'
     and e.id = substring(object_name from 38 for 36)::uuid
     and e.household_id = substring(object_name from 1 for 36)::uuid
     and e.type = 'souvenir'
$$;
revoke all on function private.souvenir_video_event(text) from public, anon;
grant execute on function private.souvenir_video_event(text) to authenticated;

drop policy if exists souvenirs_videos_select on storage.objects;
create policy souvenirs_videos_select on storage.objects
  for select to authenticated
  using (bucket_id = 'souvenirs-videos' and exists (
    select 1 from private.souvenir_video_event(name) s where private.is_member(s.household_id)));

drop policy if exists souvenirs_videos_insert on storage.objects;
create policy souvenirs_videos_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'souvenirs-videos' and exists (
    select 1 from private.souvenir_video_event(name) s
     where s.deleted_at is null
       and private.is_member(s.household_id)
       and (s.created_by = (select auth.uid()) or private.is_parent(s.household_id))));

drop policy if exists souvenirs_videos_update on storage.objects;
create policy souvenirs_videos_update on storage.objects
  for update to authenticated
  using (bucket_id = 'souvenirs-videos' and exists (
    select 1 from private.souvenir_video_event(name) s
     where s.deleted_at is null
       and private.is_member(s.household_id)
       and (s.created_by = (select auth.uid()) or private.is_parent(s.household_id))))
  with check (bucket_id = 'souvenirs-videos' and exists (
    select 1 from private.souvenir_video_event(name) s
     where s.deleted_at is null
       and private.is_member(s.household_id)
       and (s.created_by = (select auth.uid()) or private.is_parent(s.household_id))));

-- ---------------------------------------------------------------------
-- 12. Notifications (bloc F, v33) : médicament pas encore noté, rendez-vous. Parents seulement.
--    Toutes les 5 min, pg_cron calcule ce qui est dû et n'appelle l'Edge Function « notifier »
--    (supabase/functions/) que s'il y a quelque chose à envoyer. Aucun secret ici : celui d'appel est
--    tiré au hasard et reste dans le Vault, la clé VAPID privée est un secret de la fonction.
-- ---------------------------------------------------------------------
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

-- Titre d'un RDV (v38). Même règle que rdvTitle (js/calc.js) et rdvTitle (functions/calendrier/traitement.js) : les changer ensemble.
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

-- ---------------------------------------------------------------------
-- 13. Abonnement au calendrier des rendez-vous (v36). Parents seulement.
--    Le téléphone tire un jeton et ne donne à la base que son empreinte. L'Edge Function « calendrier »
--    (supabase/functions/) sert les RDV à venir à qui présente le jeton : titre et heure, rien d'autre.
-- ---------------------------------------------------------------------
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
