#!/bin/bash
# Starts the eval-only model Worker, runs the conflict detector eval against it and stops the Worker.
# On a Mac, run it through the heavy lock:
#   ~/.agents/tools/heavy-lock.sh evals/conflicts/run.sh --set tuning --out <dir>
# Several runs in one go: put `--next` between their options.
set -euo pipefail
cd "$(dirname "$0")/../.."
port="${CONFLICTS_PORT:-8793}"
mkdir -p eval-output/conflicts
log=eval-output/conflicts/worker.log
npx wrangler dev -c evals/conflicts/wrangler.jsonc --port "$port" --ip 127.0.0.1 >"$log" 2>&1 &
worker=$!
trap 'kill "$worker" 2>/dev/null || true' EXIT
until curl -s -o /dev/null "http://127.0.0.1:$port/"; do
  if ! kill -0 "$worker" 2>/dev/null; then
    cat "$log" >&2
    exit 1
  fi
  sleep 1
done
run=()
for argument in "$@" --next; do
  if [ "$argument" = --next ]; then
    npx jiti evals/conflicts/run.ts --url "http://127.0.0.1:$port" "${run[@]}"
    run=()
  else
    run+=("$argument")
  fi
done
