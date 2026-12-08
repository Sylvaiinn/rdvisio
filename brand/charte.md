# Charte graphique Rdvisio

Version de la charte : 1.1 (pour Rdvisio 1.9.1). Cette charte décrit l'identité du projet (site, dépôt, supports, vidéo). Elle s'appuie sur les variables CSS réelles de `public/app.css` : les neutres, les couleurs d'état, les rayons et la police sont ceux de l'application, la couleur d'accent est la sauge, désormais aussi celle par défaut de l'application (voir « Alignement avec l'application »).

## Principes

- **Sobre et lisible.** Une seule couleur d'accent, un fond neutre, du texte encre. Aucun dégradé, aucune ombre portée, aucune tuile d'icône, aucun emoji, aucune pastille décorative.
- **Accessible d'abord.** Tous les textes atteignent le niveau AA de WCAG 2.2 (4,5 : 1), vérifié par calcul (tableau plus bas). Le focus clavier est toujours visible, le mouvement reste discret.
- **Autonome.** Aucune police, image ni script chargé depuis un serveur tiers ; tout est dans le dépôt.
- **Honnête.** On n'annonce que ce que le code ou le README confirme.

## Logo

Le logo associe un monogramme (un « R » tracé au trait dans un carré arrondi) et un logotype « Rdvisio » en Inter 600, espacement des lettres -2 %. Les textes des SVG sont convertis en tracés : ils s'affichent à l'identique sans police installée.

| Fichier | Usage |
|---|---|
| `brand/logo.svg` | Logo par défaut, sur fond clair : monogramme sauge 700, R blanc, logotype encre |
| `brand/logo-dark.svg` | Sur fond sombre : monogramme sauge 300, R encre, logotype clair |
| `brand/logo-mono.svg` | Une seule couleur (encre `#1f1f1d`), R évidé : tampon, impression noir et blanc, gravure |
| `brand/logo-mono-white.svg` | Une seule couleur (blanc), pour fonds photo ou couleur unie sombre |
| `brand/monogram*.svg` | Monogramme seul (mêmes quatre variantes), pour avatars et icônes |
| `brand/monogram-512.png` | Monogramme 512 × 512 PNG transparent, à téléverser comme logo d'instance (l'administration refuse les SVG) |
| `brand/favicon.svg` | Icône d'onglet : monogramme sauge, trait plus épais pour rester lisible à 16 px |
| `brand/share.svg`, `brand/share.png` | Image de partage 1 200 × 630, version française (`share-en.*` pour l'anglais) |

Règles :

- **Zone de protection** : la moitié de la hauteur du monogramme (24 unités sur 48) de chaque côté.
- **Tailles minimales** : monogramme 16 px, logo complet 96 px de large.
- **Fond** : logo clair sur fond de luminosité claire, logo sombre sur fond encre `#161615`. Le contraste du monogramme avec son fond doit rester au moins de 3 : 1.
- **À ne pas faire** : déformer ou pivoter, changer les couleurs, ajouter une ombre, un contour ou un dégradé, remplacer la police du logotype, placer le logo sur une photo chargée sans la variante monochrome.
- **Régénération** : `python3 brand/tools/generate.py` (outil de développement, nécessite `fonttools` et `brotli` ; le dépôt livre les SVG produits).

## Couleurs

Les noms de variables sont ceux de `public/app.css`. L'accent est le réglage « couleur » de l'application (`brand_color`) ; les autres valeurs sont celles de l'application, en clair et en sombre.

| Jeton | Clair | Sombre | Rôle |
|---|---|---|---|
| `--brand` (sauge 700) | `#2f6b4f` | `#2f6b4f` | Accent : boutons principaux, marque du site |
| `--brand-ink` | `#275841` | `#8dae9e` | Liens et texte accentué (calculé : `color-mix` 82 % noir en clair, 55 % blanc en sombre) |
| `--weak` | `#ecf2ef` | `#212f27` | Fond teinté (citations, page courante) |
| `--bg` | `#ffffff` | `#161615` | Fond de page (encre sombre en mode sombre) |
| `--surface` | `#ffffff` | `#1c1c1b` | Cartes, champs |
| `--side` | `#f9f9f8` | `#191918` | Bandeaux, pied de page, code |
| `--fg` | `#1f1f1d` | `#ecebe8` | Texte (encre) |
| `--muted` | `#6b6b66` | `#9b9992` | Texte secondaire |
| `--line` | `#ebebe8` | `#2a2927` | Filets |
| `--line-strong` | `#dcdcd8` | `#3a3935` | Bordures d'images et de cartes |
| `--hover` | `#f3f3f1` | `#242423` | Survol |
| `--field-border` | `#8a8a85` | `#8d8b84` | Bordure des champs de l'application (input, select, textarea) |
| `--ok` | `#17693f` | `#58c58a` | Succès |
| `--warn` | `#8a5a00` | `#e0b04a` | Avertissement |
| `--bad` | `#c0392b` | `#f1867d` | Erreur |

Décoratives, hors texte : sauge 300 `#8fc4a4` (monogramme sur fond sombre, pied de l'image de partage) et sauge 100 `#e4ece6`. Le fichier `brand/palette.json` contient toutes ces valeurs et les rapports de contraste ; `node brand/tools/contrast.mjs` les recalcule et échoue si une paire passe sous son seuil.

### Contrastes (WCAG 2.2, calculés)

| Mode | Paire | Rapport | Seuil | Résultat |
|---|---|---|---|---|
| Clair | Texte `--fg` sur `--bg` | 16,51 | 4,5 | AA et AAA |
| Clair | `--muted` sur `--bg` | 5,36 | 4,5 | AA |
| Clair | `--muted` sur `--side` | 5,08 | 4,5 | AA |
| Clair | Lien `--brand-ink` sur `--bg` | 8,21 | 4,5 | AA et AAA |
| Clair | Lien sur fond `--weak` | 7,24 | 4,5 | AA et AAA |
| Clair | Blanc sur `--brand` (bouton principal) | 6,29 | 4,5 | AA |
| Clair | `--ok` / `--warn` / `--bad` sur `--bg` | 6,71 / 5,93 / 5,44 | 4,5 | AA |
| Clair | Bordure de contrôle `--muted` sur `--bg` | 5,36 | 3 | AA (1.4.11) |
| Clair | Bordure de champ `--field-border` sur `--surface` / `--side` / `--hover` | 3,47 / 3,29 / 3,12 | 3 | AA (1.4.11) |
| Sombre | Texte `--fg` sur `--bg` | 15,19 | 4,5 | AA et AAA |
| Sombre | `--muted` sur `--bg` | 6,35 | 4,5 | AA |
| Sombre | `--muted` sur `--side` | 6,17 | 4,5 | AA |
| Sombre | Lien `--brand-ink` sur `--bg` | 7,49 | 4,5 | AA et AAA |
| Sombre | Lien sur fond `--weak` | 5,78 | 4,5 | AA |
| Sombre | Blanc sur `--brand` (bouton principal) | 6,29 | 4,5 | AA |
| Sombre | Bordure de champ `--field-border` sur `--surface` / `--side` / `--hover` | 5,00 / 5,16 / 4,56 | 3 | AA (1.4.11) |
| Sombre | `--ok` / `--warn` / `--bad` sur `--bg` | 8,42 / 9,04 / 7,28 | 4,5 | AA et AAA |
| Logo | R blanc sur sauge 700 / R encre sur sauge 300 | 6,29 / 9,14 | 3 | AA |
| Logo | Logotype encre sur blanc / clair sur encre | 16,51 / 15,19 | 4,5 | AA et AAA |

Règles : ne jamais porter une information par la couleur seule ; le texte courant utilise `--fg`, jamais `--brand` en texte (utiliser `--brand-ink`) ; sauge 300 ne s'emploie que sur fond sombre.

## Typographie

- **Police : Inter** (variable, graisses 100 à 900, sous-ensembles latin et latin étendu). Fichiers : `public/fonts/inter-latin-wght-normal.woff2`, `public/fonts/inter-latin-ext-wght-normal.woff2`.
- **Licence : SIL Open Font License 1.1**, « Copyright 2016 The Inter Project Authors » (https://github.com/rsms/inter). Le texte complet est dans `public/fonts/OFL-Inter.txt` et copié avec les polices du site ; la ligne de copyright ne déclare aucun nom de police réservé. La licence autorise l'intégration, la copie et la redistribution avec le logiciel, à condition de conserver le texte de licence ; la police ne peut pas être vendue seule.
- **Pile CSS** : `"Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif`. Code : `ui-monospace, "SF Mono", Menlo, Consolas, monospace`.
- **Graisses** : 600 pour logotype, titres et boutons ; 500 pour libellés et navigation ; 400 pour le texte courant.
- **Échelle** : application 14 px / 1,55 ; site 16 px / 1,65. Titres 1,15 à 1,25 d'interligne, espacement des lettres -0,02 em (-0,03 em pour le titre principal). Titre principal du site `clamp(2rem, 6.4vw, 3.25rem)`, titres de section `clamp(1.4rem, 3.6vw, 1.9rem)`.
- **Composition** : `text-wrap: pretty` sur les paragraphes, `text-wrap: balance` sur les titres ; largeur de lecture 46 rem au plus.

## Espacements, formes

- **Échelle d'espacement** (base 4 px) : 0,25 · 0,5 · 0,75 · 1 · 1,5 · 2 · 3 · 4,5 rem (`--s1` à `--s8`).
- **Rayons** : 8 px (`--r`, boutons, champs, images de documentation) et 12 px (`--r-card`, cartes, captures). Le monogramme a un rayon de 11 sur 48.
- **Bordures** : 1 px ; filets `--line`, contours d'images `--line-strong`. Pas d'ombre.
- **Mise en page** : CSS grid ; page 66 rem de large au plus, marges latérales de 1,25 rem ; tout reste lisible à 380 px.
- **Interactions** : cibles de 44 px au moins ; focus visible de 2 px en `--brand-ink`, décalé de 3 px ; aucune animation (le défilement doux n'existe que sous `prefers-reduced-motion: no-preference`).

## Ton éditorial

- **Vouvoiement**, phrases courtes, verbes d'action. On dit ce que fait l'application, pas ce qu'elle « révolutionne ».
- **Pas de superlatif, pas d'emoji, pas de promesse non vérifiée.** Chaque fonction annoncée correspond au code ou au README ; ce qui est hors périmètre est dit (paiement, synchronisation bidirectionnelle, multi-établissements, application native).
- **Vocabulaire** : « rendez-vous », « agenda », « service », « client » (le vocabulaire est réglable dans l'application), « auto-hébergé », « open source ».
- **Typographie française** : espace insécable avant `: ; ? !` et dans les guillemets « comme ceci », apostrophe typographique ’, majuscule seulement au premier mot d'un titre, dates « 8 décembre 2026 », heures « 14 h 30 », prix « 60,00 € ».
- **Anglais** : mêmes structure et ton, orthographe britannique (« colour », « licence »), casse de phrase dans les titres, heures « 9:00 ».
- **Données d'exemple** : toujours fictives (cabinet imaginaire, adresses en `@example.org`), jamais de donnée réelle dans une capture.

## Règles d'usage

- **Images** : captures réelles de l'application, bordure 1 px `--line-strong`, rayon 12 px, jamais déformées ; texte alternatif descriptif obligatoire.
- **Thème** : clair et sombre automatiques (`prefers-color-scheme`) ; le logo suit (`<picture>` avec `logo-dark.svg`).
- **Liens** : soulignés, en `--brand-ink`, libellé explicite.
- **Code** : bloc `--side` avec filet `--line`, police mono, jamais de coloration syntaxique obligatoire.
- **Licence des supports** : le logo et la charte sont publiés avec le dépôt et relèvent de sa licence (AGPL-3.0-or-later), sauf décision contraire du mainteneur ; l’admin de chaque instance peut remplacer le logo affiché à ses clients.

## Pour la vidéo

Recommandations de déclinaison (calquées sur la charte, à ajuster à la réalisation) :

- **Cadres** : 1920 × 1080 (16:9), 1080 × 1920 (9:16), 1080 × 1080. Marges de sécurité de 6 % de chaque côté.
- **Fond** : encre sombre `#161615` par défaut (comme l'image de partage) ; fond blanc `#ffffff` pour les séquences d'interface claire.
- **Couleurs** : texte `#ecebe8` sur sombre, `#1f1f1d` sur clair ; accent sauge 300 `#8fc4a4` sur sombre, sauge 700 `#2f6b4f` sur clair. Rien d'autre.
- **Texte** : Inter 600 pour titres, Inter 500 pour légendes ; sous-titres incrustés de 48 px au moins en 1080p, au plus deux lignes, environ 17 caractères par seconde ; contraste 15 : 1 (texte clair sur `#161615`).
- **Logo** : variante `logo-dark.svg` sur fond sombre, `logo.svg` sur fond clair ; en plan d'ouverture et de clôture, ou en haut à gauche à taille discrète.
- **Captures** : celles de `site/img/` (1 360 px de large) dans un cadre à bords arrondis de 12 px, bordure 1 px, jamais étirées ; données fictives uniquement.
- **Mouvement** : coupes franches ou fondus de 200 à 300 ms ; pas de zoom rapide, pas de clignotement ; pas d'effet de transition décoratif.
- **Ton** : vouvoiement, voix posée, même vocabulaire que le site.

## Alignement avec l'application

- Depuis Rdvisio 1.9.1, l'accent par défaut de l'application (`brand_color` dans `src/settings.js`) est la sauge `#2f6b4f`, comme la charte. `public/logo.svg` est le monogramme « R » (`brand/monogram.svg`) et `public/favicon.svg` est `brand/favicon.svg` (trait plus épais, lisible à 16 px).
- Les instances qui ont déjà enregistré une couleur ou un logo (réglage Apparence) les conservent : seul le défaut change, et un logo téléversé remplace toujours le monogramme.
- Texte sur la marque : blanc sur sauge `#2f6b4f`, 6,29 : 1 en clair comme en sombre. La couleur reste modifiable ; l'administration avertit quand une couleur choisie donne un contraste insuffisant.
- Bordure des champs : l'application utilise `--field-border` (`#8a8a85` en clair, `#8d8b84` en sombre), au moins 3 : 1 contre `--surface`, `--side` et `--hover` (WCAG 1.4.11, tableau ci-dessus). `--line-strong` (`#dcdcd8`, `#3a3935`) reste réservé aux séparateurs et aux bordures de boutons, qui portent un texte.
