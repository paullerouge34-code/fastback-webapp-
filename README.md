# Fastback

Web app (PWA) pour noter vite les feedbacks quand je teste mes apps mobiles, puis les envoyer à Claude pour correction.

- Projet → branches et sous-branches, sans limite de profondeur → retours
- Un feedback = captures annotées (dessin, flèche, rectangle, cercle, texte, flou) + note + écran concerné + statut
- Envoi à Claude : un retour, une branche avec ses sous-branches, ou tout ce qui reste à faire
- Les données restent sur le téléphone (IndexedDB du navigateur)

Design : [`v1`](docs/superpowers/specs/2026-11-03-fastback-v1-design.md), puis [`v3, la boîte`](docs/superpowers/specs/2026-12-27-boite-branches-design.md)

## Mise en ligne (GitHub Pages)

1. Fusionner le travail dans `main`.
2. Sur GitHub : **Settings → Pages → Build and deployment → Source : Deploy from a branch**, branche `main`, dossier `/ (root)`.
3. L'app est servie sur `https://paullerouge34-code.github.io/fastback-webapp-/`.
4. Sur Android (Chrome) : ouvrir l'adresse → menu ⋮ → **Ajouter à l'écran d'accueil**.

## Développement

Aucune étape de build : HTML, CSS et JavaScript (modules ES) servis tels quels.

```
python3 -m http.server 8000   # puis ouvrir http://localhost:8000
```

- `index.html`, `css/app.css`
- `js/app.js` : accueil et routage (`#/p/…`, `#/b/…`, `#/f/…` ; `#/s/…` pour les anciennes adresses)
- `js/box.js` : la boîte (branches, liste, retour ouvert)
- `js/ui.js`, `js/send.js` : fenêtres et messages communs, envoi à Claude
- `js/db.js` : stockage IndexedDB
- `js/annotate.js` : éditeur d'annotation
- `js/share.js` : message pour Claude + menu de partage
- `sw.js`, `manifest.webmanifest` : installation et hors ligne
