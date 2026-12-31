#!/usr/bin/env bash
# The one locked run, on 937ce3b6 exactly. The bar is in README.md. A stopped run goes on with the same command.
#   locked.sh prepare    free: the checkout and its types
#   locked.sh run        paid, at most $0.80: three tuning questions to see that the setup works, then the locked 120 once
#   locked.sh report     free
# On a Mac: HEAVY_MAX_SECONDS=7200 ~/.agents/tools/heavy-lock.sh caffeinate -i <this> run  Nothing else may use DeepSeek meanwhile.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(git -C "$HERE" rev-parse --show-toplevel)"
CODE=937ce3b6a338327f9a875c37fe31603fdec7e7fd
OLD="$ROOT/evals/results/2026-12-30-combined-eval"; WORK="$ROOT/verify/locked-run"; STATE="$ROOT/verify/whole-multi-part/state"
DRIVER="$WORK/driver"; BIN="$ROOT/node_modules/.bin"; TURNS="$WORK/turns.jsonl"; CHECKOUT="$WORK/brain-host"; LOG="$WORK/brain-host.txt"
PORT="${PORT:-8811}"; URL="http://127.0.0.1:$PORT"; pid=""
cd "$ROOT"

stop_brain() {
  [ -n "$pid" ] || return 0
  pkill -P "$pid" 2>/dev/null || true; kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true
}

case "${1:-}" in
  prepare)
    mkdir -p "$DRIVER"
    cp "$OLD/drive.ts" "$OLD/live-combined-eval.ts" "$DRIVER/"; cp "$HERE/locked-plan.ts" "$DRIVER/plan.ts"
    grep -q '^export const TOTAL_USD = 3.5;$' "$DRIVER/drive.ts"
    sed -i.was 's/^export const TOTAL_USD = 3.5;$/export const TOTAL_USD = 0.8;/' "$DRIVER/drive.ts"
    git worktree add -q --detach "$CHECKOUT" "$CODE"
    node "$OLD/patch-checkout.mjs" "$CHECKOUT" main
    git -C "$CHECKOUT" add -A
    git -C "$CHECKOUT" commit -q --no-gpg-sign -m "test: trace the turns of a local eval" -m "Verified: nothing, a local throwaway commit"
    echo '{"extends":"./brain-host/tsconfig.json","compilerOptions":{"incremental":false,"paths":{"@/*":["./brain-host/src/*"]}},"include":["./brain-host/src/lib/brain/execute-turn.ts"],"exclude":[]}' > "$WORK/types.json"
    "$BIN/tsc" --noEmit -p "$WORK/types.json"
    echo "ready: $(git -C "$CHECKOUT" rev-parse HEAD~1)"
    ;;
  run)
    [ "$(git -C "$CHECKOUT" rev-parse HEAD~1)" = "$CODE" ] && [ -z "$(git -C "$CHECKOUT" status --porcelain)" ] || { echo "the checkout isn't $CODE plus the trace" >&2; exit 1; }
    [ -z "$(git status --porcelain)" ] || { echo "uncommitted changes: commit the bar first" >&2; exit 1; }
    if pgrep -f "live-[a-z-]*eval.ts" > /dev/null; then echo "another live eval is running" >&2; exit 75; fi
    if lsof -ti "tcp:$PORT" -sTCP:LISTEN > /dev/null 2>&1; then echo "port $PORT is in use" >&2; exit 75; fi
    trap stop_brain EXIT; trap 'exit 130' INT TERM
    for db in corpus operations; do
      (cd "$CHECKOUT" && CI=true "$BIN/wrangler" d1 migrations apply "useful-brain-$db-development" --local --persist-to "$STATE" \
        -c workers/brain/wrangler.jsonc > "$WORK/migrate-$db.txt" 2>&1 < /dev/null) || { tail -20 "$WORK/migrate-$db.txt" >&2; exit 1; }
    done
    (cd "$CHECKOUT" && exec "$BIN/wrangler" dev --config workers/brain/wrangler.jsonc --port "$PORT" --inspector-port "$((PORT + 1000))" \
      --ip 127.0.0.1 --persist-to "$STATE" >> "$LOG" 2>&1 < /dev/null) &
    pid=$!
    for _ in $(seq 1 120); do curl -sf -m 5 "$URL/health" > /dev/null 2>&1 && break; kill -0 "$pid" 2>/dev/null || break; sleep 1; done
    curl -sf -m 5 "$URL/health" > /dev/null || { echo "the Brain didn't start:" >&2; tail -20 "$LOG" >&2; exit 1; }
    for step in smoke locked; do
      started="$(date -u +%FT%TZ)"; status=0
      "$BIN/jiti" "$DRIVER/live-combined-eval.ts" "$step" host 1 "$URL" "$LOG" "$CHECKOUT" "$TURNS" < /dev/null || status=$?
      echo "$step host run 1 started=$started ended=$(date -u +%FT%TZ) status=$status" | tee -a "$WORK/runs.txt"
      [ "$status" -eq 0 ] || exit "$status"
    done
    ;;
  report) python3 "$HERE/locked-report.py" "$TURNS" ;;
  *) sed -n '2,6p' "$0" >&2; exit 2 ;;
esac
