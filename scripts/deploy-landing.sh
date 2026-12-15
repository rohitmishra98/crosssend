#!/usr/bin/env sh
# Deploy only the CrossSend landing files to Netlify (site: crosssend).
# The LAN transfer app (server.mjs, public/) and installers are never uploaded.
set -eu
cd "$(dirname "$0")/.."

STAGE=".netlify-stage"
NETLIFY_BIN="${NETLIFY_BIN:-$HOME/.local/netlify-cli/node_modules/.bin/netlify}"
SITE="${NETLIFY_SITE:-crosssend}"

if [ ! -x "$NETLIFY_BIN" ]; then
  if command -v netlify >/dev/null 2>&1; then
    NETLIFY_BIN="netlify"
  else
    echo "netlify CLI not found. Install it or set NETLIFY_BIN." >&2
    exit 1
  fi
fi

rm -rf "$STAGE"
mkdir -p "$STAGE"

for f in index.html style.css landing.js analytics.js analytics-config.js robots.txt sitemap.xml favicon.svg favicon.ico apple-touch-icon.png; do
  if [ ! -f "$f" ]; then
    echo "Missing landing file: $f" >&2
    exit 1
  fi
  cp "$f" "$STAGE/"
done

echo "Deploying $STAGE/ to Netlify site '$SITE'…"
"$NETLIFY_BIN" deploy --dir="$STAGE" --site "$SITE" --prod "$@"
