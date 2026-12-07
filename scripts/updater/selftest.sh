#!/bin/bash
# Essai du service de l'hôte avec un FAUX docker et un FAUX GitHub, entièrement dans un dossier temporaire.
# Ne touche à aucun conteneur réel. Usage : scripts/updater/selftest.sh
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp -d /tmp/rdv-updater-test.XXXXXX); trap 'kill $SRV 2>/dev/null; rm -rf "$T"' EXIT
mkdir -p "$T/compose" "$T/xchg" "$T/bin" "$T/gh/repos/Sylvaiinn/rdvisio/releases"
echo "RDV_X=1" > "$T/compose/.env"; echo "name: rdv" > "$T/compose/compose.yaml"
echo 1.5.1 > "$T/running"; : > "$T/docker.log"
# faux docker : « compose up » lit RDV_IMAGE dans .env ; une image dont la version est dans $T/bad ne devient jamais saine
cat > "$T/bin/docker" <<'D'
#!/bin/bash
T=$(dirname "$(dirname "$0")"); echo "docker $*" >> "$T/docker.log"
case "$1" in
  exec) shift 2; case "$*" in *backup*) [ -e "$T/nobackup" ] && exit 1; echo "/data/backups/rdv-fake.db";; *) cat "$T/running";; esac ;;
  pull) [ -e "$T/nopull" ] && exit 1; exit 0 ;;
  inspect) case "$*" in *RepoDigests*) echo "ghcr.io/sylvaiinn/rdvisio@sha256:$(printf 'a%.0s' $(seq 64))";;
             *) v=$(cat "$T/running"); if grep -qx "$v" "$T/bad" 2>/dev/null; then echo unhealthy; else echo healthy; fi;; esac ;;
  compose) img=$(sed -n 's/^RDV_IMAGE=//p' "$T/compose/.env" | tail -1); v=$(printf '%s' "${img:-rdv:1.5.1}" | sed 's/@.*//; s/.*://'); echo "$v" > "$T/running" ;;
esac
D
chmod +x "$T/bin/docker"
# faux GitHub (HTTP local)
echo '{"tag_name":"v1.6.0","draft":false,"prerelease":false}' > "$T/gh/repos/Sylvaiinn/rdvisio/releases/latest"
PORT=$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')
(cd "$T/gh" && exec python3 -m http.server "$PORT" --bind 127.0.0.1 >/dev/null 2>&1) & SRV=$!
for i in $(seq 30); do curl -fs "http://127.0.0.1:$PORT/repos/Sylvaiinn/rdvisio/releases/latest" >/dev/null && break; sleep 0.2; done
export RDVISIO_UPDATER_CONF=/dev/null COMPOSE_DIR="$T/compose" EXCHANGE_DIR="$T/xchg" DOCKER="$T/bin/docker" \
       GITHUB_API="http://127.0.0.1:$PORT" LOCK="$T/lock" HEALTH_TIMEOUT=4
ok=0; ko=0
check() { if eval "$2"; then echo "  ok   $1"; ok=$((ok+1)); else echo "  FAIL $1"; ko=$((ko+1)); fi; }
req() { echo "{\"id\":\"ab\",\"version\":\"$1\",\"from\":\"1.5.1\",\"requested_by\":\"o@x\"}" > "$T/xchg/request.json"; }
state() { python3 -c "import json;print(json.load(open('$T/xchg/status.json'))['state'])"; }
run() { bash "$HERE/rdvisio-updater.sh" >"$T/out.log" 2>&1; }

echo "1. sans demande : ne fait rien"; run
check "aucun appel docker" '[ ! -s "$T/docker.log" ]'; check "pas de status.json" '[ ! -e "$T/xchg/status.json" ]'

echo "2. version demandée ≠ dernière release (GitHub dit 1.6.0)"; req 9.9.9; run
check "refusée" '[ "$(state)" = failed ]'; check "demande consommée" '[ ! -e "$T/xchg/request.json" ]'
check "aucun pull ni compose" '! grep -qE "docker (pull|compose)" "$T/docker.log"'

echo "3. version invalide (injection)"; req '1.6.0; touch /tmp/pwned'; run
check "refusée" '[ "$(state)" = failed ]'; check "pas d'exécution" '[ ! -e /tmp/pwned ]'

echo "4. sauvegarde impossible : rien n'est modifié"; touch "$T/nobackup"; req 1.6.0; : > "$T/docker.log"; run
check "échec" '[ "$(state)" = failed ]'; check "pas de pull" '! grep -q "docker pull" "$T/docker.log"'; check ".env intact" '! grep -q RDV_IMAGE "$T/compose/.env"'
rm "$T/nobackup"

echo "5. mise à jour réussie"; req 1.6.0; : > "$T/docker.log"; run
check "état done" '[ "$(state)" = done ]'; check "version en marche 1.6.0" '[ "$(cat "$T/running")" = 1.6.0 ]'
check "image épinglée par digest dans .env" 'grep -Eq "^RDV_IMAGE=ghcr.io/sylvaiinn/rdvisio:1.6.0@sha256:a{64}$" "$T/compose/.env"'
check "sauvegarde avant bascule" '[ "$(grep -n "backup" "$T/docker.log" | head -1 | cut -d: -f1)" -lt "$(grep -n "compose up" "$T/docker.log" | head -1 | cut -d: -f1)" ]'
check "autres lignes de .env conservées" 'grep -q "^RDV_X=1$" "$T/compose/.env"'
check "status.json lisible (version)" 'grep -q "\"version\": \"1.6.0\"" "$T/xchg/status.json"'

echo "6. déjà à jour : refusée"; req 1.6.0; run
check "refusée (pas plus récente)" '[ "$(state)" = failed ] && grep -q "plus récente" "$T/xchg/status.json"'

echo "7. nouvelle release non saine : retour arrière"
echo '{"tag_name":"v1.7.0","draft":false,"prerelease":false}' > "$T/gh/repos/Sylvaiinn/rdvisio/releases/latest"; echo 1.7.0 > "$T/bad"
req 1.7.0; : > "$T/docker.log"; run
check "état failed" '[ "$(state)" = failed ]'; check "ancienne version rétablie (1.6.0)" '[ "$(cat "$T/running")" = 1.6.0 ]'
check ".env revenu à l'image précédente" 'grep -Eq "^RDV_IMAGE=ghcr.io/sylvaiinn/rdvisio:1.6.0@sha256:" "$T/compose/.env"'
check "message de retour arrière" 'grep -q "rétablie" "$T/xchg/status.json"'

echo "8. première installation sans RDV_IMAGE : retour = ligne retirée"
echo "RDV_X=1" > "$T/compose/.env"; echo 1.5.1 > "$T/running"; echo 1.7.0 > "$T/bad"; req 1.7.0; run
check "ligne RDV_IMAGE retirée" '! grep -q RDV_IMAGE "$T/compose/.env"'; check "version 1.5.1" '[ "$(cat "$T/running")" = 1.5.1 ]'

echo "9. GitHub injoignable"; kill $SRV; sleep 0.5; req 1.7.0; run
check "échec propre" '[ "$(state)" = failed ] && grep -q injoignable "$T/xchg/status.json"'

echo; echo "$ok réussis, $ko échec(s)"; [ "$ko" = 0 ]
