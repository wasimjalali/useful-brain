#!/usr/bin/env bash
# The UI suite's stack (playwright.config.ts starts it): the public demo's model-free setup, local on 127.0.0.1:8787.
# Builds the web app with /design-check on, then in a fresh state folder applies the demo migrations, seeds the demo
# corpus (65 Northwind documents, keyword-only, promoted) and the 148 synthetic people, and serves web and Brain with
# `--env demo`. No secrets, no Cloudflare account and no paid calls: the demo binds no Workers AI or Vectorize, and
# every binding it has (D1, the Durable Object, the rate limiter) runs locally.
#   bash scripts/e2e-stack.sh            build, seed and serve
#   E2E_SKIP_BUILD=1 bash scripts/e2e-stack.sh   reuse an existing .open-next build made with DESIGN_CHECK=1
# Heavy: on the Mac only through ~/.agents/tools/heavy-lock.sh. CI runs it in the e2e job.
set -euo pipefail

cd "$(dirname "$0")/.."
STATE=.wrangler/e2e-state
BRAIN_CONFIG=workers/brain/wrangler.jsonc

if [ "${E2E_SKIP_BUILD:-0}" != 1 ]; then
  DESIGN_CHECK=1 npx opennextjs-cloudflare build
fi

# Every run starts from empty databases, so the screenshots see the same data each time.
rm -rf "$STATE"
mkdir -p "$STATE"
CI=true npx wrangler d1 migrations apply useful-brain-corpus-demo --local --env demo -c "$BRAIN_CONFIG" --persist-to "$STATE"
CI=true npx wrangler d1 migrations apply useful-brain-operations-demo --local --env demo -c "$BRAIN_CONFIG" --persist-to "$STATE"
npm run build:demo-corpus -- "$STATE" "$STATE/demo-corpus.sql"
# Only three personas can sign in with this password, and nothing does: it's random and thrown away with the state.
# Run through jiti: `npm run seed:demo` calls an esbuild binary the install doesn't link (docs/backlog.md).
DEMO_PASSWORD="$(node -e 'console.log(require("node:crypto").randomBytes(24).toString("hex"))')" \
  npx jiti scripts/seed-demo.ts --env demo --persist-to "$STATE"

# The demo's web config routes a custom domain, which wrangler dev would otherwise take as the origin it rewrites
# requests to. --local-upstream keeps every request (and the demo sign-in's redirect) on 127.0.0.1.
exec npx wrangler dev -c wrangler.jsonc -c "$BRAIN_CONFIG" --env demo \
  --ip 127.0.0.1 --port 8787 --local-upstream 127.0.0.1:8787 --upstream-protocol http \
  --var DESIGN_CHECK:1 --persist-to "$STATE" --show-interactive-dev-session=false
