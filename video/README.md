# Vidéo publicitaire Rdvisio (36 s)

Source de la vidéo « style IA » : typographie cinétique, morphings et micro-interfaces recréées à la main (aucune capture), dans la charte du dépôt (`brand/`). Les vidéos finales ne sont **pas** versionnées : elles se régénèrent avec les commandes ci-dessous.

## Contenu

| Fichier | Rôle |
|---|---|
| `index.html`, `scene.js` | La vidéo : une page autonome, un `<canvas>`, **zéro dépendance**, aucune ressource externe |
| `fonts/` | Inter variable (latin) et sa licence OFL, chargée en `@font-face` local |
| `render.mjs` | Rendu image par image (Chromium + CDP) puis encodage ffmpeg, musique, affiche, GIF |
| `transcript-fr.txt`, `transcript-en.txt` | Transcription des textes à l'écran (accessibilité) |

## Fonctionnement

`window.__seek(tMs)` place **tout** l'état de la scène à l'instant `t` : aucune transition CSS ni `requestAnimationFrame`, uniquement des fonctions d'easing (out-expo, in-out-cubic) évaluées à `t`. Le rendu est donc déterministe : la même image sort à chaque exécution.

Paramètres d'URL de `index.html` : `?lang=fr|en&ar=16x9|9x16` (1920×1080 ou 1080×1920). La version 9:16 recompose la mise en page et garde tout texte important hors des zones de sécurité des réseaux sociaux (160 px en haut, 280 px en bas).

Pour prévisualiser : `python3 -m http.server -d video 8000`, puis `http://127.0.0.1:8000/index.html?lang=fr&ar=16x9` ; dans la console, `__seek(12000)` affiche l'image à 12 s.

## Régénérer

Prérequis : Node ≥ 22 (WebSocket natif), Chromium ou Chrome, ffmpeg avec libx264 et AAC. Rien à installer via npm.

```bash
# Quatre vidéos (fr/en × 16:9/9:16), musique, affiche et GIF dans le dossier de sortie
CHROME=/chemin/vers/chrome FFMPEG=/chemin/vers/ffmpeg/bin \
  node video/render.mjs --all --out ~/videos/rdvisio

# Une seule version, sans son
node video/render.mjs --silent /tmp/rdvisio-fr.mp4 --lang fr --ar 16x9

# Images fixes à des instants précis (pour relire une scène)
node video/render.mjs --stills 2.5,10.5,33 --lang en --ar 9x16 --outdir /tmp/stills
```

Variables : `CHROME` (le script cherche `chromium`, `google-chrome`…), `FFMPEG` (binaire ou dossier `bin`), `FRAMES_DIR` (défaut `/tmp/rdv-video-frames`, supprimé à la fin). Compter environ 2 à 3 minutes de rendu par version.

Sorties : `rdvisio-{fr,en}-{16x9,9x16}.mp4` (H.264 yuv420p, 30 fps, `faststart`, AAC), `rdvisio-poster.png` (1920×1080, tirée de l'image à 34 s), `rdvisio-fr.gif` (6 s, 640 px).

## Musique

Synthétisée par ffmpeg (`aevalsrc`), sans échantillon externe : nappe d'accords (Dm9, Bb maj7, Gm9, A7sus), quelques tics doux sur les transitions, léger écho, environ -18 LUFS (`loudnorm`), fondu d'entrée et de sortie. `--nomusic` produit des vidéos muettes.

## Plan

| Temps | Plan |
|---|---|
| 0–3 s | Un point sauge pulse, se déforme en monogramme R |
| 3–8 s | « Prenez rendez-vous. Sans friction. », mot par mot ; le monogramme redevient le point final |
| 8–24 s | Six vignettes de 2,67 s : Services, Créneaux, Intervenants, Liste d'attente, Rappels, Paiement |
| 24–30 s | « Vos données restent chez vous. », `docker compose up -d`, puis Open source · Auto-hébergé · Zéro dépendance |
| 30–36 s | Monogramme, logotype, AGPL-3.0, adresse |

Les mots-clés et fonctions montrés sont ceux du README (services avec durée et prix, créneaux, choix de l'intervenant, liste d'attente, rappels J-1 et H-2 par défaut, paiement par lien externe). Les noms, la date et le lien de paiement affichés sont des exemples fictifs.

## Licence

Code sous AGPL-3.0 comme le dépôt ; police Inter sous licence OFL (`fonts/OFL-Inter.txt`).
