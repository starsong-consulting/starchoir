#!/usr/bin/env bash
# Build this checkout in place and restart the local systemd user service.
# The service runs apps/coordinator/dist/cli.js from this checkout, and Pi loads
# packages/pi-extension from it, so the deployed version is exactly this tree.
set -euo pipefail

repo=$(cd "$(dirname "$0")/.." && pwd)
service=${STARCHOIR_SERVICE:-starchoir}
port=${STARCHOIR_PORT:-8787}
cd "$repo"

# npm install keeps an installed git dependency even after its pinned commit changes.
if [ package-lock.json -nt node_modules/.package-lock.json ]; then
  npm ci --no-audit --no-fund --loglevel=error
else
  npm install --no-audit --no-fund --loglevel=error
fi
# npm can skip unapproved install scripts, including the root postinstall.
node scripts/patch-pi-dependencies.mjs
npm run build

node scripts/check-imports.mjs

systemctl --user restart "$service"
for _ in $(seq 1 30); do
  sleep 1
  if curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$port/"; then
    sleep 3
    systemctl --user is-active --quiet "$service" && { echo "$service active at $(git rev-parse --short HEAD)"; exit 0; }
  fi
done
systemctl --user status "$service" --no-pager | tail -20
exit 1
