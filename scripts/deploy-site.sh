#!/bin/sh
# Publishes site/ and the redirect middleware to the Cloudflare Pages project "starchoir"
# (direct upload, no build step). Usage: scripts/deploy-site.sh [branch], default main
# (production at starchoir.com); "preview" deploys to preview.starchoir.pages.dev.
# Needs CLOUDFLARE_API_TOKEN (Pages edit) and CLOUDFLARE_ACCOUNT_ID.
# Wrangler runs in a staging directory so it never sees this checkout's package.json, and only
# site/ plus deploy/site-functions/ are uploaded.
set -eu
repo=$(cd "$(dirname "$0")/.." && pwd)
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
cp -R "$repo/site" "$stage/site"
cp -R "$repo/deploy/site-functions" "$stage/functions"
cd "$stage"
wrangler pages deploy site --project-name starchoir --branch "${1:-main}"
