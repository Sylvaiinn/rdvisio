# Sauvegarde chiffrée et restauration

Public : propriétaire qui déploie.

## Ce qui est sauvegardé

Une sauvegarde automatique est écrite dans `/data/backups` (volume `rdv-data`) : au démarrage si la dernière a plus de 24 h, puis contrôle toutes les heures. Les 14 plus récentes sont gardées (`BACKUP_KEEP`). Désactivation : `BACKUP_AUTO=false`. Dossier : `BACKUP_DIR`.

| Cas | Fichier | Contenu |
|---|---|---|
| `BACKUP_KEY` défini | `rdv-<date>.db.enc` | base **et** secret applicatif, chiffrés (AES-256-GCM, format `RDVB3`) |
| `BACKUP_KEY` vide | `rdv-<date>.db` | base seule, **en clair**, sans le secret. Un avertissement est journalisé |

Le secret applicatif (`/data/.secret` ou `APP_SECRET`) chiffre les mots de passe SMTP, les secrets 2FA, SSO et les adresses de calendriers. Sans lui, ces valeurs sont illisibles.

**`BACKUP_KEY` est la seule clé à conserver hors du serveur.** Choisissez une phrase d'au moins 16 caractères. Sans elle, une sauvegarde chiffrée est inutilisable. Copiez aussi le dossier de sauvegardes hors de la machine.

La date de la dernière sauvegarde est affichée dans **Système › À propos**. Sauvegarde manuelle :

```bash
docker compose exec rdv node src/cli.js backup
```

## Restaurer sur un volume neuf

1. Arrêtez le service : `docker compose stop rdv`.
2. Déposez le fichier `.db.enc` dans le volume, puis déchiffrez-le (la clé vient de `BACKUP_KEY` dans `.env` ou de `-e`) :

```bash
docker compose run --rm -e BACKUP_KEY='exemple-phrase-longue-a-remplacer' rdv \
  node src/cli.js decrypt-backup /data/backups/rdv-EXEMPLE.db.enc /data/rdv.db
```

3. Redémarrez : `docker compose up -d`. Vérifiez `/book`, `/admin`, la connexion et les rendez-vous.

`decrypt-backup` restaure la base **et** recrée `.secret` (droits 600) dans `DATA_DIR`. Garde-fous :

- sans `--force`, il refuse d'écraser un `rdv.db` existant ;
- sans `--force`, il refuse aussi de remplacer un `.secret` différent ;
- si `APP_SECRET` est défini dans l'environnement, il n'est jamais écrasé (un avertissement l'indique s'il diffère : retirez-le pour utiliser celui de la sauvegarde) ;
- les fichiers `-wal` et `-shm` de la cible sont supprimés.

Une sauvegarde `.db` en clair se restaure en copiant le fichier, avec le `.secret` d'origine. Les anciens formats chiffrés v1 et v2 restent lisibles ; le v1 ne contient pas le secret.

Testez une restauration avant d'en avoir besoin.
