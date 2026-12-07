# feat-ics : notes (à reporter dans le README à la fusion)

## Invitations iCalendar (.ics)

- Courriel de confirmation et de déplacement : `METHOD:REQUEST`, même `UID` (`<ref>@<hôte>`), `SEQUENCE` incrémenté à chaque déplacement.
- Courriel d'annulation : `METHOD:CANCEL`, même `UID`, `SEQUENCE` supérieur au dernier envoyé, `STATUS:CANCELLED`.
- `SEQUENCE` = colonne `bookings.seq` (migration), incrémentée à chaque déplacement, annulation ou changement de statut.
- L'en-tête MIME `text/calendar; method=…` reprend le `METHOD` du corps ; le téléchargement `/booking/:token/ics` fait de même.
- Le flux d'abonnement `/ical/<jeton>.ics` reste `METHOD:PUBLISH` (sans ORGANIZER ni ATTENDEE).
- Lignes pliées à 75 octets (UTF-8 jamais coupé), CRLF partout, échappement `\\ \; \,` et sauts de ligne.

## Sécurité du SSO

- **Signature de l'id_token non revérifiée** : il est reçu directement du point de terminaison de jeton, en TLS, sur une connexion initiée par le serveur ; OIDC Core §3.1.3.7 autorise alors à s'en passer. `iss`, `aud`, `azp`, `nonce` et `exp` restent contrôlés.
- **Adresses privées volontairement autorisées** : un fournisseur d'identité sur le réseau local (LAN) est un cas légitime ; aucun filtre SSRF sur les adresses privées n'est donc appliqué.
- Garde-fous : aucune redirection suivie (`redirect: "manual"`, toute 3xx est un échec) pour la découverte, le jeton et userinfo ; `authorization_endpoint`, `token_endpoint` et `userinfo_endpoint` exigent https (http seulement vers localhost/127.0.0.1/[::1] quand l'émetteur y est lui-même) ; un émetteur contenant des identifiants (`user:pass@`, mot de passe seul compris) est refusé, y compris via `OIDC_ISSUER` (le démarrage échoue) ; le test de configuration n'affiche qu'un message générique, jamais l'exception ni le corps de réponse du fournisseur.
