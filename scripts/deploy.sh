#!/usr/bin/env bash
# Deploy to Railway from a clean staging copy.
# Ships: Python app, built web app, source documents (corpus/, gitignored), the
# FHIR snapshot + scanner programs (data/, gitignored). Proposals are NOT shipped: they run live.
# Never ships .env: secrets live in Railway variables.
set -euo pipefail
cd "$(dirname "$0")/.."

(cd web && npm run build --silent)

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

mkdir -p "$STAGE/corpus" "$STAGE/data" "$STAGE/web"
cp -R main.py protocoliq pyproject.toml uv.lock railway.json .python-version "$STAGE"/
cp -R web/dist "$STAGE/web/dist"
cp -R corpus/Apex_Elite_Manual_V11.pdf corpus/ACR-Manual-on-Contrast-Media.pdf corpus/acr "$STAGE/corpus/"
for d in fhir_cache scan_programs; do [ -d "data/$d" ] && cp -R "data/$d" "$STAGE/data/"; done
find "$STAGE" -name __pycache__ -prune -exec rm -rf {} +

if grep -rqE "siimrsna_|sk-ant-" "$STAGE"; then
  echo "Refusing to deploy: a key was found in the staged files." >&2
  exit 1
fi

railway up "$STAGE" --path-as-root --ci
