# Connexion : locale, TOTP, OpenID Connect, Google

Public : administrateur.

## Compte local

Adresse e-mail et mot de passe (12 caractères minimum, lettres et chiffres). Le compte local reste toujours utilisable pour dépanner, sauf si `AUTH_LOCAL=false`. Après des échecs, le délai d'attente augmente par couple adresse IP et compte. Les sessions durent 12 heures (`SESSION_HOURS`).

Changer son mot de passe : **Mon compte › Mot de passe**.

## Double authentification (TOTP)

**Mon compte › Double authentification (TOTP) › Activer la double authentification** : scannez le QR code avec une application (Aegis, FreeOTP, Google Authenticator), saisissez le code à 6 chiffres, puis **Activer**. Huit codes de secours à usage unique s'affichent une seule fois : copiez-les. **Générer de nouveaux codes** invalide les anciens.

Un administrateur peut désactiver la 2FA d'un compte : **Accès et équipe › Équipe › Modifier › Réinitialiser la 2FA**. Sur le serveur : `docker compose exec rdv node src/cli.js reset-totp moi@example.org`.

## OpenID Connect et Google

**Accès et équipe › Accès (SSO)**.

**OpenID Connect** (Authentik, Keycloak, Entra, Zitadel) :

1. Copiez « Adresse de retour à déclarer chez le fournisseur » (`https://rdv.example.org/auth/callback`).
2. Saisissez l'URL de l'émetteur, l'identifiant et le secret client. Réglez les groupes (administrateurs, équipe) et le « Rôle sans groupe » : « Aucun accès » ou « Équipe ».
3. Cochez **Activer ce fournisseur**, **Enregistrer**, puis **Tester la configuration**. Le secret n'est validé que par une vraie connexion : essayez en fenêtre privée.

**Google** : créez un identifiant OAuth « Application Web » dans Google Cloud, déclarez `https://rdv.example.org/auth/google/callback`, puis saisissez l'identifiant, le secret et les « Domaines autorisés » (ex. `gmail.com`). Google ne donne jamais le rôle administrateur.

**Règles communes** : accepter les adresses non vérifiées par le fournisseur (utile avec Authentik, jamais pour Google), exiger la double authentification du fournisseur (vérifiez d'abord qu'il l'annonce, sinon plus personne n'entre par ce biais).

Un compte SSO est rattaché à « fournisseur + identifiant », pas à l'adresse. Une personne qui a déjà un compte local le rattache avec son mot de passe.

## Inviter quelqu'un

**Accès et équipe › Équipe › Ajouter ou inviter** : laissez le mot de passe vide, la personne se connecte avec SSO ou Google. Son adresse doit être confirmée par le fournisseur.

## Accès de secours

Si le SSO tombe : `echo 'NouveauMotDePasse42' | docker compose exec -T rdv node src/cli.js reset-password moi@example.org`, ou `create-owner <e-mail> <nom>`.
