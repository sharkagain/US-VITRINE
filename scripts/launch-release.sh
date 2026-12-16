#!/usr/bin/env bash
# Start the immutable release operator detached from SSH; do not talk to Docker here.
set -euo pipefail
umask 077
target="${1:-}"
[[ $# -ge 1 && $# -le 2 && "$target" =~ ^[0-9a-f]{40}$ && ( $# -eq 1 || "${2:-}" = --private-360 ) ]] || { echo 'Нужен проверенный SHA релиза и необязательный --private-360.' >&2; exit 2; }
root="$(git rev-parse --show-toplevel)"
cd "$root"
[[ "$(git rev-parse --verify "$target^{commit}")" == "$target" ]] || exit 2
gitdir="$(git rev-parse --path-format=absolute --git-common-dir)"
mkdir -p "$gitdir/vitrina-release"
job="$(mktemp -d "$gitdir/vitrina-release/run.XXXXXXXX")"
git show "$target:scripts/release.py" > "$job/operator.py"
printf 'running\n' > "$job/status"
nohup bash -c '
  job=$1
  target=$2
  shift 2
  echo "Запуск обновления: $target"
  if python3 -u "$job/operator.py" update-3 --target "$target" "$@"; then
    echo ok > "$job/.status"
    echo "Готово: $target"
  else
    rc=$?
    echo "failed ($rc)" > "$job/.status"
    echo "Сбой обновления ($rc); проверьте журнал и состояние перед повтором."
  fi
  mv "$job/.status" "$job/status"
' vitrina-update "$job" "$@" < /dev/null > "$job/update.log" 2>&1 &
printf 'Задача запущена: PID %s\nЖурнал: %s/update.log\nСтатус: %s/status\n' "$!" "$job" "$job"
