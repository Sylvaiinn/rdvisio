# Security

Audience: owner and administrator.

The full threat model is in `SECURITY.md` at the repository root. Known, documented and unfixed points are in [docs/securite.md](https://github.com/Sylvaiinn/rdvisio/blob/main/docs/securite.md) (in French). Read them before exposing the instance.

## Essential steps

- Serve the application over HTTPS behind a reverse proxy, with `PUBLIC_URL` as `https://` and `TRUST_PROXY` equal to the exact number of relays. The application must not be reachable directly.
- Set `SETUP_TOKEN` before exposing the instance, or create the owner right away.
- Turn on two-factor authentication for administrator accounts (page 11).
- Set `BACKUP_KEY` (passphrase of at least 16 characters) and keep it off the server (page 15).
- Set `SIEM_SECRET` if you use `SIEM_URL`.
- Prefer an uploaded logo to a remote address.
- Give the weakest role that is enough ("Équipe" for daily work); limit API tokens to some services and to the minimum scope.
- Give the administrator role only to trusted people: an administrator can probe the internal network through the SMTP test (see docs/securite.md).

## What the application already does

- Hashed passwords (scrypt), `HttpOnly` cookie sessions, CSRF token on every write, strict `Content-Type: application/json`.
- Hashed API tokens, shown once. Signed webhooks (HMAC-SHA256). Outgoing calls refused towards private addresses unless explicitly set.
- Clients' secret links hidden in the access log.
- Unprivileged container, read-only file system, data with `0600` / `0700` permissions.
- Audit log of every sign-in, change and API call.

## Personal data

**Données et sécurité › Données personnelles** (Data and security › Personal data): automatic purge of finished or cancelled appointments, of booking IP addresses and of the waiting list (everything is off by default), anonymisation instead of deletion, person search, JSON export, erasure (owner only). See also "Supprimer mes données" (page 06).
