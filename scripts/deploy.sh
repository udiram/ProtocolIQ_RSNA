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
# PIQ_SKIP_IMAGES=1 leaves it out for a slow connection (the upload has a short time limit): the app then fetches
# every image itself, which only works while the SIIM key is valid. Ship the snapshot again before the key expires.
if [ -z "${PIQ_SKIP_IMAGES:-}" ] && [ -d data/dicom_snapshot ]; then cp -R data/dicom_snapshot "$STAGE/data/dicom_cache"; fi
find "$STAGE" -name __pycache__ -prune -exec rm -rf {} +

if grep -rqE "siimrsna_|sk-ant-" "$STAGE"; then
  echo "Refusing to deploy: a key was found in the staged files." >&2
  exit 1
fi

if [ -z "${PIQ_SLOW_UPLOAD:-}" ]; then
  railway up "$STAGE" --path-as-root --ci
  exit
fi

# PIQ_SLOW_UPLOAD=1: the CLI gives the upload 30 seconds, which a slow connection cannot meet. Send the same
# archive to the same endpoint the CLI uses, signed in as the CLI is, without that limit.
ARCHIVE="$(mktemp -t piq).tgz"
trap 'rm -rf "$STAGE" "$ARCHIVE"' EXIT
tar -czf "$ARCHIVE" -C "$STAGE" .
echo "Uploading $(du -h "$ARCHIVE" | cut -f1) (this can take several minutes)..."
python3 - "$ARCHIVE" <<'PY'
import json, os, subprocess, sys
cfg = json.load(open(os.path.expanduser("~/.railway/config.json")))
link = cfg["projects"][os.getcwd()]
url = f"https://backboard.railway.com/project/{link['project']}/environment/{link['environment']}/up?serviceId={link['service']}"
# the token goes to curl on stdin (a config file), never on the command line or into the log
conf = f'header = "Authorization: Bearer {cfg["user"]["token"]}"\nheader = "Content-Type: application/gzip"\n'
r = subprocess.run(["curl", "-sS", "--fail-with-body", "-X", "POST", url, "-K", "-", "--data-binary", f"@{sys.argv[1]}", "--max-time", "1800"],
                   input=conf, text=True, capture_output=True)
print((r.stdout or r.stderr).strip()[:600])
sys.exit(r.returncode)
PY
