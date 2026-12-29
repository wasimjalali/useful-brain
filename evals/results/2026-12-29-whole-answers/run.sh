#!/usr/bin/env bash
# Runs question sets against one Brain, from its own checkout. On a Mac, run it through the heavy lock.
# Usage: run.sh <checkout> <label> <set>:<n> [<set>:<n> ...]     sets: whole, partial, silent, two, tuning, tickets, locked
#
# <checkout> holds the code to measure plus its trace patch (trace-base.patch or trace-branch.patch), committed locally.
# The harness runs from that checkout, or from HARNESS=<checkout> when another one holds the answer key to score with. All checkouts share one local D1 state and
# take turns on the port. A turn with a failed model call stops the run unscored: run the same command again to resume.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(git -C "$HERE" rev-parse --show-toplevel)"
WORK="$ROOT/verify/whole-answers"; STATE="$WORK/state"; OUT="$WORK/out"; PORT="${WHOLE_PORT:-8797}"
BRAIN="$(cd "$1" && pwd)"; LABEL="$2"; shift 2
HARNESS="$(cd "${HARNESS:-$BRAIN}" && pwd)"; BIN="$ROOT/node_modules/.bin"; LIVE="$HARNESS/eval-output/brightwell"
mkdir -p "$OUT" "$STATE"
# Workers AI allows 20 DeepSeek calls a minute on the account, so two evals at once stop each other.
if pgrep -f "live-[a-z-]*eval.ts" > /dev/null; then echo "another live eval is running" >&2; exit 75; fi
if lsof -ti "tcp:$PORT" -sTCP:LISTEN > /dev/null 2>&1; then echo "port $PORT is in use" >&2; exit 1; fi

cd "$BRAIN"
for db in corpus operations; do
  CI=true "$BIN/wrangler" d1 migrations apply "useful-brain-$db-development" --local --persist-to "$STATE" \
    -c workers/brain/wrangler.jsonc > "$OUT/migrate-$db.txt" 2>&1
done
log="$OUT/$LABEL.brain.txt"
"$BIN/wrangler" dev --config workers/brain/wrangler.jsonc --port "$PORT" --ip 127.0.0.1 --persist-to "$STATE" > "$log" 2>&1 &
pid=$!
trap 'pkill -P $pid 2>/dev/null || true; kill $pid 2>/dev/null || true; wait $pid 2>/dev/null || true' EXIT
until curl -sf "http://127.0.0.1:$PORT/health" > /dev/null 2>&1; do
  kill -0 "$pid" 2>/dev/null || { tail -20 "$log" >&2; exit 1; }
  sleep 1
done

for job in "$@"; do
  set_name="${job%%:*}"; run="$LABEL-$set_name-${job##*:}"; flags=()
  [ -d "$OUT/$run" ] && { echo "$run is done, skipping"; continue; }
  case "$set_name" in
    whole | partial) flags=(--questions "content/brightwell/tuning-$set_name-questions.json") ;;
    silent) flags=(--questions content/brightwell/tuning-silent-loss-questions.json) ;;
    two) flags=(--questions content/brightwell/tuning-two-document-questions.json) ;;
    tuning) flags=(--questions content/brightwell/tuning-questions.json) ;;
    tickets | locked) ;;
    *) echo "unknown set $set_name" >&2; exit 2 ;;
  esac
  if [ "$set_name" = tickets ]; then
    node "$HERE/tickets.mjs" "http://127.0.0.1:$PORT" "${PACE:-10}" > "$OUT/$run.jsonl" || true
    echo "$run commit=$(git rev-parse --short HEAD) $(tail -1 "$OUT/$run.jsonl")" | tee -a "$OUT/runs.txt"; continue
  fi
  rm -rf "$LIVE"
  if [ -d "$OUT/$run.stopped" ]; then mkdir -p "$(dirname "$LIVE")"; mv "$OUT/$run.stopped" "$LIVE"; flags+=(--resume); fi
  from=$(($(wc -l < "$log") + 1)); started=$(date -u +%FT%TZ); status=0
  (cd "$HARNESS" && "$BIN/jiti" src/lib/eval/live-brightwell-eval.ts --live "http://127.0.0.1:$PORT" --effort high --pace "${PACE:-10}" \
    ${flags[@]+"${flags[@]}"}) > "$OUT/$run.stdout.json" 2> "$OUT/$run.stderr.txt" || status=$?
  { tail -n "+$from" "$log" | grep -oE "(TRACE|COVERRAW|REPAIRRAW) \{.*" || true; } >> "$OUT/$run.trace.txt"
  if [ "$status" -ne 0 ]; then
    if [ -e "$LIVE" ]; then mv "$LIVE" "$OUT/$run.stopped"; fi
    echo "$run started=$started ended=$(date -u +%FT%TZ) STOPPED: $(tail -1 "$OUT/$run.stderr.txt" | cut -c1-300)" | tee -a "$OUT/runs.txt" >&2
    exit "$status"
  fi
  echo "$run brain=$(git rev-parse --short HEAD) harness=$(git -C "$HARNESS" rev-parse --short HEAD) started=$started ended=$(date -u +%FT%TZ) finished" | tee -a "$OUT/runs.txt"
  mkdir "$OUT/$run"; mv "$OUT/$run.trace.txt" "$OUT/$run/trace.txt"
  find "$LIVE" -name '*.json' ! -name 'live-checkpoint*' -exec cp {} "$OUT/$run/" \;
  rm -rf "$LIVE"
done
