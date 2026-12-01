#!/usr/bin/env bash
# Deploy to Railway from a clean staging copy.
# Ships: Python app, built web app, source documents (corpus/, gitignored), the
# FHIR + image snapshot and scanner programs (data/, gitignored; refresh the snapshot with
# `uv run python -m protocoliq.snapshot`). Proposals are NOT shipped: they run live.
# Never ships .env: secrets live in Railway variables.
set -euo pipefail
cd "$(dirname "$0")/.."

(cd web && npm run build --silent)

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

mkdir -p "$STAGE/corpus" "$STAGE/data" "$STAGE/web"
cp -R main.py protocoliq pyproject.toml uv.lock railway.json .python-version "$STAGE"/
cp -R web/dist "$STAGE/web/dist"
mkdir -p "$STAGE/eval" && [ -f eval/results.json ] && cp eval/results.json "$STAGE/eval/"  # the overview page shows the last answer-key run
cp -R corpus/Apex_Elite_Manual_V11.pdf corpus/ACR-Manual-on-Contrast-Media.pdf corpus/acr "$STAGE/corpus/"
for d in fhir_cache scan_programs rec_fallback; do [ -d "data/$d" ] && cp -R "data/$d" "$STAGE/data/"; done
# the image snapshot is uploaded as the size-limited subset (see protocoliq/snapshot.py); the app fetches the rest after it starts
[ -d data/dicom_snapshot ] && cp -R data/dicom_snapshot "$STAGE/data/dicom_cache"
find "$STAGE" -name __pycache__ -prune -exec rm -rf {} +

if grep -rqE "siimrsna_|sk-ant-" "$STAGE"; then
  echo "Refusing to deploy: a key was found in the staged files." >&2
  exit 1
fi

railway up "$STAGE" --path-as-root --ci
