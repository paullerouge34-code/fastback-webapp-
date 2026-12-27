# Fastback 3.0 : la boîte et les sous-branches (2026-12-27)

## Pourquoi

Paul a beaucoup de retours. Il veut plusieurs photos par retour sans créer une session à chaque fois, toute la largeur de l'écran sur ordinateur, et plus de type ni de priorité. **Ses données existantes ne doivent pas disparaître.**

## Approches essayées (prototype cliquable)

- A, le fil : tout le rapport sur une page. Simple, mais long quand il y a beaucoup de retours.
- B, la planche : photos posées librement. Visuel, mais difficile sur téléphone.
- **C, la boîte : choisie par Paul**, avec en plus des sous-branches « à l'infini ».

## Ce que fait l'app

- **Ordinateur (dès 900 px)** : trois volets, projets et branches, liste des retours, retour ouvert.
- **Téléphone** : un volet à la fois, branches → liste → retour. Les boutons de la liste sont en bas.
- **Branches** : on crée une sous-branche dans n'importe quelle branche, sans limite de profondeur. On peut les renommer, les replier, les déplacer (sauf celles du haut) et les supprimer. Le nom est facultatif : sinon le numéro continue (`v1.02.1.3`).
- Une branche affiche ses retours **et ceux de ses sous-branches**, sous un titre par sous-branche. Envoyer à Claude suit la même règle.
- **Coller** : dans un retour ouvert, la photo s'y ajoute ; sinon un nouveau retour est créé dans la branche affichée (depuis tout le projet, dans la dernière branche du haut).
- Recherche, filtre à faire / corrigés, flèches haut et bas, appui long pour changer l'ordre, « Annuler » après une suppression ou un corrigé. Les textes s'enregistrent tout seuls.
- Type et priorité ne se choisissent plus et ne sont plus envoyés à Claude. Sur un ancien retour, une ligne discrète rappelle l'ancien classement.
- Le canvas du projet est remplacé par la liste des branches.

## Données : rien n'est converti

- Même base, même version (`DB_VERSION` 1), mêmes fiches. Les branches restent dans `branches`, les anciennes sessions restent dans `sessions` et s'affichent comme sous-branches.
- Une sous-branche est une fiche `sessions` avec un champ en plus, `parentId` (vide = juste sous la branche du haut). `branchId` reste celui de la branche du haut.
- `feedback.sessionId` contient l'identifiant de la branche ou sous-branche qui range le retour.
- `type` et `priority` restent dans les fiches et dans les sauvegardes. Les anciennes sauvegardes s'importent toujours.
- Une sous-branche dont le parent n'existe plus s'affiche sous sa branche du haut au lieu de disparaître.
- Les changements passent par `db.patch` (relire et écrire dans la même transaction), car la liste et le retour ouvert modifient les mêmes fiches.

## Hors périmètre

- Synchroniser les retours entre appareils ou avec GitHub : ils restent sur l'appareil, l'export sert de sauvegarde.

## Version 3.1 (2026-12-27)

- **Glisser un retour dans une autre branche** : maintenir puis glisser (à la souris, tirer suffit). On le lâche sous le titre d'une autre sous-branche dans la liste, à la place voulue, ou sur n'importe quelle branche à gauche. Une branche repliée s'ouvre quand on reste dessus. Sur téléphone, un panneau « Branches » s'ouvre depuis le bord droit pendant le geste. « Annuler » remet le retour à sa place, Échap arrête le geste.
- **Plusieurs images pour une description** : les images d'un groupe ont le même `groupId` (l'identifiant de la première), et la description est dans le `caption` de la première (`db.imageBlocks`). Sans `groupId`, une image est seule avec sa description : c'est le cas de toutes les images d'avant la 3.1, rien n'est converti. Quand la première image est supprimée ou séparée, la description passe à la suivante.
  - Ajouter : bouton « Image » du groupe, ou cliquer dans le groupe puis Ctrl+V. Ailleurs dans le retour, une capture collée a sa propre description.
  - « Réunir avec les images du dessus » et « Séparer » pour changer après coup.
  - Dans le message pour Claude : une ligne par description, avec toutes ses images.
- **Description sur toute la largeur**, quelle que soit la taille des images.

## Version 3.2 (2026-12-27)

- **Déplacer une carte « image + texte »** du retour ouvert : par sa poignée « Déplacer » ou par l'image. Pendant le geste, les cartes deviennent petites. On peut la lâcher :
  - sur « nouveau retour » : un retour est créé juste après, dans la même branche ;
  - sur un retour de la liste : la carte s'y ajoute ;
  - sur une branche : un retour y est créé ;
  - entre deux cartes : elle change d'ordre.
- On reste sur le retour d'origine, pour en sortir plusieurs à la suite. « Annuler » remet la carte à sa place exacte. Un clic sur la poignée donne les mêmes choix dans un menu. Sur téléphone, un panneau s'ouvre depuis le bord droit.
- `db.moveImages` déplace les images dans une seule transaction.
- Dans la liste, un retour sans titre ni note affiche la description de sa première image.
- Corrigé : sur ordinateur, les autres projets s'affichaient côte à côte.
