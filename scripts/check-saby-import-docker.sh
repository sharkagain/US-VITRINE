#!/usr/bin/env bash
# Existing production image/dependencies, reviewed importer sources, isolated SQLite/photos.
set -euo pipefail
umask 077
revision="${1:?Full reviewed commit SHA required}"
[[ "$revision" =~ ^[0-9a-f]{40}$ ]] || exit 1
credential_file=/etc/vitrina/saby.json
[[ -f "$credential_file" && ! -L "$credential_file" ]] || exit 1
container="$(docker compose ps -q app)"
[[ -n "$container" ]] || { echo 'Running app not found' >&2; exit 1; }
image="$(docker inspect --format '{{.Image}}' "$container")"
credential_user="$(stat -c '%u:%g' "$credential_file")"
credential_uid="$(stat -c '%u' "$credential_file")"
sources="$(mktemp -d /tmp/vitrina-saby-source.XXXXXXXX)"
trap 'rm -rf -- "$sources"' EXIT
curl -fsSL --proto '=https' --proto-redir '=https' "https://codeload.github.com/sharkagain/US-VITRINE/tar.gz/$revision" |
  tar -xz --strip-components=1 -C "$sources" --wildcards '*/server/*' '*/shared/*' '*/src/catalog.ts' '*/scripts/check-saby-import.ts'
chmod -R a+rX "$sources"
work="$(mktemp -d /tmp/vitrina-saby-check.XXXXXXXX)"
if [[ "$(id -u)" = 0 ]]; then chown "$credential_user" "$work"
elif [[ "$(id -u)" != "$credential_uid" ]]; then echo 'Run as root or credential file owner; file permissions must remain unchanged' >&2; exit 1
fi
report="$work/report.json"
exit_code=0
docker run --rm --pull=never --no-healthcheck --read-only --network=bridge   --env "VITRINA_VERIFY_REVISION=$revision" --user "$credential_user" --cap-drop=ALL --security-opt=no-new-privileges   --memory=512m --cpus=0.5 --pids-limit=64 --tmpfs /tmp:rw,noexec,nosuid,size=32m   --mount "type=bind,src=$credential_file,dst=/etc/vitrina/saby.json,readonly"   --mount "type=bind,src=$sources/server,dst=/app/server,readonly"   --mount "type=bind,src=$sources/shared,dst=/app/shared,readonly"   --mount "type=bind,src=$sources/src/catalog.ts,dst=/app/src/catalog.ts,readonly"   --mount "type=bind,src=$sources/scripts/check-saby-import.ts,dst=/app/scripts/check-saby-import.ts,readonly"   --mount "type=bind,src=$work,dst=/verification"   --entrypoint sh --workdir /app "$image" -c 'umask 077; exec node --import tsx scripts/check-saby-import.ts' > "$report" || exit_code=$?
printf 'Verification report: %s\nIsolated SQLite and photos: %s/data\n' "$report" "$work"
cat "$report"
exit "$exit_code"
