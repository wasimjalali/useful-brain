#!/bin/bash
# Starts the eval-only Worker on local data, runs the attach eval against it and stops the Worker. It makes paid calls.
# On a Mac, run it through the heavy lock:
#   HEAVY_MAX_SECONDS=7200 ~/.agents/tools/heavy-lock.sh evals/attach/run.sh
#   ... evals/attach/run.sh --only at01,at06,at22  a few questions once; the full run keeps their answers
#   ... evals/attach/run.sh --run run-2            a second run of its own
#   ... evals/attach/run.sh --set held-out         the 8 held-out questions, three times, in a run called held-out
#   ... evals/attach/run.sh --set fresh            the 10 fresh questions, the same way
# eval-output/attach/state holds the ledger of what was spent. Never delete it: the $1.50 stop counts from it.
set -euo pipefail
cd "$(dirname "$0")/../.."
port="${ATTACH_PORT:-8794}"
config=evals/attach/wrangler.jsonc
state=eval-output/attach/state
log=eval-output/attach/worker.log
mkdir -p "$state"
if curl -s -o /dev/null "http://127.0.0.1:$port/"; then
  echo "port $port is taken: is another attach eval running?" >&2
  exit 1
fi
for database in attach-eval-corpus attach-eval-operations; do
  CI=true npx wrangler d1 migrations apply "$database" --local -c "$config" --persist-to "$state" >"$log" 2>&1 || { cat "$log" >&2; exit 1; }
done
npx wrangler dev -c "$config" --port "$port" --ip 127.0.0.1 --persist-to "$state" --show-interactive-dev-session=false >"$log" 2>&1 &
worker=$!
trap 'kill "$worker" 2>/dev/null || true; wait "$worker" 2>/dev/null || true' EXIT
until curl -s -o /dev/null "http://127.0.0.1:$port/"; do
  if ! kill -0 "$worker" 2>/dev/null; then
    cat "$log" >&2
    exit 1
  fi
  sleep 1
done
npx jiti evals/attach/run.ts --url "http://127.0.0.1:$port" "$@"
