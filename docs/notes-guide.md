# Notes du guide : défauts et incohérences relevés (1.9.0)

Rien n'a été corrigé dans le produit. Constats faits en écrivant le guide.

1. README, `.env.example` et `compose.yaml` renvoient à `docs-notes/mise-a-jour.md` ; le fichier est `docs/mise-a-jour.md`.
2. README annonce Node.js 24 et « 22.13 ou plus » ; l'image Docker et la CI utilisent `node:24`. Le guide ne fixe pas de version (Node est dans l'image).
3. README place le SSO dans « Administration → Accès » ; le menu 1.9.0 dit « Accès et équipe › Accès (SSO) ». Idem « Données personnelles » (Données et sécurité) et « Réglages » pour le secret de paiement (Offre › Paiement).
4. CHANGELOG 1.6.1 cite « Personnalisation › Paiement par lien externe » : ce menu n'existe plus (Offre › Paiement).
5. README décrit les sauvegardes chiffrées en « v2 (RDVB2) » ; le format écrit en 1.9.0 est RDVB3 (v1 et v2 lisibles).
6. Page Intégrations : la carte Webhooks dit « Définissez WEBHOOKS_ENABLED=true » alors que 1.9.0 permet de les activer dans la carte « Réglages des intégrations ». Même remarque pour « Désactivé (MCP_ENABLED=false) ».
7. Éditeur de webhook : « Tous les événements : booking.created, … booking.status » ; le serveur émet aussi `booking.paid` et `waitlist.*`, livrés avec l'abonnement par défaut `*`.
8. Page Équipe : « Équipe : rendez-vous et consultation de la configuration », mais le menu du rôle Équipe se limite à Activité et Mon compte (la consultation n'existe que par l'API).
9. Menu « Courriels (SMTP) » mais titre de page « Courriels » ; menu « Accès (SSO) » mais titre de page « Accès ».
10. Variables absentes de `.env.example` : `HOST`, `LOG_REQUESTS`, `BACKUP_AUTO`, `BACKUP_DIR`, `PW_SCRYPT_LOG2N`, `OIDC_SCOPES`. `TRUST_PROXY` vaut 0 sans réglage, 1 dans `.env.example`.
11. README dit que les messages en file « repartent une fois le SMTP configuré » ; le code ne relance que ceux des 3 derniers jours.
12. `docs/sms-webhook.md` désigne « Admin › Messages courts (SMS) » ; le chemin est Communication › Messages courts (SMS).
13. `compose.yaml` fixe `rdv:1.9.0` en dur : le numéro de version est à tenir à jour à chaque publication.
14. Le guide ne peut pas dire si l'image `ghcr.io/…/rdvisio` est publique : à vérifier avant de proposer `RDV_IMAGE` aux déployeurs.
15. Images : le brief donne `../img/NOM.png` ; depuis `docs/guide/en/`, `../img` pointe sur `docs/guide/img`. Les pages EN utilisent `../../img/` (même dossier `docs/img/` que le français).

## Traitement en 1.9.1

Corrigés : 1 (renvois `docs-notes/` du `.env.example` et de `compose.yaml` ; le commentaire de `src/holidays.js` vers `docs-notes/feat-policies.md`, fichier inexistant, reste à reprendre), 2 (README : Node.js 24 dans l'image, 22.13 ou plus en exécution directe), 3 (chemins de menu du README, du `.env.example` et de `docs/mise-a-jour.md`), 5 (README : RDVB3, RDVB2 lisible), 6 (page Intégrations : renvoi à la carte « Réglages des intégrations »), 7 (éditeur de webhook, README et liste `events` de l'API : `booking.paid` et `waitlist.*`), 8 (texte de la page Équipe), 9 (titres « Courriels (SMTP) » et « Accès (SSO) »), 10 (variables ajoutées à `.env.example`, `TRUST_PROXY` expliqué), 11 (README : seuls les messages des 3 derniers jours repartent), 12 (`docs/sms-webhook.md`).
Non traités : 4 (historique du CHANGELOG), 13, 14, 15 (informatifs).
