# Changelog

## [1.9.2]

Mises à jour : messages toujours justes.

- La page « À propos » affichait en permanence « Mise à jour terminée » (ou un échec), même des jours après, car l'état écrit par le service de l'hôte n'est jamais remis à zéro : le bandeau s'efface désormais tout seul au bout de 24 h, peut être masqué manuellement, et un état « en cours » vieux de plus de 30 minutes est signalé comme probablement bloqué plutôt que laissé indéfiniment affiché.
- « Vérifier maintenant » donne un retour explicite (déjà à jour, nouvelle version disponible, ou motif d'échec) au lieu d'un message générique sans rapport avec le résultat.

## [1.9.1]

Identité visuelle par défaut et corrections de cohérence.

- Charte graphique : le logo par défaut devient le monogramme « R » sauge et la couleur de marque par défaut passe à la sauge `#2f6b4f` (contraste AA). Les instances qui ont déjà enregistré une couleur ou un logo ne changent pas ; celles qui n'avaient rien enregistré passent du violet à la sauge.
- Accessibilité : bordures des champs et des cartes de choix à 3:1 minimum (sélecteur de langue public, cartes du prestataire, zone de dépôt du logo).
- Le rôle Équipe ne voit plus le bouton d'export CSV des clients (il recevait un 403).
- Éditeur de webhook : événements `booking.paid` et `waitlist.*` listés ; la page Intégrations renvoie aux réglages de l'interface au lieu des variables d'environnement.
- Titres de pages alignés sur le menu ; README, `.env.example`, `compose.yaml` et documentation corrigés (chemins, format de sauvegarde RDVB3, variables manquantes).
- Site GitHub Pages, charte graphique (`brand/`) et guide utilisateur FR/EN publiés.

## [1.9.0]

Corrections de l'audit de sécurité du code et fonctions validées après l'audit 1.8.0.

Sécurité
- Service de mise à jour de l'hôte : plus de lien symbolique suivi dans le dossier d'échange, plus de `chmod` sur un chemin contrôlé par le conteneur.
- Jetons d'API et MCP limités à des services : restriction appliquée à la création de rendez-vous, au tableau de bord, aux services, aux exceptions et à la liste d'attente.
- `SETUP_TOKEN` facultatif pour protéger la création du propriétaire.
- Jetons de gestion, de liste d'attente et d'iCal masqués dans le journal d'accès.
- « Supprimer mes données » exige un lien envoyé à l'adresse concernée.
- Connexion : verrouillage progressif par couple IP et compte (plus de verrou global), temps de réponse égalisé, TOTP non rejouable, codes de secours de 80 bits, mots de passe hachés avec paramètres versionnés (rehash transparent).
- Garde SSRF renforcée (plages privées, IPv6, adresse résolue épinglée). Fichiers de données en 0600, dossier `/data` en 0700. Sauvegardes chiffrées au format `RDVB3` (les formats v1 et v2 restent lisibles).
- Changement de comportement : le rôle équipe (staff) perd l'export CSV des clients et les indisponibilités globales.

Fonctions
- Paiement reçu après l'expiration de la retenue : réponse 200, audit, courriel, bouton « Rétablir et marquer payé ». Variables `{ref}`, `{email}` et `{amount_cents}` dans le lien de paiement.
- Pas des créneaux réglable par service.
- Confirmation de réservation : statut d'envoi du courriel et lien de gestion persistant.
- Intégrations (webhooks sortants, MCP, SIEM) réglables dans l'administration ; la variable d'environnement garde la priorité.
- Confirmation avant un changement de fuseau avec rendez-vous à venir et avant l'application d'un modèle métier (pas de doublon de service).

Interface d'administration
- Page Apparence allégée : paiement et liste d'attente dans Offre, fuseau et rappels dans Système (Fonctionnement).
- Éditeur de service en sections repliables, prix saisi en euros.
- Liste des rendez-vous avec recherche et pagination.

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
