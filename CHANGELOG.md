# Changelog

## [1.8.0]

Audit fonctionnel, ergonomie et accessibilité (WCAG 2.2 AA, RGAA).

- Sauvegarde : la restauration par `decrypt-backup` redonne enfin les données (elle produisait une base vide). Les sauvegardes chiffrées (format v2) contiennent le secret applicatif : une seule clé, `BACKUP_KEY`, suffit à restaurer sur un volume neuf. Sauvegarde au démarrage si la dernière a plus de 24 h, ligne « Dernière sauvegarde » dans À propos.
- Robustesse : un secret illisible n'entraîne plus d'erreur 500 sur le site ni l'admin ; `/healthz` signale une configuration illisible.
- Rappels : plus de rappel envoyé juste après une réservation tardive ou un déplacement.
- Accessibilité : libellés de tous les champs de l'admin, calendrier public utilisable au clavier avec annonces, structure et titres de page, erreurs annoncées, contraste du texte sur la couleur de marque, courriels HTML.
- Ergonomie : message sur mot de passe erroné, erreurs visibles dans les fenêtres modales, administration utilisable sur mobile, confirmation avant de déplacer un rendez-vous, boîtes de confirmation précises, filtre « Tous les actifs ».
- Validation : refus explicite des champs trop longs, adresses non ASCII converties, annulation d'un rendez-vous passé refusée, liste d'attente limitée aux jours complets.
- Performance : compression brotli ou gzip, cache long des ressources versionnées.

## [1.7.0]

- Choix du prestataire par le client : option par service (désactivée par défaut), « Sans préférence » toujours proposé, fiche publique d'un agenda (description, photo), créneaux filtrés, prestataire dans la confirmation, la gestion, les courriels, l'ICS et la liste d'attente. Le déplacement par le client conserve le prestataire. Non compatible avec « Exiger toutes les ressources ».

## [1.6.2]

- Logo : téléversement par glisser-déposer (PNG, JPEG, WebP, GIF ; 512 Ko et 2048 px maximum, SVG refusé), stocké dans la base donc sauvegardé. L'adresse https reste possible. Affiché sur la réservation, la connexion et les courriels HTML.

## [1.6.1]

- À propos : un seul bouton pour activer ou désactiver la vérification, « Aucune release publiée » n'est plus présenté comme une erreur, ligne finale du tableau corrigée.
- Services : un avertissement indique où activer le paiement par lien (Personnalisation › Paiement par lien externe).
- Publication : workflows compatibles avec un dépôt SHA-256 (le code est récupéré par `git clone`).

## [1.6.0]

- Acompte par lien externe (réservation « en attente de paiement », expiration, confirmation manuelle ou webhook signé).
- Messages courts par webhook générique, avec consentement du client.
- Menu d'administration regroupé en sous-onglets.
- Réservation : les créneaux pris ne s'affichent plus ; la liste d'attente n'apparaît que si le jour est complet.
- Mise à jour : page admin « À propos » (version, schéma, démarrage, notes de version), indicateur de nouvelle version, bouton « Mettre à jour » via un service de l'hôte (scripts/updater). Vérification de version désactivée par défaut (réglage `update_check`, variables `UPDATE_REPO` et `RDV_UPDATER_DIR`).
- Publication : workflow `release.yml` (image GHCR + release GitHub).

## [1.5.1]

- Correction de l'affichage de la page de confirmation et de gestion.
