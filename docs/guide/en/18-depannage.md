# Troubleshooting (FAQ)

## I cannot create the owner

- "Code d'installation requis ou incorrect": `SETUP_TOKEN` is set. Enter its value, or remove it from `.env` and restart.
- "L'installation est déjà faite": an account exists. Use `docker compose exec rdv node src/cli.js users` to list them, `create-owner <email> <name>` to create one.
- Too many attempts: wait 10 minutes.

## I lost my password or my two-factor authentication

```bash
echo 'NewPassword42' | docker compose exec -T rdv node src/cli.js reset-password me@example.org
docker compose exec rdv node src/cli.js reset-totp me@example.org
```

## No slot appears

Check, in order: the service is "Visible et réservable"; it has at least one active agenda with hours; the minimum notice and "Réservable jusqu'à (jours)" leave dates; no unavailability, closure, public holiday or external calendar blocks; "Réservations en ligne ouvertes" is ticked (**Système › Fonctionnement**). If the service requires all agendas, one of them may be inactive.

## Clients do not receive emails

Open **Communication › Courriels (SMTP)**: the card says whether a server is configured. Use **Tester**, read the "File d'envoi" (status and error). Also check spam folders. Without SMTP, the confirmation page shows the management link to keep.

## IP limits hit everyone

`TRUST_PROXY` is wrong: behind a reverse proxy, set 1 (2 with a CDN in front).

## SSO sign-in fails

Check the return address declared at the provider, the issuer URL and `PUBLIC_URL` as `https://`. Click **Tester la configuration**. If the provider does not mark the email as verified, see "Règles communes" (page 11).

## `/healthz` answers 503

The configuration cannot be read, or a stored secret is unreadable (`.secret` or `APP_SECRET` no longer matches the data). Restore with `decrypt-backup` (page 15). Details are in the logs: `docker compose logs rdv`.

## The "Mettre à jour" button is missing

It needs: `RDV_UPDATER_DIR` set with the folder mounted, the check turned on, a newer version and the owner role (page 16).

## External calendars do not sync

Check that import is on, that the address is HTTPS (or allow private URLs), then click **Actualiser**: the error shows on the calendar's row.
