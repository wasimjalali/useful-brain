#!/usr/bin/env bash
# Makes the checkouts run.sh measures: verify/whole-answers/brain-<side>, with <side>'s trace patch committed locally only.
# Usage: checkout.sh <side: base|branch> <commit>
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(git -C "$HERE" rev-parse --show-toplevel)"
DIR="$ROOT/verify/whole-answers/brain-$1"
[ -d "$DIR" ] || git -C "$ROOT" worktree add -q --detach "$DIR" "$2"
git -C "$DIR" checkout -q --detach "$2"
git -C "$DIR" apply --index "$HERE/trace-$1.patch"
cp "$ROOT"/content/brightwell/tuning-whole-questions.json "$DIR/content/brightwell/"
git -C "$DIR" add content/brightwell/tuning-whole-questions.json
git -C "$DIR" commit -q -m "test: log drafts and replies for a local eval" -m "Verified: nothing, a local throwaway commit"
git -C "$DIR" log --oneline -2
