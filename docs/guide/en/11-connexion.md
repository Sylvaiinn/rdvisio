# Sign-in: local, TOTP, OpenID Connect, Google

Audience: administrator.

## Local account

Email address and password (12 characters minimum, letters and digits). The local account always stays usable for troubleshooting, unless `AUTH_LOCAL=false`. After failures, the waiting time grows per IP address and account pair. Sessions last 12 hours (`SESSION_HOURS`).

Change your password: **Mon compte › Mot de passe** (My account › Password).

## Two-factor authentication (TOTP)

**Mon compte › Double authentification (TOTP) › Activer la double authentification**: scan the QR code with an app (Aegis, FreeOTP, Google Authenticator), enter the 6-digit code, then **Activer**. Eight single-use backup codes are shown once: copy them. **Générer de nouveaux codes** invalidates the old ones.

An administrator can turn off an account's 2FA: **Accès et équipe › Équipe › Modifier › Réinitialiser la 2FA** (Access and team › Team › Edit › Reset 2FA). On the server: `docker compose exec rdv node src/cli.js reset-totp me@example.org`.

## OpenID Connect and Google

**Accès et équipe › Accès (SSO)**.

**OpenID Connect** (Authentik, Keycloak, Entra, Zitadel):

1. Copy "Adresse de retour à déclarer chez le fournisseur" (`https://rdv.example.org/auth/callback`).
2. Enter the issuer URL, the client ID and the client secret. Set the groups (administrators, team) and the "Rôle sans groupe" (role without group): "Aucun accès" or "Équipe".
3. Tick **Activer ce fournisseur**, **Enregistrer**, then **Tester la configuration**. The secret is only validated by a real sign-in: try in a private window.

**Google**: create an OAuth "Web application" credential in Google Cloud, declare `https://rdv.example.org/auth/google/callback`, then enter the ID, the secret and the "Domaines autorisés" (allowed domains, e.g. `gmail.com`). Google never grants the administrator role.

**Règles communes** (common rules): accept emails not verified by the provider (useful with Authentik, never applies to Google), require the provider's two-factor authentication (first check that it reports it, otherwise nobody gets in this way).

An SSO account is bound to "provider + identifier", not to the address. A person who already has a local account links it with their password.

## Invite someone

**Accès et équipe › Équipe › Ajouter ou inviter**: leave the password empty, the person signs in with SSO or Google. Their address must be confirmed by the provider.

## Emergency access

If SSO is down: `echo 'NewPassword42' | docker compose exec -T rdv node src/cli.js reset-password me@example.org`, or `create-owner <email> <name>`.
