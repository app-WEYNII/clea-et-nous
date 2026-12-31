# Clea & Nous — Design validé (9 déc. 2026)

Les maquettes de référence sont dans `design/maquettes/`. Ce sont des maquettes HTML statiques : lis-les pour les tailles, couleurs, espacements et la structure. Ne les sers pas dans l'app et ne copie pas leur format (`<x-dc>`, `{{…}}`) : reproduis le rendu dans notre propre HTML/CSS.

| Maquette | Écran |
|---|---|
| `Accueil-jour.dc.html` | Accueil, mode jour |
| `Accueil-nuit.dc.html` | Accueil, mode nuit (Cléa dort) |
| `Tetee-demarrer.dc.html` | Feuille « Nouvelle tétée » (choix du sein) |
| `Tetee-en-cours-nuit.dc.html` | Tétée en cours, mode nuit |
| `Couche.dc.html` | Feuille « Couche » |
| `carte-dodo.html` | Grande carte « Cléa dort » de l'accueil, jour et nuit (v40, validée le 30 déc. 2026) |

## Principes
- **Lisible d'un coup d'œil.** Chaque carte contient une icône, un libellé court, un **gros chiffre** et une seule ligne de détail. Pas de phrases à lire.
- **Les actions sont séparées de la navigation.** Les actions sont dans le bloc du bas, la navigation dans les boutons ronds en haut à droite (quatre chez les parents ; deux chez la garde, leur nom écrit dessous en 13/600).
- **Une couleur par thème** : repas en terracotta, sommeil en indigo, couches en vert.
- **La nuit, c'est la même app en tamisé.** Cette règle **remplace** l'ancienne (« texte ambre ou rouge uniquement »). Fond `#000`, aucun blanc, les mêmes couleurs par thème mais assourdies.
- **Police système** : `-apple-system, BlinkMacSystemFont, "SF Pro Text", Roboto, "Segoe UI", sans-serif`, avec `font-variant-numeric: tabular-nums` partout. **Supprimer Atkinson Hyperlegible** (fichier dans vendor, `@font-face`, préchargement, entrée de précache, test associé).
- Pas d'emoji. Icônes en SVG avec un trait de 2 px, comme dans les maquettes.

## Couleurs
**Jour**
- Fond `#F6F1EA` · surfaces `#FFFFFF` · texte `#2B2622` · texte secondaire `#6F655C` · séparateurs `#F1EAE1` · bouton neutre `#F1EAE1`
- Ombre des cartes `0 2px 10px rgba(43,38,34,.06)` · ombre du bloc du bas, vers le haut, `0 -4px 20px rgba(43,38,34,.12)` (la nuit : un filet)
- Repas : fort `#B9532A` (texte blanc) · doux `#F8EEE8` (texte `#8E3F1F`) · barre de progression `#D98A63` sur `#F3E6DD` · pastille de l'en-tête `#F3D9C8` / `#9A4422`
- Sommeil : fort `#4B5AA8` · doux `#ECEEF8` (texte `#3A4790`)
- Couche : fort `#2F7A68` · doux `#E8F3EF` (texte `#1F5A4C`)

**Nuit**
- Fond `#000000` · surfaces `#151215` (secondaires `#111012`) · texte `#D9C8B2` (chrono `#E8D6C0`) · texte secondaire `#8E8070` · séparateurs `#221D20` · bouton neutre `#211D20` (texte `#B5A590`)
- Repas : surface forte `#3A2419` (texte `#E8B494`) · accent `#D59A78` · doux `#241A15` · barre `#8F5A3E` sur `#241C18`
- Sommeil : `#9BA3D6` · doux `#181B2B`
- Couche : `#7DBAA9` · doux `#14221E`

**Santé** (jour et nuit) : **gris neutre** (texte et texte secondaire du thème). Deux exceptions seulement :
- **couleur d'alerte** pour la fièvre (≥ 38 °C) et pour deux prises du même médicament le même jour ;
- **vert « fait »**, dans la carte Santé de l'accueil seulement, pour la valeur de la case médicament quand tout est fait aujourd'hui : « Donnée ✓ » (un rappel donné) et, avec plusieurs rappels, « 2/2 faits ». Vert du thème Couche (`#2F7A68` jour, `#7DBAA9` nuit, variable `--couche`). Exception validée par Luc le 11 déc. 2026 (bloc D2). Rien d'autre en vert : ni « Pas aujourd'hui », ni l'écran Santé, ni le calendrier.

## Formes et tailles
- Rayons : cartes 24 à 26 · boutons d'action 20 · bloc du bas 26 (en haut) · ses boutons 16 · pastilles 12 · feuilles 28 (en haut) · boutons d'icône ronds.
- Texte : chiffre principal 50/700 · chiffres des cartes 30/700 · chrono 84/300 · libellés 14/600 · détails 14–15 · titres d'écran 22–24/700.
- Zones de tap d'au moins 44 px ; boutons d'action de 70 px de haut ; cartes G/D de 190 à 240 px.

## Écrans
1. **Accueil**
   - En-tête : pastille avec l'initiale (ou la photo), prénom, puis sur une même ligne l'âge (« 18 jours », « 3 mois et 19 jours », « 1 an et 2 mois ») et la pastille de synchro. Cette ligne passe sous les boutons ronds : l'âge tient toujours en entier, sans toucher la pastille (texte très agrandi : elle passe dessous). Chez la garde, l'âge puis la pastille sous le prénom, le tout aligné en haut avec les deux boutons. Calculé depuis `birth_at`, à l'heure de naissance près ; si la date est vide, on ne l'affiche pas.
   - Carte Repas : « Dernier repas · il y a · 2 h 10 » (depuis la fin du repas), carré **PROCHAIN D / Droit** (104 × 116 ; v39 : un bouton à part, plus sombre et un peu plus petit sous le doigt, plus clair la nuit ; le reste de la carte est l'autre bouton), barre de progression vers `feeding_alert_hours` avec « rappel à 3 h », ligne de détail « Tétée 18 min · par Maman ».
   - Éveillée : deux cartes, Sommeil (« Éveillée », « dernier dodo 1 h 20 ») et Couche.
   - Elle dort (v40) : la grande carte du dodo, sur toute la largeur, puis Couche sur une ligne (52 px : libellé, 22/700, contenu à droite).
     - Un ciel de nuit même en mode jour (`#262A5C` → `#5A5FA8`), des nuages, la lune, le doudou, Cléa dans sa capuche d'ourson, sa photo à la place du visage. Style doux et rond, aucun contour.
     - Texte en haut à gauche : « Cléa dort » 15/700, durée 34/700 (30 sous 360 px), « depuis 14:15 » 14. Rien derrière lui, étoiles comprises.
     - Nuit : ciel `#0B0D1C` → `#1C2040`, durée `#D9C8B2`, texte `#9BA3D6`, Z `#B89F6C`, lune et étoiles à 55 %, chaque autre couleur du dessin divisée par deux, voile noir à 50 % sur la photo.
     - Mouvements lents : trois Z (5,4 s), respiration de la couverture et de la tête (4,2 s), étoiles (4 s) ; fondu de 0,3 s à l'arrivée, 0,2 s au départ.
   - Carte Santé (bloc D2, v34) : trois boutons côte à côte, Température de moins de 24 h ou Poids (teinte `--chart-croissance`, chevron) / médicament du jour / Prochain RDV (libellé 12/600 avec icône 15 px, valeur 18/700, détail 13), séparés par un filet ; ils ouvrent Santé ou la courbe, Santé, le calendrier. Rappel dû : « À donner » en brun (`--sync-warn-ink`), comme sa pastille. Couleurs : voir « Santé » ci-dessus.
   - Carte « Aujourd'hui », depuis minuit à toute heure (la nuit aussi) : l'anneau de la journée et, à côté, les pastilles de compteurs qui lui servent de légende, puis les 2 dernières saisies (heure · celui qui l'a fait) et un lien « Tout voir ». Pas de lignes santé (elles sont dans la carte Santé).
   - Bloc du bas (v34, maquette du 29 déc. 2026) : une surface opaque, collée au bord, coins hauts arrondis, de la couleur des cartes. Une ligne de rappel (pilule, nom 16/700, dose 13, « Donnée » en encre pleine, « Pas encore » neutre), un filet, la question « Elle est réveillée ? » en indigo quand elle attend une réponse (« Oui », « Non »), puis Repas (« En cours » pendant une tétée) / Couche / Dodo (« Réveillée », avec le soleil, quand Cléa dort) / Souvenirs / + (v37). Souvenirs est neutre, comme « + », avec l'étoile ; un peu plus large que les autres, son nom tient en entier dès 360 px. Boutons des lignes : 48 px de haut.
   - Rappel replié (« Pas encore ») : pastille « Vitamine D à donner » (couleurs `--sync-warn-*`, 14/700) à gauche de « Synchronisé », les deux sur leur propre ligne, à droite.
2. **Repas** (feuille, v37 ; la maquette « Nouvelle tétée » plus le biberon) : deux grandes cartes G et D ; le sein conseillé est rempli et porte un badge « Conseillé ». Dessous, un grand bouton Biberon (64 px, terracotta doux), puis « Noter une tétée passée ».
3. **Tétée en cours** : chrono total, puis « depuis HH:MM · lancée par X ». Deux cartes G et D avec leur temps et un badge « En cours », « En pause » ou « Changer » ; un tap sur l'autre carte change de sein. Pause et Terminer en bas.
4. **Couche** (feuille) : une rangée « Changée par » (pastilles de 44 px, une par membre, les parents d'abord ; moi présélectionné, cerné d'encre comme « Maintenant », même largeur choisi ou non), trois grands boutons Pipi / Caca / Les deux avec le compteur sur 24 h, puis la ligne « C'était : Maintenant / −10 min / −30 min / Autre… ».
5. **Toast après saisie** : même comportement qu'aujourd'hui (Annuler · Modifier l'heure), restylé en carte arrondie au-dessus de la barre d'actions.
6. **Écrans non maquettés** (historique, réglages, biberon, tire-lait, connexion) : même langage (cartes, pastilles, feuilles, couleurs par thème). Biberon : « Donné par » en haut, comme pour la couche. Rendez-vous (v38) : avec « Autre », un champ « Quel rendez-vous ? » sous la catégorie, et sa ligne d'aide (13, encre atténuée) ; rien pour les autres catégories. Réglages : « Version 39 » tout en bas (13, encre atténuée, centré).
   Page Sommeil (v39) : deux tuiles (« Dormi sur 24 h », « Plus long dodo »), une carte « Dodos des dernières 24 h » (une ligne de 44 px par dodo : début → fin à gauche en 15, durée à droite en 15/700, un filet entre deux), puis « 7 derniers jours ». Journée : une ligne par dodo ; « Noté aussi : … » souligné, 14, encre atténuée.
7. **Mode garde** : barre Biberon / Couche / Dodo / Souvenirs / +, aux mêmes places que chez les parents. Dans la carte Repas, pas de badge sein : le dernier repas, tous types confondus.
8. **Anneau de la journée** (accueil et écran Journée) : 270°, ouvert en bas, 0h à gauche et 24h à droite. De l'extérieur vers le centre : sommeil (arcs indigo), repas (traits terracotta), pipi (ronds verts), caca (losanges ocre). Une piste, une forme et une couleur par sorte : jamais la couleur seule. Trait fin « maintenant » en encre de texte ; au centre, « Dernier · 11:01 · Couche ». Au bord extérieur, une graduation par heure (1 px, atténuée), plus longue et plus épaisse toutes les 3 h. Lecture au doigt : curseur en encre de texte terminé par un rond creux, repère lu cerné d'encre, « maintenant » atténué ; au centre, trois lignes (heure, nom, détail) ; dans la Journée, le détail complet sous l'anneau, sur une hauteur réservée (au repos : « Glisse le doigt sur l'anneau pour lire les heures »). Légende (les compteurs sur l'accueil), tableau pour les lecteurs d'écran, teintes validées en jour et en nuit.
9. **Courbes par jour** (Repas ; Pipis et cacas) : trait de 2 px, points de 8 px, valeurs en encre ; aujourd'hui en creux et pointillé, « en cours ». À deux séries : une forme et une couleur chacune, moyenne en pointillé de la même couleur, chiffre au bout. **Répartitions** : une ligne par part (libellé, barre fine arrondie au bout, nombre en gras, pourcentage).
10. **Souvenirs** : dans la liste, la couverture, le titre (17/700), l'âge (« Cléa avait 8 jours », 16/600, encre), la date dessous (14, encre atténuée) et « 6 photos ». Ouvert, l'âge en 18/700, la date en 15. Ouvert : une photo seule en grand, sinon une grille de 2 colonnes de vignettes carrées (rayon 16), légende centrée dessous (15/600). Plein écran sur noir : légende (18/600), « 2 / 6 » entre deux boutons ronds de 48 px, balayage gauche / droite, vers le bas pour fermer. Saisie : un bloc par photo (rayon 18) : poignée à six points sur toute la hauteur (44 px de large), vignette, champ légende et, dessous, « Couverture » (texte discret ; badge plein avec une coche sur la photo choisie) et le bouton rond pour retirer. Photo tenue : cernée d'encre, légèrement soulevée. « Monter / Descendre » n'apparaissent qu'au tap sur la poignée. Photos tamisées la nuit, comme partout. **Vidéos** : la même vignette, avec sa durée en bas à droite (pastille noire à 72 %, triangle plein, 13/700). Plein écran : ▶ rond de 84 px au centre, effacé pendant la lecture ; un tap met en pause ; croix ronde de 48 px en haut à droite (le tap ne ferme plus) ; message d'erreur dans un bloc centré, la vignette estompée derrière, la légende toujours dessous. Saisie : « Filmer » et « Ajouter une vidéo » côte à côte sous « Ajouter des photos » ; extrait et avancement dans un bloc (rayon 18), curseur et barre terracotta.
11. **Croissance** (v35, maquette du 29 déc. 2026) : onglets Poids / Taille / Périmètre crânien ; une carte avec la valeur (30/800), sa place et l'écart, la date et l'âge, les périodes 3 mois / 6 mois / 1 an / 2 ans, puis la courbe : quadrillage fin (traits marqués aux graduations chiffrées), zone des repères de l'OMS en bordeaux clair, plus soutenue entre −1 et +1, M en trait plein de 1,8 px, ±1 en tirets, ±2 en trait fin, le nom de chaque ligne au bout. Mesures en bleu-vert, points de 8 px cernés de la couleur de la carte, 12 px pour celui qui est lu. Aucune couleur de jugement. Sous la carte, la phrase de source (13, encre atténuée), les 3 dernières mesures, puis « Nouvelle mesure » en encre pleine. Repères : `--chart-oms` `#9A3F5C` jour, `#A9566F` nuit ; noms des lignes `#8C3A57` / `#C98CA0`.
