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
- Supabase, projet dédié `clea-et-nous` (région Paris) : Auth, Postgres, Realtime. Storage seulement en V3.
- `@supabase/supabase-js` **copié dans `vendor/`** (build autonome, version figée et notée en commentaire), jamais chargé depuis un CDN : il doit être en cache pour le hors-ligne, et l'app ne contacte aucun service tiers autre que Supabase.
- Graphiques en SVG fait main, aucune librairie.
- Hébergement GitHub Pages sous un sous-chemin (`/clea-et-nous/`) : **tous les chemins sont relatifs** (manifest `start_url` et `scope`, service worker, imports).

## Arborescence
```
index.html
style.css
manifest.json
sw.js
config.js            # URL Supabase + clé publishable (publique, protégée par RLS). JAMAIS de clé secrète / service_role.
vendor/supabase.js
js/
  app.js             # démarrage, routage, rôle, paramètre ?action=
  auth.js            # connexion par code OTP
  store.js           # IndexedDB : events, outbox, méta (dernier sync)
  sync.js            # file d'envoi, sync delta, Realtime, statut de synchro
  calc.js            # fonctions PURES (aucun accès DOM ni réseau)
  ui/                # un module par écran
icons/
supabase/
  schema.sql         # script complet et rejouable
  seed.example.sql   # création du foyer + rattachement des comptes (seed.sql réel : ignoré par git)
  verif_rls.sql      # vérifications des droits par rôle
  test_fixture.sql   # foyer « TEST e2e » + comptes de test (hash du mot de passe seulement)
tests/
  calc.test.js       # node --test
  e2e/               # Playwright (npm run e2e), foyer de TEST uniquement
package.json         # dépendances de DÉVELOPPEMENT (playwright, bcryptjs) ; l'app n'en charge aucune
.env.test            # identifiants des comptes de test, ignoré par git
```

### Tests de bout en bout
- `npm run e2e` : deux contextes Chromium connectés aux comptes de test (parent + garde) du foyer **« TEST e2e »**. La session est obtenue par mot de passe via l'API Auth puis injectée dans le stockage : **l'app elle-même ne contient que la connexion par code**.
- Les comptes de test n'appartiennent qu'au foyer de test (vérifié au début des tests) : aucun test n'écrit dans le vrai foyer.
- Les events de test sont supprimés en douceur avant et après chaque exécution.

## Utilisateurs et rôles
- Inscription **fermée**. Les 4 comptes sont créés à la main dans Supabase et rattachés au foyer par le seed.
- Connexion par **code à 6 chiffres reçu par e-mail** (`signInWithOtp` avec `shouldCreateUser: false`, puis `verifyOtp` type `email`). **Pas de lien magique** : sur iPhone, il ouvrirait Safari et non la PWA installée.
- Session persistante et rafraîchie automatiquement : on ne revoit **jamais** l'écran de connexion après la première fois. Appeler `navigator.storage.persist()`.
- Rôles (`household_members.role`) :
  - `parent` : accès complet.
  - `garde` (grands-parents) : saisit tout sauf le journal ; modifie ou supprime **uniquement ses propres saisies** ; pas d'accès au journal, aux réglages ni à l'export. Interface simplifiée (voir « Mode garde »).
- Chaque membre a un `display_name` (« Papa », « Maman », « Mamie », « Papi ») affiché sur chaque saisie : « par Mamie ».

## Modèle de données
Une table `events` unique pour tout ce qui est daté.

- `households` : id, name, night_start (time, défaut 20:00), night_end (défaut 07:00), feeding_alert_hours (défaut 3), created_at
- `household_members` : household_id, user_id, role (`parent` | `garde`), display_name. PK (household_id, user_id)
- `babies` : id, household_id, first_name, birth_at (nullable), birth_weight_g, birth_length_cm, created_at
- `events` :
  - `id` uuid **généré côté client** (`crypto.randomUUID()`)
  - `household_id`, `baby_id`, `type`, `started_at` timestamptz, `ended_at` timestamptz null, `data` jsonb
  - `created_by` (défaut `auth.uid()`), `created_at`
  - `updated_at` **posé par un trigger serveur** à chaque insert/update. Il sert à la sync delta : ne jamais se fier à l'horloge du téléphone.
  - `deleted_at` null : **suppression douce uniquement**, jamais de DELETE
- `reminders` : id, household_id, baby_id, label, dose, time_of_day, active (bandeau de rappel, V2)
- `push_subscriptions` : créée vide pour plus tard. Ne rien coder dessus.

### Types d'événements et contenu de `data`
| type | started_at / ended_at | data |
|---|---|---|
| `couche` | instant | `{pipi, caca, couleur?, consistance?}`. couleur : jaune, vert, marron, noir, autre. consistance : liquide, grumeleuse, molle, dure |
| `tetee` | début / fin (null = en cours) | `{segments: [{sein: "G"\|"D", start, end\|null}]}` |
| `biberon` | instant | `{ml, lait: "maternel"\|"infantile"}` |
| `tirage` | instant | `{ml, sein: "G"\|"D"\|"2"}` |
| `sommeil` | endormissement / réveil (null = dort) | `{kind: "nuit"\|"sieste", kind_manuel: bool}` |
| `croissance` | date | `{poids_g?, taille_cm?}` |
| `temperature` | instant | `{celsius}` |
| `medicament` | instant | `{nom, dose, reminder_id?}` |
| `rdv` | date du RDV | `{categorie: "pediatre"\|"pmi"\|"vaccin"\|"autre", notes?}` |
| `soin` | instant | `{soin: "bain"\|"cordon"\|"ongles"}` |
| `note` | instant | `{texte, premiere_fois, photo_path?}` |

### Contraintes en base
- Index unique partiel : **une seule tétée en cours par bébé** (`type = 'tetee' and ended_at is null and deleted_at is null`). Idem pour `sommeil`. Si un insert échoue sur cette contrainte, l'app récupère l'événement déjà en cours et l'affiche, sans afficher d'erreur.
- Index sur `(household_id, updated_at)` et `(baby_id, type, started_at desc)`.
- CHECK sur `type` (liste ci-dessus) et sur `role`.

### RLS
- Fonctions `is_member(hh uuid)` et `is_parent(hh uuid)` en `security definer stable`, avec `search_path` fixé.
- `households`, `babies`, `household_members`, `reminders` : lecture si membre, écriture si parent.
- `events` :
  - select : membre du foyer ;
  - insert : membre, `created_by = auth.uid()`, et `type <> 'note'` si le membre n'est pas parent ;
  - update : parent, ou `created_by = auth.uid()` (la suppression douce passe par un update) ;
  - **aucune policy delete**.
- Realtime : ajouter `events`, `babies` et `households` à la publication `supabase_realtime`.

## Synchronisation (le cœur technique)
- **IndexedDB est la source de vérité de l'affichage.** L'interface lit toujours en local, jamais directement depuis Supabase.
- Chaque saisie est écrite en local et ajoutée à l'**outbox**, puis envoyée en `upsert` (onConflict `id`). Rejouer un envoi ne crée jamais de doublon.
- L'outbox est vidée au démarrage, au retour du réseau (`online`), au retour au premier plan (`visibilitychange`) et après chaque saisie.
- Sync delta : `events` où `updated_at > dernier_sync` (supprimés inclus), au démarrage et à chaque retour au premier plan. **iOS coupe le WebSocket en arrière-plan** : le Realtime seul ne suffit pas.
- La sync delta relit avec une **marge de recouvrement** : `updated_at > dernier_sync - 2 min`. Le trigger pose `now()`, qui correspond à l'heure du **début** de la transaction et non à celle du commit : une ligne validée tardivement peut porter un `updated_at` antérieur au dernier sync. Les events relus en double sont sans effet (upsert local par `id`). `dernier_sync` = plus grand `updated_at` reçu du serveur, jamais l'horloge du téléphone.
- Realtime `postgres_changes` sur les events du foyer → upsert local → nouveau rendu.
- Conflit sur une modification : la dernière écriture arrivée gagne (acceptable avec 4 utilisateurs). Les créations ne peuvent pas entrer en conflit grâce aux UUID.
- Indicateur discret en haut de l'écran : « Synchronisé » / « Hors ligne » / « 3 en attente ».

## Calculs (`calc.js` : fonctions pures + tests)
- **Prochain sein conseillé** = opposé du sein du dernier segment de la dernière tétée (en cours ou terminée). Aucune tétée enregistrée : pas d'affichage.
- Durée par sein = somme de ses segments. Pause = aucun segment ouvert alors que `ended_at` est null.
- **Sieste ou nuit** : déterminé par l'heure d'endormissement comparée à la plage nuit du foyer. Modifiable à la main : `kind_manuel: true` fige la valeur.
- **Réveils nocturnes** d'une nuit = nombre de fins de sommeil tombant strictement dans la plage nuit.
- **Temps d'éveil en cours** = maintenant − fin du dernier sommeil.
- **Accueil : 24 h glissantes. Historique et vue 7 jours : jours calendaires** (00:00–24:00, Europe/Paris). Un sommeil à cheval sur minuit est réparti sur les deux jours au prorata.
- Tous les horodatages sont en `timestamptz` ; affichage via `Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris' })`. Attention aux changements d'heure.
- Tests `node --test tests/` : sein conseillé, totaux de sommeil (chevauchement de minuit et changement d'heure compris), résumé 24 h, réveils nocturnes.

## UX : règles non négociables
- Boutons d'au moins 56 px de haut, zones de tap larges, actions principales en bas (accessibles au pouce).
- **Enregistrer d'abord, compléter ensuite** : aucun formulaire avant d'enregistrer une action courante.
- Après chaque saisie, un toast de 5 s : « Pipi enregistré · Annuler · Modifier l'heure ». « Modifier l'heure » propose −5, −10, −15, −30 min ou une heure précise.
- Confirmation uniquement pour la suppression depuis l'historique.
- **Mode nuit** : fond `#000`, texte ambre/rouge peu lumineux, aucun blanc. Automatique selon la plage nuit du foyer ; bascule manuelle Auto / Jour / Nuit (mémorisée par appareil).
- Mode jour : clair et sobre.
- Libellés avec le prénom : « Cléa s'endort » / « Cléa se réveille », « éveillée depuis… ».
- Mention visible (pied des stats et réglages) : « Indicateurs informatifs : ils ne remplacent pas l'avis d'un professionnel de santé. » Une température ≥ 38 °C est mise en évidence, sans commentaire médical.
- L'app tourne sur **Safari iOS et Chrome Android** : chaque fonction avancée est testée avant usage.
  - Vibration courte de confirmation (`'vibrate' in navigator`, Android uniquement).
  - Wake Lock pendant une tétée en cours (`'wakeLock' in navigator`), relâché à la fin.

## Écran d'accueil
- Dernière tétée : « il y a 2 h 10 · sein G » + **« Prochain sein : DROIT »** en très gros. Passe en ambre puis en rouge au-delà de `feeding_alert_hours`.
- Chrono de tétée en cours, quel que soit le membre qui l'a lancé : temps total, sein actif, boutons Changer de sein / Pause / Stop. Le chrono se calcule à partir des horodatages, jamais d'un compteur.
- Dernier biberon : « il y a 40 min · 90 ml ».
- Dernière couche : « il y a 1 h · pipi + caca ».
- Sommeil : « dort depuis 1 h 20 » ou « éveillée depuis 45 min ».
- Dernières 24 h : tétées + biberons, pipis, cacas, total de sommeil.
- Barre d'actions en bas : **Tétée / Couche / Dodo / Biberon / +**.
- (V2) Bandeau de rappel : « Vitamine D pas encore donnée aujourd'hui » ; un tap l'enregistre.

## Mode garde (rôle `garde`)
- Barre d'actions : **Biberon / Couche / Dodo / +** (ni tétée ni tire-lait).
- « Prochain sein » masqué, remplacé par « Dernier repas ».
- Pas d'onglet journal, réglages ni export.

## PWA
- `manifest.json` : `name` et `short_name` « Clea & Nous », `lang` « fr », `display` « standalone », `start_url` et `scope` relatifs, couleurs du mode nuit, icônes 192 / 512 + maskable, `apple-touch-icon` 180 dans le HTML.
- `shortcuts` (Android) : Biberon, Couche, Dodo, Tétée → `./?action=…`. Au démarrage, l'app lit le paramètre et ouvre directement la saisie.
- `sw.js` : réseau d'abord avec repli sur le cache (comme mes autres PWA). Précache de l'app shell **et** de `vendor/supabase.js`. Les URL `./?action=*` sont servies depuis le cache hors ligne. **Ne jamais mettre en cache les requêtes vers Supabase.**
- Dans le HTML, écrire `Clea &amp; Nous`.

## Hors périmètre (ne pas coder sans demande explicite)
Notifications push, Supabase Storage / photos (V3), sélecteur multi-bébés dans l'interface (V3, mais `baby_id` présent partout dès maintenant), code d'invitation, librairies de graphiques, frameworks.

## Feuille de route
- **V1** (à utiliser dès la maternité) : connexion, foyer, couches, tétée, biberon, tire-lait, sommeil, accueil, timeline modifiable, hors-ligne, mode nuit, mode garde, raccourcis Android, réglages minimum.
- **V2** : santé (température, médicaments avec rappels en bandeau, RDV, soins), croissance avec courbe SVG, vue 7 jours, export JSON, impression/PDF de la semaine (CSS print + `window.print()`).
- **V3** : journal et « premières fois » avec photos compressées (Storage), sélecteur multi-bébés, éventuellement push.

## Méthode de travail
- Une phase à la fois (voir `PROMPTS.md`) ; ne pas anticiper la suivante.
- Avant de coder une phase : courte liste de ce qui va être fait.
- Fin de phase : `node --test` au vert, vérification Playwright en viewport iPhone 13 et Pixel 7, puis commit.
- Pour supabase-js, vérifier la doc via Context7 plutôt que de mémoire.
- Le schéma SQL s'applique via le MCP Supabase (**projet `clea-et-nous` uniquement**) et reste versionné dans `supabase/schema.sql`.
