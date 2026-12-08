# Variables d'environnement

Public : propriétaire. Placez-les dans `.env` (lu par `compose.yaml`), puis `docker compose up -d`. Les réglages métier se font dans l'interface.

## Variables de l'application

| Variable | Défaut | Rôle |
|---|---|---|
| `PUBLIC_URL` | `http://localhost:<PORT>` | Adresse publique exacte : cookies, liens des courriels, retour SSO. Utilisez `https://` en production. |
| `PORT` | `3000` | Port d'écoute du serveur dans le conteneur. |
| `HOST` | `0.0.0.0` | Adresse d'écoute du serveur. |
| `DATA_DIR` | `./data` (`/data` dans l'image Docker) | Dossier de la base, du secret et des sauvegardes. |
| `APP_SECRET` | généré dans `DATA_DIR/.secret` | Secret applicatif qui chiffre les mots de passe SMTP, secrets 2FA, SSO et adresses de calendriers. Facultatif. |
| `TRUST_PROXY` | `0` | Nombre de relais devant l'application : 1 derrière un reverse proxy, 2 avec un CDN devant. `.env.example` propose 1 (le compose n'écoute que sur 127.0.0.1, donc derrière un proxy) ; sans cette ligne, la valeur est 0. |
| `APP_NAME` | `Rdvisio` | Nom affiché tant que « Nom affiché » (Apparence) est vide. |
| `SETUP_TOKEN` | vide | Si défini, l'écran de création du propriétaire exige ce code. |
| `SESSION_HOURS` | `12` | Durée d'une session d'administration, en heures. |
| `PW_SCRYPT_LOG2N` | `15` | Coût de hachage des mots de passe, de 12 à 18. Chaque point de plus double le temps de calcul. |
| `AUTH_LOCAL` | `true` | `false` : n'accepter que le SSO. |
| `SMTP_URL` | vide | Serveur d'envoi : `smtps://utilisateur:motdepasse@smtp.example.org:465` ou `smtp://…:587`. La page Courriels (SMTP) prend le pas. |
| `SMTP_FROM` | vide | Expéditeur, avec `SMTP_URL`. |
| `OIDC_ISSUER` | vide | URL de l'émetteur OpenID Connect. Sans `OIDC_ISSUER` et `OIDC_CLIENT_ID`, aucun amorçage SSO. Elle ne contient pas d'identifiants. |
| `OIDC_CLIENT_ID` | vide | Identifiant client OpenID Connect. |
| `OIDC_CLIENT_SECRET` | vide | Secret client. |
| `OIDC_SCOPES` | `openid email profile` | Scopes demandés. |
| `OIDC_GROUPS_CLAIM` | `groups` | Nom du claim des groupes. |
| `OIDC_ADMIN_GROUP` | vide | Groupe qui donne le rôle administrateur. |
| `OIDC_STAFF_GROUP` | vide | Groupe qui donne le rôle équipe. |
| `OIDC_DEFAULT_ROLE` | `none` | Rôle sans groupe : `none` (refus) ou `staff`. |
| `OIDC_LABEL` | `Connexion SSO` | Libellé du bouton de connexion. |
| `MCP_ENABLED` | `true` | Active le serveur MCP (un jeton d'API reste exigé). Prime sur l'interface. |
| `WEBHOOKS_ENABLED` | `false` | Active les webhooks sortants. Prime sur l'interface. |
| `ALLOW_PRIVATE_WEBHOOKS` | `false` | Autorise les cibles de webhook en réseau privé. Prime sur l'interface. |
| `EMBED_ORIGINS` | vide | Sites autorisés à intégrer `/book` dans un iframe, séparés par des espaces ou des virgules. |
| `AUDIT_STDOUT` | `false` | Copie le journal d'audit sur la sortie standard. |
| `AUDIT_RETENTION_DAYS` | `365` | Conservation du journal d'audit, en jours. |
| `IP_RETENTION_DAYS` | `90` | Conservation des adresses IP, en jours. |
| `SIEM_URL` | vide | URL qui reçoit chaque événement d'audit. Prime sur l'interface. |
| `SIEM_SECRET` | vide | Secret de signature de l'envoi SIEM. |
| `LOG_REQUESTS` | `true` | Une ligne JSON par requête HTTP sur la sortie standard (`/healthz` exclu). |
| `BACKUP_KEY` | vide | Phrase de chiffrement des sauvegardes. Voir la page 15. |
| `BACKUP_KEEP` | `14` | Nombre de sauvegardes conservées par type. |
| `BACKUP_AUTO` | `true` | `false` : pas de sauvegarde automatique. |
| `BACKUP_DIR` | `DATA_DIR/backups` | Dossier des sauvegardes. |
| `UPDATE_REPO` | `Sylvaiinn/rdvisio` | Dépôt GitHub interrogé quand la vérification de version est activée. |
| `RDV_UPDATER_DIR` | vide | Dossier d'échange avec le service de mise à jour de l'hôte. Absent : le bouton est masqué. |

## Variables de compose

Lues par `compose.yaml`, pas par l'application.

| Variable | Défaut | Rôle |
|---|---|---|
| `RDV_IMAGE` | `rdv:1.9.0` | Image lancée. Le service de mise à jour de l'hôte la réécrit dans `.env`. |
| `BIND` | `127.0.0.1` | Adresse sur laquelle l'hôte publie le port. |
| `PORT_HOST` | `3000` | Port publié sur l'hôte. |
| `RDV_UPDATER_HOST_DIR` | `/srv/rdvisio-updater` | Dossier d'échange de l'hôte, monté sur `/updater` (ligne à décommenter). |
