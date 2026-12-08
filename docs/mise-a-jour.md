# Mise à jour : vérification de version et bouton « Mettre à jour »

## Principe

- **Vérification (désactivée par défaut)** : Système › À propos › « Vérifier les nouvelles versions » (réglage `update_check`).
  Activée, l'application lit `https://api.github.com/repos/$UPDATE_REPO/releases/latest` (sans jeton, 10 s, cache 12 h,
  aucune donnée de l'instance, jamais de redirection hors de `api.github.com`). Désactivée : aucun appel sortant.
- **Bouton** : visible seulement si `RDV_UPDATER_DIR` est monté, qu'une version plus récente existe et que vous êtes
  *propriétaire* en session web (jamais par jeton d'API ni MCP). Il dépose `request.json` dans le dossier d'échange.
- **Service de l'hôte** (`scripts/updater/rdvisio-updater.sh`, minuterie 30 s) : relit lui-même la dernière release GitHub
  (il ne croit pas la demande), sauvegarde (`node src/cli.js backup`), `docker pull ghcr.io/<propriétaire>/rdvisio:X.Y.Z`
  (épinglé par digest), écrit `RDV_IMAGE` dans `.env`, `docker compose up -d`, attend l'état *healthy* ; sinon remet
  l'ancienne image. L'avancement est dans `status.json`, affiché par la page.
- Le conteneur **n'a jamais accès à Docker** (pas de `docker.sock`, `cap_drop: ALL`, `no-new-privileges`) : il ne fait
  qu'écrire un fichier.

## Installation (hôte Linux avec Docker, root)

```sh
# 1. dossier d'échange, inscriptible par l'utilisateur « node » du conteneur (uid 1000)
install -d -o 1000 -g 1000 -m 750 /srv/rdvisio-updater

# 2. script, unités, configuration
install -m 750 scripts/updater/rdvisio-updater.sh /usr/local/sbin/
install -m 644 scripts/updater/rdvisio-updater.{service,timer} /etc/systemd/system/
install -m 640 scripts/updater/rdvisio-updater.conf.example /etc/rdvisio-updater.conf   # puis l'éditer (COMPOSE_DIR, REPO…)

# 3. compose : décommenter le volume « /updater » dans compose.yaml (RDV_UPDATER_HOST_DIR = dossier de l'étape 1)
#    et ajouter dans .env :
#      RDV_UPDATER_DIR=/updater
#      UPDATE_REPO=Sylvaiinn/rdvisio        # facultatif (valeur par défaut)
docker compose up -d

# 4. activer la minuterie
systemctl daemon-reload && systemctl enable --now rdvisio-updater.timer
```

Puis : Système › À propos › activer la vérification. Journal : `journalctl -u rdvisio-updater`.
Si l'unité n'est pas à `/srv/rdvisio-updater`, adaptez `ConditionPathExists` dans `rdvisio-updater.service`.

## Notes

- Le compose lit l'image par `${RDV_IMAGE:-rdv:1.9.1}` : sans `RDV_IMAGE` dans `.env`, l'image locale d'origine est utilisée.
  Après une mise à jour, `.env` contient `RDV_IMAGE=ghcr.io/…/rdvisio:X.Y.Z@sha256:…`. Un `docker compose build` local ne
  prend plus effet tant que cette ligne existe : supprimez-la pour revenir à l'image construite localement.
- Les images sont publiées par `.github/workflows/release.yml` à la poussée d'une étiquette `vX.Y.Z` (qui doit égaler la
  version de `package.json`) ; les notes viennent de `CHANGELOG.md` (section `## [X.Y.Z]`).
- Essai sans risque du service de l'hôte (faux docker, faux GitHub, dossier temporaire) : `scripts/updater/selftest.sh`.
- Sauvegarde : `REQUIRE_BACKUP=1` (défaut) interdit toute mise à jour si elle échoue ; restauration : voir le README.
- Dépôt privé ou sans release : la vérification échoue proprement (« Aucune release publiée »).
