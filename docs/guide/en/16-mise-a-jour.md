# Update

Audience: the owner who deploys. Database migrations are automatic and only go forward: back up first (page 15).

## By tag (simple method)

Versions are published as `vX.Y.Z` tags. From the repository folder:

```bash
git fetch --tags
git checkout v1.9.0
docker compose up -d --build
curl -s http://127.0.0.1:3000/healthz
```

Replace `v1.9.0` with the tag you want. The notes of each version are in `CHANGELOG.md`. The running version is shown in **Système › À propos**.

When a tag is published, the repository also builds an image `ghcr.io/<owner>/rdvisio:X.Y.Z`.

## With the "Mettre à jour" button

Optional. It asks a service on the host. The container never has access to Docker: it only drops a request file in an exchange folder.

1. Install the host service (script, systemd timer, exchange folder): full procedure in `docs/mise-a-jour.md` of the repository.
2. In `.env`: `RDV_UPDATER_DIR=/updater`. Uncomment the `/updater` volume in `compose.yaml`.
3. **Système › À propos**: click **Activer la vérification**. Off by default, the check queries GitHub's public API (`releases/latest`) at most every 12 h and sends nothing from your instance. `UPDATE_REPO` changes the repository queried.
4. When a newer version exists, the owner sees **Mettre à jour vers la X.Y.Z**. They confirm with **Sauvegarder et mettre à jour**.

The host service backs up, pulls the version's image, restarts and waits for the "healthy" state. If the new version does not start, it puts the old image back. Progress is shown in the page. Only the owner, in a web session, sees the button.

After an update by button, `.env` contains a `RDV_IMAGE=…` line. While it exists, a local `docker compose build` has no effect: remove it to go back to the locally built image.
