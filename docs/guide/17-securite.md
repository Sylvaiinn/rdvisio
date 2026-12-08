# Sécurité

Public : propriétaire et administrateur.

Le modèle de menace complet est dans `SECURITY.md` à la racine du dépôt. Les points connus, documentés et non corrigés sont dans [docs/securite.md](https://github.com/Sylvaiinn/rdvisio/blob/main/docs/securite.md). Lisez-les avant d'exposer l'instance.

## Les gestes essentiels

- Servez l'application en HTTPS derrière un reverse proxy, avec `PUBLIC_URL` en `https://` et `TRUST_PROXY` égal au nombre exact de relais. L'application ne doit pas être joignable en direct.
- Définissez `SETUP_TOKEN` avant d'exposer l'instance, ou créez le propriétaire immédiatement.
- Activez la double authentification des comptes administrateurs (page 11).
- Définissez `BACKUP_KEY` (phrase d'au moins 16 caractères) et conservez-la hors du serveur (page 15).
- Définissez `SIEM_SECRET` si vous utilisez `SIEM_URL`.
- Préférez un logo téléversé à une adresse distante.
- Donnez le rôle le plus faible qui suffit (« Équipe » pour le quotidien) ; limitez les jetons d'API à des services et à la portée minimale.
- Ne donnez le rôle administrateur qu'à des personnes de confiance : un administrateur peut sonder le réseau interne via le test SMTP (voir docs/securite.md).

## Ce que l'application fait déjà

- Mots de passe hachés (scrypt), sessions en cookie `HttpOnly`, jeton CSRF sur toute écriture, `Content-Type: application/json` strict.
- Jetons d'API hachés, affichés une seule fois. Webhooks signés (HMAC-SHA256). Appels sortants refusés vers les adresses privées, sauf réglage explicite.
- Liens secrets des clients masqués dans le journal d'accès.
- Conteneur sans privilèges, système de fichiers en lecture seule, données en droits `0600` / `0700`.
- Journal d'audit de chaque connexion, modification et appel d'API.

## Données personnelles

**Données et sécurité › Données personnelles** : purge automatique des rendez-vous terminés ou annulés, de l'adresse IP des réservations et de la liste d'attente (tout est désactivé par défaut), anonymisation au lieu de suppression, recherche d'une personne, export JSON, effacement (propriétaire seulement). Voir aussi « Supprimer mes données » (page 06).
