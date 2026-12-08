# Encrypted backup and restore

Audience: the owner who deploys.

## What is backed up

An automatic backup is written to `/data/backups` (`rdv-data` volume): at startup if the last one is more than 24 h old, then checked every hour. The 14 most recent are kept (`BACKUP_KEEP`). Turn off with `BACKUP_AUTO=false`. Folder: `BACKUP_DIR`.

| Case | File | Content |
|---|---|---|
| `BACKUP_KEY` set | `rdv-<date>.db.enc` | database **and** application secret, encrypted (AES-256-GCM, `RDVB3` format) |
| `BACKUP_KEY` empty | `rdv-<date>.db` | database only, **in clear**, without the secret. A warning is logged |

The application secret (`/data/.secret` or `APP_SECRET`) encrypts SMTP passwords, 2FA secrets, SSO secrets and calendar addresses. Without it, these values are unreadable.

**`BACKUP_KEY` is the only key to keep off the server.** Choose a passphrase of at least 16 characters. Without it, an encrypted backup is useless. Also copy the backup folder off the machine.

The date of the last backup is shown in **Système › À propos** (System › About). Manual backup:

```bash
docker compose exec rdv node src/cli.js backup
```

## Restore on a new volume

1. Stop the service: `docker compose stop rdv`.
2. Put the `.db.enc` file in the volume, then decrypt it (the key comes from `BACKUP_KEY` in `.env` or from `-e`):

```bash
docker compose run --rm -e BACKUP_KEY='example-long-passphrase-to-replace' rdv \
  node src/cli.js decrypt-backup /data/backups/rdv-EXAMPLE.db.enc /data/rdv.db
```

3. Restart: `docker compose up -d`. Check `/book`, `/admin`, sign-in and appointments.

`decrypt-backup` restores the database **and** recreates `.secret` (mode 600) in `DATA_DIR`. Safeguards:

- without `--force`, it refuses to overwrite an existing `rdv.db`;
- without `--force`, it also refuses to replace a different `.secret`;
- if `APP_SECRET` is set in the environment, it is never overwritten (a warning says so if it differs: remove it to use the one from the backup);
- the target's `-wal` and `-shm` files are deleted.

A clear `.db` backup is restored by copying the file, with the original `.secret`. Old encrypted formats v1 and v2 remain readable; v1 does not contain the secret.

Test a restore before you need one.
