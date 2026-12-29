#!/usr/bin/env bash
# Search only, no answer model: records each search of the turns in queries.json through the eval Worker, then reports on them.
# On a Mac, run it through the heavy lock. It stops at the first failed or degraded search: run it again to carry on.
# Usage: run.sh [label]     output: verify/trademark-guide/<label>.jsonl, .report.md and .worker.txt
#
# The Worker reads the Brightwell corpus an earlier eval seeded (STATE) and writes nothing to it.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(git -C "$HERE" rev-parse --show-toplevel)"
MAIN="$(dirname "$(git -C "$HERE" rev-parse --path-format=absolute --git-common-dir)")"
STATE="${STATE:-$MAIN/verify/whole-answers/state}"; PORT="${PORT:-8797}"; LABEL="${1:-search-1}"
OUT="$ROOT/verify/trademark-guide"; BIN="$ROOT/node_modules/.bin"
mkdir -p "$OUT"
if pgrep -f "live-[a-z-]*eval.ts" > /dev/null; then echo "a live eval is running" >&2; exit 75; fi
if lsof -ti "tcp:$PORT" -sTCP:LISTEN > /dev/null 2>&1; then echo "port $PORT is in use" >&2; exit 75; fi

corpus=""
for file in "$STATE"/v3/d1/miniflare-D1DatabaseObject/*.sqlite; do
  if [ "$(sqlite3 -readonly "$file" "SELECT count(*) FROM sqlite_master WHERE name = 'corpus_state'")" = 1 ]; then corpus="$file"; fi
done
[ -n "$corpus" ] || { echo "no corpus in $STATE" >&2; exit 1; }

cd "$ROOT"
log="$OUT/$LABEL.worker.txt"
"$BIN/wrangler" dev --config "$HERE/wrangler.jsonc" --port "$PORT" --ip 127.0.0.1 --persist-to "$STATE" > "$log" 2>&1 &
pid=$!
stop() { pkill -P "$pid" 2>/dev/null || true; kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; }
trap stop EXIT
until curl -sf "http://127.0.0.1:$PORT/" > /dev/null 2>&1; do
  kill -0 "$pid" 2>/dev/null || { tail -20 "$log" >&2; exit 1; }
  sleep 1
done
"$BIN/jiti" "$HERE/search.ts" "http://127.0.0.1:$PORT/" "$OUT/$LABEL.jsonl"
stop
trap - EXIT

sqlite3 "$corpus" ".backup '$OUT/corpus.sqlite'"
"$BIN/jiti" "$HERE/replay.ts" "$OUT/corpus.sqlite" "$OUT/$LABEL.jsonl" | tee "$OUT/$LABEL.report.md"
