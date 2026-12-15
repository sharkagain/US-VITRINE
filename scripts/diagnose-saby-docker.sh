#!/usr/bin/env bash
# Read-only diagnostic in an ephemeral container using the running app's image.
# Run from the VPS compose project directory. Argument: reviewed 40-char commit.
set -euo pipefail
umask 077
revision="${1:?Pass the reviewed full commit SHA}"
[[ "$revision" =~ ^[0-9a-f]{40}$ ]] || { echo 'Expected a full commit SHA' >&2; exit 1; }
credential_file=/etc/vitrina/saby.json
[[ -f "$credential_file" && ! -L "$credential_file" ]] || { echo 'Credential file unavailable' >&2; exit 1; }
container="$(docker compose ps -q app)"
[[ -n "$container" ]] || { echo 'Running app container not found' >&2; exit 1; }
image="$(docker inspect --format '{{.Image}}' "$container")"
credential_user="$(stat -c '%u:%g' "$credential_file")"
diagnostic_dir="$(mktemp -d /tmp/vitrina-saby-diagnostic.XXXXXXXX)"
trap 'rm -rf -- "$diagnostic_dir"' EXIT
curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
  "https://codeload.github.com/sharkagain/US-VITRINE/tar.gz/$revision" |
  tar -xz --strip-components=1 -C "$diagnostic_dir" --wildcards \
    '*/scripts/probe-saby.ts' '*/server/saby/client.ts' \
    '*/server/saby/contracts.ts' '*/server/saby/photo-download.ts'
chmod -R a+rX "$diagnostic_dir"
report="$(mktemp /tmp/vitrina-saby-report.XXXXXXXX.jsonl)"
exit_code=0
docker run --rm --pull=never --read-only --network=bridge --no-healthcheck \
  --user "$credential_user" --cap-drop=ALL --security-opt=no-new-privileges \
  --memory=256m --cpus=0.5 --pids-limit=64 \
  --tmpfs /tmp:rw,noexec,nosuid,size=32m \
  --mount "type=bind,src=$credential_file,dst=/etc/vitrina/saby.json,readonly" \
  --mount "type=bind,src=$diagnostic_dir/server/saby,dst=/app/server/saby,readonly" \
  --mount "type=bind,src=$diagnostic_dir/scripts/probe-saby.ts,dst=/app/scripts/probe-saby.ts,readonly" \
  --workdir /app --entrypoint node "$image" --import tsx scripts/probe-saby.ts > "$report" || exit_code=$?
printf 'Diagnostic report: %s\n' "$report"
tail -n 1 "$report"
exit "$exit_code"
