# Clea & Nous — CLAUDE.md

## Le projet
PWA de suivi du quotidien de **Cléa** (nouveau-née), partagée en temps réel entre Luc, son épouse (iPhone) et les grands-parents (Android) quand ils la gardent.

Usage principal : **la nuit, d'une main, à moitié endormi**. Toute action courante se fait en 1 à 2 taps.

Interface 100 % en français, formats `fr-FR`, fuseau `Europe/Paris`.

## Ce fichier prime sur les conventions habituelles
Le skill `pwa-luc` décrit mes conventions par défaut (fichier unique, localStorage/Firebase). **Pour ce projet, ce CLAUDE.md prime** : plusieurs fichiers en modules ES, Supabase, IndexedDB.
Le reste de mes conventions reste valable : JS vanilla, pas de framework, pas de bundler, GitHub Pages dans l'organisation `app-WEYNII`, service worker « réseau d'abord ».

## Stack
- HTML / CSS / JS vanilla, modules ES natifs (`<script type="module">`), **aucune étape de build**.
- Supabase, projet dédié `clea-et-nous` (région Paris) : Auth, Postgres, Realtime, Storage (bucket privé « avatars » : photo du bébé).
- `vendor/mediabunny.js` (1.66.8, MPL-2.0, licence à côté) : lecture et écriture de MP4 pour les vidéos des souvenirs, sur le téléphone. Chargée à la demande par `js/video.js` seulement, jamais au démarrage ; dans le précache (hors ligne).
- `@supabase/supabase-js` **copié dans `vendor/`** (build autonome, version figée et notée en commentaire), jamais chargé depuis un CDN : il doit être en cache pour le hors-ligne, et l'app ne contacte aucun service tiers autre que Supabase.
- Notifications (v33) : `pg_cron`, `pg_net` et une Edge Function (`supabase/functions/notifier`, Web Crypto seulement, aucune dépendance). Voir « Notifications ».
- Graphiques en SVG fait main, aucune librairie.
- Hébergement GitHub Pages sous un sous-chemin (`/clea-et-nous/`) : **tous les chemins sont relatifs** (manifest `start_url` et `scope`, service worker, imports).

## Arborescence
```
index.html
style.css
manifest.json
sw.js
design/              # DESIGN.md + maquettes de référence (jamais servies par l'app)
config.js            # URL Supabase + clé publishable (publique, protégée par RLS) + clé VAPID PUBLIQUE. JAMAIS de clé secrète / service_role / VAPID privée.
vendor/supabase.js
js/
  app.js             # démarrage, routage, rôle, paramètre ?action=
  version.js         # numéro de version, affiché en bas des Réglages (le même que CACHE dans sw.js, vérifié par un test)
  auth.js            # connexion par code OTP
  store.js           # IndexedDB : events, outbox, méta (dernier sync)
  sync.js            # file d'envoi, sync delta, Realtime, statut de synchro
  calc.js            # fonctions PURES (aucun accès DOM ni réseau)
  oms-filles.js      # repères de croissance de l'OMS, PRODUIT par outils/oms.mjs : ne rien y changer à la main
  photo.js           # photo du bébé : compression, Storage, cache IndexedDB
  souvenirs.js       # photos et vidéos des souvenirs (bloc E) : compression des photos, file d'envoi, cache IndexedDB
  video.js           # courtes vidéos : compression sur le téléphone (WebCodecs, vendor/mediabunny.js), couleurs, vignette
  plus-tard.js       # « Pas encore » sur un rappel : ligne repliée sur CE téléphone (localStorage)
  push.js            # notifications : abonnement de CE téléphone (l'affichage et le tap sont dans sw.js)
  abonnement.js      # abonnement au calendrier des RDV (v36) : le lien secret de ce compte
  ui/                # un module par écran ; bloc-bas.js : le bloc du bas de l'accueil (rappel, « Elle est réveillée ? », barre) ; carte-dodo.js : la grande carte « Cléa dort » (v40) ; notifications.js : réglage « Notifications sur ce téléphone », ouverture au bon endroit ; anneau.js : anneau de la journée ; glisser.js : geste « glisser le doigt » (anneau, poignée des photos) ; ranger.js : ranger une liste en la glissant ; photo-viewer.js : photos et vidéos en plein écran ; video-ajout.js : choisir ou filmer une vidéo, extrait, avancement ; calendrier.js : calendrier (bloc D3) ; agenda.js : « Ajouter à mon agenda » (bloc D4) ; abonnement.js : « S'abonner au calendrier de Cléa » (v36) ; icons.js : icônes SVG au trait ; notices.js : avis du serveur ; wake-prompt.js : « elle est réveillée ? » ; sante.js : santé (bloc A) ; croissance.js : croissance (bloc B) ; export.js, impression.js : export et impression (bloc C) ; journal.js : souvenirs (bloc E)
icons/
outils/oms.mjs       # convertit les tables officielles de l'OMS en js/oms-filles.js (jamais chargé par l'app)
outils/oms-sources/  # Excel et PDF de l'OMS, texte des PDF : sur le PC de Luc seulement, IGNORÉ par git
supabase/
  schema.sql         # script complet et rejouable
  migrations/        # migrations appliquées depuis la V2 (additives ; leur contenu est aussi dans schema.sql)
    _proposition/    # brouillons NON appliqués, en attente du « go » (jamais repris dans schema.sql)
  functions/notifier/ # Edge Function : index.js (Deno), traitement.js (les deux appels), webpush.js (chiffrement, VAPID)
  functions/calendrier/ # Edge Function (v36) : index.js (Deno), traitement.js (le fichier .ics servi)
  outils/cles-vapid.mjs # crée la paire de clés VAPID : la publique dans config.js, la paire dans le presse-papiers
  seed.example.sql   # création du foyer + rattachement des comptes (seed.sql réel : ignoré par git)
  verif_rls.sql      # vérifications des droits par rôle
  essais/            # essais à blanc d'une migration (un bloc DO annulé à la fin : rien ne reste)
  test_fixture.sql   # foyer « TEST e2e » + comptes de test (hash du mot de passe seulement)
tests/
  calc.test.js       # node --test
  e2e/               # Playwright (npm run e2e), foyer de TEST uniquement
package.json         # dépendances de DÉVELOPPEMENT (playwright, bcryptjs) ; l'app n'en charge aucune
.env.test            # identifiants des comptes de test, ignoré par git
```

### Tests de bout en bout
- `npm run e2e` : Chromium lancé en français (`--lang=fr-FR`), deux contextes connectés aux comptes de test (parent + garde) du foyer **« TEST e2e »**. La session est obtenue par mot de passe via l'API Auth puis injectée dans le stockage : **l'app elle-même ne contient que la connexion par code**.
- Les comptes de test n'appartiennent qu'au foyer de test (vérifié au début des tests) : aucun test n'écrit dans le vrai foyer.
- Les events de test sont supprimés en douceur avant et après chaque exécution.
- Les fichiers e2e partagent le même foyer et le nettoient : ils tournent **l'un après l'autre**, jamais en parallèle.
- `E2E_STORAGE=simule npm run e2e` : **vidéos** des souvenirs gardées en mémoire (`tests/e2e/storage-simule.mjs`), a servi avant la migration `20261227_souvenirs_videos`. Sans la variable (cas normal) : le vrai Storage. Les droits ne sont jamais simulés : ils se vérifient en SQL.
- `videos.e2e.mjs` et `videos-ajout.e2e.mjs` tournent dans le **Google Chrome installé** (`setup('chrome')`) : le Chromium de Playwright n'a ni H.264 ni AAC. Vidéos fabriquées par le test (`video-test.mjs`), aucune vraie vidéo dans le dépôt. Pas d'essai sur un vrai téléphone Android au 27 déc. 2026.
- `notifications.e2e.mjs` (Chrome installé : le Chromium de Playwright n'affiche pas de notifications) : l'abonnement du navigateur et la fonction sont **toujours simulés** (`push-simule.mjs`), la table et ses droits sont réels. `E2E_PUSH=simule` simule aussi la table : a servi avant la migration.
- `abonnement.e2e.mjs` : la vraie table et la vraie fonction. `E2E_CALENDRIER=simule npm run e2e` garde la table `calendar_links` en mémoire et lance ici le vrai code de la fonction `calendrier` (`calendrier-simule.mjs`) : a servi avant la migration.
- **Souvenir ouvert = image figée** (`journal.js` ne redessine pas photos et légendes) : dans un test, attendre que l'autre téléphone ait **reçu** le changement (`waitSettled`) avant d'ouvrir le souvenir (échecs vus le 29 déc. 2026). Même règle après une écriture directe sur le serveur (`restWrite`) : attendre chaque téléphone qui s'en sert ensuite (un RDV déplacé quitte le jour affiché). Et **ne rien lancer d'autre sur la vraie base pendant la suite** (`verif_rls` compris) : le Realtime peut arriver plus tard.
- Horloge figée (`ctx.clock.setFixedTime`, minuteurs réels) pour ce qui dépend de l'heure (anneau à 20 h 01, semaine de couches) : toujours une heure **passée**, sinon la session de test expire.
- **Saisies « il y a N minutes » : `fakeDay()`** (`helpers.mjs`), jamais `Date.now()` : le test se passe hier à partir de 15 h, téléphone compris, et l'horloge avance. Sinon, lancé juste après minuit, ses saisies tombent la veille (vu le 29 déc. 2026). Utilisé par `sommeil-reveils`, `dodos` et `captures`.
- `bloc-bas.e2e.mjs` : le bloc du bas ne bouge pas (position relevée à chaque image pendant de vrais gestes), rien derrière (même image du bloc au pixel près, quel que soit le défilement), 390, 375, 360 et 320 px, texte à 130 %, jour et nuit, garde, mêmes places pour tous (v37), dans Chromium **et WebKit** (le moteur de Safari, `npx playwright install webkit`). **Le rebond d'iOS ne se teste pas ici** : seulement sur un vrai iPhone.
- `barre.e2e.mjs` (v37) : feuille Repas, « En cours », raccourcis, en-tête des deux rôles, « Souvenirs », âge d'un souvenir (jour même, lendemain, 1 an et 3 mois) ; captures `v37-*`.
- `rdv-precision.e2e.mjs` (v38) : « Quel rendez-vous ? » à la saisie et à la modification, le nom dans chaque écran, l'agenda, l'abonnement, l'impression et l'export ; captures `v38-*`. Les notifications se vérifient en SQL (essai à blanc, `verif_rls`).
- `tetee-duree.e2e.mjs` (v40) : la durée d'une tétée est la même sur la carte Repas, dans les dernières activités, la Journée et les stats, après chaque façon de corriger ses heures.
- `dodos.e2e.mjs` (v39) : sommeil de 23 h avec 13 réveils, sommeils qui se chevauchent, passage de la v38 à la v39 avec un réveil ouvert (parent et garde), hors ligne (Réveillée, Dodo, Réveillée, Dodo, une heure modifiée), dodo refusé mais terminé pendant l'envoi ; captures `v39-*`. Il attend d'abord qu'une saisie arrive vraiment par le Realtime. Carré « prochain sein » : `barre.e2e.mjs`.
- `carte-dodo.e2e.mjs` (v40) : la grande carte sur les deux téléphones (garde comprise), le même élément et les mêmes animations après chaque rendu, photo, sans photo, illisible, hors ligne sans copie, 320 à 430 px et texte à 160 %, « 10 h 45 », thème de l'app, « Réduire les animations » ; Chromium et WebKit ; captures `v40-*`. Photo de test dessinée (`photo-test.mjs`), **jamais celle de Cléa**. La carte se repère par `DORT`, sa durée par `waitDodoSince` (`helpers.mjs`).
- `direct.e2e.mjs` (v40) : le trou entre SUBSCRIBED et l'écoute de la base, rendu certain par un relais des messages du direct (`routeWebSocket` : retenus, jetés, ajoutés) et des rattrapages comptés et retenus ; le serveur est le vrai. Signal pendant un rattrapage, jamais de boucle (coupure du réseau comprise), statut `error`, ancien canal.
- `captures.e2e.mjs` : capture de chaque écran en iPhone 13 et Pixel 7, de jour et de nuit (plein écran, comme l'app installée), dans `test-results/`, à comparer aux maquettes.

## Utilisateurs et rôles
- Inscription **fermée**. Les comptes sont créés à la main dans Supabase et rattachés au foyer par le seed. Aujourd'hui 4 comptes : Papa et Maman (`parent`), **un compte partagé par les grands-parents paternels** (`garde`, affiché « Papi & Mamie ») et celui de la belle-mère (`garde`, affiché « Mamie » suivi de son prénom, ajouté le 27 déc. 2026 par la procédure ci-dessous). **Jamais d'e-mail d'un membre dans un fichier suivi ni dans un message de commit : le dépôt est public.**
- Connexion par **code à 6 chiffres reçu par e-mail** (`signInWithOtp` avec `shouldCreateUser: false`, puis `verifyOtp` type `email`). **Pas de lien magique** : sur iPhone, il ouvrirait Safari et non la PWA installée.
- Session persistante et rafraîchie automatiquement : on ne revoit **jamais** l'écran de connexion après la première fois. Appeler `navigator.storage.persist()`.
- Rôles (`household_members.role`) :
  - `parent` : accès complet.
  - `garde` (grands-parents) : saisit tout, notes libres comprises ; modifie ou supprime **uniquement ses propres saisies** ; peut **commenter**, **répondre** et **réagir** sur toutes les saisies ; pas d'accès aux réglages du foyer ni à l'export. Interface simplifiée (voir « Mode garde »).
- Chaque membre a un `display_name` (« Papa », « Maman », « Papi & Mamie ») affiché sur chaque saisie : « par Papi & Mamie ». Deux membres n'ont **jamais** le même nom affiché (sinon « par Mamie » devient ambigu) : d'où « Mamie <prénom> » pour la belle-mère.

### Ajouter un compte (ex. une grand-mère, rôle `garde`)
Écritures sur la prod : montrer le SQL et attendre l'accord avant chaque étape.
1. **Créer le compte** : tableau de bord › Authentication › Users › *Add user* › *Create new user*, avec son e-mail et « Auto Confirm User » coché. Le mot de passe demandé est provisoire (remplacé à l'étape 3).
2. **Rattacher au foyer** avec le rôle `garde` et un nom affiché distinct :
   ```sql
   insert into public.household_members (household_id, user_id, role, display_name)
   select h.id, u.id, 'garde', 'Mamie <prénom>'
     from public.households h, auth.users u
    where h.name <> 'TEST e2e' and u.email = '<e-mail>'
   returning household_id, role, display_name;   -- exactement 1 ligne
   ```
3. **Mot de passe aléatoire que personne ne connaît**, comme tous les comptes réels :
   ```sql
   update auth.users
      set encrypted_password = extensions.crypt(encode(extensions.gen_random_bytes(48), 'base64'), extensions.gen_salt('bf'))
    where email = '<e-mail>'
   returning email;                               -- exactement 1 ligne
   ```
4. Elle installe la PWA et se connecte avec le **code à 6 chiffres** reçu par e-mail. Vérifier dans l'app : son nom sur une saisie, l'interface garde. Les autres téléphones voient son nom à la prochaine ouverture de l'app.

## Modèle de données
Une table `events` unique pour tout ce qui est daté.

- `households` : id, name, night_start (time, défaut 20:00), night_end (défaut 07:00), feeding_alert_hours (défaut 3), created_at
- `household_members` : household_id, user_id, role (`parent` | `garde`), display_name. PK (household_id, user_id)
- `babies` : id, household_id, first_name, birth_at (nullable), birth_weight_g, birth_length_cm, created_at, photo_path (`<household_id>/<baby_id>.jpg`, imposé par un CHECK), photo_updated_at (clé de cache de la photo)
- `events` :
  - `id` uuid **généré côté client** (`crypto.randomUUID()`)
  - `household_id`, `baby_id`, `type`, `started_at` timestamptz, `ended_at` timestamptz null, `data` jsonb
  - `created_by` (défaut `auth.uid()`), `created_at`
  - `updated_at` **posé par un trigger serveur** à chaque insert/update. Il sert à la sync delta : ne jamais se fier à l'horloge du téléphone.
  - `deleted_at` null : **suppression douce uniquement**, jamais de DELETE
- `reminders` : id, household_id, baby_id, label, dose, time_of_day (heure de début), active, repeat_hours (0 à 4, défaut 2 ; 0 : jamais), end_time (défaut 22:00)
- `push_subscriptions` : un abonnement par compte et par téléphone (`device_id`, créé par l'app). **Parents seulement.** Adresses d'Apple, Google, Mozilla et Microsoft seulement (CHECK).
- `calendar_links` (v36, migration du 29 déc. 2026) : un lien d'abonnement par compte et par foyer, **parents seulement**, **l'empreinte (SHA-256) du jeton seulement**. Clé étrangère vers `household_members` : un membre retiré perd son lien
- `private.push_log` : journal d'envoi, invisible de l'API ; index unique `(device_id, cle)` : jamais deux fois la même notification sur le même téléphone

### Types d'événements et contenu de `data`
Tout type peut porter un **commentaire court** `data.commentaire` (≤ 200 caractères dans l'app, 500 en base), affiché sous la saisie dans la journée.

| type | started_at / ended_at | data |
|---|---|---|
| `couche` | instant | `{pipi, caca, couleur?, consistance?}`. couleur : jaune, vert, marron, noir, autre. consistance : liquide, grumeleuse, molle, dure, glaireuse (listes dans `entries.js`, aucun CHECK en base) |
| `tetee` | début / fin (null = en cours) | `{segments: [{sein: "G"\|"D", start, end\|null}]}` |
| `biberon` | instant | `{ml, lait: "maternel"\|"infantile"}` |
| `tirage` | instant | `{ml, sein: "G"\|"D"\|"2"}` |
| `sommeil` | endormissement / réveil (null = dort) | `{kind: "nuit"\|"sieste", kind_manuel: bool}` : **plus jamais lus** depuis la v39, encore écrits selon l'heure de début (`legacyKind`) pour un téléphone resté en v38. À l'écran, un sommeil = un ou plusieurs **dodos** (voir « Calculs ») |
| `reveil` | réveil / rendormissement (null = pas rendormie) | `{cible, commentaire?}` : réveil noté **pendant** un sommeil ; il le coupe en deux dodos. `cible` = id d'un `sommeil` du même foyer et du même bébé (vérifié par le trigger, jamais modifiée). Un seul réveil ouvert par sommeil (index unique partiel). Depuis la v39, l'app n'en crée plus que dans la Journée, pour corriger un oubli ; ceux de la v38 restent en base et sont lus |
| `croissance` | date de la mesure (maintenant si c'est aujourd'hui, sinon midi) | `{poids_g?, taille_cm?, perimetre_cm?}` : au moins une valeur. Poids en grammes entiers, taille et périmètre crânien en cm (une décimale) |
| `temperature` | instant | `{celsius}` |
| `medicament` | instant | `{nom, dose, reminder_id?}` : `reminder_id` absent, `null` ou id d'un rappel du même foyer et du même bébé (vérifié par le trigger) |
| `rdv` | date du RDV | `{categorie: "pediatre"\|"pmi"\|"vaccin"\|"autre", precision?, notes?}`. `precision` (v38) : le nom d'un RDV « autre » (« ostéopathe »), 60 caractères au plus, sans retour à la ligne ; ignorée pour les autres catégories |
| `soin` | instant | `{soin: "bain"\|"cordon"\|"ongles"}` |
| `note` | instant | `{texte, premiere_fois, photo_path?}` (note libre depuis « + », affichée dans la journée ; un tap l'ouvre en entier) |
| `reponse` | instant | `{cible, texte, reponse_a?}` : réponse sous une note ou une saisie commentée (1 à 500 caractères en base). Fil **à plat** sous la saisie : une réponse à une réponse garde la même `cible` et cite l'autre par `reponse_a` (même fil, vérifié par le trigger), affichée « ↳ en réponse à Mamie » (un tap ramène au message cité) |
| `reaction` | instant | `{cible, emoji}` : ❤️ 😂 😮 😢 👍 🙏 ; une par personne, par saisie et par émoji (index unique partiel) ; un nouveau tap la retire (suppression douce, la même ligne est réactivée ensuite) |
| `souvenir` | date du souvenir (maintenant si c'est aujourd'hui, sinon midi) | `{titre, texte?, photos?: [{id, legende?, v}]}` (V3, bloc E) : titre 1 à 100 caractères, texte ≤ 2000 ; `photos` : 20 au plus, dans l'ordre, la 1re en couverture ; `id` = UUID créé par le téléphone, `v` = version (clé de cache), légende ≤ 100. **Ancien format**, toujours lu et modifiable, jamais réécrit : une seule photo, `photo_path` (exactement `<household_id>/<id>.jpg`) et `photo_v`, sa légende dans `photo_legende`. **Vidéo** : un élément de `photos` avec `type: "video"` et `duree` (secondes, une décimale, 10 au plus dans l'app) ; 5 au plus parmi les 20. Deux clés facultatives (27 déc. 2026, **sans migration** : `events_souvenir_check` ne contrôle que les clés qu'il connaît) : `couverture` (id de la photo choisie, ou `"photo_path"` pour l'ancienne photo ; absente : la première) et `photo_rang` (place de l'ancienne photo parmi les autres ; absente : en tête). N'entre dans aucun total |
| `rappel_saute` | jour concerné | `{reminder_id}` : « Pas aujourd'hui » sur un rappel (V2, bloc A), visible par tous ; masque la ligne de ce rappel pour la journée. Un seul par rappel et par jour de Paris (index unique partiel) ; type et `reminder_id` ne changent jamais. N'entre dans aucun total |

**Qui l'a fait** (`data.fait_par`, v32, 27 déc. 2026, **sans migration**) : clé facultative, `user_id` d'un membre, sur `couche` (« Changée par »), `biberon` (« Donné par ») et `sommeil` (« Couchée par »).
- `created_by` ne change jamais et garde **les droits** ; `fait_par` ne sert qu'à l'affichage. Clé absente ou membre inconnu du foyer : on affiche `created_by` (`doneBy`). Écrite seulement si ce n'est pas l'auteur de la saisie (`withDoer`) : les anciennes saisies ne sont jamais réécrites.
- Dans les écrans : `doerName` pour un « par … », `authorName` pour les droits et les échanges (réponses, souvenirs). Accueil, Journée, « Qui a fait quoi », calendrier, page du pédiatre, export (`par`, et `notee_par` si c'est quelqu'un d'autre ; jamais l'identifiant). Fiche d'une saisie : « Notée par … ».
- Saisie : rangée de membres en haut des feuilles Couche et Biberon (`doerField`), moi présélectionné **à chaque ouverture**, un tap enregistre toujours. Sommeil : seulement en modifiant, Dodo reste en un tap. Modifiable après coup, avec les droits de la saisie.
- Serveur : aucun CHECK sur `data` d'une couche, d'un biberon ou d'un sommeil ; le trigger garde `fait_par` quand la garde pilote ou commente la saisie d'un autre. La garde ne peut pas changer une saisie notée par un parent, même si c'est elle qui l'a faite. Tests : `tests/calc-fait-par.test.js`, e2e `fait-par.e2e.mjs`.

**Réponses et réactions** sont des échanges, pas des données sur le bébé : `calc.js` (`isSocial`), les totaux, la journée, l'accueil, les stats et « Qui a fait quoi » les **ignorent** (tests : `tests/calc-social.test.js`). `data.cible` vise une saisie du même foyer qui n'est ni une réponse ni une réaction (vérifié par le trigger) ; type, cible et `reponse_a` ne changent jamais. Affichage : compteurs et fil chronologique (auteur · heure) sous l'élément de la journée ; appui long (ou bouton) pour réagir ; un tap sur un compteur montre qui a réagi (`js/ui/social.js`).

### Contraintes en base
- Index unique partiel : **une seule tétée en cours par bébé** (`type = 'tetee' and ended_at is null and deleted_at is null`). Idem pour `sommeil`, et **un seul réveil ouvert par sommeil** (`events_one_reveil_ouvert`, sur `data->>'cible'`). Si la **création** échoue sur cette contrainte, l'app récupère l'événement déjà en cours, l'affiche et le dit par un avis d'information (« Cléa dort déjà depuis 21:40 · par Maman »), sans erreur.
- `events.closed_at` : heure **serveur** du dernier changement de `ended_at` ou `deleted_at` (posée par le trigger, jamais par le client). Elle sert à la fenêtre de 15 min de la garde (voir RLS).
- Index sur `(household_id, updated_at)` et `(baby_id, type, started_at desc)`.
- CHECK sur `type` (liste ci-dessus) et sur `role` ; `events_social_check` (cible, longueur des réponses, liste des émojis).
- Santé (V2, bloc A, appliquée le 10 déc. 2026) : `events_sante_check` (forme des données, limites larges : température nombre de 30 à 45 °C, nom de médicament 1 à 100 caractères, dose ≤ 100, catégorie de RDV et soin dans leur liste, notes ≤ 1000, nom d'un RDV ≤ 60 sans caractère de contrôle depuis la v38, `reminder_id` UUID) ; `reminders_sante_check` (libellé 1 à 100, dose ≤ 100) ; index `events_one_rappel_saute_par_jour`. **Les limites fines restent dans l'app** (température 34–43 °C). Une clé absente ne passe pas : le CHECK est enveloppé dans `coalesce(…, false)`, car un CHECK à NULL est accepté.
- Croissance (V2, bloc B, appliquée le 10 déc. 2026) : `events_croissance_check` (au moins une mesure ; poids nombre entier de 200 à 40 000 g, taille 20 à 150 cm, PC 15 à 80 cm ; même enveloppe `coalesce(…, false)`, type JSON vérifié avant toute conversion).

### RLS
- Fonctions `is_member(hh uuid)` et `is_parent(hh uuid)` en `security definer stable`, avec `search_path` fixé.
- `households`, `babies`, `household_members`, `reminders` : lecture si membre, écriture si parent.
- `events` :
  - select : membre du foyer ;
  - insert : membre et `created_by = auth.uid()` (notes comprises, pour tous les rôles) ;
  - update : membre (la suppression douce passe par un update). Le trigger `events_before_write` limite un membre **non parent** sur la saisie d'**un autre** au seul `data.commentaire` : tout le reste reprend sa valeur d'origine (une policy ne sait pas restreindre une clé d'un jsonb) ;
  - **pilotage du sommeil** (exception à la règle précédente) : sur un `sommeil` ou un `reveil` d'un autre **en cours, ou fermé / retiré depuis moins de 15 min** (`closed_at`), la garde peut aussi changer `ended_at` (Réveillée, Annuler, Modifier l'heure), `data.kind` et `kind_manuel` d'un sommeil (téléphones en v38), et retirer ou remettre un réveil (`deleted_at` : « Dodo » après un réveil resté ouvert). Ni l'heure de début, ni la suppression d'un sommeil, ni la cible d'un réveil ;
  - réponses et réactions : **seul leur auteur** les modifie ou les retire, parents compris (le trigger refuse avec 42501) ;
  - **aucune policy delete**.
- Storage, bucket **privé** `avatars` (JPEG, 100 Ko max) : lecture si membre, dépôt et remplacement (upsert = select + insert + update) si parent, aucune suppression. `private.avatar_household(name)` ne reconnaît que le chemin exact `<household_id>/<baby_id>.jpg` d'un bébé existant.
- **Suppression en cascade** (`events_cascade`, AFTER UPDATE, appliquée le 12 déc. 2026) : supprimer une saisie retire ses réveils, réponses et réactions, quel qu'en soit l'auteur ; « Annuler » (deleted_at remis à null) remet **exactement** ce que cette suppression a retiré (même `deleted_at` **et** même `closed_at`, heure serveur qu'aucun client ne choisit : ce qui avait été retiré à part reste retiré). Le trigger `events_before_write` laisse passer ces mises à jour seulement depuis un trigger (`pg_trigger_depth() > 1`), sur un réveil, une réponse ou une réaction, et si seule `deleted_at` change. Rien côté app : les lignes retirées arrivent par la sync (updated_at posé).
- Vérifications par rôle : `supabase/verif_rls.sql` (468 tests : photo, échanges, sommeil, santé, croissance, souvenirs, cascade, souvenirs à plusieurs photos et vidéos, notifications, abonnement au calendrier, nom d'un RDV « autre » compris ; 468/468 le 29 déc. 2026 : 1 à 137 par le notebook, 138 à 468 en direct). Il dépasse la taille d'un appel MCP confortable : il tourne aussi depuis le notebook Supabase « verif_rls (Clea & Nous) » (version compacte, résumé et écarts).
- Realtime : ajouter `events`, `babies`, `households` et `reminders` à la publication `supabase_realtime`.
- `push_subscriptions` : chacun ne voit et ne gère que les siens ; s'abonner est réservé aux **parents** (`is_parent`). Un abonnement de garde qui existerait déjà (parent devenu garde) ne reçoit rien. La policy restrictive du 10 déc. 2026 a disparu avec la migration du 28 déc. 2026.
- `public.push_prendre` et `public.push_resultats` : EXECUTE à `service_role` seulement (l'Edge Function), et refusées sans le secret d'appel.

- `calendar_links` (v36) : chacun ne voit et ne gère que le sien, **tant qu'il est parent** (`is_parent`) ; `public.calendrier_rdv` relit le rôle à chaque appel et n'a d'EXECUTE que pour `service_role` (l'Edge Function). `verif_rls` 332 à 392 l'exigent.

### Alertes de sécurité Supabase
- `auth_leaked_password_protection` (WARN) : **acceptée**. La protection contre les mots de passe divulgués (HaveIBeenPwned) n'existe qu'à partir du plan Pro ; l'organisation est sur le plan gratuit. Compensations : l'app ne se connecte que par code ; minimum de 16 caractères (minuscules, majuscules, chiffres) réglé dans le tableau de bord (Auth › Providers › Email) ; les comptes réels n'ont pas de mot de passe connu (voir ci-dessous).
- `rls_enabled_no_policy` sur `private.push_log` (INFO) : **voulue**. Schéma privé, aucun droit accordé : seules les fonctions de la base y touchent.
- Comptes réels : leur mot de passe (posé à la création dans le tableau de bord) a été remplacé par un mot de passe aléatoire que personne ne connaît (les 3 premiers le 10 déc. 2026, le 4e le 27 déc. 2026). Tout nouveau compte suit la même règle (procédure « Ajouter un compte »). Les seuls mots de passe connus sont ceux des comptes de test (`@clea-test.invalid`, foyer « TEST e2e », dans `.env.test`).
- Toute migration sur la prod : plan validé **et** accord explicite pour la migration, SQL montré avant.

## Synchronisation (le cœur technique)
- **Jamais de retour silencieux** : quand le serveur refuse une saisie (erreur 42501, 23514…) ou la **neutralise** (le trigger remet des champs à leur valeur d'origine), l'app revient à l'état du serveur **et l'affiche** (avis d'erreur, `js/ui/notices.js`). L'outbox retient les clés réellement modifiées (`touched` : « ended_at », « data.kind »…) ; seules celles-là sont comparées à la ligne renvoyée par le serveur.
  - Le texte de l'avis distingue deux causes (`neutralizedDetail` dans `calc.js`, tests `tests/notices-sante.test.js`) : **pas le droit** (garde sur la saisie d'un autre : « seuls les parents ou Maman peuvent la changer ») ou **champ figé pour tout le monde**, parents et auteur compris (type, saisie visée, message cité, rappel visé d'un « Pas aujourd'hui » : « … ne change pas après coup »).
  - Tout part en **upsert** (INSERT … ON CONFLICT) : le trigger BEFORE INSERT et les CHECK s'appliquent d'abord à la ligne **proposée**. Un changement impossible pour cette ligne (ex. une couche devenue « Pas aujourd'hui » sans rappel) est donc **refusé** (23514, 23503) au lieu d'être neutralisé : c'est l'avis « Saisie non enregistrée » qui s'affiche. Les deux cas sont couverts par l'e2e `sommeil-reveils` (avis).
- **IndexedDB est la source de vérité de l'affichage.** L'interface lit toujours en local, jamais directement depuis Supabase.
- Chaque saisie est écrite en local et ajoutée à l'**outbox**, puis envoyée en `upsert` (onConflict `id`). Rejouer un envoi ne crée jamais de doublon.
- **L'ordre de la file est l'ordre des saisies** (`queued_at` toujours plus grand que le dernier en file, même si l'horloge recule ou si deux saisies tombent à la même milliseconde ; modifier une saisie en file ne change pas sa place). La base n'accepte qu'un sommeil ouvert par bébé : la fin d'un dodo doit partir avant le suivant, sinon il est refusé puis abandonné. Une saisie modifiée pendant que le serveur la refuse reste en file (`dropLocal` compare `rev`).
- L'outbox est vidée au démarrage, au retour du réseau (`online`), au retour au premier plan (`visibilitychange`) et après chaque saisie.
- Sync delta : `events` où `updated_at > dernier_sync` (supprimés inclus), au démarrage et à chaque retour au premier plan. **iOS coupe le WebSocket en arrière-plan** : le Realtime seul ne suffit pas.
- La sync delta relit avec une **marge de recouvrement** : `updated_at > dernier_sync - 2 min`. Le trigger pose `now()`, qui correspond à l'heure du **début** de la transaction et non à celle du commit : une ligne validée tardivement peut porter un `updated_at` antérieur au dernier sync. Les events relus en double sont sans effet (upsert local par `id`). `dernier_sync` = plus grand `updated_at` reçu du serveur, jamais l'horloge du téléphone.
- Realtime `postgres_changes` sur les events du foyer → upsert local → nouveau rendu.
- **Deux rattrapages à chaque abonnement** (v40, `onListening`, `pullFresh`) : Supabase annonce l'abonnement (SUBSCRIBED) **avant** d'écouter vraiment la base, puis le confirme par un message `system` (`extension: "postgres_changes"`, `status: "ok"` ; ne jamais se fier au texte). Une saisie faite entre les deux n'est jamais annoncée. L'app rattrape donc à SUBSCRIBED **et** à ce signal.
  - `pullDelta()` rend le rattrapage déjà en cours, peut-être trop tôt : au signal, passer par `pullFresh()`, qui en lance **un seul de plus** après la fin de celui en cours. Le signal d'un ancien canal est ignoré (`subscription`).
  - Statut `error` : un avertissement dans la console, **jamais le texte du message** (il contient l'identifiant du foyer), et rien d'autre. Le canal reste ouvert, l'app affiche toujours « Synchronisé » et ne reçoit plus rien en direct ; elle se rattrape au retour au premier plan, au retour du réseau ou à la réouverture. D'après la documentation, Supabase réessaie le plus souvent seul (5 à 10 s) ; son « ok » déclenche alors le rattrapage.
- **À surveiller** : le 30 déc. 2026, des saisies d'un autre téléphone ne sont pas arrivées en direct, deux fois : après une longue pause (`dodos.e2e.mjs`), puis sans pause (`reveil-question.e2e.mjs`, 22:27:11 : saisie faite 0,1 s après le rattrapage de SUBSCRIBED). **Cause probable** : l'écart ci-dessus, mesuré le même jour à 2,5 s au premier abonnement après une pause, puis 21 à 37 ms. **Corrigé** par le second rattrapage. **Ce n'est pas prouvé** : aucun journal du direct ces fois-là, et le trou n'est reproduit qu'en simulant l'ordre des messages. Si cela revient, la cause est ailleurs : noter l'heure et la durée de la pause.
- **Une ligne du serveur plus ancienne que la copie locale est ignorée** (`applyRemote`, `isStaleServerRow` : `updated_at` comparé à la microseconde, Postgres raccourcissant la fraction). Sinon un écho Realtime arrivé en retard (téléphone chargé, réseau lent) ramène le téléphone à un état périmé (ex. « dort » alors que le serveur dit réveillée). Tests : `tests/calc-sync-ordre.test.js`, e2e `sync.e2e.mjs` n° 5.
- **Une ligne du serveur pour un event qui attend dans l'outbox est ignorée**, même plus récente : la modification locale reste affichée, part au retour du réseau et gagne (dernière écriture). La comparaison d'`updated_at` ne suffirait pas : la copie en attente garde l'ancien `updated_at`. E2e `sync.e2e.mjs` n° 6.
- Tests e2e : attendre un **état** (`waitSettled` : état local atteint **et** outbox vide, donc tous les envois arrivés dans l'ordre), jamais un délai fixe.
- Conflit sur une modification : la dernière écriture arrivée gagne (acceptable avec 4 utilisateurs). Les créations ne peuvent pas entrer en conflit grâce aux UUID.
- Indicateur discret en haut de l'écran : « Synchronisé » / « Hors ligne » / « 3 en attente ».

## Calculs (`calc.js` : fonctions pures + tests)
- **Prochain sein conseillé** = opposé du sein du dernier segment de la dernière tétée (en cours ou terminée). Aucune tétée enregistrée : pas d'affichage.
- Durée par sein = somme de ses segments. Pause = aucun segment ouvert alors que `ended_at` est null.
- **Une tétée terminée finit toujours avec son dernier segment** (v40, `teteeSetEnd`, comme `teteeStop`) : la durée vient des segments, le « il y a » de `ended_at`, les deux doivent dire la même chose. Fin repoussée : le dernier segment est prolongé (minutes au dernier sein utilisé). Fin avancée : segments raccourcis ; dans une pause, la tétée finit au début de cette pause. Un seul endroit, pour la feuille de modification et « Modifier l'heure » du message de fin.
  - Les champs « HH:MM » ne montrent pas les secondes : une tétée garde les siennes (`keepSeconds`), sinon corriger un commentaire changerait sa durée. Fin avant le début (plus de 12 h après, une fois lue comme celle du lendemain) : refusée.
  - Avant la v40, repousser la fin ne prolongeait pas le segment. Ces tétées ne sont pas corrigées en base : les ouvrir et les enregistrer, même sans rien changer, suffit.
- **Dodos (v39) : `sleepPeriods(events, now)` est la seule base du sommeil**, pour l'accueil, l'anneau, la Journée, les stats, la semaine et la page du pédiatre. Chaque sommeil est découpé par ses réveils, puis les périodes qui se chevauchent sont fusionnées : deux sommeils notés en même temps ne comptent qu'une fois. Une période = un dodo. **Ne jamais additionner des durées de sommeils à côté.**
- **Un réveil termine le dodo.** Un sommeil dont un réveil est resté ouvert (v38) : elle est éveillée depuis le début de ce réveil (`sleepNow` : dodo en cours, dernier dodo, sommeil encore ouvert en base). « Dodo » clôt alors l'ancien sommeil à l'heure de ce réveil et retire ce réveil (`endSleepPlan`), PUIS crée le nouveau.
- **Sieste ou nuit** : selon la plage nuit du foyer, sans choix à la main. Totaux : temps dormi dans la plage = nuit, le reste = siestes (`nightMsBetween`). Libellé d'un dodo : là où se trouve sa plus grande partie (`dodoKind`).
- **Réveils nocturnes** d'une nuit = fins de dodo tombant strictement dans la plage nuit (`nightWakings`).
- **Temps d'éveil en cours** = maintenant − fin du dernier dodo.
- **Temps dormi** = somme des dodos, au prorata de la période (`sleptBetween`) : un jour ne dépasse jamais sa durée réelle (23, 24 ou 25 h). Tests : `tests/calc-dodos.test.js`, `tests/calc-reveils.test.js`.
- **Carte « Aujourd'hui » de l'accueil, historique et vue 7 jours : jours calendaires** (00:00–24:00, Europe/Paris), à toute heure, la nuit comprise. Anneau et compteurs couvrent toujours la même période (`periodSummary`, `ringData`). Seuls les compteurs de la feuille Couche et la carte Santé restent sur 24 h glissantes. Un sommeil à cheval sur minuit est réparti sur les deux jours au prorata.
- Tous les horodatages sont en `timestamptz` ; affichage via `Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris' })`. Attention aux changements d'heure.
- Tests `node --test tests/` : sein conseillé, totaux de sommeil (chevauchement de minuit et changement d'heure compris), résumé 24 h, réveils nocturnes.

## UX : règles non négociables
- **Design de référence : `design/DESIGN.md` et les maquettes `design/maquettes/*.dc.html`** (validé le 9 déc. 2026). Cartes avec icône, libellé court, gros chiffre et une ligne de détail ; une couleur par thème (repas terracotta, sommeil indigo, couches vert) ; police système en chiffres tabulaires ; icônes SVG au trait de 2 px, pas d'emoji. Les écrans non maquettés reprennent le même langage.
- Actions principales dans le bloc du bas (boutons de 70 px, accessibles au pouce) ; navigation dans les boutons ronds en haut à droite. Zones de tap d'au moins 44 px.
- **Enregistrer d'abord, compléter ensuite** : aucun formulaire avant d'enregistrer une action courante.
- Après chaque saisie, un toast de 5 s : « Pipi enregistré · Annuler · Modifier l'heure ». « Modifier l'heure » propose −5, −10, −15, −30 min ou une heure précise.
- Confirmation uniquement pour la suppression depuis l'historique.
- **Mode nuit : la même app en tamisé** (voir `design/DESIGN.md`). Fond `#000`, aucun blanc, les mêmes couleurs par thème mais assourdies. Cette règle **remplace** l'ancienne (« texte ambre ou rouge uniquement »). Automatique selon la plage nuit du foyer ; bascule manuelle Auto / Jour / Nuit dans Réglages › Cet appareil (mémorisée par appareil).
- Mode jour : fond lin `#F6F1EA`, cartes blanches, sobre.
- **Poids en kilos** à la virgule française (« 3,250 kg »), saisis et affichés ainsi partout ; stockés en **grammes** (`formatKg`, `kgInput`, `parseKg` dans `calc.js`). La taille reste en cm, saisie à la virgule (« 49,5 »).
- **Limites** (`LIMITS`, `weightError`, `lengthError` dans `calc.js`) : poids de naissance 0,300 – 7,000 kg ; pesées 0,300 – 30,000 kg ; taille de naissance 35 – 65 cm ; mesures de croissance 30 – 130 cm ; périmètre crânien 25 – 60 cm (`headError`). Fiche de naissance (`babies`) : vérifiée dans l'app seulement, **pas de contrainte en base** (décision du 10 déc. 2026). Mesures de croissance (`events`) : un CHECK de **forme** aux limites larges (`events_croissance_check`, bloc B : 200 – 40 000 g entiers, taille 20 – 150 cm, PC 15 – 80 cm), les limites fines restant dans l'app.
- Libellés avec le prénom : « Cléa s'endort » / « Cléa se réveille », « éveillée depuis… ».
- L'app est pour la famille : **aucune mention médicale** (pas de « Indicateurs informatifs… »). Seule exception, voulue par Luc : la phrase sous les courbes de croissance. Une température ≥ 38 °C est mise en évidence, sans commentaire médical.
- L'app tourne sur **Safari iOS et Chrome Android** : chaque fonction avancée est testée avant usage.
  - Vibration courte de confirmation (`'vibrate' in navigator`, Android uniquement).
  - Wake Lock pendant une tétée en cours (`'wakeLock' in navigator`), relâché à la fin.

## Écran d'accueil (maquettes Accueil-jour / Accueil-nuit)
- En-tête : photo de Cléa dans la pastille (l'initiale tant qu'il n'y en a pas), prénom, puis **son âge** et la pastille de synchro (point vert « Synchronisé », orange « Hors ligne » / « 3 en attente ») sur une même ligne, qui peut passer sous les boutons (la colonne du prénom ne fait que ~86 px sur iPhone 13). Âge (`babyAge`) : « 18 jours » avant 1 mois, puis « 3 mois et 19 jours », puis « 1 an et 2 mois » ; mois comptés **de date à date** (`ageParts` : le 31 janvier + 1 mois sans 31 → le 1er du mois suivant) et, **dans l'en-tête seulement, à l'heure près** : un jour ou un mois n'est complet qu'à l'heure de naissance, heure de Paris (née un 21 à 21h30 : « 5 jours » le 27 à 21h29, « 6 jours » à 21h30). Journal, courbes et page du pédiatre restent à la date (`ageParts`). Masqué sans `birth_at`. Boutons ronds Journée, Stats, Calendrier et Réglages chez les parents ; **Calendrier et Affichage, leur nom écrit dessous, chez la garde** (v37) : photo, prénom, âge et pastille de synchro s'empilent à leur gauche, en partant du haut. Largeurs et gros texte vérifiés avec l'âge le plus long (`bloc-bas.e2e.mjs`).
- Carte Repas : « Dernier repas · il y a · 2 h 10 », carré **PROCHAIN D / Droit** (v39 : un bouton à part, qui ouvre la feuille Repas sans lancer le chrono ; le reste de la carte ouvre les stats. Deux boutons **voisins**, `hero-stats` couvre la carte sous le texte : jamais un bouton dans un bouton), barre de progression vers `feeding_alert_hours` (« rappel à 3 h »), puis « Tétée 18 min · par Maman ». Le temps passe en ambre puis en rouge au-delà du seuil. **Tout part de la FIN du repas** (`lastMeal`, `mealEndMs`) : `ended_at` d'une tétée, `started_at` d'un biberon ; le dernier repas est celui dont la fin est la plus récente (un biberon noté pendant une tétée ne prend pas sa place). « Prochain sein » reste l'opposé du dernier segment de la dernière tétée.
- Tétée en cours (quel que soit le membre qui l'a lancée) : la carte Repas devient un chrono qui ouvre l'écran « Tétée en cours » : chrono total, cartes G et D avec leur temps (un tap sur l'autre sein change de côté), Pause et Terminer. L'écran se referme tout seul à la fin de la tétée. Le chrono se calcule à partir des horodatages, jamais d'un compteur.
- **Éveillée** : cartes Sommeil et Couche côte à côte (Sommeil : « Éveillée », le temps depuis son dernier réveil, « dernier dodo 1 h 20 » ; Couche : temps depuis la dernière, contenu).
- **Elle dort** (v40, `js/ui/carte-dodo.js`, maquette `design/maquettes/carte-dodo.html`) : une **grande carte** sur toute la largeur, « Cléa dort », la durée du dodo **en cours** seulement (à la minute), « depuis 14:15 », et la carte Couche dessous, sur une ligne. Tous les rôles. Un tap ouvre la page Sommeil. Un ancien sommeil avec un réveil resté ouvert : elle est éveillée, pas de grande carte.
  - **La carte est créée une seule fois et ne quitte jamais la page** tant qu'elle dort : `place` (`home.js`) pose les autres cartes autour et seuls ses textes changent. La retirer, même un instant, relance ses animations (les Z repartent de zéro). Même règle pour la carte dont on lit l'anneau.
  - **Sa photo** (`photoUrl`) dans la capuche, sinon le visage dessiné, toujours présent dessous ; posée seulement une fois lue (`decode`) : jamais de rond vide ni d'image cassée.
  - **Texte jamais sur le visage** : `.cd-place` lui réserve la droite ; trop large (petit écran, texte agrandi), le texte la pousse dessous et le ciel grandit. Aucune étoile derrière le texte (elle passerait pour un point).
  - **Nuit** : `:root[data-theme="nuit"]`, des couleurs moitié moins claires écrites une par une et un voile sur la photo. **Jamais `filter` sur un groupe SVG** : WebKit (iPhone) l'ignore, le dessin y resterait en plein jour.
  - Animations en CSS, `transform` et `opacity` seulement ; « Réduire les animations » : scène immobile, trois Z visibles (`!important` nécessaire). Fondu à l'arrivée et au départ (`FADE`). Pendant le fondu de départ, la carte est `data-state="part"`, plus jamais « dort » : ce dodo est fini.
- **Un tap sur une carte (Repas, Sommeil, Couche) ouvre sa page de détail sur 7 jours** (voir « Statistiques »). La carte d'une tétée en cours ouvre le chrono.
- Toasts du sommeil : « Cléa s'endort », « Cléa se réveille », avec Annuler et Modifier l'heure ; l'heure d'un dodo ne passe pas avant son dernier réveil.
- Carte « Aujourd'hui » (**depuis minuit, à toute heure** ; le mode « Cette nuit » a été retiré en v32) : l'**anneau** à côté des compteurs, qui lui servent de légende (sommeil, repas, pipis, cacas), puis les 2 dernières saisies (heure · celui qui l'a fait) et « Tout voir ». Les réveils de la nuit sont dans la page Sommeil. Un tap ouvre la Journée.
- **Anneau de la journée** (`js/ui/anneau.js`, calculs `ringData` et `ringTicks`) : 24 h ouvertes en bas (0h à gauche, 24h à droite), aussi en haut de l'écran Journée pour le jour affiché (en grand, avec sa légende).
  - Quatre pistes concentriques, chacune sa couleur **et** sa forme : sommeil en arcs (un par dodo ; en cours : jusqu'à maintenant), repas en traits, pipi en ronds, caca en losanges. Une tétée et une couche à la même heure restent visibles toutes les deux.
  - Graduations au bord extérieur (`ringHours`) : chaque heure, plus marquées toutes les 3 h.
  - **Lire les heures au doigt** (`ringAt`, `ringRead`, `js/ui/glisser.js`) : glisser sur l'anneau déplace un curseur, qui s'accroche aux repères (4 px) ; au centre, l'heure (de 5 en 5 min entre les repères) et ce qui s'y passe (« 14:05 · Tétée · 22 min », « Dodo », « Rien de noté », « À venir »). Dans la Journée, la lecture commence dès le toucher et une ligne sous l'anneau donne le détail complet (début → fin, gauche / droite, contenu de la couche), à hauteur réservée. Au relâchement, retour à « Dernier ». Sur l'accueil, **un simple tap ouvre toujours la Journée** ; seul un glissement (> 6 px) lit.
  - Le geste appartient à l'anneau : `touchstart` annulé (ni défilement, ni loupe, ni sélection sur iPhone), donc le tap est rendu par `el.click()`. **Un nouveau rendu ne doit jamais retirer l'élément sous le doigt** (le navigateur perdrait le geste) : `refresh()` et la Journée gardent l'anneau tant que `ringIsRead()`, mettent à jour le reste, et le refont à `onEnd`.
  - Trait « maintenant » ; au centre, la dernière saisie de la période (« Dernier · 11:01 · Couche »). Tableau équivalent pour les lecteurs d'écran.
  - Les positions suivent le **temps écoulé** depuis le début de la période, pas l'heure murale : les jours de 23 h et 25 h (changement d'heure) restent justes, et les repères 6h, 12h, 18h se décalent d'autant.
  - Tests : `tests/calc-anneau.test.js` ; e2e : `tests/e2e/accueil-anneau.e2e.mjs`.
- **Bloc du bas** (v34, `js/ui/bloc-bas.js`) : une seule surface opaque, collée au bord (zone sûre comprise), avec dans l'ordre le rappel, la question « Elle est réveillée ? » et la barre **Repas / Couche / Dodo / Souvenirs / +** (v37 ; chez la garde, **Biberon** à la place de Repas, les autres aux mêmes places). Dodo devient **« Réveillée »** quand elle dort (v39) : c'est le seul bouton du sommeil. Si elle se rendort, « Dodo » en crée un nouveau.
  - **Repas** ouvre une seule feuille (`openRepas`, `tetee.js`) : Gauche et Droit (un tap lance le chrono, côté conseillé), un grand bouton Biberon, « Noter une tétée passée ». Tétée en cours : Repas devient **« En cours »** et ouvre le chrono ; un biberon se note alors depuis « + ».
  - **Souvenirs** ouvre la liste. « + » ne propose plus ni la Journée ni cette liste ; Biberon pour les parents.
  - Il est **à côté** de la zone qui défile (`.home-scroll`), dans la colonne `#app` qui, elle, ne défile jamais : ni fixe, ni collant, ni par-dessus. En position fixe dans le cadre qui défilait, il remontait avec le défilement sur iPhone. **Ne jamais remettre d'élément fixe dans une zone qui défile.**
  - `.home` fait toujours 1 px de plus que la zone : c'est elle qui rebondit, jamais la page. Un doigt posé sur le bloc ne fait rien défiler.
  - Une ligne chacune ; un texte très agrandi fait passer les boutons dessous, aucun mot n'est coupé. Les lignes sont mises à jour sur place : un nouveau rendu ne retire jamais le bouton sous le doigt.
  - Hauteur mesurée (`--dock-h`, ResizeObserver) : les toasts se placent juste au-dessus.
- **Plus de ligne « Dort 1:12:05 »** dans le bloc du bas (v40) : la grande carte le dit. La durée vient toujours des heures enregistrées, jamais d'un minuteur local : juste après réouverture et identique sur tous les téléphones.
- **« Elle est réveillée ? »** : une tétée (lancée ou passée), un biberon, une couche ou un bain noté **pendant un sommeil, sans réveil ouvert**, n'est jamais bloqué ; son toast (10 s au lieu de 5) demande « Sommeil en cours : elle est réveillée ? » [Oui, réveillée] (le dodo se termine à l'heure de la saisie) / [Non, elle dort]. Sans réponse, la question **passe dans le bloc du bas** du téléphone qui a fait la saisie (« Elle est réveillée ? · saisie à 03:12 » [Oui] [Non], mémorisée dans le `localStorage`) jusqu'à une réponse, la fin du sommeil ou l'annulation de la saisie. Rien n'est demandé si l'heure de la saisie précède l'endormissement ou tombe dans un réveil déjà noté. Tous les rôles. Calcul : `suggestsAwake`, `wakingPrompt`, `pendingWakingPrompt` (`tests/calc-wake-prompt.test.js`) ; interface : `js/ui/wake-prompt.js` ; e2e : `reveil-question.e2e.mjs`.
- **Ligne de rappel** (tous les rôles) : une fois l'heure passée, tant que rien n'est noté aujourd'hui (jour de Paris) : « Vitamine D · 2 gouttes » [**Donnée**] [**Pas encore**]. Un tap sur le nom ouvre la feuille du rappel, avec « Pas aujourd'hui ».
  - **« Pas encore » n'écrit rien en base** (`js/plus-tard.js`, `localStorage`) : sur ce téléphone, la ligne se replie en pastille « Vitamine D à donner » à côté de « Synchronisé ». Elle revient au **créneau de rappel suivant** (`nextSlotMs`, les heures des notifications ; demain après le dernier), en touchant la pastille ou la notification. Les notifications ne changent pas.
  - Plusieurs rappels dus : **une seule ligne** ; la pastille porte les autres (« Fer à donner », « 2 à donner ») et un tap met le suivant sur la ligne. Calcul : `reminderLine` (`tests/calc-ligne-rappel.test.js`).
- **Carte Santé** (bloc D2, entre Sommeil / Couche et « Aujourd'hui » ; tous les rôles) : **trois boutons séparés**, gris neutre.
  - **Température** si elle a moins de 24 h (« 37,2 °C · à 12:41 », en couleur d'alerte à ≥ 38 °C ; ouvre Santé) ; **sinon le dernier poids** (« 3,420 kg · voir la courbe », poids de naissance compris ; ouvre la courbe).
  - **Médicament du jour** (ouvre Santé) : un rappel → « Vitamine D · Donnée ✓ · 09:02 · Maman » (vert), « À donner · rappel à 16:00 » (le prochain créneau du jour ; « pas encore notée » s'il n'y en a plus ; en brun, comme la pastille, une fois l'heure passée) ou « Pas aujourd'hui · par Mamie » ; plusieurs rappels → « Rappels · 1/2 faits · Fer à donner » ; sans rappel → la dernière prise des 24 h ; **deux prises du même médicament le même jour : prioritaire, en couleur d'alerte** (« 2 prises · aujourd'hui »).
  - **Prochain RDV**, **sans limite de date** (`rdvCell` : « 10:30 · demain », « sam. 13:00 · dans 4 jours », « 30 déc. · à 17:15 » ; ouvre le calendrier à son jour).
  - Calcul : `healthCard`, `healthCardText` (`tests/calc-carte-sante.test.js`). « Aujourd'hui » ne porte plus de lignes santé : compteurs et dernières saisies seulement.

## Photo de Cléa (`js/photo.js`)
- Réglages (parents) › fiche de Cléa : « Ajouter une photo » (le sélecteur du téléphone propose galerie et appareil photo), aperçu puis « Utiliser cette photo ».
- Sur le téléphone, avant l'envoi : carré centré (`squareCrop` dans `calc.js`), 512 × 512 au plus, JPEG ~80 %, **moins de 100 Ko** (qualité puis taille réduites si besoin).
- Envoi en upsert vers `avatars/<household_id>/<baby_id>.jpg` (`cacheControl: '0'`), puis `babies.photo_path` et `photo_updated_at` : le Realtime sur `babies` la fait apparaître chez tout le monde.
- Un tap sur la photo de l'en-tête l'ouvre en grand (`openPhotoViewer(photos, index)`, `js/ui/photo-viewer.js` : plein écran sur fond noir, fermeture par un tap, un balayage vers le bas ou Échap ; aussi utilisé par les souvenirs, avec légende et passage d'une photo à l'autre).
- Affichage : téléchargement authentifié, copie dans IndexedDB (`meta`, clé `photo:<baby_id>`, avec `photo_updated_at`) pour le hors-ligne ; l'initiale tant qu'il n'y a pas de photo. Tamisée en mode nuit.

## Statistiques (7 jours calendaires, Europe/Paris)
- Calculs dans `calc.js` (`mealStats`, `sleepStats`, `diaperStats`, `whoDidWhat`, `dailyAverage`), testés dans `tests/calc-stats.test.js`.
- Moyennes par jour : **jours complets seulement** (aujourd'hui exclu), à partir du premier jour où quelque chose a été noté ; à défaut, la valeur du jour.
- Repas : repas par jour, intervalle moyen (**de début à début**, dit dans les libellés des stats et de la page du pédiatre, alors que l'accueil compte depuis la fin), durée moyenne des tétées, gauche / droite, ml de biberon par jour. Page Sommeil (v39) : d'abord « Dormi sur 24 h » et « Plus long dodo » (24 h **glissantes**, seule la partie dans la fenêtre compte), puis la liste de ces dodos ; ensuite les 7 jours : temps dormi par jour (nuit / siestes), plus long dodo, réveils par nuit (rangés au jour du réveil), siestes.
- **Couches** (`diaperStats`, page Couches) : pipis et cacas par jour, puis couches changées par jour (**une couche pipi + caca compte pour 1**, comme la tuile « Couches » de la semaine), intervalle moyen entre deux couches, plus long moment sans pipi et sans caca (en cours compris ; il peut avoir commencé avant les 7 jours), répartition par tranche de 6 h (heure de Paris), couleurs et consistances des cacas où elles sont notées. Des chiffres seulement, aucune interprétation ; sans assez de données : « – ». Tests : `tests/calc-couches.test.js`.
- **« Repas par jour » est une courbe** (`mealCurve`, `dayCurve`), dans l'onglet Stats et la page Repas : axe à partir de 0, valeur écrite au-dessus de chaque point, aujourd'hui en point creux et pointillé avec « en cours », aucun point avant la première saisie (jamais de faux zéro), moyenne des jours complets écrite au bout de sa ligne ; un tap (7 zones) : « mardi 22 décembre · 9 repas (7 tétées, 2 biberons) ».
- **« Pipis et cacas par jour »** (`diaperCurve`, la même `dayCurve` à deux séries), onglet Stats et page Couches : ronds pour pipi, losanges pour caca (les signes de l'anneau), une moyenne chacun ; le plus grand nombre du jour au-dessus de son point, le plus petit en dessous, et les deux points un peu décalés à égalité ; un tap : « mardi · 6 pipis, 4 cacas, 7 couches ».
- **Balance gauche / droite** (`breastBalance`, `balanceBar`), sous les tuiles de « La semaine » et dans la page Repas : calculée sur le temps, repère à 50 %, temps et nombre de tétées par sein (une tétée des deux côtés compte pour chacun), verdict « Équilibré » de 45 à 55 % (pourcentages arrondis, ceux affichés), sinon « Le gauche prédomine (62 %) ». Rien sans tétée. Tests : `tests/calc-repas.test.js`.
- Écran « Stats » (tous les rôles ; chez la garde, par « Voir les stats » en bas de la Journée), deux onglets : **Croissance** (voir « Croissance ») et **Semaine** : la semaine + « Qui a fait quoi » (couches, biberons, couchers par personne, à celui qui l'a fait : `data.fait_par`).
- Graphiques SVG faits main (`js/ui/charts.js`) : teintes `--chart-*` validées (chroma, daltonisme, contraste) en jour et en nuit ; légende dès 2 séries ; valeur du jour touché au-dessus du graphique ; moyenne en pointillé ; tableau équivalent pour les lecteurs d'écran.

## Sommeil dans la Journée (v39 : `dayLines`)
- Une ligne par dodo, au jour où il commence. Un ancien sommeil avec réveils en a plusieurs : un tap sur l'une d'elles ouvre le **sommeil d'origine**, qui dit combien de dodos il compte ; le supprimer les supprime tous (la confirmation le dit). Commentaire, réponses et réactions : sous le premier dodo seulement.
- Un autre sommeil noté pendant ce dodo n'a pas de ligne à lui : « Noté aussi : 07:15 → 09:58 · par Maman », un tap l'ouvre pour le corriger.
- L'ajout, la modification et la suppression d'un réveil restent dans la fiche du sommeil : corriger un oubli. Un réveil commenté garde son texte sous le dodo qu'il termine.

## Santé (V2, bloc A : `js/ui/sante.js`)
- Depuis « + » : tuiles **Température**, **Médicament**, **Rendez-vous**, puis **Bain / Cordon / Ongles en un tap** (« il y a 2 j » sous chacun), et l'entrée **Santé** (écran : médicaments et températures des 7 jours, RDV à venir et des 7 derniers jours, derniers soins ; un tap ouvre la saisie). Tous les rôles.
- Gris neutre ; **couleur d'alerte réservée** à la fièvre (≥ 38 °C) et à deux prises du même médicament le même jour. Aucune mention médicale.
- Température à la virgule, limites de l'app 34–43 °C (`parseCelsius`, `temperatureError`, `isFever`).
- Médicament : un tap sur un rappel actif ou un médicament récent (7 jours), sinon nom + dose. Une prise par un rappel porte `reminder_id`. Correspondance des prises : `reminder_id` d'abord, sinon le nom sans majuscules, accents ni espaces (`normName`, `isTakeOf`).
- **Anti double dose** : « Donnée » (ligne de rappel, notification) et la saisie relisent d'abord le serveur (4 s au plus, « Vérification… »). Déjà notée le même jour de Paris : « Déjà notée à 09:02 par Maman », et une 2e prise demande confirmation. Pas de réseau : l'app dit qu'elle n'a pas pu vérifier et demande aussi confirmation. On écrit « **pas encore notée** », jamais « pas donnée ». Hors ligne, deux prises → « 2 prises aujourd'hui » en couleur d'alerte.
- Rappels : Réglages › Rappels (**parents**) ; libellé, dose, début (08:00), répétition (2 h par défaut ; 1, 2, 3, 4 h ou jamais), fin (22:00) ; « Désactiver » plutôt que supprimer. La ligne de rappel apparaît dès l'heure de début ; la répétition sert aux notifications et au retour d'une ligne repliée (« Pas encore »). Écrits directement sur le serveur (réglages rares) ; chargés avec le contexte (`ctx.reminders`, gardés hors ligne), Realtime sur `reminders`. Garde : lecture seule.
- « Pas aujourd'hui » (`rappel_saute`) : visible par tous (« Vitamine D : pas aujourd'hui · par Mamie »), masque la ligne de rappel pour la journée, n'entre dans aucun total. Se note dans la feuille ouverte en touchant le nom du rappel. Déjà noté ailleurs (23505) : l'app reprend celui-là et le dit (avis d'information).
- RDV : date future possible ; n'apparaît dans la journée qu'une fois passé (`dayLines`). **RDV futurs et « Pas aujourd'hui » n'entrent dans aucun calcul** : résumé 24 h, récap de la journée, stats 7 jours, « Qui a fait quoi », date de première saisie (`firstEventMs(events, now)`). Tests : `tests/calc-sante.test.js` ; e2e : `tests/e2e/sante.e2e.mjs`.
- **Nom d'un RDV « autre »** (v38, `data.precision`, facultatif) : « Quel rendez-vous ? » n'apparaît qu'avec « Autre » (`rdvFields`, saisie et modification), avec « Visible dans le calendrier et les notifications ». Titre partout : « RDV ostéopathe », sans doubler un « RDV » ou « rendez-vous » déjà écrit ; vide : « Rendez-vous ». La règle est à **trois endroits, à changer ensemble** : `rdvTitle` (`calc.js`), `private.rdv_titre` (SQL), `rdvTitle` (`functions/calendrier/traitement.js`) ; parité vérifiée par `tests/rdv-precision.test.js`. La base ne refuse pas une précision sur une autre catégorie (un téléphone pas à jour y perdrait sa saisie) : elle est ignorée. La saisie nettoie le texte avant d'enregistrer (`cleanPrecision` : tabulations, retours à la ligne, caractères de contrôle et espaces insécables deviennent une espace), à la création comme à la modification : la base refuserait le reste. Migration `20261230_rdv_precision` appliquée et fonction `calendrier` redéployée le 29 déc. 2026 (essai à blanc 79/79 puis go ; `verif_rls` 393 à 468).

## Calendrier (bloc D3 : `js/ui/calendrier.js`)
- **Bouton rond Calendrier dans l'en-tête de l'accueil** (bloc D5 ; tous les rôles ; icône `agenda`, calendrier à grille de jours, distincte de l'horloge de la Journée). Choisi plutôt qu'une case de la carte Santé, qui aurait coupé « Papi & Mamie » dans la case médicament.
- Aussi depuis l'écran Santé (« Voir le calendrier », sous les Rendez-vous ; Santé n'y liste plus que les **3 prochains** RDV et « N autres RDV à venir dans le calendrier »). Tous les rôles.
- Un mois (lundi → dimanche), mois précédent / suivant (boutons, pas de balayage : il gênerait le geste retour), « Revenir à aujourd'hui » ; du mois de naissance (sinon un an avant) à un an après.
- **Repères de la grille** : RDV (point foncé, numéro en gras ; passés et futurs), fièvre ≥ 38 °C (point d'alerte), pesées / mesures (`--chart-croissance`). **Pas de repère** pour les rappels, médicaments et soins (trop fréquents) : ils sont dans le détail du jour. Repères repris en mots dans le libellé du jour (lecteurs d'écran).
- **Détail du jour touché** : RDV (heure, catégorie, notes, auteur ; un tap ouvre la modification, droits inchangés) ; aujourd'hui et à venir, les rappels actifs (« donnée à 09:02 par Maman », « pas aujourd'hui », « rappel à 09:00 ») ; jours passés, températures, mesures, soins, médicaments et « Pas aujourd'hui ». Puis **« Ajouter un RDV le 22 décembre »** (ou « Autre RDV ce jour ») : la saisie de RDV s'ouvre avec la date pré-remplie (`openRdv(ctx, { date })`). Un tap sur un jour vide **sélectionne** d'abord (décision du 11 déc. 2026).
- **« Prochains RDV »** : tous, sans limite ; un tap sélectionne le jour dans la grille.
- Calculs en dates murales de Paris (changements d'heure) : `monthGrid`, `calendarMarks`, `calendarDay`, `calendarRange`, `daysUntilLabel`… (`tests/calc-calendrier.test.js`) ; e2e : `tests/e2e/calendrier.e2e.mjs`.
- Aucune migration : lecture de la base locale, et les RDV créés passent par la saisie existante.
- **« Ajouter à mon agenda »** (bloc D4, `js/ui/agenda.js`) : bouton sous chaque RDV **à venir** du détail du jour, **tous les rôles** (garde comprise, décision du 11 déc. 2026). Pour les parents, l'abonnement à tous les RDV vient en premier (v36, ci-dessous) et ce RDV seul est en secours, avec l'annonce du doublon ; la garde n'a que le RDV seul. Pour ce RDV seul, la feuille propose selon le téléphone :
  - iPhone : « Ouvrir dans Calendrier » (le .ics en lien `data:text/calendar`) et « Partager le fichier » (`navigator.share`, sinon téléchargement) ;
  - Android : « Agenda du téléphone » (lien `intent:` ACTION_INSERT pré-rempli, avec `browser_fallback_url` vers Google Agenda), « Google Agenda (site) », « Fichier .ics » (l'app Google Agenda n'importe pas les .ics) ;
  - ailleurs : fichier .ics et Google Agenda.
  - **Exception à « aucun service tiers »** : le lien Google Agenda ouvre `calendar.google.com` avec le titre, l'heure et les notes du RDV, **seulement sur choix explicite** (accord de Luc du 11 déc. 2026 : le RDV finit dans Google Agenda de toute façon). L'app elle-même ne contacte toujours que Supabase.
  - Fichier : un VEVENT, heures en UTC, durée 1 h (un RDV n'a pas de fin en base), alerte 1 h avant, `UID` = id de la saisie, texte échappé, lignes repliées à 75 octets (`buildIcs`, `googleCalendarUrl`, `androidCalendarIntent` ; `tests/calc-agenda.test.js`). Une modification ultérieure du RDV ne suit pas dans l'agenda (dit dans la feuille).
  - **À confirmer sur les vrais téléphones** (Playwright ne peut pas le prouver) : la remise du `data:` à Calendrier sur iPhone (app installée, iOS 26) et l'ouverture de l'agenda par l'`intent:` sur Android. Garder ce qui marche, retirer le reste.

## Abonnement au calendrier (v36 : `js/abonnement.js`, `js/ui/abonnement.js`, `supabase/functions/calendrier`)
- Migration `20261229_calendrier` appliquée et fonction `calendrier` déployée le 29 déc. 2026 (essai à blanc 61/61 puis go de Luc).
- **Parents seulement**, comme les notifications (décision du 29 déc. 2026) : la garde n'a l'abonnement nulle part et le serveur le lui refuse. Le lien d'un compte qui n'est plus parent répond 404 ; ce que son téléphone a déjà téléchargé peut y rester jusqu'à ce que le calendrier y soit supprimé. Redevenu parent, le même lien remarche ; retiré du foyer, non.
- « S'abonner au calendrier de Cléa » : Réglages et « Ajouter à mon agenda ». L'app Calendrier relit toute seule `…/functions/v1/calendrier/<jeton>.ics` : un RDV ajouté, modifié ou supprimé suit, au rythme du téléphone (parfois plusieurs heures).
- **Lien secret, un par compte** : 256 bits tirés sur le téléphone (`crypto.getRandomValues`) ; la base n'a que l'empreinte et ne peut pas le redonner. Le téléphone qui l'a créé le garde (`localStorage`, effacé à la déconnexion). Un autre téléphone du même compte le dit et **ne remplace jamais le lien sans confirmation** : « Créer un nouveau lien » arrête l'ancien partout.
- **Titre et heure seulement**, parce que le lien n'a pas de mot de passe : ni notes, ni prénom, ni auteur. Le nom d'un RDV « autre » est un texte libre (v38) : la fonction l'échappe (`\`, `;`, `,`, toute fin de ligne) et replie les lignes à 75 octets, comme `icsText` et `icsFold` (`calc.js`) ; les changer ensemble. Le format impose en plus un identifiant technique et la date de dernière modification. Calendrier nommé « Clea & Nous ». RDV à venir, et en cours pendant l'heure affichée ; un RDV passé disparaît de l'agenda, pas de l'app.
- Lien inconnu, remplacé, ou d'un compte qui n'est plus parent : 404. Base en panne : 503, **jamais un calendrier vide** (il effacerait les RDV du téléphone).
- `verify_jwt` désactivé sur `calendrier` (l'app Calendrier ne sait pas se connecter). Aucun secret à créer. Déployer : les 2 fichiers, `entrypoint_path` `index.js`.
- **Les journaux de Supabase contiennent l'adresse complète des appels, donc le jeton** : ne jamais les recopier dans un message ni un fichier ; lire `status_code`, pas l'URL.
- L'alerte 1 h avant est dans le fichier mais le téléphone peut la retirer : ce sont les notifications (v33) qui préviennent.
- iPhone : « S'abonner » (lien `webcal:`) et « Copier le lien » (`https:`) **côte à côte**, puis les 4 étapes pour le coller dans Calendrier (libellés de l'assistance Apple pour iOS 26). **Jamais `webcals:`** : d'autres projets signalent qu'iOS le refuse (décision du 29 déc. 2026). Android : l'app Google Agenda ne sait pas s'abonner (aide de Google, déc. 2026) ; copier le lien, puis l'ajouter depuis un ordinateur.
- **À confirmer sur l'iPhone** : l'ouverture de `webcal:` depuis l'app installée. iOS peut faire sa première requête en `http:` avant la redirection vers `https:` (non vérifiable d'ici) ; le lien copié est en `https:`.
- Tests : `tests/calendrier-abonnement.test.js`, e2e `abonnement.e2e.mjs`.

## Notifications (V3, bloc F, v33 : `js/push.js`, `js/ui/notifications.js`, `supabase/functions/notifier`)
- Migration `20261228_notifications` appliquée le 28 déc. 2026 (essai à blanc 117/117 puis go). **Deux cas seulement**, et **parents seulement** (décision du 28 déc. 2026) : la garde ne voit ni le réglage ni l'essai, la ligne de rappel dans l'app lui reste.
- **Médicament** : à chaque créneau du rappel (08:00, 10:00… jusqu'à la fin comprise), tant que ni prise ni « Pas aujourd'hui » n'est noté ce jour de Paris : « Vitamine D : pas encore notée aujourd'hui ». Une prise compte comme dans `isTakeOf` ; `private.nom_normalise` est la copie SQL de `normName` (**les changer ensemble**, test de parité dans `tests/calc-rappels.test.js`).
- **RDV** : la veille à 19:00, puis 1 h avant (« Demain 10:30 · RDV pédiatre », « RDV ostéopathe »). Jamais les notes. Changer seulement le nom ne renvoie rien (même clé d'envoi). Déplacé : annoncé de nouveau (l'heure est dans la clé d'envoi) ; supprimé : plus rien.
- **Rien n'est planifié** : toutes les 5 min, `private.push_tick` recalcule ce qui est dû (`push_dues`) et n'appelle la fonction que s'il y a un envoi. Créneau manqué de plus de 20 min : perdu. Durée de vie courte (10 min à 1 h) ; même `tag` : la nouvelle remplace l'ancienne. **Jamais d'en-tête `Topic`** : Apple refuse l'envoi (400 `BadWebPushTopic`, vu sur l'iPhone le 28 déc. 2026).
- **Jamais deux fois** : la réservation dans `push_log` précède l'envoi. 404 / 410 : abonnement supprimé ; 429 / 5xx : réservation rendue, nouvel essai au passage suivant ; pas de réponse : pas de renvoi (elle est peut-être arrivée).
- **Secrets, jamais dans le dépôt ni dans un message** : le secret d'appel est tiré par Postgres et reste dans le Vault (`push_appel`) ; la fonction le transmet, la base compare. La paire VAPID est le secret `VAPID_KEYS` (`<publique>.<privée>`) de la fonction. La changer (`cles-vapid.mjs --remplacer`) réabonne les téléphones à leur prochaine ouverture.
- `verify_jwt` est désactivé sur `notifier` (pg_cron n'a pas de jeton) : chaque appel est vérifié par le secret ou, pour « Envoyer un essai », par le jeton du compte et la RLS. Redéployer : les 3 fichiers, `entrypoint_path` `index.js`, `verify_jwt` à false.
- **Sur le téléphone** : Réglages › Cet appareil, désactivé par défaut, un réglage par téléphone. iPhone : app installée seulement (sinon l'app le dit). Un tap ouvre le rappel (« Donnée » / « Pas aujourd'hui ») ou le calendrier au jour du RDV (`./?ouvrir=…`). Une notification qui n'est plus vraie est retirée à l'ouverture de l'app. Déconnexion : téléphone désabonné.
- Surveiller : `cron.job_run_details`, `private.push_log`, journaux de la fonction. Tout arrêter : `select cron.unschedule('clea-notifications')`. Ménage chaque nuit (7 jours de passages, 60 jours de journal).
- Tests : `tests/webpush.test.js` (exemple de la RFC 8291), `tests/calc-rappels.test.js`, e2e `notifications.e2e.mjs`.

## Croissance (V2, bloc B : `js/ui/croissance.js`)
- Saisie depuis « + › Pesée / mesure » (tous les rôles) : poids en kg à la virgule, taille et périmètre crânien en cm, date (aujourd'hui par défaut, jamais dans le futur) ; une seule valeur suffit. Toast « Pesée enregistrée · 3,400 kg (+180 g en 7 j) », sans « Modifier l'heure » (la date se règle dans la saisie) ; modification depuis la journée ou l'écran Croissance (date comprise).
- **Courbes sur les repères de l'OMS** (v35, demande de Luc du 29 déc. 2026, qui remplace « pas de courbes OMS ») : `growthView`, la même vue dans l'écran Croissance (case Poids de l'accueil ; Santé, « Voir les courbes » ou une ligne de mesure) et dans l'onglet Croissance de Stats. Tous les rôles.
  - Un onglet par mesure (Poids, Taille, Périmètre crânien). Quadrillage comme dans le carnet, lignes −2, −1, M, +1, +2, zone colorée, mesures par-dessus. Périodes 3 mois, 6 mois, 1 an, 2 ans : la plus courte qui contient son âge (`growthPeriodFor`), modifiable.
  - Un tap sur un point : valeur, place (« entre −1 et M », « sur M », « sous −2 »), écart avec la précédente, date, âge, auteur ; la dernière mesure au départ. **Ni alerte, ni couleur de jugement, ni conseil.** Sous la courbe : « Repères de l'OMS, différents de ceux du carnet. Seul un médecin peut dire si la courbe est bonne. »
  - Puis les 3 dernières mesures de l'onglet (« Voir les N mesures ») et « Nouvelle mesure ». Écran Santé : section Croissance (dernière valeur + écart de chaque mesure).
  - Le poids et la taille de **naissance de la fiche** servent de premier point. Sans date de naissance, pas de courbe : l'app le dit.
- **Données de l'OMS** (`js/oms-filles.js`, 64 Ko, dans le précache, chargé à l'ouverture d'une courbe) : filles, une valeur par jour de 0 à 730, produites par `node outils/oms.mjs` à partir des tables officielles de who.int. **Jamais une valeur tapée à la main.** Le script refuse un fichier dont l'empreinte a changé et recalcule chaque valeur par la formule L, M, S. Arrêt au jour 730 : ensuite l'OMS mesure debout (0,7 cm de moins).
  - `tests/calc-oms.test.js` compare chaque ligne des 6 PDF de l'OMS jusqu'à 2 ans (585 valeurs, par semaine et par mois). Un mois de l'OMS : 30,4375 jours. Comparaison sautée si les PDF ne sont pas sur le PC (`node outils/oms.mjs --pdf` les reprend).
  - **Ne jamais publier les fichiers de l'OMS** (Excel, PDF, texte des PDF : décision de Luc du 29 déc. 2026) : dans le dépôt, seulement les valeurs utiles à l'app, le script et la source citée (OMS, titre, année, date d'accès, liens).
  - Conditions de l'OMS : usage non commercial, source citée, valeurs inchangées, ni logo ni air d'approbation.
- Dessin (`growthCurve`, `js/ui/charts.js` ; calculs `growthChart`, `omsPlace`) : chaque ligne porte son nom au bout, ±1 en tirets, tableau pour les lecteurs d'écran. Teintes `--chart-croissance` (#00769A jour, #2CA0C8 nuit) et `--chart-oms` (#9A3F5C, #A9566F) validées ensemble (daltonisme, contraste).
- Droits : la garde saisit les mesures et ne modifie que les siennes (règle générale du trigger, rien de spécifique).
- **La croissance n'entre dans aucun total** et ne fait pas démarrer les moyennes des stats (`firstEventMs` l'ignore : une pesée est souvent notée après coup, à la naissance ou au RDV). Calculs : `growthSeries`, `growthGain`, `formatGain`, `ageAt`, `growthSummary` (`tests/calc-croissance.test.js`) ; e2e : `tests/e2e/croissance.e2e.mjs`.

## Export et impression (V2, bloc C : `js/ui/export.js`, `js/ui/impression.js`)
- Réglages › Export et impression : **parents seulement** (la garde n'a pas l'entrée). Pas de migration : c'est une lecture de la base locale, après un coup d'œil au serveur (3 s au plus), donc possible hors ligne.
- **Export JSON** (`buildExport`, `exportFileName` dans `calc.js`) : `clea-et-nous-AAAA-MM-JJ.json` ; foyer, membres (nom affiché et rôle), bébé (sans photo), rappels (répétition et heure de fin comprises), saisies (id, type, bébé, début, fin, celui qui l'a fait par son nom, `notee_par` si un autre l'a notée, data). **Sans** saisies supprimées, réactions ni image (d'un souvenir, seules les légendes restent : `photos: [{ legende }]`, jamais d'id, de version ni de chemin) ; **avec** notes, commentaires et réponses (leur `cible` renvoie à l'id exporté). Jamais d'e-mail ni d'identifiant de compte. Envoi par la feuille de partage (`navigator.canShare` avec un fichier), sinon téléchargement.
- **« 7 jours pour le pédiatre »** (`weekReport`, `periodEndMs`) : 7 jours calendaires de Paris jusqu'à aujourd'hui, ou jusqu'au jour choisi (« 7 jours, jusqu'au »). Jour par jour (repas, ml, temps dormi nuit / siestes, réveils de la nuit qui se termine ce jour-là, pipis, cacas : les calculs des stats rappelés avec la fin de période), puis températures (fièvre en gras), médicaments, croissance, RDV (et ceux des 14 jours suivants), soins, notes et commentaires avec leurs réponses. Aperçu à l'écran (thème du téléphone), impression par `window.print()` : CSS `@media print`, A4, noir sur blanc, seul le rapport. Tests : `tests/calc-export.test.js` ; e2e : `tests/e2e/export-impression.e2e.mjs` (PDF A4 dans `test-results/semaine-pediatre.pdf`).
- Import (restauration) : **hors périmètre**.

## Souvenirs (V3, bloc E : `js/ui/journal.js`, `js/souvenirs.js`)
- **« Souvenirs » partout à l'écran** (v37), jamais « Journal » : on le confondait avec la Journée. Le mot ne reste que dans le code (`journal.js`, classes `journal-*`).
- Migration `20261212_bloc_e_souvenirs` appliquée le 12 déc. 2026 (essai à blanc puis go ; `verif_rls` 88 à 120).
- **Plusieurs photos légendées** : migration `20261226_souvenirs_photos` appliquée le 26 déc. 2026 (essai à blanc puis go ; `verif_rls` 138 à 174). Elle étend `events_souvenir_check` (forme de `photos`, sans sous-requête : `jsonb_path_query_array` compte les éléments valides) et `private.souvenir_photo_event` (nouveau nom de fichier) ; ni policy, ni trigger, ni donnée ne change.
- **Vidéos, la base** : migration `20261227_souvenirs_videos` appliquée le 27 déc. 2026 (essai à blanc 40/40 puis go ; `verif_rls` 175 à 214). `events_souvenir_check` connaît `type: "video"` et `duree` dans `photos` (5 vidéos au plus) ; bucket **privé** `souvenirs-videos` (MP4, 6 Mo), mêmes droits que les photos (`private.souvenir_video_event`). Ne jamais remplacer un fichier vidéo sous le même nom : le cache de Supabase sert l'ancien pendant une minute environ.
- « Nouveau souvenir » en haut de la liste, ou « + › Souvenir » (tous les rôles) : premières fois proposées en un tap (`SOUVENIR_SUGGESTIONS`), titre, date (jamais dans le futur), texte, **jusqu'à 20 photos** facultatives : choisies ensemble dans la galerie, compressées une par une (« Préparation des photos : 3 sur 8 »), une ligne par photo (poignée, vignette, légende, « Couverture », retirer) ; on peut en ajouter plus tard en modifiant. Toast « Souvenir enregistré · Premier sourire », sans « Modifier l'heure ».
- **Ordre et couverture** (`js/ui/ranger.js`) : glisser la poignée range les photos, avec défilement automatique près des bords ; un tap sur la poignée ouvre « Monter / Descendre » (flèches du clavier aussi). « Couverture » se choisit sur chaque photo (badge plein sur celle choisie ; par défaut, la première) et **ne dépend pas de l'ordre** : ranger ne change pas la photo de couverture ; la retirer donne sa place à la première. Une seule photo : ni poignée ni « Couverture ». L'ordre vaut pour la grille et le plein écran, la couverture pour la liste.
- **Souvenirs** dans la barre : tous les souvenirs, du plus récent au plus ancien, groupés par mois, l'âge de Cléa à chacun, la photo de couverture et « 6 photos » ; usage du stockage en bas. Un tap ouvre le souvenir : une photo seule en grand, plusieurs en grille de vignettes, la légende dessous (un tap : plein écran avec la légende, balayage gauche / droite, boutons et « 2 / 6 »), texte, réactions et réponses (`openThread` avec `lead`). Étoile dans la journée, anneau dans le calendrier.
- **Âge d'un souvenir** (v37, `memoryAge`, `ageLine`) : une phrase sur sa propre ligne, la date dessous. « Cléa avait 8 jours », « Cléa **a** 8 jours » si c'est aujourd'hui (jour de Paris), « Jour de sa naissance » ; paliers de `ageLong` (« 3 semaines », « 2 mois », « 1 an et 3 mois »). Liste, souvenir ouvert, Journée, détail du calendrier, lecteurs d'écran compris. L'année seulement dans le souvenir ouvert (dans la liste, elle est dans le titre du mois). Sans date de naissance : la date seule.
- **Courtes vidéos** (10 s au plus, 5 par souvenir ; migration `20261227_souvenirs_videos`) : `js/video.js`, `js/ui/video-ajout.js`.
  - Une vidéo **est** un élément de `photos` : même ordre, même légende, même couverture, même fusion entre téléphones. Badge « ▶ 0:08 » sur sa vignette ; « 5 photos · 1 vidéo » dans le fil.
  - Ajout : « Filmer » ou « Ajouter une vidéo » ; plus de 10 s : un curseur choisit le début de l'extrait. Compression **sur le téléphone** (WebCodecs, iOS 16.4 et Chrome Android 94 au moins) : MP4 H.264 + AAC, 720p au plus, sens respecté, ~3 Mo (plafond 6 Mo, sinon 540p puis 360p), sans GPS ni modèle de téléphone, relue avant d'être ajoutée. **Jamais l'envoi de la vidéo d'origine** : si la compression échoue, un message et rien n'est ajouté.
  - Un téléphone qui ne sait pas compresser le dit **au tap, avant tout choix** (« Ce téléphone ne peut pas ajouter de vidéo, tu peux ajouter des photos ») : `canAddVideo()` encode vraiment une image à l'ouverture de la saisie (rien ne peut attendre entre le tap et le sélecteur de fichiers). La lecture reste possible.
  - Son : réencodé ; sans encodeur AAC (iPhone avant iOS 26), recopié tel quel s'il est déjà en AAC ; sinon « Le son n'a pas pu être gardé » [Annuler] [Ajouter sans le son], avant d'ajouter.
  - **Couleurs** : images converties en plage limitée (16-235, BT.709, `nv12`) et étiquette corrigée dans le fichier (`fixRange`). Un canevas donné tel quel à l'encodeur sort en plage complète, que beaucoup de lecteurs affichent trop contrastée ; Safari étiquette « complète » toute image YUV.
  - Lecture (`photo-viewer.js`) : au tap, en plein écran, avec le son ; jamais toute seule en y arrivant par balayage ; pause au tap, au balayage, à la fermeture, en arrière-plan. La vignette couvre la vidéo jusqu'à la première image affichée : illisible, sans réseau ou pas encore arrivée → un message, la légende et la vignette, **jamais un écran noir**, et « Réessayer ».
  - Fichiers : `<foyer>/<souvenir>_<video>.mp4` dans le bucket privé `souvenirs-videos` (MP4, 6 Mo, mêmes droits que les photos par `private.souvenir_video_event`) ; la vignette `…_mini.jpg` avec celles des photos. Même file d'envoi, les photos d'abord ; une vidéo refusée n'arrête rien.
  - Place sur le téléphone : un MP4 n'est téléchargé qu'au tap, puis gardé ; **60 Mo de vidéos au plus** par téléphone (`souvenirs:videos`, `videosToForget`), les moins récemment vues effacées et retéléchargées au tap ; jamais une vidéo pas encore envoyée.
  - Mise en ligne en **deux temps** : v30 lit et conserve les vidéos, v31 les ajoute. Une version plus ancienne que la v30 efface `type` et `duree` en modifiant un souvenir.
  - Tests : `tests/video.test.js`, `tests/calc-journal.test.js` ; e2e `videos.e2e.mjs` et `videos-ajout.e2e.mjs`.
- **Deux formats, une seule lecture** : `souvenirPhotos(e)` rend la liste des photos (`photos`, ou l'ancienne `photo_path` en tête), `withPhotos(data, liste)` l'écrit. Les anciens souvenirs ne sont jamais réécrits : modifier le texte laisse `photo_path` et `photo_v` tels quels ; une légende ajoutée va dans `photo_legende`. L'ancienne photo se déplace et devient couverture comme les autres (`photo_rang`, `couverture`, écrites seulement si elles changent quelque chose). Souvenir modifié ailleurs pendant la saisie : `mergePhotos` et `mergeCover` gardent l'ordre et la couverture choisis ici (ceux d'ailleurs si on n'y a pas touché ici), les photos ajoutées ailleurs vont à la fin.
- Fichiers à plat : `<foyer>/<souvenir>_<photo>.jpg` et `…_mini.jpg` (ancien format : `<foyer>/<souvenir>.jpg`). Compressés sur le téléphone (1600 px / 300 Ko ; vignette 400 px / 40 Ko).
- **La ligne part d'abord, les photos ensuite** (les policies du bucket exigent un souvenir existant) : file `souvenirs:envoi` dans IndexedDB, **une entrée par photo** (`{ id, path, v }`, la même forme qu'avant : une photo en attente à l'ancien format part telle quelle), reprise au retour du réseau. Une photo refusée (4xx) sort de la file avec un avis et n'arrête pas les suivantes ; sans réseau, tout attend. Le téléphone qui les a prises les affiche tout de suite (copie locale, une clé par photo : `souvenir:<nom du fichier>:<v>:<mini|full>`).
- Bucket **privé** `souvenirs` (JPEG, 500 Ko) : lecture si membre ; dépôt et remplacement par l'auteur du souvenir ou un parent, souvenir vivant seulement (`private.souvenir_photo_event`) ; **aucune suppression** : le fichier reste quand le souvenir est supprimé, ou qu'une photo en est retirée (décision du 12 déc. 2026).
- Droits sur la saisie : règle générale du trigger (la garde ne modifie que ses souvenirs ; commente, répond, réagit sur tous).
- Les souvenirs n'entrent dans **aucun** total, ni dans la date de première saisie, ni dans la page du pédiatre ; l'export JSON les garde, avec les légendes seulement (et `type: "video"` pour une vidéo). Tests : `tests/calc-journal.test.js` ; e2e : `tests/e2e/journal.e2e.mjs`.

## Mode garde (rôle `garde`)
- Barre d'actions : **Biberon / Couche / Dodo / Souvenirs / +** (ni tétée ni tire-lait) ; le biberon est l'action forte.
- En-tête : deux boutons, Calendrier et Affichage, leur nom écrit dessous (v37). La Journée s'ouvre par « Tout voir », les Stats par « Voir les stats » en bas de la Journée.
- Carte Repas sans badge de sein : le dernier repas, tous types confondus.
- Peut regarder le chrono d'une tétée en cours, sans le piloter.
- **Termine le dodo en cours, quel que soit son auteur** : Réveillée, puis Annuler / Modifier l'heure pendant 15 min (appliqué par le trigger). Ajoute des réveils à tout sommeil ; ne modifie ensuite que les siens.
- Peut écrire des notes libres, commenter, répondre et réagir sur toutes les saisies (lecture seule pour le reste de celles des autres).
- Santé : saisit température, médicament, RDV, soins et mesures de croissance (modifie les siens), « Donnée », « Pas encore » et « Pas aujourd'hui » depuis la ligne de rappel ; rappels en lecture seule.
- Voit la photo de Cléa, mais ne peut pas la changer.
- Ajoute des souvenirs avec photo ; ne modifie que les siens.
- Pas de notifications (v33 : parents seulement) ; la ligne de rappel reste.
- Ni export ni impression ; le bouton Affichage n'ouvre que « Cet appareil » (affichage, déconnexion). Ni abonnement au calendrier (v36 : parents seulement) ; « Ajouter à mon agenda » reste, un RDV à la fois.

## PWA
- `manifest.json` : `name` et `short_name` « Clea & Nous », `lang` « fr », `display` « standalone », `start_url` et `scope` relatifs, couleurs du mode nuit (`#000` : l'écran de lancement ne doit pas éblouir la nuit), icônes 192 / 512 + maskable, `apple-touch-icon` 180 et favicon 32 dans le HTML.
- Icônes (bébé endormi, 13 déc. 2026) : PNG opaques. La maskable est **dérivée** de `icon-1024` (image réduite à 72 % sur son propre fond flouté) : les pictos du bord tiennent dans la zone sûre (disque de 80 %). iOS garde l'icône prise à l'installation : pour la changer, supprimer la PWA de l'écran d'accueil puis la réinstaller (outbox vide d'abord).
- `shortcuts` (Android) : Biberon, Couche, Dodo, Tétée → `./?action=…`. Au démarrage, l'app lit le paramètre et ouvre directement la saisie.
- **Version** : à chaque mise en ligne, `CACHE` (`sw.js`) et `VERSION` (`js/version.js`) changent ensemble. « Version 40 » tout en bas des Réglages (garde comprise) dit quelle version tourne sur un téléphone.
- `sw.js` : réseau d'abord avec repli sur le cache (comme mes autres PWA). Précache de l'app shell **et** de `vendor/supabase.js`. Les URL `./?action=*` sont servies depuis le cache hors ligne. **Ne jamais mettre en cache les requêtes vers Supabase.**
- Dans le HTML, écrire `Clea &amp; Nous`.
- **Zone de la barre d'état (bloc D1)** :
  - Constat sur iPhone (iOS 26.6.1, app installée, 11 déc. 2026) : « marge du haut 0 px », zone d'affichage 390 × 797 (= 844 − 47). La page **commence** sous la barre d'état (rien ne chevauche au repos), mais la barre d'état est transparente et, quand **la page entière** défile, le contenu remonte sous l'heure. Les écrans qui défilent dans leur propre cadre fixe (`.screen`) n'ont pas ce défaut.
  - **Un écran, une clé d'historique (v35)** : `openScreen` donne une clé à chaque ouverture. Reconnaître l'écran à son nom faisait ignorer le premier « retour » d'un écran déjà ouvert plus tôt (Stats › Repas, retour, Stats, retour).
  - Correctif : **l'accueil défile dans son propre cadre**, jamais la page ; depuis la v34, ce cadre est `.home-scroll`, dans `#app` (position fixe, ne défile pas), et le bloc du bas est à côté (voir « Écran d'accueil »). `.home-scroll` est en position relative, sinon les éléments `sr-only` (absolus) feraient défiler `#app`. Vérifié par les captures e2e et `bloc-bas.e2e.mjs`. **Ne jamais faire défiler la page entière** dans un nouvel écran.
  - **Rien ne glisse de côté (v28)** : `overflow-y: auto` seul rend aussi le cadre défilable en largeur. La classe `sr-only` va sur un `<div>` qui enveloppe la table, **jamais sur la `<table>`** (elle ignore `width: 1px` et `overflow: hidden` : l'accueil glissait sur iPhone dès que la journée était remplie). Garde-fou : `overflow-x: hidden` sur `.home-scroll` et `.screen`. `checkLayout` (e2e) mesure la page, `#app`, `.home-scroll`, `.dock` et chaque `.screen` ouvert, garde-fou ou non ; journée remplie de saisies longues : `accueil-anneau.e2e.mjs`.
  - Gardés : en-têtes décalés de `env(safe-area-inset-top)` (`--safe-top`) et bande fixe couleur de fond (`#statusbar-tint`, élément réel en tête du `body`, z-index 16, au moins 1 px) pour le cas où une version d'iOS annoncerait une marge.
  - **Couleur de la barre d'état (13 déc. 2026)** : iOS 26 **ignore `theme-color`** ; Safari prend le fond de l'élément fixe collé en haut de l'écran. Le voile d'une feuille la tamise ; une fois le voile retiré, Safari ne la relisait pas et la barre restait grisée (menu « + », saisie). Correctif : `#statusbar-tint` et le cadre `#app` de l'accueil ont toujours un fond **déclaré** ; `refreshStatusBar()` (`js/theme.js`) remplace la bande par un clone à la fermeture de chaque voile (feuille, photo en grand) et à chaque changement de thème. **Tout nouveau voile plein écran doit appeler `refreshStatusBar()` en se fermant.** E2e : `ui.e2e.mjs` (« barre d'état »), qui vérifie le mécanisme, pas la teinte peinte par iOS.
  - **Abandonné** : retirer `apple-mobile-web-app-status-bar-style` (« correctif 3 »). La page est déjà placée sous la barre d'état ; ce retrait n'aurait rien changé et aurait imposé de réinstaller la PWA sur chaque iPhone.
  - Correctif vérifié sur iPhone (v21, 11 déc. 2026) ; le diagnostic provisoire de Réglages › Cet appareil est retiré.

## Hors périmètre (ne pas coder sans demande explicite)
Autres notifications que les deux de la v33 (tétée ou sommeil oublié, fièvre, échanges), notifications pour la garde, import / restauration d'un export, photos dans les notes (V3), sélecteur multi-bébés dans l'interface (V3, mais `baby_id` présent partout dès maintenant), code d'invitation, librairies de graphiques, frameworks.

## Feuille de route
- **V1** (à utiliser dès la maternité) : connexion, foyer, couches, tétée, biberon, tire-lait, sommeil, accueil, timeline modifiable, hors-ligne, mode nuit, mode garde, raccourcis Android, réglages minimum.
- **V2** (en 4 blocs, voir `PROMPTS.md`) : **0) sommeil** (fait ; depuis la v39, un réveil termine le dodo), santé (température, médicaments avec rappels en bandeau, RDV, soins), croissance avec courbe SVG (repères de l'OMS depuis la v35), vue 7 jours, export JSON, impression/PDF de la semaine (CSS print + `window.print()`).
- **V3** : **E) journal et « premières fois »** avec photo (fait, migration appliquée le 12 déc. 2026) ; **F) notifications**, réduites à deux cas et aux parents (v33, 28 déc. 2026) ; les RDV dans le calendrier de l'iPhone par abonnement (v36, 29 déc. 2026) ; sélecteur multi-bébés.

## À corriger (v41)
Trois défauts trouvés le 30 déc. 2026, présents avant la v40, laissés tels quels (décision de Luc).
1. **Trigger lent** : dans `private.events_before_write`, `c.id::text = new.data->>'cible'` empêche d'utiliser la clé primaire. Toute la table est relue pour **chaque** réponse, réaction ou réveil enregistré : environ 80 ms, contre moins de 1 ms en comparant des uuid (mesure de Luc). Même chose pour `reponse_a`. Le délai grandit avec la table : le 30 déc. 2026, 36 lignes envoyées ensemble par un test ont dépassé les 8 s permises (« statement timeout », erreur 57014, trois fois).
   - Piste : convertir la **cible** en uuid au lieu de convertir l'id en texte. Une cible mal formée doit toujours donner l'erreur **23503** actuelle, pas une erreur de conversion.
   - `private.events_cascade` cherche aussi par `data->>'cible'` : vérifier si un index partiel est utile.
   - Le foyer de test contient environ 18 700 lignes marquées supprimées, sur 19 000, et chaque suite en ajoute. Proposer un nettoyage **limité à ce foyer**. **Rien ne s'efface sans le go explicite de Luc.**
   - Ce sera une migration : essai à blanc, relecture, puis go. Ensuite, le test « journée remplie » (`accueil-anneau.e2e.mjs`) pourra de nouveau tout envoyer d'un coup : ses petits lots ne sont là que pour cela.
2. **Notification d'un RDV fermée trop tôt** : `tidyNotifications` (`js/push.js`) ferme celle d'un RDV que ce téléphone n'a pas encore reçu, comme s'il était supprimé (reproduit : elle disparaît à la saisie suivante). Piste : ne la fermer que si le RDV est connu ici **et** passé, supprimé ou repoussé. `notifications.e2e.mjs` attend pour cela que le RDV soit reçu : retirer cette attente avec la correction, et tester le cas.
3. **Ancienne photo de Cléa gardée** : la nouvelle photo a la même adresse, le cache de Supabase peut rendre l'ancienne, et le téléphone la garde comme la nouvelle (`photoUrl`, `js/photo.js`). Piste : `cacheNonce` (option de `download` dans supabase-js) avec `photo_updated_at` ; son effet sur le cache est à tester.

## Méthode de travail
- Une phase à la fois (voir `PROMPTS.md`) ; ne pas anticiper la suivante.
- Avant de coder une phase : courte liste de ce qui va être fait.
- Fin de phase : `node --test` au vert, vérification Playwright en viewport iPhone 13 et Pixel 7, puis commit.
- Pour supabase-js, vérifier la doc via Context7 plutôt que de mémoire.
- Le schéma SQL s'applique via le MCP Supabase (**projet `clea-et-nous` uniquement**) et reste versionné dans `supabase/schema.sql`.
