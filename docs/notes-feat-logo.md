# feat-logo : logo téléversé
- Admin › Personnalisation : zone de dépôt (glisser, Parcourir, collage), aperçu, Retirer ; l'URL https reste dans un champ repliable.
- Stockage : table `settings`, clé `logo_upload` (JSON, image en base64) : inclus dans les sauvegardes, aucune migration, aucun dossier. Non exposé par `settings.all()`.
- Formats par octets magiques : PNG, JPEG, WebP, GIF. SVG refusé. Max 512 Ko, 2048 px de côté (dimensions lues dans l'en-tête). Pas de redimensionnement : le logo est affiché tel quel (hauteur 30-40 px).
- API : PUT /api/admin/brand/logo (JSON `{data: base64}`, limite de corps 720 Ko pour cette route seule), DELETE ; config:write, CSRF, 20 envois / 10 min, audit brand.logo_set / brand.logo_removed (type, taille, dimensions, empreinte, jamais le contenu).
- Public : GET /brand/logo?v=empreinte (nosniff, CSP default-src 'none', cache immutable d'un an si v correspond, ETag, 404 sans logo).
- Logo effectif (src/brand.js logoUrl) : téléversé, sinon URL https. /api/public/config : chemin relatif ; courriels : PUBLIC_URL absolu (pas de pièce jointe) : PUBLIC_URL doit être joignable en https par les clients de messagerie.
- Page de connexion admin : logo effectif. Favicon et barre latérale admin restent ceux de Rdvisio.
