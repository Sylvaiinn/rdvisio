# Notes fix-sec — secret applicatif dans la sauvegarde chiffrée (audit fonctionnel B2)

- Format `.db.enc` v2 : `RDVB2` + sel(16) + iv(12) + tag(16) + AES-256-GCM(scrypt(BACKUP_KEY)) de [longueur secret (4 o BE)][secret][base SQLite]. v1 (`RDVB1`) toujours lisible.
- Sauvegarde en clair (sans BACKUP_KEY) : jamais de secret ; avertissement complété (CLI et démarrage).
- `decrypt-backup` : écrit `DATA_DIR/.secret` (600, tmp+rename) si absent ou identique ; différent = refus sans `--force` (rien d'écrit) ; `APP_SECRET` jamais écrasé, signalé.
- `DATA_DIR` = variable d'environnement, sinon dossier de la sortie. Le secret n'est jamais affiché.
- `GET /api/admin/update` : `backup.secret_included` (lit les 5 octets d'en-tête du dernier fichier).
- Tests : test/backup-secret.test.js (8) ; assertion de fix-srv adaptée (.secret désormais restauré). Total 287 verts.
- Point doux : une sauvegarde v2 contient la clé maîtresse ; BACKUP_KEY faible = secret exposé (scrypt ralentit, ne remplace pas une phrase longue).
