# CV modulaire

*English version below / [Jump to English](#english)*

Application web pour composer un CV sur mesure : on coche les éléments à afficher, on choisit la langue (français / anglais), et on exporte le résultat en PDF au format A4.

Aucune dépendance, aucune étape de build : c'est du HTML, du CSS et du JavaScript pur. Un serveur d'enregistrement est possible, mais facultatif (voir « Enregistrement sur un serveur »).

**[Essayer la démo en ligne](https://hugollbs.github.io/CVModulator/)** (le CV affiché est un exemple fictif)

![Aperçu de CV modulaire : panneau de contrôle à gauche, CV A4 à droite](docs/apercu-fr.png)

Version anglaise : [aperçu](docs/apercu-en.png).

## Utilisation

1. Ouvrir `index.html` dans un navigateur (double-clic, ou `python3 -m http.server` puis http://localhost:8000).
2. Ajouter son contenu avec les boutons « + Ajouter » (expériences, études, compétences, langues…). Les textes se modifient en cliquant dessus (ou avec Tab, puis en tapant ; Entrée valide).
3. Cocher / décocher les éléments, choisir la langue, importer une photo (JPEG, PNG ou WebP, 8 Mo maximum) : une fenêtre permet de la recadrer (paysage, carré, portrait 3:4 ou rond, zoom, déplacement à la souris, au doigt ou aux flèches du clavier).
4. Cliquer sur « Exporter en PDF » (voir ci-dessous).

Les textes d'aide et le contrôle qualité sont masqués : la case « Afficher les indications », en haut du panneau, les fait apparaître.

## Export PDF

Le bouton ouvre la fenêtre d'impression du navigateur. Réglages à choisir :

- Destination : « Enregistrer au format PDF ».
- Format de papier : **A4**, marges : **aucune** (la mise en page gère déjà les marges du CV).
- Échelle : 100 %.
- **Désactiver « En-têtes et pieds de page »** (sinon la date et l'adresse de la page s'impriment sur le CV).
- Activer « Graphiques d'arrière-plan » si les couleurs des titres n'apparaissent pas.

« Études en frise horizontale » place les formations côte à côte, de la plus ancienne à la plus récente d'après leur date de début ; chaque profil retient ce choix.

L'option « Tenir sur une page » resserre d'abord les espaces et la photo sans toucher au texte, puis réduit le tout jusqu'à 50 % s'il le faut ; si cela ne suffit pas, un avertissement s'affiche sous le bouton d'export et il faut décocher des éléments.

## Fonctionnalités

- Contenu bilingue (chaque texte existe en français et en anglais).
- Profils : des préréglages, plus les tiens. « Créer » enregistre la sélection actuelle (cases cochées, langue, niveaux de langue, photo, présentation, ainsi que le contenu des éléments ajoutés qu'elle utilise). Le × supprime un profil, créé ou d'origine ; seuls « Tout » et « Vide » restent toujours affichés.
- Photo : import avec recadrage ; tous les formats occupent la même surface dans le CV. Une photo ronde est enregistrée avec des coins blancs, et un PNG transparent sur fond blanc. « Recadrer » part de la photo affichée et en ajoute une nouvelle (sans serveur, elle remplace la photo importée). Le × supprime une photo, importée ou proposée.
- Mise en page aux conventions d'un CV : une colonne (lisible par les logiciels de tri de candidatures), titres de section en capitales espacées, dates alignées, tiret demi-cadratin.
- Suppression : le × d'un élément le retire du CV, qu'il soit d'origine ou ajouté (annulable pendant 5 s).
- Enregistrement automatique sur le serveur s'il y en a un, sinon dans le navigateur ; l'état est écrit en haut du panneau.
- Aperçu A4 en direct.
- Textes communs : un texte modifié remplace l'ancien pour tous les profils ; un profil ne retient que la sélection. Pour deux formulations, créer deux puces et cocher la bonne.
- Export PDF : le nom de fichier proposé est `CV_Prénom_Nom_profil_LANGUE`.
- Sécurité d'usage : suppression d'un profil annulable pendant 5 s.
- Ordre des sections : présentation, études, expérience, projets, compétences techniques et langues (réunies), engagements, loisirs.
- Contrôle qualité en direct : lignes restantes sur la page, puces de plus de 2 lignes, mots creux, doublons entre sections, format du téléphone.

## Confidentialité

Sans serveur d'enregistrement (cas de la démo), tes données restent dans ton navigateur (`localStorage`). Avec un serveur, elles ne vont que sur celui qui héberge la page : elle interdit toute requête vers un autre site (Content-Security-Policy) ; même les polices (Inter, Newsreader, licence OFL) sont hébergées avec le site, dans `fonts/`.

**Attention : ton adresse, ton numéro de téléphone et ta photo sont stockés en clair** dans `localStorage` (donc lisibles par toute personne qui utilise ce navigateur avec ta session), et sur le serveur s'il y en a un. N'utilise pas l'application avec des données personnelles sur un ordinateur partagé.

Le dépôt ne contient aucune donnée personnelle : `data.js` contient un CV d'exemple entièrement fictif (Camille Martin), à remplacer par le tien. Sans serveur, vider les données du navigateur efface ton CV : il n'y a pas d'autre copie. Si la copie locale est illisible, l'application en garde une copie brute (clés `…-corrompu`) au lieu de l'écraser.

## Enregistrement sur un serveur (facultatif)

Au démarrage, la page demande `api/cv` au serveur qui l'héberge. S'il répond 404, tout reste dans le navigateur. Sinon, tout l'état du CV est enregistré sur le serveur à chaque changement et partagé entre les appareils : éléments, textes, coordonnées, photos, profils créés, cases cochées, langue et mise en page. Un onglet ouvert reprend en une dizaine de secondes ce qui a changé ailleurs.

| Requête | Rôle |
|---|---|
| `GET api/cv` | `{ version, contenu, photos }` (`contenu` vaut `null` au premier lancement) |
| `PUT api/cv` | Reçoit `{ version, contenu, remplace }`, répond `{ version }` ; 409 si `version` n'est plus la dernière |
| `POST api/photos` | Reçoit un JPEG, répond `{ id, photos }` |
| `GET` / `DELETE api/photos/<id>.jpg` | Lit / supprime une photo |

Les requêtes portent l'en-tête `X-CV-Modulaire: 1`, que le service doit exiger pour les écritures (protection contre les appels depuis un autre site). Le service n'est pas dans ce dépôt ; il doit être réservé à un réseau privé ou protégé par une connexion.

Si le serveur ne répond pas, un message le dit ; les modifications attendent dans le navigateur, puis partent dès qu'il revient.

## Tests

Sans dépendance : `node tests/run.mjs` (Node 20 ou plus), ou ouvrir `tests.html` dans le navigateur (via `python3 -m http.server`). Les tests vérifient la validation, le nettoyage des chaînes, le chargement d'un état corrompu, l'aller-retour export / import, le calcul du recadrage et la suppression d'éléments et de photos, et le mélange des données du serveur avec celles du navigateur. Ils sont lancés automatiquement par GitHub Actions.

## Licence

[MIT](LICENSE).

## Structure

| Fichier | Rôle |
|---|---|
| `index.html` | Structure de la page (panneau de contrôle + aperçu) et Content-Security-Policy |
| `style.css` | Mise en forme de l'interface et du CV imprimé, déclaration des polices |
| `data.js` | CV d'exemple fictif, libellés, profils prédéfinis |
| `i18n.js` | Textes de l'interface (français / anglais) et séparateurs |
| `validate.js` | Validation et nettoyage des données (fonctions pures) |
| `quality.js` | Règles du contrôle qualité (mots creux, doublons, téléphone), fonctions pures |
| `sync.js` | Enregistrement sur un serveur : envoi, conflits, pannes, photos |
| `app.js` | Logique : état, stockage, rendu, édition, profils, recadrage de la photo, export |
| `fonts/` | Polices Inter et Newsreader (licence OFL) hébergées avec le site |
| `tests/`, `tests.html` | Tests sans dépendance |

Règle de sécurité : le code n'utilise jamais `innerHTML` (ni équivalent) avec des données de l'utilisateur ; tout passe par `textContent` / `createTextNode`.

---

<a id="english"></a>

# CV modulaire (English)

A dependency-free web app to build a tailored CV: tick the items you want, pick a language (French / English) and export an A4 PDF. Plain HTML, CSS and JavaScript, no build step.

**[Live demo](https://hugollbs.github.io/CVModulator/)** (the CV shown is a fictional example)

## Usage

1. Open `index.html` in a browser (double-click, or `python3 -m http.server` then http://localhost:8000).
2. Add your content with the "+ Add" buttons; click any text in the CV to edit it (or Tab to it and type; Enter confirms).
3. Tick / untick items, choose the language, import a photo (JPEG, PNG or WebP, 8 MB max) and crop it (landscape, square, 3:4 portrait or round, zoom, drag or arrow keys).
4. Edited texts are shared by all profiles; a profile only stores the selection. Live quality checks flag long bullets, filler words, duplicates and phone format.
5. Save the current selection as a named profile ("Create"); × deletes a profile, created or built-in (only "All" and "Empty" always stay).
6. Click "Export as PDF" and, in the print dialog, choose "Save as PDF", paper size A4, no margins, scale 100%, **headers and footers off**.

## Privacy

Without a storage server (as in the demo), everything stays in your browser (`localStorage`). If the host provides the optional `api/` service, everything (items, texts, contact details, photos, profiles, selection, language) is saved there and shared between devices; the page forbids requests to any other site (Content-Security-Policy); even the fonts (Inter, Newsreader, OFL licence) are served with the site, from `fonts/`. **Your address, phone number and photo are stored in plain text** in `localStorage` (and on the server, if any): avoid using the app with personal data on a shared computer.

## Tests

No dependency: `node tests/run.mjs` (Node 20+), or open `tests.html` through a local server. They run on every push with GitHub Actions.

## License

[MIT](LICENSE).
