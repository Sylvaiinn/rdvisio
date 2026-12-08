# Mettre à jour

Public : propriétaire qui déploie. Les migrations de base sont automatiques et ne vont que vers l'avant : sauvegardez avant (page 15).

## Par étiquette (méthode simple)

Les versions sont publiées sous la forme d'étiquettes `vX.Y.Z`. Depuis le dossier du dépôt :

```bash
git fetch --tags
git checkout v1.9.0
docker compose up -d --build
curl -s http://127.0.0.1:3000/healthz
```

Remplacez `v1.9.0` par l'étiquette voulue. Les notes de chaque version sont dans `CHANGELOG.md`. La version en marche est affichée dans **Système › À propos**.

À la publication d'une étiquette, le dépôt construit aussi une image `ghcr.io/<propriétaire>/rdvisio:X.Y.Z`.

## Par le bouton « Mettre à jour »

Facultatif. Il demande un service sur l'hôte. Le conteneur n'a jamais accès à Docker : il dépose seulement un fichier de demande dans un dossier d'échange.

1. Installez le service de l'hôte (script, minuterie systemd, dossier d'échange) : procédure complète dans `docs/mise-a-jour.md` du dépôt.
2. Dans `.env` : `RDV_UPDATER_DIR=/updater`. Décommentez le volume `/updater` dans `compose.yaml`.
3. **Système › À propos** : cliquez sur **Activer la vérification**. Désactivée par défaut, la vérification interroge l'API publique de GitHub (`releases/latest`) au plus toutes les 12 h et n'envoie rien de votre instance. `UPDATE_REPO` change le dépôt interrogé.
4. Quand une version plus récente existe, le propriétaire voit **Mettre à jour vers la X.Y.Z**. Il confirme avec **Sauvegarder et mettre à jour**.

Le service de l'hôte sauvegarde, tire l'image de la version, redémarre et attend l'état « healthy ». Si la nouvelle version ne démarre pas, il remet l'ancienne image. L'avancement s'affiche dans la page. Seul le propriétaire, en session web, voit le bouton.

Après une mise à jour par bouton, `.env` contient une ligne `RDV_IMAGE=…`. Tant qu'elle existe, un `docker compose build` local est sans effet : supprimez-la pour revenir à l'image locale.
