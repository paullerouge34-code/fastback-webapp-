# Fastback v1 — design

Date : 2026-11-03 · Statut : validé par Paul (« oui pour tout, commence le dev »)

## Pourquoi

Paul développe des apps mobiles (ex. DopaBreak) depuis son téléphone avec des sessions Claude Code.
Quand il teste ses apps, il veut noter vite les bugs, idées et détails de design, puis les envoyer à Claude pour correction.
Fastback est l'outil de prise de notes de test, pensé pour le téléphone.

## Objectifs v1

1. Classer les feedbacks par **projet → branche de version (v1, v2…) → session de test (v1.01, v1.02…) → feedback**.
2. Un feedback = captures d'écran annotées + note libre + priorité (haute / moyenne / basse), tout optionnel.
3. Annoter les captures : dessin libre, flèche, rectangle, cercle, texte, flou (pixellisation).
4. Statut par feedback : à faire / corrigé.
5. Envoyer à Claude : un feedback, une session, ou tous les « à faire » d'un projet. Le message trie par priorité et demande à Claude de commencer par les hautes.

## Hors périmètre v1

- Note vocale (plus tard, avec transcription en texte)
- Capture d'écran native / bouton flottant (demanderait une app Android native)
- Sync GitHub, création d'issues, comptes, sauvegarde cloud

## Contraintes

- Web app / PWA hébergée sur GitHub Pages (repo public), ajoutée à l'écran d'accueil Android.
- Développée depuis le téléphone via des sessions Claude Code : pas d'étape de build, code lisible tel quel.
- Les données restent sur le téléphone (IndexedDB). Si Paul efface les données du navigateur, tout est perdu.

## Approches envisagées

| Approche | Pour | Contre |
|---|---|---|
| **HTML + JS natif (modules ES), sans build** ✅ | Rien à installer, GitHub Pages sert les fichiers tels quels, chaque session Claude peut modifier un fichier et pousser | Moins de confort qu'un framework pour une très grosse app |
| React/Vite + build GitHub Actions | Écosystème riche | Étape de build à maintenir, plus lourd à faire évoluer depuis le téléphone |
| App native Android | Capture d'écran native possible | Hors de portée d'un dev 100 % téléphone, publication compliquée |

Choix (décision de Claude, Paul a dit oui pour tout) : **HTML + JS natif sans build**.

## Comment c'est construit

- `index.html` + `css/app.css` + `js/*.js` (modules ES), routage par `#hash`.
- `js/db.js` : IndexedDB, magasins `projects`, `branches`, `sessions`, `feedbacks`, `images`.
- `js/annotate.js` : éditeur plein écran sur `<canvas>`. On garde l'image d'origine + la liste des formes, pour pouvoir ré-annoter ; une image rendue (JPEG) sert à l'affichage et à l'envoi.
- `js/share.js` : construit le texte pour Claude ; envoi via le menu de partage Android (Web Share API avec fichiers). Si le partage n'est pas disponible : copie du texte dans le presse-papier.
- `sw.js` + `manifest.webmanifest` : installable et utilisable hors ligne (réseau d'abord, cache en secours).

### Modèle de données

- Project `{id, name, createdAt}`
- Branch `{id, projectId, version, createdAt}` — affichée « Feedback v{version} »
- Session `{id, branchId, number, createdAt}` — affichée « v{version}.{number sur 2 chiffres} », titre = date
- Feedback `{id, sessionId, note, priority: 'high'|'mid'|'low'|null, status: 'todo'|'done', imageIds[], createdAt}`
- Image `{id, feedbackId, original: Blob, shapes: [], rendered: Blob}`

### Écrans

1. **Mes projets** : liste + créer un projet (crée aussi la branche v1).
2. **Canvas du projet** : racine = nom du projet, une colonne par branche, sessions dessous. Boutons « + Nouvelle session », « + Branche vN », « Tout envoyer à Claude ».
3. **Session** : liste des feedbacks (vignette, priorité, statut), « + Ajouter un feedback », « Envoyer cette session ».
4. **Feedback** : captures (ajouter / annoter / supprimer), note, priorité, statut, « Envoyer à Claude ».
5. **Annotation** : outils, couleur, épaisseur, annuler, enregistrer.

### Format du message pour Claude

```
Projet : DopaBreak (v1, session v1.02)
Corrige ces 3 feedbacks. Traite-les dans l'ordre des priorités : haute, puis moyenne, puis basse.

1. [priorité haute] Le bouton Démarrer est caché par la barre du bas
   Captures : image 1, image 2
...
```

Les images sont jointes dans le même ordre (nommées `fb1-img1.jpg`…).

## Laissé au développeur

Style visuel (reprend la maquette), détails d'interaction, messages d'erreur.

## Retours de Paul après le premier test (2026-11-04)

1. **Notes en liste** : la note d'un feedback est une liste de points (un champ par point, Entrée ajoute un point, Retour arrière sur un point vide le supprime). Le premier point sert de titre. Stocké comme avant : un point par ligne dans `note`. Dans le message pour Claude, les points suivants sont des tirets.
2. **Outil Déplacer** dans l'annotation : toucher une annotation la sélectionne. On peut la glisser, la redimensionner avec les ronds blancs (coins, ou extrémités pour une flèche), changer sa couleur ou son épaisseur, la supprimer (corbeille). Toucher un texte déjà sélectionné permet de le modifier.
3. **Couleur = importance** : rouge = haute, orange = moyenne, vert = basse (pastilles H / M / B). Si une capture utilise ces couleurs, le message pour Claude explique ce code couleur.
4. **Bouton retour du téléphone** : il ferme la feuille ouverte (envoi, menus) ou l'écran d'annotation, au lieu de changer de page derrière. Depuis l'annotation, le retour garde ce qui a été dessiné (`js/overlay.js`).

## Retours du 2026-11-04 (suite)

1. **Bouton Enregistrer** sur un feedback, à côté de « Envoyer à Claude » : enregistre, confirme par un message et revient à la session. (La saisie reste enregistrée automatiquement au fil de l'eau.)
2. **Appui long sur une carte de feedback** (`js/reorder.js`) : la carte se soulève. On la glisse pour changer l'ordre (champ `order`, utilisé aussi pour départager les feedbacks de même priorité dans le message), ou on la lâche sur la zone rouge en bas pour la supprimer, avec un bouton « Annuler » pendant 5 secondes. Un appui long sans bouger ouvre un menu avec « Supprimer ».
3. **Canvas** : grande surface qu'on fait glisser dans tous les sens (haut, bas, gauche, droite). À l'ouverture, le nom du projet est centré en haut ; en revenant d'une session, on retrouve la position où on était.

## Retours du 2026-11-04 (3)

1. **Zoom du canvas** : boutons − / 100 % / + en haut à droite, pincement à deux doigts (et Ctrl + molette sur ordinateur). De 30 % à 250 %, zoom et position retenus par projet. Les traits sont calculés en unités de mise en page pour rester alignés à tous les niveaux de zoom.
2. **Supprimer une branche** : toucher l'en-tête « Feedback vN » ouvre un menu avec « Supprimer la branche » (avec confirmation, supprime aussi ses sessions).
3. **Sélection par simple appui** dans l'annotation, quel que soit l'outil : un appui sans glisser sur une annotation la sélectionne et passe en mode Déplacer. Une annotation sélectionnée se déplace ou se redimensionne directement.
4. **Rétablir** : flèche à côté d'Annuler pour refaire ce qui a été annulé.
5. **Partage vers Claude** : avec des images, l'app Claude ignore le texte partagé. Le bouton « Partager » copie donc aussi le texte dans le presse-papier ; la feuille explique de le coller dans le message Claude (appui long → Coller).

## Version 1.5 (2026-11-04)

1. **Sauvegarde** (`js/backup.js`) : sur l'accueil, « Exporter » crée un fichier JSON avec toutes les données, captures comprises en base64. On peut le télécharger ou le partager vers Drive. « Importer » ajoute ou remplace sans rien supprimer. La date de la dernière sauvegarde est affichée.
2. **Filtre et tri** dans une session : Tous / À faire / Corrigés, et « Tri : mon ordre » ou « Tri : priorité ». Le choix est gardé sur le téléphone. Le glisser-déposer garde la place des cartes cachées par le filtre et est désactivé en tri par priorité.
3. **Recadrer** : outil dans l'annotation. Le cadre est gardé avec l'image (`crop`), les annotations restent modifiables, l'image envoyée est recadrée. La corbeille enlève le recadrage, et Annuler / Rétablir le prennent en compte.
4. **Déplacer un feedback** vers une autre session du projet, depuis le menu ⋯ du feedback ou l'appui long sur sa carte.
5. **Type** de feedback (Bug / Idée / Design), en option. Il apparaît en étiquette sur la carte et dans le message pour Claude.
6. **Vert quand c'est fini** : une session, ou une version (« Feedback vN »), dont tous les feedbacks sont corrigés devient verte et un peu transparente dans le canvas.

## Version 1.6 (2026-11-04)

- **Deux destinations** dans la fenêtre d'envoi : « Claude (discussion) » pour une nouvelle discussion, avec un texte qui donne le contexte et demande la cause probable et la correction, et « Claude Code », avec un texte de travail dans le code : corriger dans l'ordre des priorités, vérifier le reste, demander si un point n'est pas clair, un commit par feedback, puis la liste des numéros corrigés. Le dernier choix est retenu.
- **Dépôt GitHub du projet** (optionnel, menu ⋯ du projet), écrit dans le texte pour Claude Code. Une adresse github.com collée est réduite à `propriétaire/dépôt`.

## Version 1.7 (2026-11-04)

- Case **« Claude connaît déjà mon projet »** dans la fenêtre d'envoi. Cochée, elle donne un texte court sans présentation ni consignes : « Autres retours sur… » pour une discussion, « Nouveaux feedbacks à corriger… Même méthode que d'habitude » pour Claude Code, suivi seulement de la liste. Elle est retenue par projet et par destination.

## Version 1.8 et 1.9 (2026-11-04)

- **1.8** : la couleur `theme-color` des barres du téléphone n'est plus bleue.
- **1.9 : style « Nuit »** (style B choisi par Paul sur la page de comparaison des 3 styles). Un seul thème, sombre : bleu nuit #121733, cartes #1b2247, accent ambre #ffb547, priorités lumineuses (rouge #ff6b7a, ambre, vert menthe #4fd08a). Titres en Unbounded, texte en Manrope. Icône de l'app aux mêmes couleurs.
- **Animations du style Nuit** (désactivées si le téléphone demande moins d'animations) :
  - à chaque changement d'écran, la barre descend et les éléments glissent depuis la droite en sortant d'un flou, l'un après l'autre ;
  - la bande rouge des priorités hautes s'illumine deux fois ;
  - le bouton « Tout envoyer » arrive d'en bas en se redressant ;
  - les fenêtres et les messages arrivent avec un ressort ;
  - tout ce qui se touche s'enfonce un peu sous le doigt.
- **Bouton ✓ sur chaque carte** de feedback : il passe le feedback en Corrigé ou le remet à faire sans l'ouvrir. La coche se dessine et le titre est barré.
- Barre de navigation Android : elle prend la couleur du manifeste au moment de l'installation. Pour qu'elle change tout de suite, il faut réinstaller l'app (après une sauvegarde).

## Version 2.0 (2026-11-04)

- **Écran concerné** : chaque projet a sa liste d'écrans (`project.screens`), par exemple Accueil, Minuteur ou Réglages.
  - Dans un feedback, on choisit un écran ou on en ajoute un avec « + Écran ». Un nom déjà connu, même écrit avec d'autres majuscules, est réutilisé.
  - L'écran apparaît en étiquette sur la carte et dans le message pour Claude (`[écran Minuteur · bug · priorité haute]`).
  - Dans une session, « Tri » propose maintenant trois modes : mon ordre → priorité → écran. Le tri par écran regroupe les cartes sous un titre par écran (puis par priorité), avec « Sans écran » à la fin.
  - Menu ⋯ du projet → « Gérer les écrans » pour en supprimer un. Les feedbacks qui l'utilisaient le perdent.

## Version 2.1 (2026-11-05)

- **Note sous chaque capture** (`image.caption`) : un champ sous chaque image du feedback. Dans le message pour Claude, chaque capture est listée avec sa note (`- fb1-img1.jpg : Avant : le bouton est visible`).
- **Nom du feedback** (`feedback.title`, facultatif) : un champ en haut du feedback, ou « Renommer » par appui long sur la carte. Avec un nom, il sert de titre et tous les points de la note deviennent des tirets dans le message. Sans nom, c'est le premier point qui sert de titre, comme avant. Un feedback qui n'a qu'un nom est gardé.
- **Renommer une branche** (`branch.name`) depuis son menu dans le canvas, et **une session** (`session.name`) depuis le menu ⋯ de la session. Un champ vide remet le nom automatique (« Feedback v1 », « v1.01 »). Dans le canvas, une session renommée affiche son nom sur deux lignes, avec le numéro en petit. Les noms sont repris dans le message pour Claude.


## Version 2.2 (2026-12-25)

- **Envoi de plus de 10 images** : Chrome refuse un partage de plus de 10 fichiers, et l'app copiait alors seulement le texte. Les images sont maintenant découpées en parties (10 images et 40 Mo maximum), une pression sur « Partager » par partie. La fenêtre d'envoi reste ouverte et indique ce qui est parti ou ce qui a échoué.
- **Télécharger les images dans la galerie** : bouton toujours présent dans la fenêtre d'envoi. Les fichiers portent exactement le nom écrit dans le message.
- **Noms des captures** : `fb1-img1-2512-1432.jpg` (jour-mois, heure-minute), pour ne pas les confondre avec un ancien envoi. L'extension suit le vrai format (`.png` pour une capture non annotée).

## Version 2.3 (2026-12-27)

- **Coller une capture (Ctrl+V)** : dans un feedback, elle s'ajoute aux captures ; dans une session, elle crée un feedback et l'ouvre. Un texte copié dans un champ se colle normalement.
- **La page garde sa place** : après la suppression, l'ajout ou l'annotation d'une capture, seules les captures sont redessinées. Cocher, filtrer, renommer, ou revenir d'un feedback garde aussi la position dans la liste (`scrolls` dans `js/app.js`).
- **Note de capture sans limite de caractères.**
- **Mise en page ordinateur** (à partir de 900 px) : toute la largeur, cartes en grille, feedback en deux colonnes (captures à gauche, notes et réglages à droite), fenêtres au centre. Le glisser-déposer des cartes marche aussi en grille.
- À venir : refonte de l'organisation des retours (retirer type et priorité, plusieurs photos par retour), à partir d'essais de navigation. Aucune donnée existante ne doit être perdue.

## Version 3.0 (2026-12-27)

Refonte de la navigation (la boîte, sous-branches sans limite, plus de type ni de priorité) : voir [2026-12-27-boite-branches-design.md](2026-12-27-boite-branches-design.md).
