#!/usr/bin/env bash
# Is a floor of 0.035 slower than 0.05? Two Brains of one commit on this machine, asked in turn (paid, at most $0.45).
# On a Mac, run it through the heavy lock. The same command resumes: finished pairs are kept.
# Usage: run-speed.sh     output: verify/trademark-guide/speed/turns.jsonl and report.md
#
# The first start makes two throwaway checkouts of HEAD with speed-trace.patch, one with the floor set back to 0.05.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(git -C "$HERE" rev-parse --show-toplevel)"
WORK="$ROOT/verify/trademark-guide/speed"; SEEDED="$ROOT/verify/trademark-guide/locked/state"
BIN="$ROOT/node_modules/.bin"; TURNS="$WORK/turns.jsonl"
SIDES=(0.05 0.035); PORTS=(8801 8802); pids=()
# Workers AI allows 20 DeepSeek calls a minute on the account, so two evals at once stop each other.
if pgrep -f "live-[a-z-]*eval.ts" > /dev/null; then echo "another live eval is running" >&2; exit 75; fi
for port in "${PORTS[@]}"; do
  if lsof -ti "tcp:$port" -sTCP:LISTEN > /dev/null 2>&1; then echo "port $port is in use" >&2; exit 75; fi
done
[ -z "$(git -C "$ROOT" status --porcelain)" ] || { echo "uncommitted changes: the run must measure a commit" >&2; exit 1; }
mkdir -p "$WORK"
commit="$(git -C "$ROOT" rev-parse HEAD)"
[ -f "$WORK/commit.txt" ] || echo "$commit" > "$WORK/commit.txt"
[ "$(cat "$WORK/commit.txt")" = "$commit" ] || { echo "the first turns measured $(cat "$WORK/commit.txt"), this is $commit" >&2; exit 1; }

stop() {
  for pid in ${pids[@]+"${pids[@]}"}; do pkill -P "$pid" 2>/dev/null || true; kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; done
}
trap stop EXIT
for i in 0 1; do
  side="${SIDES[$i]}"; brain="$WORK/brain-$side"; state="$WORK/state-$side"
  if [ ! -d "$brain" ]; then
    git -C "$ROOT" worktree add -q --detach "$brain" "$commit"
    git -C "$brain" apply "$HERE/speed-trace.patch"
    perl -pi -e "s/^  relevanceFloor: 0\.035,/  relevanceFloor: $side,/" "$brain/src/lib/retrieve/fingerprint.ts"
  fi
  # Both checks hold on a resume too, so a checkout that was only half made stops the run.
  grep -q "^  relevanceFloor: $side,$" "$brain/src/lib/retrieve/fingerprint.ts" && grep -q evalTrace "$brain/src/lib/brain/execute-turn.ts" ||
    { echo "$brain isn't the $side Brain" >&2; exit 1; }
  # The locked runs' corpus, so both sides search the same generation. Without it, the harness seeds each side.
  if [ ! -d "$state" ] && [ -d "$SEEDED" ]; then cp -R "$SEEDED" "$state.part"; mv "$state.part" "$state"; fi
  for db in corpus operations; do
    (cd "$brain" && CI=true "$BIN/wrangler" d1 migrations apply "useful-brain-$db-development" --local --persist-to "$state" \
      -c workers/brain/wrangler.jsonc > "$WORK/migrate-$side-$db.txt" 2>&1)
  done
  # A registry each, since both Workers have the same name.
  (cd "$brain" && WRANGLER_REGISTRY_PATH="$WORK/registry-$side" exec "$BIN/wrangler" dev --config workers/brain/wrangler.jsonc \
    --port "${PORTS[$i]}" --inspector-port "$((PORTS[i] + 1000))" --ip 127.0.0.1 --persist-to "$state" >> "$WORK/brain-$side.txt" 2>&1) &
  pids+=("$!")
done
for i in 0 1; do
  until curl -sf "http://127.0.0.1:${PORTS[$i]}/health" > /dev/null 2>&1; do
    kill -0 "${pids[$i]}" 2>/dev/null || { tail -20 "$WORK/brain-${SIDES[$i]}.txt" >&2; exit 1; }
    sleep 1
  done
done

cd "$ROOT"
for try in 1 2 3 4 5 6; do
  started="$(date -u +%FT%TZ)"; status=0
  "$BIN/jiti" "$HERE/live-floor-speed-eval.ts" "http://127.0.0.1:${PORTS[0]}" "http://127.0.0.1:${PORTS[1]}" "$TURNS" || status=$?
  echo "commit=${commit:0:8} started=$started ended=$(date -u +%FT%TZ) status=$status" | tee -a "$WORK/runs.txt"
  # 4 is the spending limit: nothing to resume.
  if [ "$status" -eq 0 ] || [ "$status" -eq 4 ] || [ "$try" -eq 6 ]; then break; fi
  if ! kill -0 "${pids[0]}" 2>/dev/null || ! kill -0 "${pids[1]}" 2>/dev/null; then break; fi
  # A failed model call is mostly the per-minute limit: let the minute pass, then resume.
  sleep 75
done
if [ -f "$TURNS" ]; then "$BIN/jiti" "$HERE/score-speed.ts" "$TURNS" | tee "$WORK/report.md"; fi
exit "$status"
