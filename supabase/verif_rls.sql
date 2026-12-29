-- =====================================================================
-- Clea & Nous — vérification des règles d'accès (RLS, droits, index uniques)
-- Rejouable. Crée un foyer de TEST et 3 faux comptes (@example.invalid),
-- simule chaque rôle, puis supprime tout ce qu'il a créé. 392 tests (bloc E, cascade, notifications et calendrier compris).
-- Les tests 138 à 174 exigent la migration 20261226_souvenirs_photos ; 175 à 214 : 20261227_souvenirs_videos ;
-- 215 à 331 : 20261228_notifications ; 332 à 392 : 20261229_calendrier.
-- Résultat : une ligne par test (attendu / obtenu / ok).
-- =====================================================================

create temp table if not exists verif (n int, test text, attendu text, obtenu text, ok boolean);
truncate verif;

-- « $verif$ » et pas « $$ » : deux tests contiennent « $d$$q$ », qui fermerait le bloc.
do $verif$
declare
  P  constant uuid := 'aaaaaaaa-0000-4000-8000-0000000000a1';  -- parent
  G  constant uuid := 'aaaaaaaa-0000-4000-8000-0000000000a2';  -- garde
  O  constant uuid := 'aaaaaaaa-0000-4000-8000-0000000000a3';  -- hors foyer
  hh uuid := gen_random_uuid();
  b  uuid := gen_random_uuid();
  e_parent uuid := gen_random_uuid();
  e_garde  uuid := gen_random_uuid();
  e_note   uuid := gen_random_uuid();
  r_garde  uuid := gen_random_uuid();
  x_garde  uuid := gen_random_uuid();
  r_parent uuid := gen_random_uuid();
  t1 uuid := gen_random_uuid();
  s1    uuid := gen_random_uuid();  -- sommeil en cours du parent
  s_old uuid := gen_random_uuid();  -- sommeil du parent terminé il y a 2 h
  w1    uuid := gen_random_uuid();  -- réveil du parent pendant s1
  w_old uuid := gen_random_uuid();  -- réveil du parent pendant s_old
  wg    uuid := gen_random_uuid();  -- réveil de la garde
  hh2   uuid := gen_random_uuid();  -- second foyer (bloc A)
  b2    uuid := gen_random_uuid();
  rem   uuid := gen_random_uuid();  -- rappel du foyer
  rem_autre uuid := gen_random_uuid();  -- rappel du second foyer
  j1    uuid := gen_random_uuid();  -- « Pas aujourd'hui » de la garde
  j2    uuid := gen_random_uuid();  -- « Pas aujourd'hui » du parent
  c_a   uuid := gen_random_uuid();  -- couche du parent (type figé)
  m_p   uuid := gen_random_uuid();  -- pesée du parent (bloc B)
  m_g   uuid := gen_random_uuid();  -- mesure de la garde (bloc B)
  c_b   uuid := gen_random_uuid();  -- couche du parent (bloc B)
  sv_p  uuid := gen_random_uuid();  -- souvenir du parent (bloc E)
  sv_g  uuid := gen_random_uuid();  -- souvenir de la garde (bloc E)
  sv_c  uuid := gen_random_uuid();  -- couche du parent : un chemin qui n'est pas un souvenir (bloc E)
  -- Cascade (correctif hors phase)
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
  -- Souvenirs à plusieurs photos
  ph_p uuid := gen_random_uuid();     -- souvenir du parent
  ph_g uuid := gen_random_uuid();     -- souvenir de la garde
  ph_a uuid := gen_random_uuid();     -- souvenir du parent à l'ancien format (photo_path)
  ph_c uuid := gen_random_uuid();     -- couche du parent (pas un souvenir)
  ph_x uuid := gen_random_uuid();     -- deux ids de photos
  ph_y uuid := gen_random_uuid();
  -- Vidéos des souvenirs
  vi_p uuid := gen_random_uuid();     -- souvenir du parent
  vi_g uuid := gen_random_uuid();     -- souvenir de la garde
  vi_a uuid := gen_random_uuid();     -- souvenir du parent à l'ancien format (photo_path)
  vi_c uuid := gen_random_uuid();     -- couche du parent (pas un souvenir)
  vi_x uuid := gen_random_uuid();     -- deux ids de photos ou de vidéos
  vi_y uuid := gen_random_uuid();
  t text[];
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

  -- ======================= RÉPONSES ET RÉACTIONS =======================
  -- 19. Garde répond à la saisie du parent
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (id, household_id, baby_id, type, started_at, data)
      values (r_garde, hh, b, 'reponse', now(), jsonb_build_object('cible', e_parent, 'texte', 'Bien bu'));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Garde : répondre à une saisie'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

  -- 20. Garde réagit ❤️ à la saisie du parent
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (id, household_id, baby_id, type, started_at, data)
      values (x_garde, hh, b, 'reaction', now(), jsonb_build_object('cible', e_parent, 'emoji', '❤️'));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Garde : réagir ❤️'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

  -- 21. Garde réagit ❤️ une seconde fois (une réaction par personne et par émoji)
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data)
      values (hh, b, 'reaction', now(), jsonb_build_object('cible', e_parent, 'emoji', '❤️'));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Garde : réagir ❤️ deux fois'::text; r_att := r_att || 'refusé (23505)'::text; r_obt := r_obt || res;

  -- 22. Émoji hors liste
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data)
      values (hh, b, 'reaction', now(), jsonb_build_object('cible', e_parent, 'emoji', '🔥'));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Réaction avec un émoji hors liste'::text; r_att := r_att || 'refusé (23514)'::text; r_obt := r_obt || res;

  -- 23. Réponse de plus de 500 caractères
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data)
      values (hh, b, 'reponse', now(), jsonb_build_object('cible', e_parent, 'texte', repeat('a', 501)));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Réponse de 501 caractères'::text; r_att := r_att || 'refusé (23514)'::text; r_obt := r_obt || res;

  -- 24. Réponse à une saisie inexistante
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data)
      values (hh, b, 'reponse', now(), jsonb_build_object('cible', gen_random_uuid(), 'texte', 'x'));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Réponse à une saisie inexistante'::text; r_att := r_att || 'refusé (23503)'::text; r_obt := r_obt || res;

  -- 25. Parent retire la réaction de la garde
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = now() where id = x_garde;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Parent : retirer la réaction de la garde'::text; r_att := r_att || 'refusé (42501)'::text; r_obt := r_obt || res;

  -- 26. Parent modifie la réponse de la garde
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = data || '{"texte":"modifié"}' where id = r_garde;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Parent : modifier la réponse de la garde'::text; r_att := r_att || 'refusé (42501)'::text; r_obt := r_obt || res;

  -- 27. Garde modifie sa réponse (en essayant de changer la cible)
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = jsonb_build_object('cible', e_note, 'texte', 'Tout bu') where id = r_garde;
    reset role;
    select format('« %s », cible %s', data->>'texte',
      case when data->>'cible' = e_parent::text then 'inchangée' else 'modifiée' end)
      into res from public.events where id = r_garde;
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Garde : modifier sa propre réponse'::text; r_att := r_att || '« Tout bu », cible inchangée'::text; r_obt := r_obt || res;

  -- 27b. Parent répond à la réponse de la garde (même fil, data.reponse_a)
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (id, household_id, baby_id, type, started_at, data)
      values (r_parent, hh, b, 'reponse', now(), jsonb_build_object('cible', e_parent, 'texte', 'Merci', 'reponse_a', r_garde));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Parent : répondre à une réponse'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

  -- 27c. Citer une réponse d'un autre fil
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data)
      values (hh, b, 'reponse', now(), jsonb_build_object('cible', e_note, 'texte', 'x', 'reponse_a', r_garde));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Citer une réponse d''un autre fil'::text; r_att := r_att || 'refusé (23503)'::text; r_obt := r_obt || res;

  -- 27d. Parent modifie sa réponse en changeant le message cité
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = jsonb_build_object('cible', e_parent, 'texte', 'Merci beaucoup', 'reponse_a', r_parent) where id = r_parent;
    reset role;
    select format('« %s », citation %s', data->>'texte',
      case when data->>'reponse_a' = r_garde::text then 'inchangée' else 'modifiée' end)
      into res from public.events where id = r_parent;
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Parent : changer le message cité'::text; r_att := r_att || '« Merci beaucoup », citation inchangée'::text; r_obt := r_obt || res;

  -- 28. Garde retire sa réaction, puis la remet (réactivation de la même ligne)
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = now() where id = x_garde;
    update public.events set deleted_at = null where id = x_garde;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Garde : retirer puis remettre sa réaction'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

  -- 29. Une saisie ne devient pas une réaction
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set type = 'reaction', data = jsonb_build_object('cible', e_parent, 'emoji', '👍') where id = e_garde;
    reset role;
    select type into res from public.events where id = e_garde;
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Garde : changer sa couche en réaction'::text; r_att := r_att || 'couche'::text; r_obt := r_obt || res;

  -- 30. Hors foyer : réagir à une saisie du foyer
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', O, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data)
      values (hh, b, 'reaction', now(), jsonb_build_object('cible', e_parent, 'emoji', '👍'));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Hors foyer : réagir'::text; r_att := r_att || 'refusé (23503)'::text; r_obt := r_obt || res;

  -- ======================= PHOTO (Storage, bucket avatars) =======================
  -- Tout ce bloc est annulé à la fin (exception P0001) : aucun objet ne reste.
  begin
    -- 31. Garde dépose la photo
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
      set local role authenticated;
      insert into storage.objects (bucket_id, name) values ('avatars', hh || '/' || b || '.jpg');
      res := 'accepté';
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
    r_test := r_test || 'Garde : déposer la photo'::text; r_att := r_att || 'refusé (42501)'::text; r_obt := r_obt || res;

    -- 32. Parent dépose une photo à un autre chemin
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
      set local role authenticated;
      insert into storage.objects (bucket_id, name) values ('avatars', hh || '/autre.jpg');
      res := 'accepté';
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
    r_test := r_test || 'Parent : photo à un autre chemin'::text; r_att := r_att || 'refusé (42501)'::text; r_obt := r_obt || res;

    -- 33. Parent dépose la photo, puis la remplace (upsert)
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
      set local role authenticated;
      insert into storage.objects (bucket_id, name) values ('avatars', hh || '/' || b || '.jpg');
      update storage.objects set metadata = '{"v":2}' where bucket_id = 'avatars' and name = hh || '/' || b || '.jpg';
      get diagnostics nb = row_count;
      res := 'accepté, ' || nb || ' remplacée(s)';
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
    r_test := r_test || 'Parent : déposer puis remplacer la photo'::text; r_att := r_att || 'accepté, 1 remplacée(s)'::text; r_obt := r_obt || res;

    -- 34. Garde : lit la photo, ne peut pas la remplacer
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
      set local role authenticated;
      select count(*) into nb from storage.objects where bucket_id = 'avatars' and name = hh || '/' || b || '.jpg';
      res := 'lit ' || nb;
      update storage.objects set metadata = '{"v":3}' where bucket_id = 'avatars' and name = hh || '/' || b || '.jpg';
      get diagnostics nb = row_count;
      res := res || ', remplace ' || nb;
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
    r_test := r_test || 'Garde : lire / remplacer la photo'::text; r_att := r_att || 'lit 1, remplace 0'::text; r_obt := r_obt || res;

    -- 35. Hors foyer : lire la photo
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', O, 'role', 'authenticated')::text, true);
      set local role authenticated;
      select count(*) into nb from storage.objects where bucket_id = 'avatars';
      res := 'lit ' || nb;
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
    r_test := r_test || 'Hors foyer : lire les photos'::text; r_att := r_att || 'lit 0'::text; r_obt := r_obt || res;

    -- 36. Garde : changer babies.photo_path
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
      set local role authenticated;
      update public.babies set photo_path = hh || '/' || b || '.jpg', photo_updated_at = now() where id = b;
      get diagnostics nb = row_count;
      res := nb || ' ligne(s) modifiée(s)';
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
    r_test := r_test || 'Garde : changer babies.photo_path'::text; r_att := r_att || '0 ligne(s) modifiée(s)'::text; r_obt := r_obt || res;

    -- 37. Parent : babies.photo_path à un autre chemin
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
      set local role authenticated;
      update public.babies set photo_path = 'ailleurs/x.jpg' where id = b;
      res := 'accepté';
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
    r_test := r_test || 'Parent : photo_path à un autre chemin'::text; r_att := r_att || 'refusé (23514)'::text; r_obt := r_obt || res;

    raise exception 'annulation du bloc photo' using errcode = 'P0001';
  exception when sqlstate 'P0001' then null;
  end;
  reset role;

  -- ======================= SOMMEIL ET RÉVEILS (V2, bloc 0) =======================
  -- La garde « pilote » un sommeil ou un réveil d'un autre tant qu'il est en cours ou
  -- fermé / retiré depuis moins de 15 min (closed_at, heure serveur) : arrêter, rouvrir,
  -- sieste / nuit, rendormie, retirer un réveil. Rien d'autre.
  -- Préparation (en postgres) : s1 = sommeil en cours du parent ; s_old = sommeil du parent
  -- terminé il y a 2 h ; w_old = réveil du parent fermé il y a 2 h 20.
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  insert into public.events (id, household_id, baby_id, type, started_at, ended_at, closed_at, created_by, data) values
    (s1,    hh, b, 'sommeil', now() - interval '1 hour', null, null, P, '{"kind":"sieste","kind_manuel":false}'),
    (s_old, hh, b, 'sommeil', now() - interval '3 hours', now() - interval '2 hours', now() - interval '2 hours', P, '{"kind":"sieste","kind_manuel":false}');
  insert into public.events (id, household_id, baby_id, type, started_at, ended_at, closed_at, created_by, data) values
    (w_old, hh, b, 'reveil', now() - interval '150 minutes', now() - interval '140 minutes', now() - interval '140 minutes', P,
     jsonb_build_object('cible', s_old));

  -- 38. Garde : sieste → nuit sur le sommeil en cours du parent
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = data || '{"kind":"nuit","kind_manuel":true}' where id = s1;
    reset role;
    select data->>'kind' into res from public.events where id = s1;
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Garde : sieste → nuit, sommeil en cours d''un parent'::text; r_att := r_att || 'nuit'::text; r_obt := r_obt || res;

  -- 39. Garde : changer l'heure d'endormissement du sommeil du parent
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set started_at = now() - interval '5 hours' where id = s1;
    reset role;
    select case when started_at = now() - interval '1 hour' then 'heure inchangée' else 'heure modifiée' end
      into res from public.events where id = s1;
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Garde : heure d''endormissement d''un parent'::text; r_att := r_att || 'heure inchangée'::text; r_obt := r_obt || res;

  -- 40. Garde : supprimer le sommeil en cours du parent
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = now() where id = s1;
    reset role;
    select case when deleted_at is null then 'non supprimé' else 'supprimé' end into res from public.events where id = s1;
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Garde : supprimer le sommeil d''un parent'::text; r_att := r_att || 'non supprimé'::text; r_obt := r_obt || res;

  -- 41. Parent note un réveil (ouvert) pendant son sommeil
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (id, household_id, baby_id, type, started_at, data)
      values (w1, hh, b, 'reveil', now() - interval '10 minutes', jsonb_build_object('cible', s1));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Parent : noter un réveil (témoin)'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

  -- 42. Garde : 2e réveil ouvert sur le même sommeil
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data)
      values (hh, b, 'reveil', now(), jsonb_build_object('cible', s1));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || '2 réveils ouverts, même sommeil'::text; r_att := r_att || 'refusé (23505)'::text; r_obt := r_obt || res;

  -- 43. Garde : « Rendormie » sur le réveil ouvert du parent
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set ended_at = now() where id = w1;
    reset role;
    select case when ended_at = now() then 'rendormie notée' else 'inchangé' end into res from public.events where id = w1;
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Garde : Rendormie, réveil ouvert d''un parent'::text; r_att := r_att || 'rendormie notée'::text; r_obt := r_obt || res;

  -- 44. Garde : Annuler (rouvrir le réveil fermé à l'instant)
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set ended_at = null where id = w1;
    reset role;
    select case when ended_at is null then 'rouvert' else 'inchangé' end into res from public.events where id = w1;
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Garde : rouvrir ce réveil (< 15 min)'::text; r_att := r_att || 'rouvert'::text; r_obt := r_obt || res;

  -- 45. Garde : retirer le réveil ouvert du parent (Terminer pendant un réveil)
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = now() where id = w1;
    reset role;
    select case when deleted_at is not null then 'retiré' else 'inchangé' end into res from public.events where id = w1;
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Garde : retirer le réveil ouvert d''un parent'::text; r_att := r_att || 'retiré'::text; r_obt := r_obt || res;

  -- 46. Garde : arrêter le sommeil en cours du parent
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set ended_at = now() - interval '10 minutes' where id = s1;
    reset role;
    select case when ended_at is not null then 'arrêté' else 'inchangé' end into res from public.events where id = s1;
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Garde : arrêter le sommeil en cours d''un parent'::text; r_att := r_att || 'arrêté'::text; r_obt := r_obt || res;

  -- 47. Garde : Annuler (rouvrir le sommeil arrêté à l'instant)
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set ended_at = null where id = s1;
    reset role;
    select case when ended_at is null then 'rouvert' else 'inchangé' end into res from public.events where id = s1;
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Garde : rouvrir ce sommeil (< 15 min)'::text; r_att := r_att || 'rouvert'::text; r_obt := r_obt || res;

  -- 48. Garde : modifier la fin d'un sommeil du parent terminé il y a 2 h
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set ended_at = null, data = data || '{"kind":"nuit"}' where id = s_old;
    reset role;
    select case when ended_at = now() - interval '2 hours' and data->>'kind' = 'sieste' then 'inchangé' else 'modifié' end
      into res from public.events where id = s_old;
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Garde : sommeil d''un parent fermé depuis 2 h'::text; r_att := r_att || 'inchangé'::text; r_obt := r_obt || res;

  -- 49. Garde : rouvrir ou retirer un réveil du parent fermé depuis plus de 15 min
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set ended_at = null, deleted_at = now() where id = w_old;
    reset role;
    select case when ended_at is not null and deleted_at is null then 'inchangé' else 'modifié' end
      into res from public.events where id = w_old;
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Garde : réveil d''un parent fermé depuis 2 h 20'::text; r_att := r_att || 'inchangé'::text; r_obt := r_obt || res;

  -- 50. Réveil qui vise une saisie qui n'est pas un sommeil
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, ended_at, data)
      values (hh, b, 'reveil', now(), now(), jsonb_build_object('cible', e_garde));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Réveil sur une couche'::text; r_att := r_att || 'refusé (23503)'::text; r_obt := r_obt || res;

  -- 51. Réveil sans cible (le trigger refuse avant le CHECK events_reveil_check, qui reste un
  --     second rempart pour les écritures sans utilisateur)
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data)
      values (hh, b, 'reveil', now(), '{}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Réveil sans cible'::text; r_att := r_att || 'refusé (23503)'::text; r_obt := r_obt || res;

  -- 52. Garde : son propre réveil (fermé), puis tentative de changer sa cible
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (id, household_id, baby_id, type, started_at, ended_at, data)
      values (wg, hh, b, 'reveil', now() - interval '30 minutes', now() - interval '25 minutes', jsonb_build_object('cible', s1));
    update public.events set data = jsonb_build_object('cible', s_old, 'commentaire', 'pleurs') where id = wg;
    reset role;
    select case when data->>'cible' = s1::text then 'cible inchangée, ' else 'cible modifiée, ' end || coalesce(data->>'commentaire', '-')
      into res from public.events where id = wg;
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Garde : changer la cible de son réveil'::text; r_att := r_att || 'cible inchangée, pleurs'::text; r_obt := r_obt || res;

  -- 53. Un client ne choisit pas closed_at (fenêtre de 15 min)
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set closed_at = now() where id = w_old;
    update public.events set closed_at = '2000-01-01' where id = wg;
    reset role;
    select (select case when closed_at = now() - interval '140 minutes' then 'w_old inchangé' else 'w_old modifié' end from public.events where id = w_old)
      || ', ' || (select case when closed_at = now() then 'wg serveur' else 'wg modifié' end from public.events where id = wg)
      into res;
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Client : choisir closed_at'::text; r_att := r_att || 'w_old inchangé, wg serveur'::text; r_obt := r_obt || res;

  -- 54. Hors foyer : noter un réveil sur le sommeil du foyer (le trigger ne voit pas le
  --     sommeil à travers la RLS : 23503 avant même la policy)
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', O, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, ended_at, data)
      values (hh, b, 'reveil', now(), now(), jsonb_build_object('cible', s1));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Hors foyer : noter un réveil'::text; r_att := r_att || 'refusé (23503)'::text; r_obt := r_obt || res;


  -- ======================= SANTÉ (V2, bloc A) =======================
  -- Un second foyer (postgres) porte rem_autre : rappel d'un autre foyer.
  insert into public.households (id, name) values (hh2, 'TEST verif_rls 2');
  insert into public.babies (id, household_id, first_name) values (b2, hh2, 'Bébé test 2');
  insert into public.reminders (id, household_id, baby_id, label, time_of_day, active) values (rem_autre, hh2, b2, 'Autre', '08:00', true);

  -- 61. Parent : créer un rappel
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.reminders (id, household_id, baby_id, label, dose, time_of_day, active) values (rem, hh, b, 'Vitamine D', '1 goutte', '09:00', true);
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Parent : créer un rappel'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

  -- 62. Garde : créer un rappel
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.reminders (household_id, baby_id, label, time_of_day, active) values (hh, b, 'Test', '10:00', true);
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Garde : créer un rappel'::text; r_att := r_att || 'refusé (42501)'::text; r_obt := r_obt || res;

  -- 63. Garde : modifier un rappel
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.reminders set label = 'Modifié' where id = rem;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  if res = 'accepté' then select case when label = 'Vitamine D' then 'rappel inchangé' else 'rappel MODIFIÉ' end into res from public.reminders where id = rem; end if;
  r_test := r_test || 'Garde : modifier un rappel'::text; r_att := r_att || 'rappel inchangé'::text; r_obt := r_obt || res;

  -- 64. Hors foyer : lire les rappels
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', O, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*)::text into res from public.reminders;
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Hors foyer : lire les rappels'::text; r_att := r_att || '0'::text; r_obt := r_obt || res;

  -- 65. Garde : médicament lié au rappel du foyer
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'medicament', now(), jsonb_build_object('nom','Vitamine D','dose','1 goutte','reminder_id', rem));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Garde : médicament lié au rappel du foyer'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

  -- 66. Garde : médicament lié au rappel d'un autre foyer
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'medicament', now(), jsonb_build_object('nom','Vitamine D','reminder_id', rem_autre));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Garde : médicament lié au rappel d''un autre foyer'::text; r_att := r_att || 'refusé (23503)'::text; r_obt := r_obt || res;

  -- 67. Garde : médicament avec reminder_id null
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'medicament', now(), '{"nom":"Doliprane","dose":"2,5 ml","reminder_id":null}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Garde : médicament avec reminder_id null'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

  -- 68. Garde : « Pas aujourd'hui »
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data, id) values (hh, b, 'rappel_saute', now(), jsonb_build_object('reminder_id', rem), j1);
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Garde : « Pas aujourd''hui »'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

  -- 69. Parent : 2e « Pas aujourd'hui » le même jour
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'rappel_saute', now(), jsonb_build_object('reminder_id', rem));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Parent : 2e « Pas aujourd''hui » le même jour'::text; r_att := r_att || 'refusé (23505)'::text; r_obt := r_obt || res;

  -- 70. Garde : changer le rappel visé de son « Pas aujourd'hui »
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = jsonb_build_object('reminder_id', rem_autre) where id = j1;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  if res = 'accepté' then select case when data->>'reminder_id' = rem::text then 'rappel inchangé' else 'rappel CHANGÉ' end into res from public.events where id = j1; end if;
  r_test := r_test || 'Garde : changer le rappel visé de son « Pas aujourd''hui »'::text; r_att := r_att || 'rappel inchangé'::text; r_obt := r_obt || res;

  -- 71. Garde : annuler son « Pas aujourd'hui »
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = now() where id = j1;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Garde : annuler son « Pas aujourd''hui »'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

  -- 72. Parent : « Pas aujourd'hui » refait après annulation
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data, id) values (hh, b, 'rappel_saute', now(), jsonb_build_object('reminder_id', rem), j2);
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Parent : « Pas aujourd''hui » refait après annulation'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

  -- 73. Garde : annuler le « Pas aujourd'hui » du parent
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = now() where id = j2;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  if res = 'accepté' then select case when deleted_at is null then 'reste actif' else 'ANNULÉ' end into res from public.events where id = j2; end if;
  r_test := r_test || 'Garde : annuler le « Pas aujourd''hui » du parent'::text; r_att := r_att || 'reste actif'::text; r_obt := r_obt || res;

  -- 74. Parent : transformer une couche en « Pas aujourd'hui »
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data, id) values (hh, b, 'couche', now(), '{"pipi":true,"caca":false}', c_a); update public.events set type = 'rappel_saute', data = jsonb_build_object('reminder_id', rem) where id = c_a;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  if res = 'accepté' then select case when type = 'couche' then 'reste une couche' else 'type = ' || type end into res from public.events where id = c_a; end if;
  r_test := r_test || 'Parent : transformer une couche en « Pas aujourd''hui »'::text; r_att := r_att || 'reste une couche'::text; r_obt := r_obt || res;

  -- 75. Température hors limites (46 °C)
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'temperature', now(), '{"celsius":46}');
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Température hors limites (46 °C)'::text; r_att := r_att || 'refusé (23514)'::text; r_obt := r_obt || res;

  -- 76. RDV sans catégorie, soin inconnu
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    begin insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'rdv', now(), '{"notes":"x"}'); res := 'rdv accepté'; exception when others then res := 'rdv ' || sqlstate; end;
    begin insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'soin', now(), '{"soin":"massage"}'); res := res || ', soin accepté'; exception when others then res := res || ', soin ' || sqlstate; end;
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'RDV sans catégorie, soin inconnu'::text; r_att := r_att || 'rdv 23514, soin 23514'::text; r_obt := r_obt || res;

  -- ======================= CROISSANCE (V2, bloc B) =======================
  -- events_croissance_check : forme des mesures (au moins une valeur, limites larges). Droits :
  -- règle générale (la garde ne change que le commentaire des saisies des autres).
  -- 77. Parent : pesée 3,450 kg
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data, id) values (hh, b, 'croissance', now(), '{"poids_g":3450}', m_p);
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Parent : pesée 3,450 kg'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

  -- 78. Garde : mesure complète (poids, taille, PC)
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data, id) values (hh, b, 'croissance', now(), '{"poids_g":3600,"taille_cm":52.5,"perimetre_cm":36}', m_g);
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Garde : mesure complète (poids, taille, PC)'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

  -- 79. Mesure vide, commentaire seul
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    begin insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'croissance', now(), '{}'); res := 'vide accepté'; exception when others then res := 'vide ' || sqlstate; end;
    begin insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'croissance', now(), '{"commentaire":"x"}'); res := res || ', commentaire seul accepté'; exception when others then res := res || ', commentaire seul ' || sqlstate; end;
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Mesure vide, commentaire seul'::text; r_att := r_att || 'vide 23514, commentaire seul 23514'::text; r_obt := r_obt || res;

  -- 80. Poids en texte, poids non entier
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    begin insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'croissance', now(), '{"poids_g":"3450"}'); res := 'texte accepté'; exception when others then res := 'texte ' || sqlstate; end;
    begin insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'croissance', now(), '{"poids_g":3450.5}'); res := res || ', non entier accepté'; exception when others then res := res || ', non entier ' || sqlstate; end;
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Poids en texte, poids non entier'::text; r_att := r_att || 'texte 23514, non entier 23514'::text; r_obt := r_obt || res;

  -- 81. Hors limites : poids 150 g, taille 200 cm, PC 90 cm
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    begin insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'croissance', now(), '{"poids_g":150}'); res := 'poids accepté'; exception when others then res := 'poids ' || sqlstate; end;
    begin insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'croissance', now(), '{"taille_cm":200}'); res := res || ', taille acceptée'; exception when others then res := res || ', taille ' || sqlstate; end;
    begin insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'croissance', now(), '{"perimetre_cm":90}'); res := res || ', PC accepté'; exception when others then res := res || ', PC ' || sqlstate; end;
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Hors limites : poids 150 g, taille 200 cm, PC 90 cm'::text; r_att := r_att || 'poids 23514, taille 23514, PC 23514'::text; r_obt := r_obt || res;

  -- 82. Garde : changer le poids de la pesée du parent
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = '{"poids_g":4000}' where id = m_p;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  if res = 'accepté' then select case when (data->>'poids_g')::int = 3450 then 'poids inchangé' else 'poids MODIFIÉ' end into res from public.events where id = m_p; end if;
  r_test := r_test || 'Garde : changer le poids de la pesée du parent'::text; r_att := r_att || 'poids inchangé'::text; r_obt := r_obt || res;

  -- 83. Garde : commenter la pesée du parent
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = data || '{"commentaire":"belle prise"}' where id = m_p;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  if res = 'accepté' then select case when data->>'commentaire' = 'belle prise' and (data->>'poids_g')::int = 3450 then 'commentaire posé, poids inchangé' else data::text end into res from public.events where id = m_p; end if;
  r_test := r_test || 'Garde : commenter la pesée du parent'::text; r_att := r_att || 'commentaire posé, poids inchangé'::text; r_obt := r_obt || res;

  -- 84. Garde : supprimer la pesée du parent
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = now() where id = m_p;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  if res = 'accepté' then select case when deleted_at is null then 'toujours présente' else 'SUPPRIMÉE' end into res from public.events where id = m_p; end if;
  r_test := r_test || 'Garde : supprimer la pesée du parent'::text; r_att := r_att || 'toujours présente'::text; r_obt := r_obt || res;

  -- 85. Garde : corriger sa propre mesure
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = '{"poids_g":3620,"taille_cm":52.5,"perimetre_cm":36}' where id = m_g;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  if res = 'accepté' then select case when (data->>'poids_g')::int = 3620 then 'modifiée' else 'NON modifiée' end into res from public.events where id = m_g; end if;
  r_test := r_test || 'Garde : corriger sa propre mesure'::text; r_att := r_att || 'modifiée'::text; r_obt := r_obt || res;

  -- 86. Parent : rendre sa pesée invalide (10 g)
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = '{"poids_g":10}' where id = m_p;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Parent : rendre sa pesée invalide (10 g)'::text; r_att := r_att || 'refusé (23514)'::text; r_obt := r_obt || res;

  -- 87. Parent : changer une couche en croissance (sans mesure)
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (household_id, baby_id, type, started_at, data, id) values (hh, b, 'couche', now(), '{"pipi":true,"caca":false}', c_b); update public.events set type = 'croissance' where id = c_b;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  r_test := r_test || 'Parent : changer une couche en croissance (sans mesure)'::text; r_att := r_att || 'refusé (23514)'::text; r_obt := r_obt || res;

  -- ======================= SOUVENIRS (V3, bloc E) =======================
  -- La garde ajoute des souvenirs (photo comprise) et ne modifie que les siens ; tout le monde
  -- commente, répond et réagit. Photos : bucket privé « souvenirs », chemin exact du souvenir,
  -- dépôt par son auteur ou un parent, lecture par le foyer, aucune suppression.
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  insert into public.events (id, household_id, baby_id, type, started_at, data, created_by)
    values (sv_c, hh, b, 'couche', now(), '{"pipi":true,"caca":false}', P);

  -- 88. Parent : souvenir avec titre, texte et photo
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
      set local role authenticated;
      insert into public.events (id, household_id, baby_id, type, started_at, data) values (sv_p, hh, b, 'souvenir', now(), jsonb_build_object('titre', 'Premier sourire', 'texte', 'Au réveil', 'photo_path', hh || '/' || sv_p || '.jpg'));
      res := 'accepté';
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
  r_test := r_test || 'Parent : souvenir avec titre, texte et photo'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

  -- 89. Garde : souvenir avec un titre seul
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
      set local role authenticated;
      insert into public.events (id, household_id, baby_id, type, started_at, data) values (sv_g, hh, b, 'souvenir', now(), '{"titre":"Premier bain chez Papi"}');
      res := 'accepté';
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
  r_test := r_test || 'Garde : souvenir avec un titre seul'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

  -- 90. Souvenir sans titre
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
      set local role authenticated;
      insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'souvenir', now(), '{"texte":"x"}');
      res := 'accepté';
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
  r_test := r_test || 'Souvenir sans titre'::text; r_att := r_att || 'refusé (23514)'::text; r_obt := r_obt || res;

  -- 91. Souvenir au titre vide
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
      set local role authenticated;
      insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'souvenir', now(), '{"titre":"   "}');
      res := 'accepté';
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
  r_test := r_test || 'Souvenir au titre vide'::text; r_att := r_att || 'refusé (23514)'::text; r_obt := r_obt || res;

  -- 92. Souvenir au titre de 101 caractères
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
      set local role authenticated;
      insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'souvenir', now(), jsonb_build_object('titre', repeat('a', 101)));
      res := 'accepté';
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
  r_test := r_test || 'Souvenir au titre de 101 caractères'::text; r_att := r_att || 'refusé (23514)'::text; r_obt := r_obt || res;

  -- 93. Souvenir au titre numérique
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
      set local role authenticated;
      insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'souvenir', now(), '{"titre":5}');
      res := 'accepté';
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
  r_test := r_test || 'Souvenir au titre numérique'::text; r_att := r_att || 'refusé (23514)'::text; r_obt := r_obt || res;

  -- 94. Souvenir au texte de 2001 caractères
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
      set local role authenticated;
      insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'souvenir', now(), jsonb_build_object('titre', 'x', 'texte', repeat('a', 2001)));
      res := 'accepté';
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
  r_test := r_test || 'Souvenir au texte de 2001 caractères'::text; r_att := r_att || 'refusé (23514)'::text; r_obt := r_obt || res;

  -- 95. Souvenir dont la photo est à un autre chemin
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
      set local role authenticated;
      insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'souvenir', now(), jsonb_build_object('titre', 'x', 'photo_path', hh || '/autre.jpg'));
      res := 'accepté';
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
  r_test := r_test || 'Souvenir dont la photo est à un autre chemin'::text; r_att := r_att || 'refusé (23514)'::text; r_obt := r_obt || res;

  -- 96. Hors foyer : souvenir dans le foyer
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', O, 'role', 'authenticated')::text, true);
      set local role authenticated;
      insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'souvenir', now(), '{"titre":"x"}');
      res := 'accepté';
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
  r_test := r_test || 'Hors foyer : souvenir dans le foyer'::text; r_att := r_att || 'refusé (42501)'::text; r_obt := r_obt || res;

  -- 97. Garde : changer le titre du souvenir du parent
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
      set local role authenticated;
      update public.events set data = data || '{"titre":"Changé"}' where id = sv_p;
      res := 'accepté';
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
    if res = 'accepté' then select case when data->>'titre' = 'Premier sourire' then 'titre inchangé' else 'MODIFIÉ' end into res from public.events where id = sv_p; end if;
  r_test := r_test || 'Garde : changer le titre du souvenir du parent'::text; r_att := r_att || 'titre inchangé'::text; r_obt := r_obt || res;

  -- 98. Garde : commenter le souvenir du parent
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
      set local role authenticated;
      update public.events set data = data || '{"commentaire":"Trop beau"}' where id = sv_p;
      res := 'accepté';
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
    if res = 'accepté' then select case when data->>'commentaire' = 'Trop beau' and data->>'titre' = 'Premier sourire' then 'commenté' else 'NON commenté' end into res from public.events where id = sv_p; end if;
  r_test := r_test || 'Garde : commenter le souvenir du parent'::text; r_att := r_att || 'commenté'::text; r_obt := r_obt || res;

  -- 99. Garde : répondre au souvenir du parent
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
      set local role authenticated;
      insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'reponse', now(), jsonb_build_object('cible', sv_p, 'texte', 'Magnifique'));
      res := 'accepté';
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
  r_test := r_test || 'Garde : répondre au souvenir du parent'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

  -- 100. Garde : réagir au souvenir du parent
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
      set local role authenticated;
      insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'reaction', now(), jsonb_build_object('cible', sv_p, 'emoji', '❤️'));
      res := 'accepté';
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
  r_test := r_test || 'Garde : réagir au souvenir du parent'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

  -- 101. Garde : supprimer le souvenir du parent
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
      set local role authenticated;
      update public.events set deleted_at = now() where id = sv_p;
      res := 'accepté';
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
    if res = 'accepté' then select case when deleted_at is null then 'toujours présent' else 'SUPPRIMÉ' end into res from public.events where id = sv_p; end if;
  r_test := r_test || 'Garde : supprimer le souvenir du parent'::text; r_att := r_att || 'toujours présent'::text; r_obt := r_obt || res;

  -- 102. Parent : corriger le souvenir de la garde
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
      set local role authenticated;
      update public.events set data = data || '{"texte":"Ajouté par Papa"}' where id = sv_g;
      res := 'accepté';
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
    if res = 'accepté' then select case when data->>'texte' = 'Ajouté par Papa' then 'modifié' else 'NON modifié' end into res from public.events where id = sv_g; end if;
  r_test := r_test || 'Parent : corriger le souvenir de la garde'::text; r_att := r_att || 'modifié'::text; r_obt := r_obt || res;

  -- 103. Garde : ajouter une photo à son souvenir (photo_path)
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
      set local role authenticated;
      update public.events set data = data || jsonb_build_object('photo_path', hh || '/' || sv_g || '.jpg') where id = sv_g;
      res := 'accepté';
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
    if res = 'accepté' then select case when data->>'photo_path' = hh || '/' || sv_g || '.jpg' then 'photo notée' else 'NON notée' end into res from public.events where id = sv_g; end if;
  r_test := r_test || 'Garde : ajouter une photo à son souvenir (photo_path)'::text; r_att := r_att || 'photo notée'::text; r_obt := r_obt || res;

  -- 104. Non-régression : note de la garde
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
      set local role authenticated;
      insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'note', now(), '{"texte":"ok","premiere_fois":false}');
      res := 'accepté';
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
  r_test := r_test || 'Non-régression : note de la garde'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

  -- 105. Non-régression : pesée du parent
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
      set local role authenticated;
      insert into public.events (household_id, baby_id, type, started_at, data) values (hh, b, 'croissance', now(), '{"poids_g":3450}');
      res := 'accepté';
    exception when others then res := 'refusé (' || sqlstate || ')';
    end;
    reset role;
  r_test := r_test || 'Non-régression : pesée du parent'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

  -- Photos : tout ce sous-bloc est annulé à la fin (exception P0001) : aucun fichier ne reste.
  begin
    -- 106. Garde : déposer la photo de son souvenir
      begin
        perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
        set local role authenticated;
        insert into storage.objects (bucket_id, name) values ('souvenirs', hh || '/' || sv_g || '.jpg');
        res := 'accepté';
      exception when others then res := 'refusé (' || sqlstate || ')';
      end;
      reset role;
    r_test := r_test || 'Garde : déposer la photo de son souvenir'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

    -- 107. Garde : déposer la vignette de son souvenir
      begin
        perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
        set local role authenticated;
        insert into storage.objects (bucket_id, name) values ('souvenirs', hh || '/' || sv_g || '_mini.jpg');
        res := 'accepté';
      exception when others then res := 'refusé (' || sqlstate || ')';
      end;
      reset role;
    r_test := r_test || 'Garde : déposer la vignette de son souvenir'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

    -- 108. Garde : déposer la photo du souvenir du parent
      begin
        perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
        set local role authenticated;
        insert into storage.objects (bucket_id, name) values ('souvenirs', hh || '/' || sv_p || '.jpg');
        res := 'accepté';
      exception when others then res := 'refusé (' || sqlstate || ')';
      end;
      reset role;
    r_test := r_test || 'Garde : déposer la photo du souvenir du parent'::text; r_att := r_att || 'refusé (42501)'::text; r_obt := r_obt || res;

    -- 109. Parent : déposer la photo de son souvenir
      begin
        perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
        set local role authenticated;
        insert into storage.objects (bucket_id, name) values ('souvenirs', hh || '/' || sv_p || '.jpg');
        res := 'accepté';
      exception when others then res := 'refusé (' || sqlstate || ')';
      end;
      reset role;
    r_test := r_test || 'Parent : déposer la photo de son souvenir'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

    -- 110. Garde : remplacer la photo de son souvenir
      begin
        perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
        set local role authenticated;
        update storage.objects set metadata = '{"v":2}' where bucket_id = 'souvenirs' and name = hh || '/' || sv_g || '.jpg';
        get diagnostics nb = row_count;
        res := '' || nb || ' remplacée(s)';
      exception when others then res := 'refusé (' || sqlstate || ')';
      end;
      reset role;
    r_test := r_test || 'Garde : remplacer la photo de son souvenir'::text; r_att := r_att || '1 remplacée(s)'::text; r_obt := r_obt || res;

    -- 111. Garde : remplacer la photo du parent
      begin
        perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
        set local role authenticated;
        update storage.objects set metadata = '{"v":2}' where bucket_id = 'souvenirs' and name = hh || '/' || sv_p || '.jpg';
        get diagnostics nb = row_count;
        res := '' || nb || ' remplacée(s)';
      exception when others then res := 'refusé (' || sqlstate || ')';
      end;
      reset role;
    r_test := r_test || 'Garde : remplacer la photo du parent'::text; r_att := r_att || '0 remplacée(s)'::text; r_obt := r_obt || res;

    -- 112. Parent : remplacer la photo de la garde
      begin
        perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
        set local role authenticated;
        update storage.objects set metadata = '{"v":3}' where bucket_id = 'souvenirs' and name = hh || '/' || sv_g || '.jpg';
        get diagnostics nb = row_count;
        res := '' || nb || ' remplacée(s)';
      exception when others then res := 'refusé (' || sqlstate || ')';
      end;
      reset role;
    r_test := r_test || 'Parent : remplacer la photo de la garde'::text; r_att := r_att || '1 remplacée(s)'::text; r_obt := r_obt || res;

    -- 113. Garde : lire les photos de souvenirs du foyer
      begin
        perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
        set local role authenticated;
        select count(*) into nb from storage.objects where bucket_id = 'souvenirs';
        res := 'lit ' || nb || '';
      exception when others then res := 'refusé (' || sqlstate || ')';
      end;
      reset role;
    r_test := r_test || 'Garde : lire les photos de souvenirs du foyer'::text; r_att := r_att || 'lit 3'::text; r_obt := r_obt || res;

    -- 114. Hors foyer : lire les photos de souvenirs
      begin
        perform set_config('request.jwt.claims', json_build_object('sub', O, 'role', 'authenticated')::text, true);
        set local role authenticated;
        select count(*) into nb from storage.objects where bucket_id = 'souvenirs';
        res := 'lit ' || nb || '';
      exception when others then res := 'refusé (' || sqlstate || ')';
      end;
      reset role;
    r_test := r_test || 'Hors foyer : lire les photos de souvenirs'::text; r_att := r_att || 'lit 0'::text; r_obt := r_obt || res;

    -- 115. Parent : photo au chemin d'une couche
      begin
        perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
        set local role authenticated;
        insert into storage.objects (bucket_id, name) values ('souvenirs', hh || '/' || sv_c || '.jpg');
        res := 'accepté';
      exception when others then res := 'refusé (' || sqlstate || ')';
      end;
      reset role;
    r_test := r_test || 'Parent : photo au chemin d''une couche'::text; r_att := r_att || 'refusé (42501)'::text; r_obt := r_obt || res;

    -- 116. Parent : photo à un chemin inventé
      begin
        perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
        set local role authenticated;
        insert into storage.objects (bucket_id, name) values ('souvenirs', hh || '/autre.jpg');
        res := 'accepté';
      exception when others then res := 'refusé (' || sqlstate || ')';
      end;
      reset role;
    r_test := r_test || 'Parent : photo à un chemin inventé'::text; r_att := r_att || 'refusé (42501)'::text; r_obt := r_obt || res;

    -- 117. Parent : photo sous le dossier d'un autre foyer
      begin
        perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
        set local role authenticated;
        insert into storage.objects (bucket_id, name) values ('souvenirs', gen_random_uuid() || '/' || sv_p || '_mini.jpg');
        res := 'accepté';
      exception when others then res := 'refusé (' || sqlstate || ')';
      end;
      reset role;
    r_test := r_test || 'Parent : photo sous le dossier d''un autre foyer'::text; r_att := r_att || 'refusé (42501)'::text; r_obt := r_obt || res;

    -- 118. Garde : supprimer la photo de son souvenir (SQL direct)
      begin
        perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
        set local role authenticated;
        delete from storage.objects where bucket_id = 'souvenirs' and name = hh || '/' || sv_g || '.jpg';
        get diagnostics nb = row_count;
        res := '' || nb || ' supprimée(s)';
      exception when others then res := 'refusé (' || sqlstate || ')';
      end;
      reset role;
    r_test := r_test || 'Garde : supprimer la photo de son souvenir (SQL direct)'::text; r_att := r_att || 'refusé (42501)'::text; r_obt := r_obt || res;

    -- 119. Parent : photo d’un souvenir supprimé
      begin
        perform set_config('request.jwt.claims', json_build_object('sub', P, 'role', 'authenticated')::text, true);
        set local role authenticated;
        update public.events set deleted_at = now() where id = sv_p; insert into storage.objects (bucket_id, name) values ('souvenirs', hh || '/' || sv_p || '_mini.jpg');
        res := 'accepté';
      exception when others then res := 'refusé (' || sqlstate || ')';
      end;
      reset role;
    r_test := r_test || 'Parent : photo d’un souvenir supprimé'::text; r_att := r_att || 'refusé (42501)'::text; r_obt := r_obt || res;

    -- 120. Non-régression : la garde ne dépose pas la photo du bébé
      begin
        perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
        set local role authenticated;
        insert into storage.objects (bucket_id, name) values ('avatars', hh || '/' || b || '.jpg');
        res := 'accepté';
      exception when others then res := 'refusé (' || sqlstate || ')';
      end;
      reset role;
    r_test := r_test || 'Non-régression : la garde ne dépose pas la photo du bébé'::text; r_att := r_att || 'refusé (42501)'::text; r_obt := r_obt || res;

    raise exception 'annulation du bloc photos de souvenirs' using errcode = 'P0001';
  exception when sqlstate 'P0001' then null;
  end;
  reset role;

  -- ======================= CASCADE (suppression douce) =======================
  -- Supprimer une saisie retire ses réveils, réponses et réactions (quel qu'en soit l'auteur) ;
  -- « Annuler » remet exactement ce que la suppression a retiré. Le tout est vérifié dans une
  -- seule transaction (now() constant) : la réaction « retirée avant » porte une heure explicite.
  reset role;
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

  -- 121. Parent : supprimer son sommeil retire le réveil de la garde et sa réaction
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
  r_test := r_test || 'Parent : supprimer son sommeil retire le réveil de la garde et sa réaction'::text; r_att := r_att || 'réveil et réaction retirés'::text; r_obt := r_obt || res;

  -- 122. Parent : Annuler remet le sommeil, le réveil et la réaction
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
  r_test := r_test || 'Parent : Annuler remet le sommeil, le réveil et la réaction'::text; r_att := r_att || 'tout est revenu'::text; r_obt := r_obt || res;

  -- 123. Garde : supprimer sa note retire la réponse et la réaction du parent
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
  r_test := r_test || 'Garde : supprimer sa note retire la réponse et la réaction du parent'::text; r_att := r_att || 'réponse et réaction retirées'::text; r_obt := r_obt || res;

  -- 124. Cascade : updated_at posé sur les lignes retirées (sync delta)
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
  r_test := r_test || 'Cascade : updated_at posé sur les lignes retirées (sync delta)'::text; r_att := r_att || 'updated_at = now()'::text; r_obt := r_obt || res;

  -- 125. Cascade : une réaction retirée avant, à part, n’est pas touchée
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
  r_test := r_test || 'Cascade : une réaction retirée avant, à part, n’est pas touchée'::text; r_att := r_att || 'inchangée'::text; r_obt := r_obt || res;

  -- 126. Garde : Annuler remet la réponse et la réaction, pas celle retirée avant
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
  r_test := r_test || 'Garde : Annuler remet la réponse et la réaction, pas celle retirée avant'::text; r_att := r_att || 'remises, l’ancienne non'::text; r_obt := r_obt || res;

  -- 127. Garde : imiter l’heure d’une réaction retirée ne la fait pas revivre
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
  r_test := r_test || 'Garde : imiter l’heure d’une réaction retirée ne la fait pas revivre'::text; r_att := r_att || 'reste retirée'::text; r_obt := r_obt || res;

  -- 128. Garde : supprimer la note du parent (neutralisé) : rien en cascade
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
  r_test := r_test || 'Garde : supprimer la note du parent (neutralisé) : rien en cascade'::text; r_att := r_att || 'note et réponse intactes'::text; r_obt := r_obt || res;

  -- 129. Garde : retirer directement la réponse du parent
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set deleted_at = now() where id = cs_rep;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  r_test := r_test || 'Garde : retirer directement la réponse du parent'::text; r_att := r_att || 'refusé (42501)'::text; r_obt := r_obt || res;

  -- 130. Garde : modifier le texte de la réponse du parent
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.events set data = data || '{"texte":"x"}' where id = cs_rep;
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  r_test := r_test || 'Garde : modifier le texte de la réponse du parent'::text; r_att := r_att || 'refusé (42501)'::text; r_obt := r_obt || res;

  -- 131. Parent : supprimer sa note retire la réponse et la réaction de la garde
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
  r_test := r_test || 'Parent : supprimer sa note retire la réponse et la réaction de la garde'::text; r_att := r_att || 'retirées'::text; r_obt := r_obt || res;

  -- 132. Garde : réagir ❤️ de nouveau pendant que la note est supprimée
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.events (id, household_id, baby_id, type, started_at, data) values (cs_reag2, hh, cb, 'reaction', now(), jsonb_build_object('cible', cs_n2, 'emoji', '❤️'));
    res := 'accepté';
  exception when others then res := 'refusé (' || sqlstate || ')';
  end;
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  r_test := r_test || 'Garde : réagir ❤️ de nouveau pendant que la note est supprimée'::text; r_att := r_att || 'accepté'::text; r_obt := r_obt || res;

  -- 133. Parent : Annuler sa note, la nouvelle ❤️ de la garde garde sa place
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
  r_test := r_test || 'Parent : Annuler sa note, la nouvelle ❤️ de la garde garde sa place'::text; r_att := r_att || 'accepté, une seule ❤️'::text; r_obt := r_obt || res;

  -- 134. Garde : supprimer sa propre réponse (seule, sans cascade)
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
  r_test := r_test || 'Garde : supprimer sa propre réponse (seule, sans cascade)'::text; r_att := r_att || 'retirée'::text; r_obt := r_obt || res;

  -- 135. Non-régression : la garde termine le sommeil en cours du parent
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
  r_test := r_test || 'Non-régression : la garde termine le sommeil en cours du parent'::text; r_att := r_att || 'terminé'::text; r_obt := r_obt || res;

  -- 136. Non-régression : la garde ne supprime pas le sommeil du parent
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
  r_test := r_test || 'Non-régression : la garde ne supprime pas le sommeil du parent'::text; r_att := r_att || 'toujours présent'::text; r_obt := r_obt || res;

  -- 137. Non-régression : la garde retire le réveil ouvert qu’elle pilote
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
  r_test := r_test || 'Non-régression : la garde retire le réveil ouvert qu’elle pilote'::text; r_att := r_att || 'retiré'::text; r_obt := r_obt || res;

  -- ======================= SOUVENIRS À PLUSIEURS PHOTOS (138 à 174) =======================
  -- Exige la migration 20261226_souvenirs_photos. Même liste que son essai à blanc : un tableau
  -- [ rôle | test | ordre SQL | lecture du résultat, ou '' | attendu ], tout annulé à la fin.
  begin
    insert into public.events (id, household_id, baby_id, type, started_at, data, created_by)
      values (ph_c, hh, b, 'couche', now(), '{"pipi":true,"caca":false}', P);
    foreach t slice 1 in array array[
    -- [ rôle | test | ordre SQL | lecture du résultat (en postgres), ou '' | attendu ]
    -- {p} {g} {a} : souvenirs du parent, de la garde, ancien format ; {x} {y} : photos ; {f} : {id, v} valide
    ['P', 'Parent : souvenir avec 3 photos, 2 légendées', $q$insert into public.events (id, household_id, baby_id, type, started_at, data) values ('{p}', '{hh}', '{b}', 'souvenir', now(), '{"titre":"Premier Noël","photos":[{"id":"{x}","legende":"Grand-père","v":"1"},{"id":"{y}","legende":"Tata","v":"1"},{f}]}')$q$, '', 'accepté'],
    ['G', 'Garde : souvenir avec une photo légendée', $q$insert into public.events (id, household_id, baby_id, type, started_at, data) values ('{g}', '{hh}', '{b}', 'souvenir', now(), '{"titre":"Au parc","photos":[{"id":"{x}","legende":"Papi 👴","v":"1"}]}')$q$, '', 'accepté'],
    ['P', 'Ancien format : une photo (photo_path) toujours acceptée', $q$insert into public.events (id, household_id, baby_id, type, started_at, data) values ('{a}', '{hh}', '{b}', 'souvenir', now(), '{"titre":"Premier bain","photo_path":"{hh}/{a}.jpg","photo_v":"1"}')$q$, '', 'accepté'],
    ['P', 'Ancien souvenir : légende et photos ajoutées, photo_path intact', $q$update public.events set data = data || '{"photo_legende":"Au lavabo","photos":[{f}]}' where id = '{a}'$q$, $q$select (data->>'photo_path' = '{hh}/{a}.jpg') || ' ' || jsonb_array_length(data->'photos') from public.events where id = '{a}'$q$, 'true 1'],
    ['P', '20 photos', $q$insert into public.events (household_id, baby_id, type, started_at, data) select '{hh}', '{b}', 'souvenir', now(), jsonb_build_object('titre', 'x', 'photos', jsonb_agg('{f}'::jsonb)) from generate_series(1, 20)$q$, '', 'accepté'],
    ['P', '21 photos', $q$insert into public.events (household_id, baby_id, type, started_at, data) select '{hh}', '{b}', 'souvenir', now(), jsonb_build_object('titre', 'x', 'photos', jsonb_agg('{f}'::jsonb)) from generate_series(1, 21)$q$, '', 'refusé (23514)'],
    ['P', 'Légende de 100 caractères', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), jsonb_build_object('titre', 'x', 'photos', jsonb_build_array('{f}'::jsonb || jsonb_build_object('legende', repeat('é', 100)))))$q$, '', 'accepté'],
    ['P', 'Légende de 101 caractères', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), jsonb_build_object('titre', 'x', 'photos', jsonb_build_array('{f}'::jsonb || jsonb_build_object('legende', repeat('é', 101)))))$q$, '', 'refusé (23514)'],
    ['P', 'Légende de l''ancienne photo : 101 caractères', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), jsonb_build_object('titre', 'x', 'photo_legende', repeat('é', 101)))$q$, '', 'refusé (23514)'],
    ['P', 'Légende null, liste vide, photos null', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{"id":"{x}","v":"1","legende":null}]}'), ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[]}'), ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":null}')$q$, '', 'accepté'],
    ['P', 'Photos : pas un tableau', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":{f}}')$q$, '', 'refusé (23514)'],
    ['P', 'Photos : tableau imbriqué', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[[{f}]]}')$q$, '', 'refusé (23514)'],
    ['P', 'Photos : un texte au milieu des photos', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{f},"x"]}')$q$, '', 'refusé (23514)'],
    ['P', 'Photo sans id', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{f},{"v":"1"}]}')$q$, '', 'refusé (23514)'],
    ['P', 'Photo : id qui n''est pas un UUID', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{"id":"../{x}","v":"1"}]}')$q$, '', 'refusé (23514)'],
    ['P', 'Photo sans v', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{"id":"{x}"}]}')$q$, '', 'refusé (23514)'],
    ['P', 'Photo : v en nombre', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{"id":"{x}","v":1}]}')$q$, '', 'refusé (23514)'],
    ['P', 'Photo : légende en nombre', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{"id":"{x}","v":"1","legende":5}]}')$q$, '', 'refusé (23514)'],
    ['G', 'Garde : ajouter une photo au souvenir du parent', $q$update public.events set data = jsonb_set(data, '{photos,3}', '{f}') where id = '{p}'$q$, $q$select jsonb_array_length(data->'photos')::text from public.events where id = '{p}'$q$, '3'],
    ['G', 'Garde : changer une légende du souvenir du parent', $q$update public.events set data = jsonb_set(data, '{photos,0,legende}', '"Changée"') where id = '{p}'$q$, $q$select data->'photos'->0->>'legende' from public.events where id = '{p}'$q$, 'Grand-père'],
    ['G', 'Garde : ajouter une photo à son souvenir', $q$update public.events set data = jsonb_set(data, '{photos,1}', '{f}') where id = '{g}'$q$, $q$select jsonb_array_length(data->'photos')::text from public.events where id = '{g}'$q$, '2'],
    ['P', 'Parent : légender une photo du souvenir de la garde', $q$update public.events set data = jsonb_set(data, '{photos,0,legende}', '"Papi"') where id = '{g}'$q$, $q$select data->'photos'->0->>'legende' from public.events where id = '{g}'$q$, 'Papi'],
    ['G', 'Garde : déposer une photo de son souvenir et sa vignette', $q$insert into storage.objects (bucket_id, name) values ('souvenirs', '{hh}/{g}_{x}.jpg'), ('souvenirs', '{hh}/{g}_{x}_mini.jpg')$q$, '', 'accepté'],
    ['G', 'Garde : déposer une photo du souvenir du parent', $q$insert into storage.objects (bucket_id, name) values ('souvenirs', '{hh}/{p}_{x}.jpg')$q$, '', 'refusé (42501)'],
    ['P', 'Parent : déposer deux photos de son souvenir', $q$insert into storage.objects (bucket_id, name) values ('souvenirs', '{hh}/{p}_{x}.jpg'), ('souvenirs', '{hh}/{p}_{y}.jpg')$q$, '', 'accepté'],
    ['P', 'Parent : déposer une photo du souvenir de la garde', $q$insert into storage.objects (bucket_id, name) values ('souvenirs', '{hh}/{g}_{y}.jpg')$q$, '', 'accepté'],
    ['P', 'Ancien nom de fichier : photo et vignette toujours acceptées', $q$insert into storage.objects (bucket_id, name) values ('souvenirs', '{hh}/{a}.jpg'), ('souvenirs', '{hh}/{a}_mini.jpg')$q$, '', 'accepté'],
    ['G', 'Garde : remplacer une photo de son souvenir', $q$update storage.objects set metadata = '{"par":"garde"}' where name = '{hh}/{g}_{x}.jpg'$q$, $q$select coalesce(metadata->>'par', 'inchangée') from storage.objects where name = '{hh}/{g}_{x}.jpg'$q$, 'garde'],
    ['G', 'Garde : remplacer une photo du souvenir du parent', $q$update storage.objects set metadata = '{"par":"garde"}' where name = '{hh}/{p}_{x}.jpg'$q$, $q$select coalesce(metadata->>'par', 'inchangée') from storage.objects where name = '{hh}/{p}_{x}.jpg'$q$, 'inchangée'],
    ['G', 'Garde : lire toutes les photos du foyer', $q$select set_config('verif.lu', count(*)::text, true) from storage.objects where bucket_id = 'souvenirs'$q$, $q$select current_setting('verif.lu')$q$, '7'],
    ['O', 'Hors foyer : lire les photos', $q$select set_config('verif.lu', count(*)::text, true) from storage.objects where bucket_id = 'souvenirs'$q$, $q$select current_setting('verif.lu')$q$, '0'],
    ['O', 'Hors foyer : déposer une photo', $q$insert into storage.objects (bucket_id, name) values ('souvenirs', '{hh}/{p}_{hh}.jpg')$q$, '', 'refusé (42501)'],
    ['P', 'Nom : id de photo qui n''est pas un UUID', $q$insert into storage.objects (bucket_id, name) values ('souvenirs', '{hh}/{p}_x.jpg')$q$, '', 'refusé (42501)'],
    ['P', 'Nom : suffixe en trop', $q$insert into storage.objects (bucket_id, name) values ('souvenirs', '{hh}/{p}_{x}_{y}.jpg')$q$, '', 'refusé (42501)'],
    ['P', 'Nom : dossier d''un autre foyer', $q$insert into storage.objects (bucket_id, name) values ('souvenirs', '{x}/{p}_{x}.jpg')$q$, '', 'refusé (42501)'],
    ['P', 'Nom : une couche n''est pas un souvenir', $q$insert into storage.objects (bucket_id, name) values ('souvenirs', '{hh}/{c}_{x}.jpg')$q$, '', 'refusé (42501)'],
    ['P', 'Parent : supprimer son souvenir, puis y déposer une photo', $q$do $d$ begin update public.events set deleted_at = now() where id = '{p}'; insert into storage.objects (bucket_id, name) values ('souvenirs', '{hh}/{p}_{b}.jpg'); end $d$$q$, '', 'refusé (42501)']
    ]::text[] loop
      begin
        perform set_config('request.jwt.claims', json_build_object('sub', case t[1] when 'P' then P when 'G' then G else O end, 'role', 'authenticated')::text, true);
        set local role authenticated;
        execute replace(replace(replace(replace(replace(replace(replace(replace(replace(t[3],
          '{hh}', hh::text), '{b}', b::text), '{p}', ph_p::text), '{g}', ph_g::text), '{a}', ph_a::text), '{c}', ph_c::text),
          '{x}', ph_x::text), '{y}', ph_y::text), '{f}', '{"id":"' || gen_random_uuid() || '","v":"2026-12-26T10:00:00.000Z"}');
        res := 'accepté';
      exception when others then res := 'refusé (' || sqlstate || ')';
      end;
      reset role;
      if res = 'accepté' and t[4] <> '' then execute replace(replace(replace(replace(replace(replace(replace(replace(replace(t[4],
          '{hh}', hh::text), '{b}', b::text), '{p}', ph_p::text), '{g}', ph_g::text), '{a}', ph_a::text), '{c}', ph_c::text),
          '{x}', ph_x::text), '{y}', ph_y::text), '{f}', '{"id":"' || gen_random_uuid() || '","v":"2026-12-26T10:00:00.000Z"}') into res; end if;
      r_test := r_test || t[2]; r_att := r_att || t[5]; r_obt := r_obt || coalesce(res, 'null');
    end loop;
    raise exception 'annulation des souvenirs à plusieurs photos' using errcode = 'P0001';
  exception when sqlstate 'P0001' then null;
  end;
  reset role;

  -- ======================= VIDÉOS DES SOUVENIRS (175 à 214) =======================
  -- Exige la migration 20261227_souvenirs_videos. Même liste que son essai à blanc, tout annulé à la fin.
  begin
    insert into public.events (id, household_id, baby_id, type, started_at, data, created_by)
      values (vi_c, hh, b, 'couche', now(), '{"pipi":true,"caca":false}', P);
    foreach t slice 1 in array array[
    -- [ rôle | test | ordre SQL | lecture du résultat (en postgres), ou '' | attendu ]
    -- {p} {g} {a} : souvenirs du parent, de la garde, ancien format ; {x} {y} : photos ou vidéos ;
    -- {f} : une photo valide ; {v} : une vidéo valide
    ['P', 'Parent : souvenir avec une photo et deux vidéos', $q$insert into public.events (id, household_id, baby_id, type, started_at, data) values ('{p}', '{hh}', '{b}', 'souvenir', now(), '{"titre":"Premiers pas","photos":[{"id":"{x}","legende":"Avant","v":"1"},{"id":"{y}","type":"video","duree":8.3,"legende":"Trois pas !","v":"1"},{v}]}')$q$, '', 'accepté'],
    ['G', 'Garde : souvenir avec une vidéo, choisie en couverture', $q$insert into public.events (id, household_id, baby_id, type, started_at, data) values ('{g}', '{hh}', '{b}', 'souvenir', now(), '{"titre":"Au parc","photos":[{f},{"id":"{x}","type":"video","duree":10,"v":"1"}],"couverture":"{x}"}')$q$, '', 'accepté'],
    ['P', 'Ancien format : une photo (photo_path) toujours acceptée', $q$insert into public.events (id, household_id, baby_id, type, started_at, data) values ('{a}', '{hh}', '{b}', 'souvenir', now(), '{"titre":"Premier bain","photo_path":"{hh}/{a}.jpg","photo_v":"1"}')$q$, '', 'accepté'],
    ['P', 'Ancien souvenir : une vidéo ajoutée, photo_path intact', $q$update public.events set data = data || '{"photos":[{v}]}' where id = '{a}'$q$, $q$select (data->>'photo_path' = '{hh}/{a}.jpg') || ' ' || (data->'photos'->0->>'type') from public.events where id = '{a}'$q$, 'true video'],
    ['P', 'Photos seules : 20, comme avant', $q$insert into public.events (household_id, baby_id, type, started_at, data) select '{hh}', '{b}', 'souvenir', now(), jsonb_build_object('titre', 'x', 'photos', jsonb_agg('{f}'::jsonb)) from generate_series(1, 20)$q$, '', 'accepté'],
    ['P', '5 vidéos', $q$insert into public.events (household_id, baby_id, type, started_at, data) select '{hh}', '{b}', 'souvenir', now(), jsonb_build_object('titre', 'x', 'photos', jsonb_agg('{v}'::jsonb)) from generate_series(1, 5)$q$, '', 'accepté'],
    ['P', '6 vidéos', $q$insert into public.events (household_id, baby_id, type, started_at, data) select '{hh}', '{b}', 'souvenir', now(), jsonb_build_object('titre', 'x', 'photos', jsonb_agg('{v}'::jsonb)) from generate_series(1, 6)$q$, '', 'refusé (23514)'],
    ['P', '15 photos et 5 vidéos', $q$insert into public.events (household_id, baby_id, type, started_at, data) select '{hh}', '{b}', 'souvenir', now(), jsonb_build_object('titre', 'x', 'photos', jsonb_agg(case when k <= 5 then '{v}'::jsonb else '{f}'::jsonb end)) from generate_series(1, 20) k$q$, '', 'accepté'],
    ['P', '16 photos et 5 vidéos : 21 éléments', $q$insert into public.events (household_id, baby_id, type, started_at, data) select '{hh}', '{b}', 'souvenir', now(), jsonb_build_object('titre', 'x', 'photos', jsonb_agg(case when k <= 5 then '{v}'::jsonb else '{f}'::jsonb end)) from generate_series(1, 21) k$q$, '', 'refusé (23514)'],
    ['P', 'Vidéo sans durée', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{f},{"id":"{x}","type":"video","v":"1"}]}')$q$, '', 'refusé (23514)'],
    ['P', 'Vidéo : durée en texte', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{"id":"{x}","type":"video","duree":"8","v":"1"}]}')$q$, '', 'refusé (23514)'],
    ['P', 'Vidéo : durée nulle (0)', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{"id":"{x}","type":"video","duree":0,"v":"1"}]}')$q$, '', 'refusé (23514)'],
    ['P', 'Vidéo : 11,5 secondes', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{"id":"{x}","type":"video","duree":11.5,"v":"1"}]}')$q$, '', 'refusé (23514)'],
    ['P', 'Type inconnu', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{"id":"{x}","type":"son","duree":8,"v":"1"}]}')$q$, '', 'refusé (23514)'],
    ['P', 'Type null', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{"id":"{x}","type":null,"duree":8,"v":"1"}]}')$q$, '', 'refusé (23514)'],
    ['P', 'Type dans un tableau : ["video"]', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{"id":"{x}","type":["video"],"duree":8,"v":"1"}]}')$q$, '', 'refusé (23514)'],
    ['P', 'Vidéo sans id', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), '{"titre":"x","photos":[{"type":"video","duree":8,"v":"1"}]}')$q$, '', 'refusé (23514)'],
    ['P', 'Vidéo : légende de 101 caractères', $q$insert into public.events (household_id, baby_id, type, started_at, data) values ('{hh}', '{b}', 'souvenir', now(), jsonb_build_object('titre', 'x', 'photos', jsonb_build_array('{v}'::jsonb || jsonb_build_object('legende', repeat('é', 101)))))$q$, '', 'refusé (23514)'],
    ['G', 'Garde : ajouter une vidéo au souvenir du parent', $q$update public.events set data = jsonb_set(data, '{photos,3}', '{v}') where id = '{p}'$q$, $q$select jsonb_array_length(data->'photos')::text from public.events where id = '{p}'$q$, '3'],
    ['P', 'Parent : légender la vidéo de la garde', $q$update public.events set data = jsonb_set(data, '{photos,1,legende}', '"Papi"') where id = '{g}'$q$, $q$select (data->'photos'->1->>'legende') || ' ' || (data->'photos'->1->>'duree') from public.events where id = '{g}'$q$, 'Papi 10'],
    ['P', 'Bucket : privé, MP4 seulement, 6 Mo', $q$select 1$q$, $q$select public || ' ' || file_size_limit || ' ' || allowed_mime_types::text from storage.buckets where id = 'souvenirs-videos'$q$, 'false 6291456 {video/mp4}'],
    ['G', 'Garde : déposer la vidéo de son souvenir', $q$insert into storage.objects (bucket_id, name) values ('souvenirs-videos', '{hh}/{g}_{x}.mp4')$q$, '', 'accepté'],
    ['G', 'Garde : déposer sa vignette, avec celles des photos', $q$insert into storage.objects (bucket_id, name) values ('souvenirs', '{hh}/{g}_{x}_mini.jpg')$q$, '', 'accepté'],
    ['G', 'Garde : déposer une vidéo dans le souvenir du parent', $q$insert into storage.objects (bucket_id, name) values ('souvenirs-videos', '{hh}/{p}_{x}.mp4')$q$, '', 'refusé (42501)'],
    ['P', 'Parent : déposer une vidéo dans son souvenir', $q$insert into storage.objects (bucket_id, name) values ('souvenirs-videos', '{hh}/{p}_{y}.mp4')$q$, '', 'accepté'],
    ['P', 'Parent : déposer une vidéo dans le souvenir de la garde', $q$insert into storage.objects (bucket_id, name) values ('souvenirs-videos', '{hh}/{g}_{y}.mp4')$q$, '', 'accepté'],
    ['G', 'Garde : remplacer la vidéo de son souvenir', $q$update storage.objects set metadata = '{"par":"garde"}' where bucket_id = 'souvenirs-videos' and name = '{hh}/{g}_{x}.mp4'$q$, $q$select coalesce(metadata->>'par', 'inchangée') from storage.objects where bucket_id = 'souvenirs-videos' and name = '{hh}/{g}_{x}.mp4'$q$, 'garde'],
    ['G', 'Garde : remplacer la vidéo du parent', $q$update storage.objects set metadata = '{"par":"garde"}' where bucket_id = 'souvenirs-videos' and name = '{hh}/{p}_{y}.mp4'$q$, $q$select coalesce(metadata->>'par', 'inchangée') from storage.objects where bucket_id = 'souvenirs-videos' and name = '{hh}/{p}_{y}.mp4'$q$, 'inchangée'],
    ['G', 'Garde : lire toutes les vidéos du foyer', $q$select set_config('verif.lu', count(*)::text, true) from storage.objects where bucket_id = 'souvenirs-videos'$q$, $q$select current_setting('verif.lu')$q$, '3'],
    ['O', 'Hors foyer : lire les vidéos', $q$select set_config('verif.lu', count(*)::text, true) from storage.objects where bucket_id = 'souvenirs-videos'$q$, $q$select current_setting('verif.lu')$q$, '0'],
    ['O', 'Hors foyer : déposer une vidéo', $q$insert into storage.objects (bucket_id, name) values ('souvenirs-videos', '{hh}/{p}_{hh}.mp4')$q$, '', 'refusé (42501)'],
    ['G', 'Garde : supprimer la vidéo de son souvenir (SQL direct)', $q$delete from storage.objects where bucket_id = 'souvenirs-videos' and name = '{hh}/{g}_{x}.mp4'$q$, '', 'refusé (42501)'],
    ['P', 'Nom : vidéo dans le bucket des photos', $q$insert into storage.objects (bucket_id, name) values ('souvenirs', '{hh}/{p}_{x}.mp4')$q$, '', 'refusé (42501)'],
    ['P', 'Nom : photo dans le bucket des vidéos', $q$insert into storage.objects (bucket_id, name) values ('souvenirs-videos', '{hh}/{p}_{x}.jpg')$q$, '', 'refusé (42501)'],
    ['P', 'Nom : sans id de vidéo', $q$insert into storage.objects (bucket_id, name) values ('souvenirs-videos', '{hh}/{p}.mp4')$q$, '', 'refusé (42501)'],
    ['P', 'Nom : suffixe en trop', $q$insert into storage.objects (bucket_id, name) values ('souvenirs-videos', '{hh}/{p}_{x}_mini.mp4')$q$, '', 'refusé (42501)'],
    ['P', 'Nom : dossier d''un autre foyer', $q$insert into storage.objects (bucket_id, name) values ('souvenirs-videos', '{x}/{p}_{x}.mp4')$q$, '', 'refusé (42501)'],
    ['P', 'Nom : une couche n''est pas un souvenir', $q$insert into storage.objects (bucket_id, name) values ('souvenirs-videos', '{hh}/{c}_{x}.mp4')$q$, '', 'refusé (42501)'],
    ['P', 'Photos : dépôt inchangé (photo et vignette)', $q$insert into storage.objects (bucket_id, name) values ('souvenirs', '{hh}/{p}_{x}.jpg'), ('souvenirs', '{hh}/{p}_{x}_mini.jpg')$q$, '', 'accepté'],
    ['P', 'Parent : supprimer son souvenir, puis y déposer une vidéo', $q$do $d$ begin update public.events set deleted_at = now() where id = '{p}'; insert into storage.objects (bucket_id, name) values ('souvenirs-videos', '{hh}/{p}_{b}.mp4'); end $d$$q$, '', 'refusé (42501)']
    ]::text[] loop
      begin
        perform set_config('request.jwt.claims', json_build_object('sub', case t[1] when 'P' then P when 'G' then G else O end, 'role', 'authenticated')::text, true);
        set local role authenticated;
        execute replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(t[3], '{hh}', hh::text), '{b}', b::text), '{p}', vi_p::text), '{g}', vi_g::text), '{a}', vi_a::text), '{c}', vi_c::text), '{x}', vi_x::text), '{y}', vi_y::text), '{f}', '{"id":"' || gen_random_uuid() || '","v":"2026-12-27T10:00:00.000Z"}'), '{v}', '{"id":"' || gen_random_uuid() || '","type":"video","duree":8.3,"v":"2026-12-27T10:00:00.000Z"}');
        res := 'accepté';
      exception when others then res := 'refusé (' || sqlstate || ')';
      end;
      reset role;
      if res = 'accepté' and t[4] <> '' then execute replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(t[4], '{hh}', hh::text), '{b}', b::text), '{p}', vi_p::text), '{g}', vi_g::text), '{a}', vi_a::text), '{c}', vi_c::text), '{x}', vi_x::text), '{y}', vi_y::text), '{f}', '{"id":"' || gen_random_uuid() || '","v":"2026-12-27T10:00:00.000Z"}'), '{v}', '{"id":"' || gen_random_uuid() || '","type":"video","duree":8.3,"v":"2026-12-27T10:00:00.000Z"}') into res; end if;
      r_test := r_test || t[2]; r_att := r_att || t[5]; r_obt := r_obt || coalesce(res, 'null');
    end loop;
    raise exception 'annulation des vidéos de souvenirs' using errcode = 'P0001';
  exception when sqlstate 'P0001' then null;
  end;
  reset role;

  -- ---------- Notifications (migration 20261228_notifications) ----------
  -- Les tests de l'essai à blanc, dans deux foyers à part. Tout est annulé à la fin du bloc, appel pg_net compris.
  -- « length(endpoint) < 60 » : seulement les faux abonnements d'ici, jamais un vrai téléphone (adresse bien plus longue).
  declare
    hh uuid := gen_random_uuid(); b uuid := gen_random_uuid(); b3 uuid := gen_random_uuid();
    hh2 uuid := gen_random_uuid(); b2 uuid := gen_random_uuid();
    M uuid := gen_random_uuid(); ids jsonb; k text; x text;
  begin
    insert into public.households (id, name) values (hh, 'TEST notifications'), (hh2, 'TEST notifications 2');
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
      ['S', 'Même téléphone, deux comptes : une seule fois', '{RAZ}; #A P|d2|https://fcm.googleapis.com/fcm/send/partage', $q$select count(*) || ' dont ' || count(*) filter (where endpoint = 'https://fcm.googleapis.com/fcm/send/partage' or endpoint = 'https://fcm.googleapis.com/fcm/send/m2') || ' sur ce téléphone' from private.push_reserver('2027-03-10 08:00 Europe/Paris') where length(endpoint) < 60$q$, '2 dont 1 sur ce téléphone'],
      ['S', 'Membre retiré du foyer : plus rien', $q${RAZ}; delete from public.push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/partage'; delete from public.household_members where user_id = '{M}'$q$, '#R 2027-03-10 08:00', '1'],
      ['S', 'Parent devenu garde : plus rien', $q${RAZ}; insert into public.household_members values ('{hh}', '{M}', 'garde', 'Parent test 2')$q$, '#R 2027-03-10 08:00', '1'],
      ['S', '(redevenu parent)', $q$update public.household_members set role = 'parent' where user_id = '{M}'$q$, $q$select count(*)::text from public.push_subscriptions where household_id = '{hh}'$q$, '2'],
      ['S', 'Abonnement de garde déjà présent : ne reçoit rien', '{RAZ}; #A G|d3|https://fcm.googleapis.com/fcm/send/garde', $q$select count(*) || ' dont ' || count(*) filter (where endpoint = 'https://fcm.googleapis.com/fcm/send/garde') || ' pour la garde' from private.push_reserver('2027-03-10 08:00 Europe/Paris') where length(endpoint) < 60$q$, '2 dont 0 pour la garde'],
      ['S', 'Abonnement de garde seul dans le foyer : rien à envoyer', $q${RAZ}; update public.household_members set role = 'garde' where household_id = '{hh}'$q$, $q$select count(*)::text from private.push_a_envoyer('2027-03-10 08:00 Europe/Paris') where household_id = '{hh}'$q$, '0'],
      ['S', '(parents remis)', $q$update public.household_members set role = 'parent' where user_id in ('{P}', '{M}')$q$, $q$select count(*)::text from public.household_members where household_id = '{hh}' and role = 'parent'$q$, '2'],
      ['G', 'Garde : modifier un abonnement déjà présent', $q$update public.push_subscriptions set endpoint = 'https://fcm.googleapis.com/fcm/send/garde2' where device_id = '{d3}'$q$, '', 'refusé (42501)'],
      ['G', 'Garde : retirer un abonnement déjà présent', $q$delete from public.push_subscriptions where device_id = '{d3}'$q$, $q$select count(*)::text from public.push_subscriptions where device_id = '{d3}'$q$, '0'],
      ['S', 'Rappel dû maintenant, vrai secret chargé', $q${RAZ}; #S time_of_day = date_trunc('minute', now() at time zone 'Europe/Paris')::time, repeat_hours = 0; select set_config('verif.secret', decrypted_secret, true) from vault.decrypted_secrets where name = 'push_appel'$q$, $q$select length(current_setting('verif.secret'))::text$q$, '64'],
      ['S', 'Passage : un seul appel, vers notifier, avec le secret', 'select private.push_tick()', $q$select count(*) || ' ' || bool_and(url = 'https://ctddwfmvetoootnmzcib.supabase.co/functions/v1/notifier') || ' ' || bool_and(headers->>'x-appel-secret' = current_setting('verif.secret')) from net.http_request_queue$q$, '1 true true'],
      ['S', 'Passage sans rien à envoyer : aucun appel', '', $q$select coalesce(private.push_tick('2027-03-10 02:00 Europe/Paris')::text, 'aucun')$q$, 'aucun'],
      ['V', 'Edge Function : prend les envois', $q$select set_config('verif.lu', count(*)::text, true) from public.push_prendre(current_setting('verif.secret')) where length(endpoint) < 60$q$, $q$select current_setting('verif.lu')$q$, '2'],
      ['V', 'Edge Function : 2e appel, rien', $q$select set_config('verif.lu', count(*)::text, true) from public.push_prendre(current_setting('verif.secret')) where length(endpoint) < 60$q$, $q$select current_setting('verif.lu')$q$, '0'],
      ['S', '(service en panne)', '#C 503', '', 'accepté'],
      ['V', '503 : réservation rendue', '#G', '#J', '1 abonnement, 0 au journal, statut -'],
      ['V', '503 : nouvel essai au passage suivant', $q$select set_config('verif.lu', count(*)::text, true) from public.push_prendre(current_setting('verif.secret')) where length(endpoint) < 60$q$, $q$select current_setting('verif.lu')$q$, '1'],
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
        when '#R' then format($q$select count(*)::text from private.push_reserver('%s Europe/Paris') where length(endpoint) < 60$q$, k)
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
      r_test := r_test || ('Notifications : ' || t[2]); r_att := r_att || t[5]; r_obt := r_obt || coalesce(res, 'null');
    end loop;
    raise exception 'annulation des notifications' using errcode = 'P0001';
  exception when sqlstate 'P0001' then null;
  end;
  reset role;

  -- ---------- ABONNEMENT AU CALENDRIER (332 à 392) ----------
  -- Migration 20261229_calendrier. Dans deux foyers à part, tout est annulé à la fin du bloc.
  -- P parent, G garde, O parent d'un autre foyer, A sans connexion, V l'Edge Function (service_role), S postgres.
  -- #L compte|empreinte : créer le lien ou le remplacer, comme l'app ; #N : compter les liens visibles ;
  -- #F : ce que la fonction reçoit pour cette empreinte ; #V : ce qui a été lu ; #I : les RDV lus.
  declare
    hh uuid := gen_random_uuid(); b uuid := gen_random_uuid(); b3 uuid := gen_random_uuid();
    hh2 uuid := gen_random_uuid(); b2 uuid := gen_random_uuid(); ids jsonb; k text;
  begin
    insert into public.households (id, name) values (hh, 'TEST calendrier'), (hh2, 'TEST calendrier 2');
    insert into public.babies (id, household_id, first_name) values (b, hh, 'Bébé test'), (b3, hh, 'Jumeau test'), (b2, hh2, 'Bébé test 2');
    insert into public.household_members values (hh, P, 'parent', 'Parent test'), (hh, G, 'garde', 'Garde test'), (hh2, O, 'parent', 'Autre test');
    ids := jsonb_build_object('hh', hh, 'hh2', hh2, 'b', b, 'b2', b2, 'b3', b3, 'P', P, 'G', G, 'O', O,
      'h1', repeat('1', 64), 'h2', repeat('2', 64), 'h3', repeat('3', 64), 'h4', repeat('4', 64), 'h5', repeat('5', 64),
      'e1', gen_random_uuid(), 'e2', gen_random_uuid(), 'e3', gen_random_uuid(), 'e4', gen_random_uuid(), 'e5', gen_random_uuid(), 'e6', gen_random_uuid());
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
      ['V', 'Cinq valeurs par RDV, rien d''autre', '#F h1', $q$select string_agg(distinct k, ', ' order by k) from jsonb_array_elements(current_setting('verif.lu')::jsonb) r, jsonb_object_keys(r) k$q$, 'categorie, debut, id, modifie, precision'],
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
      r_test := r_test || ('Calendrier : ' || t[2]); r_att := r_att || t[5]; r_obt := r_obt || coalesce(res, 'null');
    end loop;
    raise exception 'annulation du calendrier' using errcode = 'P0001';
  exception when sqlstate 'P0001' then null;
  end;
  reset role;

  -- ---------- PRÉCISION D'UN RDV « AUTRE » (393 à 468) ----------
  -- Migration 20261230_rdv_precision. Dans deux foyers à part, tout est annulé à la fin du bloc.
  -- P parent, G garde, O parent d'un autre foyer, A sans connexion, V l'Edge Function (service_role), S postgres.
  -- #R id|données : noter un RDV (x : id au hasard, daté d'un an) ; #E type|données : une autre saisie ; #P id : relire
  -- sa précision ; #T données : son titre ; #D instant : notifications dues ; #F : ce que reçoit l'Edge Function.
  declare
    hh uuid := gen_random_uuid(); b uuid := gen_random_uuid(); hh2 uuid := gen_random_uuid(); b2 uuid := gen_random_uuid();
    quand timestamptz; ids jsonb; k text;
  begin
    insert into public.households (id, name) values (hh, 'TEST précision'), (hh2, 'TEST précision 2');
    insert into public.babies (id, household_id, first_name) values (b, hh, 'Bébé test'), (b2, hh2, 'Bébé test 2');
    insert into public.household_members values (hh, P, 'parent', 'Parent test'), (hh, G, 'garde', 'Garde test'), (hh2, O, 'parent', 'Autre test');
    quand := ((now() at time zone 'Europe/Paris')::date + 2 + time '10:30') at time zone 'Europe/Paris';
    ids := jsonb_build_object('hh', hh, 'b', b, 'P', P, 'G', G, 'O', O, 'h1', md5(P::text) || md5(G::text), 'quand', quand,
      'veille', ((quand at time zone 'Europe/Paris')::date - 1 + time '19:00') at time zone 'Europe/Paris', 'heure', quand - interval '1 hour',
      'e1', gen_random_uuid(), 'e2', gen_random_uuid(), 'e3', gen_random_uuid(), 'e4', gen_random_uuid(), 'e5', gen_random_uuid());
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
      r_test := r_test || ('Précision : ' || t[2]); r_att := r_att || t[5]; r_obt := r_obt || coalesce(res, 'null');
    end loop;
    raise exception 'annulation de la précision' using errcode = 'P0001';
  exception when sqlstate 'P0001' then null;
  end;
  reset role;

  -- ---------- Résultats puis nettoyage (en postgres) ----------
  reset role;
  perform set_config('request.jwt.claims', '', true);
  insert into verif select i, r_test[i], r_att[i], r_obt[i], r_att[i] = r_obt[i]
    from generate_subscripts(r_test, 1) as i;

  delete from public.events            where household_id in (hh, hh2);
  delete from public.reminders         where household_id in (hh, hh2);
  delete from public.household_members where household_id in (hh, hh2);
  delete from public.babies            where household_id in (hh, hh2);
  delete from public.households        where id in (hh, hh2);
  delete from auth.users               where id in (P, G, O);
end;
$verif$;

select n, test, attendu, obtenu, ok from verif order by n;
