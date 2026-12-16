#!/usr/bin/env bash
# Install an immutable reviewed release, then import only the approved draft batch.
set -euo pipefail
umask 077
target="${1:-}"
digest="${2:-}"
if [[ $# != 2 || ! "$target" =~ ^[a-f0-9]{40}$ || ! "$digest" =~ ^[a-f0-9]{64}$ ]]; then
  printf '%s\n' 'Нужны полный SHA релиза и SHA-256 плана из стандартного ввода.' >&2
  exit 2
fi
root="$(git rev-parse --show-toplevel)"
cd "$root"
git merge-base --is-ancestor HEAD "$target"
gitdir="$(git rev-parse --path-format=absolute --git-common-dir)"
dir="$gitdir/vitrina-release"
mkdir -p "$dir"
job="$(mktemp -d "$dir/drafts.XXXXXXXX")"
trap 'rm -f -- "$job/plan.json"' EXIT
head -c 65537 > "$job/plan.json"
[[ "$(wc -c < "$job/plan.json")" -lt 65537 ]]
printf '%s  %s\n' "$digest" "$job/plan.json" | sha256sum --status -c
git show "$target:scripts/release.py" > "$job/operator.py"
printf 'running\n' > "$job/status"
nohup bash -c '
  set -euo pipefail
  job=$1 dir=$2 target=$3 root=$4
  stamp() { printf "%s\n" "$1" >"$job/.status"; mv "$job/.status" "$job/status"; }
  trap "rm -f -- \"\$job/plan.json\"" EXIT
  if ! python3 -u "$job/operator.py" update-3 --target "$target" --private-360; then
    stamp install-failed
    printf "%s\n" "Установка не подтверждена; импорт не запускался." >&2
    exit 1
  fi
  stamp installed-import-pending
  exec 8>"$dir/lock"
  if ! flock -n -x 8; then
    printf "%s\n" "Идёт другое обновление; импорт не запускался." >&2
    exit 1
  fi
  if [[ "$(git rev-parse HEAD)" != "$target" ]]; then
    printf "%s\n" "Версия приложения изменилась; импорт не запускался." >&2
    exit 1
  fi
  mapfile -t ids < <(docker ps -q --filter "label=com.docker.compose.service=app" --filter "label=com.vitrina.release.commit=$target" --filter "label=com.docker.compose.project.working_dir=$root")
  if [[ ${#ids[@]} != 1 || ! "${ids[0]}" =~ ^[0-9a-f]{12,64}$ ]]; then
    printf "%s\n" "Не найден ровно один контейнер проверенного релиза; импорт не запускался." >&2
    exit 1
  fi
  if ! docker exec -i "${ids[0]}" node scripts/import-draft-illustrations.mjs --plan - --backup-dir /backups --apply <"$job/plan.json"; then
    stamp installed-import-blocked
    printf "%s\n" "Приложение установлено; пакет отклонён, проверьте журнал." >&2
    exit 1
  fi
  stamp ok
  printf "%s\n" "Готово: обновление установлено, пакет проверен. Товары не публиковались."
' vitrina-private-draft "$job" "$dir" "$target" "$root" </dev/null >"$job/update.log" 2>&1 &
trap - EXIT
printf 'Задача запущена: PID %s\nЖурнал: %s/update.log\nСтатус: %s/status\n' "$!" "$job" "$job"
