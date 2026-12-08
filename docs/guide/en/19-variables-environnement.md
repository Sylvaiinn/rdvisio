# Environment variables

Audience: owner. Put them in `.env` (read by `compose.yaml`), then `docker compose up -d`. Business settings are made in the interface.

## Application variables

| Variable | Default | Role |
|---|---|---|
| `PUBLIC_URL` | `http://localhost:<PORT>` | Exact public address: cookies, email links, SSO return. Use `https://` in production. |
| `PORT` | `3000` | Port the server listens on inside the container. |
| `HOST` | `0.0.0.0` | Address the server listens on. |
| `DATA_DIR` | `./data` (`/data` in the Docker image) | Folder for the database, the secret and the backups. |
| `APP_SECRET` | generated in `DATA_DIR/.secret` | Application secret that encrypts SMTP passwords, 2FA secrets, SSO secrets and calendar addresses. Optional. |
| `TRUST_PROXY` | `0` | Number of relays in front of the application: 1 behind a reverse proxy, 2 with a CDN in front. `.env.example` suggests 1 (the compose only listens on 127.0.0.1, so behind a proxy); without that line the value is 0. |
| `APP_NAME` | `Rdvisio` | Name shown while "Nom affiché" (Apparence) is empty. |
| `SETUP_TOKEN` | empty | If set, the owner creation screen requires this code. |
| `SESSION_HOURS` | `12` | Length of an admin session, in hours. |
| `PW_SCRYPT_LOG2N` | `15` | Password hashing cost, from 12 to 18. Each extra point doubles the computing time. |
| `AUTH_LOCAL` | `true` | `false`: accept SSO only. |
| `SMTP_URL` | empty | Sending server: `smtps://user:password@smtp.example.org:465` or `smtp://…:587`. The Courriels (SMTP) page takes precedence. |
| `SMTP_FROM` | empty | Sender, with `SMTP_URL`. |
| `OIDC_ISSUER` | empty | OpenID Connect issuer URL. Without `OIDC_ISSUER` and `OIDC_CLIENT_ID`, no SSO bootstrap. It contains no credentials. |
| `OIDC_CLIENT_ID` | empty | OpenID Connect client ID. |
| `OIDC_CLIENT_SECRET` | empty | Client secret. |
| `OIDC_SCOPES` | `openid email profile` | Requested scopes. |
| `OIDC_GROUPS_CLAIM` | `groups` | Name of the groups claim. |
| `OIDC_ADMIN_GROUP` | empty | Group that grants the administrator role. |
| `OIDC_STAFF_GROUP` | empty | Group that grants the staff role. |
| `OIDC_DEFAULT_ROLE` | `none` | Role without a group: `none` (refused) or `staff`. |
| `OIDC_LABEL` | `Connexion SSO` | Label of the sign-in button. |
| `MCP_ENABLED` | `true` | Turns on the MCP server (an API token is still required). Wins over the interface. |
| `WEBHOOKS_ENABLED` | `false` | Turns on outgoing webhooks. Wins over the interface. |
| `ALLOW_PRIVATE_WEBHOOKS` | `false` | Allows webhook targets on a private network. Wins over the interface. |
| `EMBED_ORIGINS` | empty | Sites allowed to embed `/book` in an iframe, separated by spaces or commas. |
| `AUDIT_STDOUT` | `false` | Copies the audit log to standard output. |
| `AUDIT_RETENTION_DAYS` | `365` | Audit log retention, in days. |
| `IP_RETENTION_DAYS` | `90` | IP address retention, in days. |
| `SIEM_URL` | empty | URL that receives each audit event. Wins over the interface. |
| `SIEM_SECRET` | empty | Signing secret of the SIEM export. |
| `LOG_REQUESTS` | `true` | One JSON line per HTTP request on standard output (`/healthz` excluded). |
| `BACKUP_KEY` | empty | Backup encryption passphrase. See page 15. |
| `BACKUP_KEEP` | `14` | Number of backups kept per type. |
| `BACKUP_AUTO` | `true` | `false`: no automatic backup. |
| `BACKUP_DIR` | `DATA_DIR/backups` | Backup folder. |
| `UPDATE_REPO` | `Sylvaiinn/rdvisio` | GitHub repository queried when the version check is on. |
| `RDV_UPDATER_DIR` | empty | Exchange folder with the host's update service. Absent: the button is hidden. |

## Compose variables

Read by `compose.yaml`, not by the application.

| Variable | Default | Role |
|---|---|---|
| `RDV_IMAGE` | `rdv:1.9.0` | Image that runs. The host update service rewrites it in `.env`. |
| `BIND` | `127.0.0.1` | Address on which the host publishes the port. |
| `PORT_HOST` | `3000` | Port published on the host. |
| `RDV_UPDATER_HOST_DIR` | `/srv/rdvisio-updater` | Host exchange folder, mounted on `/updater` (line to uncomment). |
