# Clea & Nous — Prompts par phase pour Claude Code

## À faire toi-même avant la phase 1
1. **Projet Supabase** : créer `clea-et-nous` (2e projet gratuit), région Paris. Mot de passe de la base dans ton gestionnaire de mots de passe.
2. **Inscription fermée** : Authentication → désactiver « Allow new users to sign up ».
3. **SMTP Resend** : même config que MonPadel.
4. **Modèle d'e-mail** (Magic Link) : afficher le code `{{ .Token }}` au lieu du lien.
5. **4 comptes** : Authentication → Users → Add user (e-mail confirmé) pour toi, ta femme, ta mère, ton père (ou un seul compte pour tes parents).
6. **MCP Supabase limité à ce projet** (dans le dossier du repo) :
   `claude mcp add --transport http supabase-clea "https://mcp.supabase.com/mcp?project_ref=<REF_DU_PROJET>"`
7. **Repo** : créer `clea-et-nous` dans `app-WEYNII`, le cloner dans `C:\dev`, y déposer `CLAUDE.md` et ce fichier.

---

## Phase 0 : squelette
```
Lis CLAUDE.md. On fait la phase 0, rien d'autre.
Crée l'arborescence décrite, un index.html minimal, style.css avec les variables de couleurs jour et nuit, manifest.json, sw.js, des icônes provisoires (un simple « C&N » sur fond uni, en 180/192/512 + maskable) et vendor/supabase.js (build autonome de la version stable actuelle de supabase-js, version notée en commentaire).
Aucune logique métier.
Fin de phase : la page se sert en local, le manifest est valide, le service worker s'enregistre. Commit.
```

## Phase 1 : base de données (utilise le mode plan)
```
Lis CLAUDE.md. Phase 1 : la base.
Écris supabase/schema.sql (tables, trigger updated_at, index dont les deux index uniques partiels, CHECK, fonctions is_member / is_parent, policies RLS, publication Realtime, table push_subscriptions vide). Le script doit être rejouable.
Applique-le avec le MCP supabase-clea.
Écris supabase/seed.example.sql : création du foyer, de Cléa (date de naissance nulle pour l'instant) et rattachement des 4 comptes avec leur rôle et display_name, avec des placeholders pour les user_id.
Puis vérifie en SQL, en simulant chaque rôle :
- un compte garde ne peut ni insérer une note, ni modifier une saisie d'un parent ;
- une 2e tétée en cours pour le même bébé est refusée ;
- un utilisateur hors foyer ne voit rien.
Montre-moi les résultats de ces vérifications. Commit.
```
→ Ensuite, remplis le seed avec les vrais user_id et exécute-le.

## Phase 2 : connexion et synchronisation
```
Lis CLAUDE.md. Phase 2 : auth.js, store.js, sync.js et l'indicateur de synchro.
Connexion par code OTP à 6 chiffres, session persistante.
Une page de debug temporaire qui liste les events locaux et permet d'en créer un de test.
Vérifie avec Playwright, deux contextes navigateur connectés au même foyer :
1. un event créé dans A apparaît dans B sans recharger ;
2. A hors ligne crée 3 events → l'indicateur affiche « 3 en attente » → retour en ligne → ils arrivent dans B ;
3. rejouer l'outbox ne crée aucun doublon ;
4. une suppression douce dans A disparaît dans B.
Commit.
```

## Phase 3 : accueil, couches, biberon, tire-lait
```
Lis CLAUDE.md. Phase 3 : l'écran d'accueil (sans le chrono de tétée ni le sommeil pour l'instant), la barre d'actions, les couches (Pipi / Caca / Les deux + détails optionnels ensuite), le biberon et le tire-lait.
Toast « Annuler · Modifier l'heure » après chaque saisie. Mode nuit automatique et manuel.
Résumé 24 h glissantes dans calc.js, avec tests.
Supprime la page de debug.
Vérifie en viewport iPhone 13 et Pixel 7, en mode jour et en mode nuit (captures d'écran). Commit.
```

## Phase 4 : tétée et sommeil
```
Lis CLAUDE.md. Phase 4 : le chrono de tétée (segments, changer de sein, pause, stop, saisie manuelle a posteriori, prochain sein conseillé, Wake Lock) et le sommeil (bascule s'endort / se réveille, sieste/nuit, temps d'éveil, réveils nocturnes).
Tout le calcul dans calc.js, avec tests : chevauchement de minuit, changement d'heure, tétée en pause.
Vérifie avec Playwright, deux contextes : une tétée lancée dans A affiche le chrono qui tourne dans B ; un 2e lancement simultané ne crée pas de doublon. Commit.
```

## Phase 5 : historique, mode garde, finitions V1
```
Lis CLAUDE.md. Phase 5 :
- timeline du jour, tous types confondus, avec modification et suppression (confirmation) ;
- mode garde complet selon le rôle ;
- réglages minimum pour les parents : fiche de Cléa (naissance, poids, taille), plage nuit, seuil d'alerte tétée, display_name ;
- raccourcis Android du manifest (?action=…), vibration de confirmation ;
- mention « indicateurs informatifs ».
Vérifie en Playwright avec un compte garde : il ne voit ni Tétée ni réglages, et ne peut pas supprimer une saisie d'un parent.
Ensuite, déploie avec le skill deployer-pwa.
```

---

## Avant la naissance : test réel (toi, pas Claude)
- Installer l'app sur ton iPhone et celui de ta femme, puis sur les Android de tes parents.
- Mode avion → saisir 3 couches → réactiver le réseau : tout arrive chez l'autre.
- Lancer une tétée sur un téléphone, verrouiller l'écran 10 min, rouvrir : le chrono est juste sur les deux.
- Une nuit de test à blanc en mode nuit : rien n'éblouit.

## V2 : 4 blocs, dans cet ordre (0, A, B, C)
Règles de chaque bloc :
1. **Avant de coder** : plan (fonctionnalités, tables / colonnes Supabase, policies RLS, écrans touchés), puis validation.
2. Migrations Supabase **uniquement additives** (pas de DROP, pas de changement de type sur l'existant) ; RLS activée + policies sur chaque nouvelle table. Chaque migration est versionnée dans `supabase/migrations/` et reportée dans `schema.sql`.
3. Pour chaque fonctionnalité : droits du rôle `parent` et du rôle `garde` (lecture / saisie / rien), **appliqués côté RLS / trigger**, pas seulement dans l'interface ; tests dans `verif_rls.sql`.
4. Ne rien casser de la v1.1 (OTP, notes, réponses / réactions, stats 7 jours, photo, poids en kg) ; incrémenter la version du service worker.
5. Fin de bloc : **STOP**, rapport (fait, migrations, policies, tests et comment, reste à tester sur iPhone / Android, TODO). Validation, tag, puis bloc suivant.
6. Mettre à jour CLAUDE.md et PROMPTS.md à chaque bloc.

### Bloc 0 : sommeil (fait le 10 déc. 2026, en attente de validation)
```
Lis CLAUDE.md. V2, bloc 0 — Sommeil (sieste / dodo) :
- compteur bien visible (bandeau permanent sur l'accueil) quand un sommeil est en cours, avec
  le temps écoulé et un bouton pour l'arrêter ; calculé depuis l'heure de début enregistrée
  dans Supabase (juste après réouverture, visible sur tous les téléphones, garde comprise) ;
- noter un réveil SANS clore le sommeil : heure de réveil + rendormissement (ou durée), note
  optionnelle ; la garde ferme ou retire un réveil OUVERT noté par un autre (même règle que le
  sommeil : en cours ou fermé depuis moins de 15 min) ;
- historique et stats 7 jours : durée totale, temps réellement dormi, nombre de réveils ;
- un seul sommeil en cours : si un autre téléphone l'a déjà lancé, l'app le montre ;
- un refus ou une neutralisation du serveur s'affiche (toast d'erreur), pour toutes les saisies.
```
Choix validés : réveil = saisie séparée de type `reveil` (pas un tableau dans le sommeil) ;
`events_type_check` supprimée puis recréée dans une transaction pour ajouter `reveil` ;
fenêtre de 15 min pour la garde (colonne `closed_at`, heure serveur).

### Bloc A : santé (plan validé le 10 déc. 2026 ; migration en attente du « go »)
Température, médicaments + table reminders + bandeau de rappel, RDV, soins.
Décisions :
- CHECK de forme en base pour les données de santé (limites larges ; fines dans l'app).
- Écran Santé depuis « + » ; prochain RDV (7 jours) sur l'accueil.
- Une heure de rappel par jour ; « dernière prise à HH:MM par X (il y a …) » par médicament,
  sur l'accueil et l'écran Santé ; rythme hebdomadaire (jours de la semaine) : en option.
- Gris neutre pour la santé ; la couleur d'alerte est réservée à la fièvre (≥ 38 °C).
- Anti double dose : une prise fait disparaître le rappel du jour partout ; une 2e prise du
  même médicament le même jour → « Déjà donné aujourd'hui à 9:02 par Maman. Enregistrer
  quand même ? » (Playwright parent + garde).
- Correspondance des prises : reminder_id d'abord ; sinon le nom, sans majuscules, accents
  ni espaces.
- RDV futurs : hors de tout calcul existant (tests), dans la journée une fois passés.
- Bandeau de rappel : « Pas aujourd'hui », enregistré (type rappel_saute) et visible par
  tous, masque le bandeau pour la journée.
- Capture Pixel 7 : bandeau sommeil + bandeau rappel affichés ensemble.

### Bloc B : croissance (codé le 10 déc. 2026 ; migration en attente du « go »)
Croissance + courbe SVG. Arbitrages :
- la garde saisit les pesées et ne modifie que les siennes ;
- pas de courbes OMS ;
- périmètre crânien et écart depuis la dernière pesée (« +180 g en 7 j ») ;
- CHECK de forme en base (`events_croissance_check`) : essai à blanc 25/25
  (`supabase/essais/bloc_b_essai_a_blanc.sql`), migration
  `supabase/migrations/20261210_bloc_b_croissance.sql`, appliquée le 10 déc. 2026 après le « go » ;
  `verif_rls.sql` : tests 77 à 87, 87/87 conformes.

### Bloc C : export (codé le 10 déc. 2026, sans migration)
Export JSON + impression de la semaine pour le pédiatre (CSS print + `window.print()`). Arbitrages :
- export sans saisies supprimées, réactions ni photo, mais avec notes et commentaires ;
- impression : 7 derniers jours par défaut, une autre semaine au choix (« jusqu'au ») ;
  notes incluses ; parents seulement ;
- import hors périmètre.

## V3
Journal et « premières fois » avec photos compressées (Storage), sélecteur multi-bébés, éventuellement push.
