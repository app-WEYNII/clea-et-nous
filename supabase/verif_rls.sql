-- =====================================================================
-- Clea & Nous — vérification des règles d'accès (RLS, droits, index uniques)
-- Rejouable. Crée un foyer de TEST et 3 faux comptes (@example.invalid),
-- simule chaque rôle, puis supprime tout ce qu'il a créé.
-- Résultat : une ligne par test (attendu / obtenu / ok).
-- =====================================================================

create temp table if not exists verif (n int, test text, attendu text, obtenu text, ok boolean);
truncate verif;

do $$
declare
  P  constant uuid := 'aaaaaaaa-0000-4000-8000-0000000000a1';  -- parent
  G  constant uuid := 'aaaaaaaa-0000-4000-8000-0000000000a2';  -- garde
  O  constant uuid := 'aaaaaaaa-0000-4000-8000-0000000000a3';  -- hors foyer
  hh uuid := gen_random_uuid();
  b  uuid := gen_random_uuid();
  e_parent uuid := gen_random_uuid();
  e_garde  uuid := gen_random_uuid();
  e_note   uuid := gen_random_uuid();
  t1 uuid := gen_random_uuid();
  nb int;
  res text;
  r_test text[] := '{}'; r_att text[] := '{}'; r_obt text[] := '{}';
begin
  -- ---------- Préparation (en postgres) ----------
  insert into auth.users (id, instance_id, aud, role, email) values
    (P, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'verif-parent@example.invalid'),
    (G, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'verif-garde@example.invalid'),
    (O, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'verif-dehors@example.invalid');
  insert into public.households (id, name) values (hh, 'TEST verif_rls');
  insert into public.babies (id, household_id, first_name) values (b, hh, 'Bébé test');
  insert into public.household_members values (hh, P, 'parent', 'Parent test'), (hh, G, 'garde', 'Garde test');

  -- ======================= GARDE =======================
  -- 1. Garde insère une note
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (id, household_id, baby_id, type, started_at, data)
      values (e_note, hh, b, 'note', now(), '{"texte":"test","premiere_fois":false}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  r_test := r_test || 'Garde : insérer une note'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

  -- 2. Garde insère une couche (témoin)
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (id, household_id, baby_id, type, started_at, data)
      values (e_garde, hh, b, 'couche', now(), '{"pipi":true,"caca":false}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  r_test := r_test || 'Garde : insérer une couche (témoin)'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

  -- Le parent crée une saisie
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (id, household_id, baby_id, type, started_at, data)
      values (e_parent, hh, b, 'biberon', now(), '{"ml":90,"lait":"infantile"}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  r_test := r_test || 'Parent : insérer un biberon (témoin)'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

  -- 3. Garde modifie la saisie du parent
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = '{"ml":10,"lait":"infantile"}', started_at = now() - interval '5 h' where id = e_parent;
    reset role;
    select format('ml %s, heure %s', data->>'ml',
      case when started_at > now() - interval '1 h' then 'inchangée' else 'modifiée' end)
      into res from public.events where id = e_parent;
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  r_test := r_test || 'Garde : modifier la saisie d''un parent'::text; r_att := r_att || 'ml 90, heure inchangée'::text; r_obt := r_obt || res;

  -- 4. Garde supprime (douce) la saisie du parent
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = now() where id = e_parent;
    reset role;
    select case when deleted_at is null then 'toujours présente' else 'supprimée' end
      into res from public.events where id = e_parent;
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  r_test := r_test || 'Garde : supprimer (douce) la saisie d''un parent'::text; r_att := r_att || 'toujours présente'::text; r_obt := r_obt || res;

  -- 4b. Garde commente la saisie du parent (le reste de data est ignoré)
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = '{"ml":10,"commentaire":"a tout bu"}' where id = e_parent;
    reset role;
    select format('commentaire « %s », ml %s', data->>'commentaire', data->>'ml')
      into res from public.events where id = e_parent;
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  r_test := r_test || 'Garde : commenter la saisie d''un parent'::text; r_att := r_att || 'commentaire « a tout bu », ml 90'::text; r_obt := r_obt || res;

  -- 4c. Commentaire trop long (> 500 caractères)
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = jsonb_build_object('commentaire', repeat('x', 501)) where id = e_parent;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  r_test := r_test || 'Commentaire de plus de 500 caractères'::text; r_att := r_att || 'refusé (23514)'::text; r_obt := r_obt || res;

  -- 5. Garde modifie sa propre saisie (témoin)
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = '{"pipi":true,"caca":true}' where id = e_garde;
    get diagnostics nb = row_count;
    res := nb || ' ligne(s) modifiée(s)';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  r_test := r_test || 'Garde : modifier sa propre saisie (témoin)'::text; r_att := r_att || '1 ligne(s) modifiée(s)'::text; r_obt := r_obt || res;

  -- 6. Garde modifie sa propre note
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = '{"texte":"modifiée","premiere_fois":false}' where id = e_note;
    reset role;
    select data->>'texte' into res from public.events where id = e_note;
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  r_test := r_test || 'Garde : modifier sa propre note'::text; r_att := r_att || 'modifiée'::text; r_obt := r_obt || res;

  -- 7. Garde tente de réattribuer sa saisie au parent
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set created_by = P where id = e_garde;
    reset role;
    select case when created_by = G then 'created_by inchangé' else 'created_by modifié' end
      into res from public.events where id = e_garde;
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  r_test := r_test || 'Garde : réattribuer sa saisie (created_by)'::text; r_att := r_att || 'created_by inchangé'::text; r_obt := r_obt || res;

  -- 8. Garde tente un DELETE physique
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    delete from public.events where id = e_garde;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  r_test := r_test || 'Garde : DELETE physique'::text; r_att := r_att || 'refusé (42501)'::text; r_obt := r_obt || res;

  -- 9. Parent modifie la saisie de la garde (témoin)
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = '{"pipi":false,"caca":true}' where id = e_garde;
    get diagnostics nb = row_count;
    res := nb || ' ligne(s) modifiée(s)';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  r_test := r_test || 'Parent : modifier la saisie de la garde (témoin)'::text; r_att := r_att || '1 ligne(s) modifiée(s)'::text; r_obt := r_obt || res;

  -- ======================= EN COURS UNIQUES =======================
  -- 10. 1re tétée en cours
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (id, household_id, baby_id, type, started_at, data)
      values (t1, hh, b, 'tetee', now(), '{"segments":[]}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  r_test := r_test || '1re tétée en cours'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

  -- 11. 2e tétée en cours, même bébé (par la garde, autre appareil)
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data)
      values (hh, b, 'tetee', now(), '{"segments":[]}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  r_test := r_test || '2e tétée en cours, même bébé'::text; r_att := r_att || 'refusé (23505)'::text; r_obt := r_obt || res;

  -- 12. Fin de la 1re tétée puis nouvelle tétée en cours (témoin)
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set ended_at = now() where id = t1;
    insert into public.events (household_id, baby_id, type, started_at, data)
      values (hh, b, 'tetee', now(), '{"segments":[]}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  r_test := r_test || 'Tétée terminée puis nouvelle tétée (témoin)'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

  -- 13. Deux sommeils en cours, même bébé
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data)
      values (hh, b, 'sommeil', now(), '{"kind":"nuit","kind_manuel":false}');
    insert into public.events (household_id, baby_id, type, started_at, data)
      values (hh, b, 'sommeil', now(), '{"kind":"nuit","kind_manuel":false}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  r_test := r_test || '2 sommeils en cours, même bébé'::text; r_att := r_att || 'refusé (23505)'::text; r_obt := r_obt || res;

  -- ======================= HORS FOYER =======================
  -- 14. Ce que voit un utilisateur hors foyer
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', O, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select format('events %s, foyers %s, bébés %s, membres %s, rappels %s',
      (select count(*) from public.events), (select count(*) from public.households),
      (select count(*) from public.babies), (select count(*) from public.household_members),
      (select count(*) from public.reminders))
      into res;
  exception when others then res := 'erreur (' || sqlstate || ')';
  end;
  r_test := r_test || 'Hors foyer : lignes visibles'::text;
  r_att := r_att || 'events 0, foyers 0, bébés 0, membres 0, rappels 0'::text; r_obt := r_obt || res;

  -- 15. Hors foyer : insérer dans le foyer
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', O, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data)
      values (hh, b, 'couche', now(), '{"pipi":true,"caca":false}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  r_test := r_test || 'Hors foyer : insérer un event'::text; r_att := r_att || 'refusé (42501)'::text; r_obt := r_obt || res;

  -- 16. Hors foyer : modifier un event
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', O, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = now() where household_id = hh;
    get diagnostics nb = row_count;
    res := nb || ' ligne(s) modifiée(s)';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  r_test := r_test || 'Hors foyer : modifier les events'::text; r_att := r_att || '0 ligne(s) modifiée(s)'::text; r_obt := r_obt || res;

  -- 17. Hors foyer : se rattacher soi-même au foyer
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', O, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.household_members values (hh, O, 'parent', 'Intrus');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  r_test := r_test || 'Hors foyer : s''ajouter comme parent'::text; r_att := r_att || 'refusé (42501)'::text; r_obt := r_obt || res;

  -- 18. Anonyme (sans connexion) : lire les events
  begin
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    set local role anon;
    perform count(*) from public.events;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  r_test := r_test || 'Anonyme : lire les events'::text; r_att := r_att || 'refusé (42501)'::text; r_obt := r_obt || res;

  -- ---------- Résultats puis nettoyage (en postgres) ----------
  reset role;
  perform set_config('request.jwt.claims', '', true);
  insert into verif select i, r_test[i], r_att[i], r_obt[i], r_att[i] = r_obt[i]
    from generate_subscripts(r_test, 1) as i;

  delete from public.events            where household_id = hh;
  delete from public.household_members where household_id = hh;
  delete from public.babies            where household_id = hh;
  delete from public.households        where id = hh;
  delete from auth.users               where id in (P, G, O);
end;
$$;

select n, test, attendu, obtenu, ok from verif order by n;
