#!/usr/bin/env bash
# Makes the three throwaway checkouts and checks that their code compiles. Free: no model, no server.
# Usage: arms.sh     COMMIT=<sha> measures another commit than origin/main. The first paid turn pins it.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(git -C "$HERE" rev-parse --show-toplevel)"
WORK="$ROOT/verify/combined-eval"; OLD=c4850c25
mkdir -p "$WORK"
target="$(git -C "$ROOT" rev-parse "${COMMIT:-origin/main}^{commit}")"
# Until the first paid turn a new commit just replaces the old one.
if [ -f "$WORK/commit.txt" ] && [ ! -f "$WORK/turns.jsonl" ] && [ "${REPIN:-}" = 1 ] && [ "$(cat "$WORK/commit.txt")" != "$target" ]; then
  for arm in main a6; do
    if [ -d "$WORK/brain-$arm" ]; then git -C "$ROOT" worktree remove --force "$WORK/brain-$arm"; fi
  done
  rm "$WORK/commit.txt"
fi
[ -f "$WORK/commit.txt" ] || echo "$target" > "$WORK/commit.txt"
commit="$(cat "$WORK/commit.txt")"
if [ -n "${COMMIT:-}" ] && [ "$target" != "$commit" ]; then
  echo "this eval already measures ${commit:0:8}" >&2; exit 1
fi
for arm in main a6 old; do
  checkout="$WORK/brain-$arm"; base="$commit"; [ "$arm" = old ] && base="$(git -C "$ROOT" rev-parse "$OLD^{commit}")"
  if [ ! -d "$checkout" ]; then
    git -C "$ROOT" worktree add -q --detach "$checkout" "$base"
    node "$HERE/patch-checkout.mjs" "$checkout" "$arm"
    git -C "$checkout" add -A
    git -C "$checkout" commit -q --no-gpg-sign -m "test: trace the turns of a local eval" -m "Verified: nothing, a local throwaway commit"
  fi
  # Also on a second call, so a checkout that was only half made stops the run.
  [ "$(git -C "$checkout" rev-parse HEAD~1)" = "$base" ] && [ -z "$(git -C "$checkout" status --porcelain)" ] ||
    { echo "$checkout isn't the $arm code of ${base:0:8}: remove it with git worktree remove --force and start again" >&2; exit 1; }
  echo "$arm: ${base:0:8} plus the trace$([ "$arm" = a6 ] && echo " and a6.patch" || true)"
done
