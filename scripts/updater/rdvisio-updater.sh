#!/bin/bash
# rdvisio-updater.sh — service de mise à jour de l'HÔTE (jamais dans le conteneur).
#
# Le conteneur dépose EXCHANGE_DIR/request.json depuis l'interface (bouton « Mettre à jour »). Ce script,
# lancé toutes les 30 s par rdvisio-updater.timer, ne fait PAS confiance à cette demande : il réinterroge
# lui-même GitHub (releases/latest du dépôt configuré), exige que la version demandée en soit la dernière et
# qu'elle soit plus récente que celle en marche, puis : sauvegarde → pull de l'image épinglée → RDV_IMAGE dans
# .env → docker compose up -d → contrôle de santé → retour à l'ancienne image en cas d'échec.
# L'avancement est écrit dans EXCHANGE_DIR/status.json (lu par la page « À propos »).
#
# SÉCURITÉ : EXCHANGE_DIR est inscriptible par le conteneur (uid 1000), donc NON FIABLE alors que ce script tourne en root.
# Jamais de lien symbolique suivi : request.json est lu avec O_NOFOLLOW (fichier régulier, taille bornée), status.json est
# écrit via un fichier temporaire créé par le script lui-même (nom aléatoire, O_EXCL|O_NOFOLLOW, droits posés sur le
# descripteur et non sur un chemin) puis renommé (rename remplace un lien sans le suivre). Aucun chmod sur un chemin du
# dossier d'échange, aucun fichier intermédiaire dedans (la réponse de GitHub reste en variable).
#
# Configuration : /etc/rdvisio-updater.conf (shell, voir rdvisio-updater.conf.example). Dépendances : bash,
# curl, python3, flock, docker (+ plugin compose). Exécuté en root par systemd.
set -uo pipefail

CONF=${RDVISIO_UPDATER_CONF:-/etc/rdvisio-updater.conf}
[ -r "$CONF" ] && . "$CONF"
COMPOSE_DIR=${COMPOSE_DIR:-/opt/rdvisio}
EXCHANGE_DIR=${EXCHANGE_DIR:-/srv/rdvisio-updater}
REPO=${REPO:-Sylvaiinn/rdvisio}                 # doit correspondre à UPDATE_REPO de l'application
SERVICE=${SERVICE:-rdv}                         # nom du service dans compose.yaml
CONTAINER=${CONTAINER:-rdv-app}
REQUIRE_BACKUP=${REQUIRE_BACKUP:-1}
HEALTH_TIMEOUT=${HEALTH_TIMEOUT:-120}
HEALTH_URL=${HEALTH_URL:-}                      # facultatif : en plus de l'état de santé Docker (ex. http://127.0.0.1:3000/healthz)
DOCKER=${DOCKER:-docker}
GITHUB_API=${GITHUB_API:-https://api.github.com}   # ne change que pour les essais
LOCK=${LOCK:-/run/lock/rdvisio-updater.lock}
UA="rdvisio-updater"

REQ="$EXCHANGE_DIR/request.json"
STATUS="$EXCHANGE_DIR/status.json"
ENVF="$COMPOSE_DIR/.env"
log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*"; }

status() {  # état message [version]
  python3 - "$EXCHANGE_DIR" "$1" "$2" "${3:-${VERSION:-}}" <<'PY'
import json, os, secrets, sys, time
d, state, msg, ver = sys.argv[1:5]
data = json.dumps({"state": state, "version": ver, "message": msg, "updated_at": int(time.time() * 1000)}, ensure_ascii=False).encode()
NOFOLLOW = os.O_NOFOLLOW
dfd = os.open(d, os.O_RDONLY | os.O_DIRECTORY)
try:
    tmp = ".status-" + secrets.token_hex(8) + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | NOFOLLOW, 0o644, dir_fd=dfd)   # créé par nous, jamais un fichier existant
    try:
        os.fchmod(fd, 0o644)            # sur le descripteur : pas de chemin que le conteneur pourrait détourner
        os.write(fd, data)
    finally:
        os.close(fd)
    os.rename(tmp, "status.json", src_dir_fd=dfd, dst_dir_fd=dfd)   # remplace l'entrée (même un lien) sans la suivre
finally:
    os.close(dfd)
PY
}
fail() { log "ÉCHEC : $*"; status failed "$*"; exit 1; }

[ -d "$EXCHANGE_DIR" ] || exit 0
# rien à faire (cas courant, silencieux). Un lien symbolique n'est jamais une demande : on retire le lien lui-même (rm ne le suit pas) ;
# un dossier ou un fichier spécial est ignoré.
if [ -L "$REQ" ]; then rm -f -- "$REQ"; exit 0; fi
[ -f "$REQ" ] || exit 0
exec 9>"$LOCK" && flock -n 9 || exit 0                    # une seule instance à la fois

# --- lecture de la demande (consommée tout de suite : pas de rejeu) ---------------------------------------
VERSION=$(python3 - "$REQ" <<'PY'
import json, os, re, stat, sys
try:
    fd = os.open(sys.argv[1], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)   # refuse un lien symbolique
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode): raise ValueError
        raw = os.read(fd, 4097)
    finally:
        os.close(fd)
    if len(raw) > 4096: raise ValueError
    v = str(json.loads(raw.decode("utf-8")).get("version", ""))
    print(v if re.fullmatch(r"\d+\.\d+\.\d+", v) else "")
except Exception:
    print("")
PY
)
rm -f "$REQ"
[ -n "$VERSION" ] || fail "demande illisible ou version invalide"
log "demande reçue : $VERSION"
status running "Vérification de la demande…"

# --- 1. la version demandée est-elle bien la dernière release ? (on ne croit pas le conteneur) ------------
LATEST=$(python3 - "$GITHUB_API" "$REPO" 2>&1 <<'PY' | head -1

import re, sys, subprocess
api, repo = sys.argv[1:3]
if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo):
    print("ERR dépôt invalide"); sys.exit(0)
import json
out = subprocess.run(["curl", "-fsS", "--max-time", "10", "--proto", "=https,http", "-A", "rdvisio-updater",
                      "-H", "Accept: application/vnd.github+json", f"{api}/repos/{repo}/releases/latest"],
                     capture_output=True, text=True)
if out.returncode:
    print("ERR GitHub injoignable"); sys.exit(0)
try:
    j = json.loads(out.stdout)
    if j.get("draft") or j.get("prerelease"): raise ValueError
    m = re.fullmatch(r"v?(\d+\.\d+\.\d+)", str(j.get("tag_name", "")))
    print(m.group(1) if m else "ERR étiquette illisible")
except Exception:
    print("ERR réponse GitHub illisible")
PY
) || true
case "$LATEST" in ERR*) fail "impossible de vérifier la dernière release (${LATEST#ERR })" ;; esac
[ "$LATEST" = "$VERSION" ] || fail "refusée : la version demandée ($VERSION) n'est pas la dernière release ($LATEST)"

RUNNING=$($DOCKER exec "$CONTAINER" node -p "require('/app/package.json').version" 2>/dev/null | tr -d '\r')
[ -n "$RUNNING" ] || fail "conteneur $CONTAINER introuvable ou arrêté"
NEWER=$(python3 -c "import sys; k=lambda v: tuple(map(int,v.split('.'))); print(1 if k(sys.argv[1])>k(sys.argv[2]) else 0)" "$VERSION" "$RUNNING")
[ "$NEWER" = 1 ] || fail "refusée : $VERSION n'est pas plus récente que la version en marche ($RUNNING)"

# --- 2. sauvegarde ----------------------------------------------------------------------------------------
status running "Sauvegarde de la base…"
if ! $DOCKER exec "$CONTAINER" node src/cli.js backup >/dev/null 2>&1; then
  [ "$REQUIRE_BACKUP" = 1 ] && fail "sauvegarde impossible : rien n'a été modifié"
  log "AVERTISSEMENT : sauvegarde impossible, poursuite (REQUIRE_BACKUP=0)"
fi

# --- 3. image épinglée ------------------------------------------------------------------------------------
OWNER=${REPO%%/*}; NAME=${REPO##*/}
REGISTRY="ghcr.io/$(printf '%s' "$OWNER" | tr 'A-Z' 'a-z')/$(printf '%s' "$NAME" | tr 'A-Z' 'a-z')"
status running "Téléchargement de l'image $VERSION…"
$DOCKER pull "$REGISTRY:$VERSION" >/dev/null 2>&1 || fail "pull de $REGISTRY:$VERSION impossible : rien n'a été modifié"
DIGEST=$($DOCKER inspect --format '{{index .RepoDigests 0}}' "$REGISTRY:$VERSION" 2>/dev/null | sed -n 's/.*@\(sha256:[0-9a-f]\{64\}\)$/\1/p')
if [ -n "$DIGEST" ]; then NEW_IMAGE="$REGISTRY:$VERSION@$DIGEST"; else NEW_IMAGE="$REGISTRY:$VERSION"; fi

# --- 4. bascule -------------------------------------------------------------------------------------------
[ -f "$ENVF" ] || fail "$ENVF introuvable"
OLD_LINE=$(grep -E '^RDV_IMAGE=' "$ENVF" | tail -1 || true)   # vide = le compose utilisait sa valeur par défaut

set_image() {  # $1 = valeur, ou vide pour retirer la ligne (retour à la valeur par défaut du compose)
  python3 - "$ENVF" "$1" <<'PY'
import os, sys
path, val = sys.argv[1:3]
lines = [l for l in open(path).read().splitlines() if not l.startswith("RDV_IMAGE=")]
if val: lines.append("RDV_IMAGE=" + val)
tmp = path + ".upd"
open(tmp, "w").write("\n".join(lines) + "\n")
os.chmod(tmp, os.stat(path).st_mode & 0o7777)
os.replace(tmp, path)
PY
}
compose_up() { (cd "$COMPOSE_DIR" && $DOCKER compose up -d >/dev/null 2>&1); }
wait_healthy() {  # $1 = version attendue
  local t=0 st v
  while [ "$t" -lt "$HEALTH_TIMEOUT" ]; do
    st=$($DOCKER inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$CONTAINER" 2>/dev/null)
    if [ "$st" = healthy ] || [ "$st" = running ]; then
      v=$($DOCKER exec "$CONTAINER" node -p "require('/app/package.json').version" 2>/dev/null | tr -d '\r')
      if [ "$v" = "$1" ] && { [ -z "$HEALTH_URL" ] || curl -fsS --max-time 5 "$HEALTH_URL" >/dev/null 2>&1; }; then return 0; fi
    fi
    sleep 2; t=$((t + 2))
  done
  return 1
}

status running "Redémarrage du service sur la version $VERSION…"
set_image "$NEW_IMAGE"
if compose_up && wait_healthy "$VERSION"; then
  log "terminé : $RUNNING → $VERSION ($NEW_IMAGE)"
  status done "Mise à jour terminée : $RUNNING → $VERSION."
  exit 0
fi

# --- 5. retour arrière ------------------------------------------------------------------------------------
log "la version $VERSION n'est pas saine : retour à $RUNNING"
status running "Échec du démarrage de $VERSION, retour à $RUNNING…"
set_image "${OLD_LINE#RDV_IMAGE=}"
if compose_up && wait_healthy "$RUNNING"; then
  fail "la version $VERSION n'a pas démarré correctement ; la version $RUNNING a été rétablie (sauvegarde conservée)"
fi
fail "la version $VERSION n'a pas démarré ET le retour à $RUNNING a échoué : intervention manuelle requise (sauvegarde dans /data/backups)"
