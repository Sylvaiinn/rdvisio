# Rdvisio — prise de rendez-vous open-source, auto-hébergeable

Une application de réservation en ligne que chacun installe chez soi en une commande Docker, puis adapte à son métier : services, horaires, vocabulaire, visioconférence, rappels, règles anti-abus. Aucune dépendance externe : Node.js (version 24 dans l'image Docker, 22.13 ou plus en exécution directe) et SQLite embarqué, rien à `npm install`.

[![Rdvisio en 6 secondes : le titre puis les services](video/rdvisio-demo.gif)](https://sylvaiinn.github.io/rdvisio/#video)

Présentation de 36 secondes (sans voix) : [voir la vidéo](https://sylvaiinn.github.io/rdvisio/#video). Site et documentation : <https://sylvaiinn.github.io/rdvisio/>.

## Installation (5 minutes)

```bash
git clone https://github.com/<vous>/rdvisio.git && cd rdvisio
cp .env.example .env        # renseigner PUBLIC_URL au minimum
docker compose up -d --build
```

Ouvrez `PUBLIC_URL/admin` : l'assistant crée le compte propriétaire. Puis **Offre › Services › Modèles métier** pour partir d'un exemple (conseil, beauté, santé, formation, domicile, association), ou **Services** pour créer les vôtres. La page publique est sur `/book`.

Le conteneur n'écoute par défaut que sur `127.0.0.1:3000` : placez-le derrière un reverse proxy HTTPS (Caddy, nginx, Traefik, HAProxy) et mettez `TRUST_PROXY=1`. Sans HTTPS, les cookies sécurisés et le SSO ne fonctionnent pas.

Caddy, exemple complet :

```
rdv.example.org {
    reverse_proxy 127.0.0.1:3000
}
```

## Ce que ça fait

| Domaine | Détail |
|---|---|
| Réservation | services (durée, marges avant/après, prix affiché, lieu), créneaux calculés dans le fuseau de l'établissement (heure d'été comprise), délai minimal, horizon, questions personnalisées, ateliers à places multiples |
| Agendas | personnes, salles, matériel ; un service peut puiser dans plusieurs agendas ; indisponibilités par agenda ou globales |
| Visioconférence | aucune, lien fixe (Zoom, Meet, Teams…) ou salle Jitsi générée par rendez-vous (nom imprévisible, serveur Jitsi au choix) |
| Client | lien privé par rendez-vous : voir, déplacer, annuler, ajouter à son agenda (.ics), sans compte ; liste d'attente prévenue quand une place se libère |
| E-mails | confirmation avec .ics, annulation, déplacement, rappels (par défaut J-1 et H-2), copie au professionnel ; **serveur SMTP configurable dans l'interface** (Gmail avec mot de passe d'application, Resend, Brevo, OVH…), mot de passe chiffré, bouton de test |
| Apparence | nom, couleur, logo, accroche, textes, vocabulaire (client → patient…), pied de page, mentions légales |
| Offre | services (avec modèles métier), agendas et horaires, paiement par lien externe, réglages de la liste d'attente |
| Système | fuseau horaire, rappels, limites anti-abus, état de l'instance, flux iCal, intégrations |
| Intégration | page embarquable (`?embed=1`, `EMBED_ORIGINS`), flux iCalendar, API REST, webhooks signés, serveur MCP |
| Équipe | rôles propriétaire / administrateur / équipe, double authentification TOTP (QR code, codes de secours), connexion OpenID Connect et Google réglée dans l'interface |
| Interface | agenda hebdomadaire (clic pour créer), tableau de bord, calendrier mensuel côté client, thème clair/sombre automatique, police Inter embarquée (aucune ressource externe) |
| Exploitation | journal d'audit (CSV, JSON, SIEM, sortie standard), conservation configurable, sauvegarde quotidienne chiffrée, export CSV |

**Acompte / paiement par lien externe** (désactivé par défaut) : l'admin colle un lien de paiement https par service ; la réservation reste « en attente de paiement » (créneau libéré après un délai réglable) jusqu'au bouton « Marquer comme payé » ou à un webhook signé `POST /api/public/payment/confirm` (en-têtes `X-Payment-Timestamp` en secondes et `X-Payment-Signature` = HMAC-SHA256 hex de `<timestamp>.<corps>`, secret généré dans Offre › Paiement). L'application ne contient aucun code ni clé de fournisseur.

Hors périmètre de cette version : traitement des paiements (aucun fournisseur intégré), synchronisation bidirectionnelle avec Google/Outlook (lecture seule via le flux iCal), multi-établissements, application mobile native.

## Connexion par SSO ou Google

Tout se règle dans **Accès et équipe › Accès (SSO)**, sans toucher au `.env`.

1. **OpenID Connect** (Authentik, Keycloak, Entra, Zitadel…) : déclarez chez le fournisseur l'adresse de retour affichée (`PUBLIC_URL/auth/callback`), puis saisissez l'URL de l'émetteur, l'identifiant et le secret. Les groupes administrateurs et équipe fixent le rôle ; sans groupe, le rôle par défaut s'applique (« aucun » = refus).
2. **Google** : dans la console Google Cloud, créez un identifiant OAuth « Application Web » avec l'adresse de retour `PUBLIC_URL/auth/google/callback`, puis saisissez-le avec les domaines autorisés (ex. `gmail.com`).
3. **Tester la configuration** vérifie la découverte OpenID et les points de terminaison ; le secret n'est validé que par une vraie connexion (fenêtre privée).
4. Réglages communs : accepter les adresses e-mail non vérifiées par le fournisseur (utile avec Authentik), exiger la double authentification du fournisseur.

5. **Inviter quelqu'un** : dans **Accès et équipe › Équipe › Ajouter ou inviter**, laissez le mot de passe vide. La personne se connecte avec SSO ou Google ; son adresse doit être confirmée par le fournisseur. Le rôle choisi s'applique et reste géré dans Accès et équipe › Équipe.

Le compte local reste toujours utilisable pour dépanner.

## Données personnelles (RGPD)

**Données et sécurité › Données personnelles** : purge automatique des rendez-vous terminés ou annulés, de l'IP des réservations et de la liste d'attente (tout est désactivé par défaut), option d'anonymisation plutôt que suppression, recherche d'une personne par e-mail, export JSON et effacement (propriétaire uniquement, confirmation par l'e-mail). Un lien « Supprimer mes données » peut être proposé aux clients.

## Politiques, fermetures et jours fériés

- Chaque service peut avoir son propre délai d'annulation, ses rappels et son délai minimal de réservation (vide = réglage global).
- **Agendas et horaires → Fermetures** : jours fériés d'un pays (FR, BE, CH, CA-QC, DE, ES, IT, LU, PT, GB, US, calculés sans service externe) et fermetures annuelles récurrentes. Les rendez-vous en conflit sont listés, jamais supprimés ; l'envoi d'un courriel aux clients touchés est facultatif.
- Les invitations `.ics` utilisent `REQUEST` / `CANCEL` avec un `SEQUENCE` croissant : un déplacement ou une annulation met à jour l'agenda du client.

## Occupation externe (calendriers ICS en lecture)

**Agendas et horaires → Calendriers externes.** Collez le lien d'abonnement ICS (Google, Outlook, Nextcloud, Apple… : `https://…` ou `webcal://…`), sans OAuth. Les événements occupés bloquent les créneaux de l'agenda choisi, ou de tous les agendas si aucun n'est rattaché.

- Réglages : import activé (désactivé par défaut), fréquence 15 min à 24 h (défaut 1 h), URL privées/HTTP autorisées (désactivé par défaut). CalDAV n'est pas géré (ICS uniquement).
- L'URL est chiffrée en base (elle contient souvent un jeton), masquée après enregistrement, absente du journal d'audit.
- Fenêtre importée : −1 à +120 jours, 5 Mo et 5000 événements maximum. Gérés : fuseaux (TZID), journées entières, DURATION, RRULE DAILY/WEEKLY/MONTHLY/YEARLY (INTERVAL, COUNT, UNTIL, BYDAY, BYMONTHDAY, BYMONTH, BYSETPOS), EXDATE, RECURRENCE-ID. `STATUS:CANCELLED` et `TRANSP:TRANSPARENT` sont ignorés.
- Une erreur de synchronisation ne bloque jamais la réservation : le dernier cache reste utilisé ; une alerte s'affiche si la dernière synchro réussie a plus de 3 fois la fréquence.
- Sécurité : HTTPS obligatoire et adresses privées/loopback refusées (comme les webhooks) sauf si les URL privées sont autorisées ; les métadonnées cloud et le lien-local (169.254.0.0/16) sont toujours refusés ; redirections manuelles (3 max) revalidées ; délai de 10 s ; aucun corps d'erreur distant n'est renvoyé.

## Sécurité du SSO

La signature de l'id_token n'est pas revérifiée : il est reçu directement du point de terminaison de jeton en TLS (OIDC Core §3.1.3.7) ; `iss`, `aud`, `azp`, `nonce` et `exp` sont contrôlés. Aucune redirection n'est suivie et les points de terminaison exigent https. Les adresses privées sont autorisées volontairement (fournisseur sur votre réseau local).

## Langues et courriels HTML

- **Multilingue (fr, en)** : dictionnaires plats dans `src/locales/<code>.json` (clés stables, repli sur `fr`). Ajouter une langue = ajouter un fichier (`_name`, `_intl` + traductions) ; le serveur (`src/i18n.js`) et le navigateur (`public/i18n.js`, via `GET /api/i18n`) la prennent en compte. Langue du client : choix du sélecteur > langue du navigateur > réglage « langue par défaut » (`locale`). Elle est enregistrée dans `bookings.lang` et sert aux courriels. Les erreurs API portent une clé `err.*` traduite selon l'en-tête `x-lang` / `Accept-Language`. L'admin reste en français (clés `am.*` déjà prêtes en anglais).
- **Fuseau du client** : case « afficher aussi à mon heure locale » (mémorisée) ; le fuseau est conservé (`bookings.client_tz`) et ajouté aux courriels.
- **Courriels** : multipart texte + HTML (3 styles : Sobre, Moderne, Minimal ; tables, styles en ligne, 600 px, mode sombre toléré). **Communication › Modèles de courriels** : style global, sujet et corps par type (confirmation, rappel, annulation, déplacement, fermeture) et par langue, rappel propre à un service, aperçu en direct, envoi de test à soi-même, réinitialisation. Le corps est du texte ; variables `{{client_name}}`, `{{date}}`, `{{manage_url}}`… (liste blanche, voir `src/emailtpl.js`), jeton inconnu refusé à l'enregistrement, valeurs échappées, aucune évaluation.

## Configuration

Tout se règle par variables d'environnement (`.env`) ; voir `.env.example`. Les réglages métier (marque, horaires, rappels…) se font dans l'interface.

| Variable | Rôle |
|---|---|
| `PUBLIC_URL` | adresse publique exacte ; détermine cookies, liens d'e-mail et URL de retour SSO |
| `TRUST_PROXY` | nombre de relais devant l'appli (reverse proxy seul : 1 ; CDN puis reverse proxy : 2) (sinon toutes les IP vues sont celles du proxy et les limites s'appliquent à tout le monde) |
| `SMTP_URL`, `SMTP_FROM` | envoi d'e-mails (alternative à la page **Communication › Courriels (SMTP)** de l'interface, qui prend le pas si elle est renseignée) ; sans SMTP les messages restent en file avec le statut `skipped` et repartent une fois le serveur configuré (seuls ceux des 3 derniers jours sont relancés) |
| `BACKUP_KEY` | phrase de chiffrement des sauvegardes, qui incluent alors le secret applicatif : **la clé à conserver HORS de la machine, choisissez une phrase longue : elle protège aussi le secret applicatif** |
| `SETUP_TOKEN` | facultatif, vide par défaut : s'il est défini, l'écran de création du propriétaire (premier démarrage) exige ce code d'installation. À utiliser dès que l'instance est joignable avant que vous ayez créé votre compte ; sans lui, le premier visiteur devient propriétaire |
| `PW_SCRYPT_LOG2N` | facultatif (12 à 18, défaut 15) : coût scrypt des mots de passe. Le coût est inscrit dans chaque empreinte ; les anciennes sont refaites en silence à la connexion suivante. Le calcul est synchrone : chaque point de plus double le temps de blocage (≈ 100 ms à 15, ≈ 400 ms à 17) |
| `OIDC_*` | amorçage facultatif du SSO ; la configuration se fait ensuite dans **Accès et équipe › Accès (SSO)** (le secret y est chiffré en base) |
| `MCP_ENABLED`, `WEBHOOKS_ENABLED`, `ALLOW_PRIVATE_WEBHOOKS` | interrupteurs d'intégration |
| `AUDIT_STDOUT`, `SIEM_URL`, `SIEM_SECRET`, `AUDIT_RETENTION_DAYS`, `IP_RETENTION_DAYS` | journalisation et conservation |
| `EMBED_ORIGINS` | sites autorisés à intégrer `/book` dans un iframe |
| `AUTH_LOCAL` | `false` pour n'accepter que le SSO |

## Sécurité

Le modèle de menace complet est dans [SECURITY.md](SECURITY.md). Points saillants :

- mots de passe scrypt (paramètres inscrits dans l'empreinte, remplacés à la connexion), 12 caractères minimum ; TOTP chiffré au repos et à usage unique (un code déjà accepté est refusé dans sa fenêtre), 8 codes de secours de 80 bits, salés, à usage unique ; mot de passe SMTP chiffré (AES-256-GCM) ;
- connexions : délai progressif par couple adresse IP + compte (jamais de verrou global du compte, message générique) et plafond par IP ; temps de réponse identique que le compte existe ou non ;
- les liens secrets (gestion du rendez-vous, liste d'attente, flux iCal) sont masqués dans le journal d'accès (`/booking/***`) ;
- « Supprimer mes données » (désactivé par défaut) exige de cliquer le lien envoyé à l'adresse de la réservation (valable 1 h) : saisir une adresse ne suffit plus ;
- un jeton d'API limité à des services reste confiné à ces services partout (création, tableau de bord, services, agendas, créneaux, MCP) et n'accède pas à la configuration globale ; l'export CSV des clients et les indisponibilités globales sont réservés aux rôles propriétaire et administrateur ;
- base, sauvegardes et dossier de données en droits `0600` / `0700` ; sauvegardes chiffrées au format v3 (scrypt 2^17 ; les formats v1 et v2 restent lisibles) : choisissez une phrase d'au moins 16 caractères ;
- l'écran de création du propriétaire peut être protégé par `SETUP_TOKEN` ; `Content-Type: application/json` strict, `/mcp` refuse une origine de navigateur étrangère ;
- sessions en cookie `HttpOnly` + `SameSite=Lax` (`__Host-` en HTTPS), jeton CSRF et contrôle d'origine sur toute écriture ;
- CSP stricte sans script ni style en ligne, `X-Frame-Options`, HSTS, `Referrer-Policy: no-referrer` (les liens clients contiennent un secret) ;
- page de réservation : champ piège, ticket signé HMAC à usage unique avec délai minimal, quotas par IP, par service et par adresse e-mail ;
- jetons d'API hachés (SHA-256), affichés une seule fois, avec portées `read` / `write` / `admin`, expiration et restriction à des services ; création de jetons, d'utilisateurs : session web uniquement ;
- webhooks signés `HMAC-SHA256` sur `timestamp.corps`, cibles privées refusées (SSRF : toutes plages réservées, IPv6 mappées ou embarquées), connexion épinglée sur l'adresse vérifiée (pas de seconde résolution DNS), pas de redirection suivie ;
- SSO rattaché à « fournisseur:sub », jamais à l'adresse e-mail : une personne qui a déjà un compte local le rattache explicitement avec son mot de passe (et sa 2FA) ; Google ne donne jamais le rôle administrateur ;
- conteneur non root, système de fichiers en lecture seule, capacités retirées, aucune dépendance tierce.

## Serveur MCP

`POST {PUBLIC_URL}/mcp` (JSON-RPC 2.0 sans état, `Authorization: Bearer <jeton>`). Outils : `list_services`, `list_resources`, `find_slots`, `list_bookings`, `get_booking`, `stats` (portée `read`) ; `create_booking`, `move_booking`, `cancel_booking`, `set_booking_status`, `block_period` (portée `write`). Les outils destructifs sont annotés `destructiveHint`. **Aucun e-mail n'est envoyé aux clients sauf `notify: true`**, pour que l'assistant demande confirmation avant de communiquer. Chaque appel d'écriture apparaît dans le journal d'audit avec la mention « jeton ».

```json
{ "mcpServers": { "rdv": { "url": "https://rdv.example.org/mcp", "headers": { "Authorization": "Bearer rdv_…" } } } }
```

## API REST

Mêmes routes que l'interface, sous `/api/admin/*`, avec un jeton `Authorization: Bearer rdv_…`. Principales : `GET/POST /api/admin/bookings`, `PATCH /api/admin/bookings/:id` (déplacer, statut, notes), `POST /api/admin/bookings/:id/cancel`, `GET /api/admin/services`, `GET /api/admin/slots`, `GET /api/admin/stats`, `GET /api/admin/audit`. Les dates sont des millisecondes Unix (UTC).

Webhooks : `booking.created`, `booking.cancelled`, `booking.moved`, `booking.status`, `booking.paid`, `waitlist.joined`, `waitlist.offered`, `waitlist.expired`, `waitlist.converted` (abonnement par défaut `*` : tous). En-têtes `x-rdv-event`, `x-rdv-timestamp`, `x-rdv-signature: sha256=…` (HMAC du texte `timestamp.corps` avec le secret du webhook). Relances à 30 s, 2 min, 4,5 min, 8 min puis abandon.

## Exploitation

- **Sauvegarde** : automatique, dans `/data/backups` : au démarrage si la dernière a plus de 24 h, puis contrôle toutes les heures (14 conservées par type, chiffrée si `BACKUP_KEY` ; sans clé, elle est écrite **en clair**, sans le secret applicatif, et un avertissement est journalisé). La date de la dernière sauvegarde figure dans Système › À propos (`GET /api/admin/update`, champ `backup`, dont `secret_included`). À la main : `docker compose exec rdv node src/cli.js backup`. Copiez ce dossier **hors de la machine**.
- **Secret applicatif** : les mots de passe SMTP, secrets 2FA, SSO, webhooks et URL de calendriers sont chiffrés avec le fichier `/data/.secret` (ou la variable `APP_SECRET`). **Les sauvegardes chiffrées (`BACKUP_KEY`) l'incluent** : format `.db.enc` v3 (en-tête `RDVB3`, AES-256-GCM, clé dérivée par scrypt ; le contenu chiffré est la base et le secret ; les fichiers v2 `RDVB2` restent lisibles). Une sauvegarde **en clair ne le contient jamais**. Les anciens fichiers v1 (`RDVB1`) restent lisibles mais n'ont pas le secret : la commande le signale, et il faut alors remettre `.secret`/`APP_SECRET` d'origine (sinon chaque secret enregistré est « illisible », `/healthz` répond 503, et une connexion avec double authentification est refusée tant qu'un administrateur n'a pas lancé `reset-totp`). **`BACKUP_KEY` est donc la seule clé à conserver hors de la machine** : sans elle, la sauvegarde (et le secret qu'elle contient) est perdue avec le serveur ; avec elle, la restauration est complète.
- **Restauration complète sur un volume neuf** (une seule clé, sans recopier `.secret`) : 1) arrêter le service ; 2) `docker compose run --rm -e BACKUP_KEY=… rdv node src/cli.js decrypt-backup /data/backups/rdv-….db.enc /data/rdv.db` : la base est restaurée et `.secret` recréé (600) dans `DATA_DIR` ; 3) redémarrer et vérifier `/book`, `/admin`, la connexion et les rendez-vous. Garde-fous : la commande refuse d'écraser `rdv.db` sans `--force` ; si un `.secret` **différent** existe déjà elle refuse aussi (sans `--force`, rien n'est écrit) ; s'il est identique, elle continue ; si `APP_SECRET` est défini dans l'environnement, il n'est jamais écrasé (un avertissement indique s'il diffère de celui de la sauvegarde : retirez-le pour utiliser celui de la sauvegarde). Les fichiers `-wal` et `-shm` de la cible sont supprimés. Une sauvegarde `.db` en clair se copie simplement, avec le `.secret` d'origine. Testez la restauration avant d'en avoir besoin.
- **Mot de passe perdu** : `echo 'NouveauMotDePasse42' | docker compose exec -T rdv node src/cli.js reset-password moi@example.org` ; double authentification perdue : `… reset-totp moi@example.org`. Accès de secours si le SSO tombe : `create-owner`.
- **Mise à jour** : `git pull && docker compose up -d --build`. Les migrations de base sont automatiques et ne vont que vers l'avant : sauvegardez avant.
- **Santé** : `GET /healthz` (200 ; 503 si la configuration ne se lit pas ou si un secret enregistré est illisible, détail dans les journaux). Journaux : une ligne JSON par événement sur la sortie standard (`type: http | audit | start | error`).

## Développement

```bash
node --version      # 22.13 ou plus (node:sqlite)
npm test            # 374 tests : moteur de créneaux, fuseaux, auth, TOTP, MCP, webhooks, sauvegarde
DATA_DIR=./data PORT=3000 node src/server.js
```

Arborescence : `src/` (serveur, un fichier par domaine), `public/` (interfaces, JavaScript sans dépendance ni compilation), `test/`. Pas de framework : l'ensemble tient en quelques milliers de lignes lisibles.

## Licence

AGPL-3.0-or-later. Toute version modifiée proposée en service en ligne doit publier ses sources.
