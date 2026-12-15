#!/usr/bin/env bash
# Operator-run installation and cached adoption. Never executed by Cloud.
set -euo pipefail
revision="${1:?Reviewed full commit required}"
source_data="${2:-/tmp/vitrina-saby-check.a8kIrH3n/data}"
[[ "$revision" =~ ^[0-9a-f]{40}$ ]] || exit 1
[[ "$source_data" =~ ^/tmp/vitrina-saby-check\.[A-Za-z0-9]+/data$ && -d "$source_data" && ! -L "$source_data" && ! -L "${source_data%/data}" && -f "$source_data/store.sqlite" && ! -L "$source_data/store.sqlite" ]] || exit 1
old="$(docker compose ps -q app)"
[[ -n "$old" ]] || exit 1
project="$(docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}}' "$old")"
git fetch origin "$revision"
python3 scripts/release.py update-ai-internal --target "$revision" --saby-credentials /etc/vitrina/saby.json
[[ "$(git rev-parse HEAD)" = "$revision" ]] || exit 1
cid="$(docker ps -q --filter "label=com.docker.compose.project=$project" --filter label=com.docker.compose.service=app)"
[[ -n "$cid" ]] || exit 1
configs="$(docker inspect --format '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$cid")"
IFS=',' read -r -a files <<< "$configs"
compose=(docker compose --project-directory "$PWD" -p "$project" --profile ai)
for file in "${files[@]}"; do [[ -f "$file" ]] || exit 1; compose+=(-f "$file"); done
"${compose[@]}" stop app
trap '"${compose[@]}" start app' EXIT
"${compose[@]}" run --rm --no-deps -T --entrypoint node -v "$source_data:/seed:ro" app --import tsx scripts/adopt-saby-catalogue.ts < /dev/null
# The normal app worker completes card/photo/AI jobs; no second API catalogue scan.
"${compose[@]}" start app
trap - EXIT
