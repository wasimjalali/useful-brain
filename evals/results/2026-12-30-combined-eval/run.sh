#!/usr/bin/env bash
# The combined eval (#571). At most $3.50 on DeepSeek, $0.25 of it kept for the locked run. Every command resumes.
#   run.sh prepare           free: the checkouts, their types and a dry run with a scripted model
#   run.sh tuning            paid: every row but the locked one, then the report. Stop here and decide on A6 (#551)
#   run.sh locked main|a6    paid: the locked 120 once, on the code chosen
#   run.sh report            free
# On a Mac, run the paid ones as README.md says, through the heavy lock. Nothing else may use DeepSeek meanwhile.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(git -C "$HERE" rev-parse --show-toplevel)"
WORK="$ROOT/verify/combined-eval"; BIN="$ROOT/node_modules/.bin"; TURNS="$WORK/turns.jsonl"
PORT="${PORT:-8811}"; URL="http://127.0.0.1:$PORT"; pid=""; running=""
command="${1:-}"
cd "$ROOT"

report() { "$BIN/jiti" "$HERE/report.ts" "$TURNS" "$WORK/brain-main" > "$WORK/report.md"; echo "report: $WORK/report.md"; }

stop_brain() {
  [ -n "$pid" ] || return 0
  pkill -P "$pid" 2>/dev/null || true; kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true
  pid=""; running=""
  for _ in $(seq 1 20); do lsof -ti "tcp:$PORT" -sTCP:LISTEN > /dev/null 2>&1 || return 0; sleep 1; done
  echo "port $PORT is still in use after the Brain was stopped" >&2; exit 1
}

start_brain() { # <arm>: one Brain at a time. main and a6 hold the same documents, so they share a state.
  local arm="$1" checkout="$WORK/brain-$1" state="$WORK/state-new" log="$WORK/brain-$1.txt"
  [ "$running" != "$arm" ] || return 0
  stop_brain
  [ "$arm" = old ] && state="$WORK/state-old"
  for db in corpus operations; do
    (cd "$checkout" && CI=true "$BIN/wrangler" d1 migrations apply "useful-brain-$db-development" --local --persist-to "$state" \
      -c workers/brain/wrangler.jsonc > "$WORK/migrate-$arm-$db.txt" 2>&1) || { tail -20 "$WORK/migrate-$arm-$db.txt" >&2; exit 1; }
  done
  (cd "$checkout" && exec "$BIN/wrangler" dev --config workers/brain/wrangler.jsonc --port "$PORT" --inspector-port "$((PORT + 1000))" \
    --ip 127.0.0.1 --persist-to "$state" >> "$log" 2>&1) &
  pid=$!; running="$arm"
  for _ in $(seq 1 120); do
    if curl -sf -m 5 "$URL/health" > /dev/null 2>&1; then return 0; fi
    kill -0 "$pid" 2>/dev/null || break
    sleep 1
  done
  echo "the $arm Brain didn't start:" >&2; tail -20 "$log" >&2; exit 1
}

step() { # <step> <arm> <run>
  local started status=0
  started="$(date -u +%FT%TZ)"
  start_brain "$2"
  "$BIN/jiti" "$HERE/live-combined-eval.ts" "$1" "$2" "$3" "$URL" "$WORK/brain-$2.txt" "$WORK/brain-$2" "$TURNS" || status=$?
  echo "$1 $2 run $3 started=$started ended=$(date -u +%FT%TZ) status=$status" | tee -a "$WORK/runs.txt"
  # 1: something is wrong. 3: turns stay open. 4: the spending limit.
  if [ "$status" -ne 0 ]; then report || true; exit "$status"; fi
}

preflight() {
  # Workers AI allows 20 DeepSeek calls a minute on the account, so two evals at once stop each other.
  if pgrep -f "live-[a-z-]*eval.ts" > /dev/null; then echo "another live eval is running" >&2; exit 75; fi
  if lsof -ti "tcp:$PORT" -sTCP:LISTEN > /dev/null 2>&1; then echo "port $PORT is in use" >&2; exit 75; fi
  [ -z "$(git status --porcelain)" ] || { echo "uncommitted changes: commit the harness first, so the run can be repeated" >&2; exit 1; }
  [ -f "$WORK/prepared.txt" ] && [ "$(cat "$WORK/prepared.txt")" = "$(git rev-parse HEAD)" ] ||
    { echo "run \"run.sh prepare\" first: the harness changed since, or it never ran" >&2; exit 1; }
  bash "$HERE/arms.sh"
  "$BIN/wrangler" whoami > "$WORK/whoami.txt" 2>&1 && ! grep -qi "not authenticated" "$WORK/whoami.txt" || { echo "wrangler isn't signed in" >&2; exit 1; }
  rm -f "$WORK/whoami.txt"
  trap stop_brain EXIT
  trap 'exit 130' INT TERM
}

case "$command" in
  prepare)
    git fetch -q origin main
    REPIN=1 bash "$HERE/arms.sh"
    for arm in main a6 old; do
      # What the Brain runs. The web app's own types need a node_modules of their own.
      echo '{"extends":"./brain-'"$arm"'/tsconfig.json","compilerOptions":{"incremental":false,"paths":{"@/*":["./brain-'"$arm"'/src/*"]}},"include":["./brain-'"$arm"'/src/lib/brain/execute-turn.ts"],"exclude":[]}' > "$WORK/types-$arm.json"
      echo "types: $arm"; "$BIN/tsc" --noEmit -p "$WORK/types-$arm.json"
    done
    "$BIN/jiti" "$HERE/dry-run.ts" "$WORK"
    git rev-parse HEAD > "$WORK/prepared.txt"
    ;;
  tuning)
    preflight
    step smoke main 1
    # A round of each code, so a slow or odd hour doesn't hit one of them only.
    for run in 1 2 3; do step tuning main "$run"; step tuning a6 "$run"; step tuning old "$run"; done
    step follow-ups main 1; step tickets main 1
    step first-search main 1; step first-search main 2
    report
    echo "Tuning is done. Decide on A6 (#551), then: run.sh locked main, or run.sh locked a6"
    ;;
  locked)
    arm="${2:-}"; [ "$arm" = main ] || [ "$arm" = a6 ] || { echo "usage: run.sh locked main|a6" >&2; exit 2; }
    [ -f "$WORK/locked.txt" ] || echo "$arm" > "$WORK/locked.txt"
    [ "$(cat "$WORK/locked.txt")" = "$arm" ] || { echo "the locked run already started on $(cat "$WORK/locked.txt")" >&2; exit 1; }
    preflight
    step locked "$arm" 1
    step locked "$arm" 2
    report
    ;;
  report) report ;;
  *) sed -n '2,8p' "$0" >&2; exit 2 ;;
esac
