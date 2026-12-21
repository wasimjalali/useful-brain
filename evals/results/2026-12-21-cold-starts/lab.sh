#!/usr/bin/env bash
# Kept as the record of how the lab ran, not to be run here. It lived in scripts/ on a throwaway branch and ran in CI's e2e
# job: it builds the fleet base, applies the new code as scripts/lab.patch, builds again, then runs lab-cold.mjs.
set -euxo pipefail
L=$PWD/test-results/lab
mkdir -p $L
mincfg() { node -e '
const fs=require("fs");
for (const [src,out] of [["wrangler.jsonc","wrangler.lab.jsonc"],["workers/brain/wrangler.jsonc","workers/brain/wrangler.lab.jsonc"]]) {
  const c=JSON.parse(fs.readFileSync(src,"utf8").replace(/^\s*\/\/.*$/gm,"").replace(/,(\s*[}\]])/g,"$1")); c.keep_names=false; fs.writeFileSync(out,JSON.stringify(c)); }'; }
bundle() { npx wrangler deploy --dry-run --outdir $L/web-$1 --env demo; npx wrangler deploy --dry-run --outdir $L/web-$2 --env demo -c wrangler.lab.jsonc; }
keep() { mkdir -p $L/next-$1/server; cp -r .next/static $L/next-$1/static; cp .next/build-manifest.json $L/next-$1/; (cd .next/server && find app -name '*manifest*' | tar cf - -T -) | tar xf - -C $L/next-$1/server; cp .open-next/server-functions/default/handler.mjs.meta.json $L/handler-meta-$1.json; }
mincfg
npx opennextjs-cloudflare build
bundle a b
keep before
npx wrangler deploy --dry-run --outdir $L/brain-a --metafile $L/brain-meta.json --env demo -c workers/brain/wrangler.jsonc
npx wrangler deploy --dry-run --outdir $L/brain-b --env demo -c workers/brain/wrangler.lab.jsonc
git config --global --add safe.directory "$PWD"
git apply --exclude=package.json scripts/lab.patch
npx opennextjs-cloudflare build
bundle c d
npx wrangler deploy --dry-run --outdir $L/brain-c --metafile $L/brain-meta-after.json --env demo -c workers/brain/wrangler.jsonc
npx wrangler deploy --dry-run --outdir $L/brain-d --env demo -c workers/brain/wrangler.lab.jsonc
keep after
node scripts/check-first-load.mjs | tee $L/first-load.txt || true
node scripts/lab-cold.mjs | tee $L/cold.txt
rm -f $L/*/*.js.map
