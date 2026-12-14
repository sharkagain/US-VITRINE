#!/bin/sh
set -eu
while true; do
  node --import tsx scripts/backup.ts
  # Only completed dated snapshot directories are subject to retention.
  find /backups -mindepth 1 -maxdepth 1 -type d -name '20*' -mtime +14 -exec rm -rf {} +
  sleep 86400
done
