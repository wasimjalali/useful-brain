#!/usr/bin/env bash
# The paid steps of the plan in README.md. The driver, its money stop and its trace are the combined eval's. Every command resumes.
#   run.sh prepare              free: the checkouts and their types
#   run.sh smoke | probe        paid: 3 questions on the change | step 2
#   run.sh pairs <host|prompt>  paid: step 3, that arm against main
#   run.sh bt039-main | host-alone   paid: what step 3 left open
# On a Mac: HEAVY_MAX_SECONDS=10800 ~/.agents/tools/heavy-lock.sh caffeinate -i <this> ...  Nothing else may use DeepSeek meanwhile.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(git -C "$HERE" rev-parse --show-toplevel)"
OLD="$ROOT/evals/results/2026-12-30-combined-eval"; WORK="$ROOT/verify/whole-multi-part"
DRIVER="$WORK/driver"; BIN="$ROOT/node_modules/.bin"; TURNS="$WORK/turns.jsonl"
PORT="${PORT:-8811}"; URL="http://127.0.0.1:$PORT"; pid=""; running=""
cd "$ROOT"

stop_brain() {
  [ -n "$pid" ] || return 0
  pkill -P "$pid" 2>/dev/null || true; kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true
  pid=""; running=""
  for _ in $(seq 1 20); do lsof -ti "tcp:$PORT" -sTCP:LISTEN > /dev/null 2>&1 || return 0; sleep 1; done
  echo "port $PORT is still in use after the Brain was stopped" >&2; exit 1
}

start_brain() { # <arm>: one Brain at a time. All arms hold the same documents, so they share a state.
  local checkout="$WORK/brain-$1" log="$WORK/brain-$1.txt"
  [ "$running" != "$1" ] || return 0
  stop_brain
  for db in corpus operations; do
    (cd "$checkout" && CI=true "$BIN/wrangler" d1 migrations apply "useful-brain-$db-development" --local --persist-to "$WORK/state" \
      -c workers/brain/wrangler.jsonc > "$WORK/migrate-$db.txt" 2>&1 < /dev/null) || { tail -20 "$WORK/migrate-$db.txt" >&2; exit 1; }
  done
  (cd "$checkout" && exec "$BIN/wrangler" dev --config workers/brain/wrangler.jsonc --port "$PORT" --inspector-port "$((PORT + 1000))" \
    --ip 127.0.0.1 --persist-to "$WORK/state" >> "$log" 2>&1 < /dev/null) &
  pid=$!; running="$1"
  for _ in $(seq 1 120); do
    if curl -sf -m 5 "$URL/health" > /dev/null 2>&1; then return 0; fi
    kill -0 "$pid" 2>/dev/null || break
    sleep 1
  done
  echo "the $1 Brain didn't start:" >&2; tail -20 "$log" >&2; exit 1
}

step() { # <step> <arm> <run>
  local started status=0
  started="$(date -u +%FT%TZ)"
  start_brain "$2"
  "$BIN/jiti" "$DRIVER/live-combined-eval.ts" "$1" "$2" "$3" "$URL" "$WORK/brain-$2.txt" "$WORK/brain-$2" "$TURNS" < /dev/null || status=$?
  echo "$1 $2 run $3 started=$started ended=$(date -u +%FT%TZ) status=$status" | tee -a "$WORK/runs.txt"
  [ "$status" -eq 0 ] || exit "$status"
}

case "${1:-}" in
  prepare)
    mkdir -p "$DRIVER"
    cp "$OLD/drive.ts" "$OLD/live-combined-eval.ts" "$HERE/plan.ts" "$DRIVER/"
    # $1.90 for these steps, beside judge.ts ($0.03). The driver keeps $0.25 back for a locked run, and there is none.
    grep -q '^export const TOTAL_USD = 3.5;$' "$DRIVER/drive.ts"
    sed -i.was 's/^export const TOTAL_USD = 3.5;$/export const TOTAL_USD = 2.15;/' "$DRIVER/drive.ts"
    for arm in main host prompt; do
      checkout="$WORK/brain-$arm"; base="$(git rev-parse HEAD)"; [ "$arm" = main ] && base="$(git rev-parse origin/main)"
      [ -d "$checkout" ] && { echo "$arm: is there, at $(git -C "$checkout" rev-parse --short HEAD~1)"; continue; }
      git worktree add -q --detach "$checkout" "$base"
      node "$OLD/patch-checkout.mjs" "$checkout" main
      [ "$arm" != prompt ] || git -C "$checkout" apply "$HERE/prompt.patch"
      git -C "$checkout" add -A
      git -C "$checkout" commit -q --no-gpg-sign -m "test: trace the turns of a local eval" -m "Verified: nothing, a local throwaway commit"
      echo '{"extends":"./brain-'"$arm"'/tsconfig.json","compilerOptions":{"incremental":false,"paths":{"@/*":["./brain-'"$arm"'/src/*"]}},"include":["./brain-'"$arm"'/src/lib/brain/execute-turn.ts"],"exclude":[]}' > "$WORK/types-$arm.json"
      "$BIN/tsc" --noEmit -p "$WORK/types-$arm.json"
      echo "$arm: $(git rev-parse --short "$base")"
    done
    ;;
  smoke | probe | bt039-main | host-alone | pairs)
    if pgrep -f "live-[a-z-]*eval.ts" > /dev/null; then echo "another live eval is running" >&2; exit 75; fi
    if lsof -ti "tcp:$PORT" -sTCP:LISTEN > /dev/null 2>&1; then echo "port $PORT is in use" >&2; exit 75; fi
    trap stop_brain EXIT; trap 'exit 130' INT TERM
    if [ "$1" = smoke ]; then step smoke host 1; exit; fi
    # Added after step 3: main answered bt039 right twice there, so it's asked eight times more.
    if [ "$1" = bt039-main ]; then for run in 2 3 4 5 6 7 8 9; do step probe main "$run"; done; exit; fi
    # The prompt line went after that, so what ships got two runs of its own.
    if [ "$1" = host-alone ]; then for run in 1 2; do step pairs-a host "$run"; step pairs-b host "$run"; done; exit; fi
    if [ "$1" = probe ]; then for run in 1 2 3 4 5; do step probe prompt "$run"; done; exit; fi
    [ "${2:-}" = host ] || [ "${2:-}" = prompt ] || { echo "usage: run.sh pairs host|prompt" >&2; exit 2; }
    step pairs-a main 1; step pairs-a "$2" 1; step pairs-b "$2" 1; step pairs-b main 1
    step pairs-a "$2" 2; step pairs-a main 2; step pairs-b main 2; step pairs-b "$2" 2
    ;;
  *) sed -n '2,6p' "$0" >&2; exit 2 ;;
esac
