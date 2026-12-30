// Fails when a built static file is over the 25 MiB Cloudflare takes per asset, which would otherwise show only when the
// deploy uploads it. Runs after `next build` (package.json `build`) over the two folders OpenNext ships as assets.
// https://developers.cloudflare.com/workers/platform/limits/#static-assets (read 2026-12-30)
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const MAX_ASSET_BYTES = 25 * 1024 * 1024;

/** Every file under `folders`, largest first. A folder that isn't there throws: a check of nothing would pass. */
export function assetSizes(folders) {
  return folders
    .flatMap((folder) => readdirSync(folder, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .map((path) => ({ path, bytes: statSync(path).size }))
    .sort((a, b) => b.bytes - a.bytes);
}

/** @param {{ path: string, bytes: number }[]} sizes */
export const tooLarge = (sizes) => sizes.filter(({ bytes }) => bytes > MAX_ASSET_BYTES);

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const sizes = assetSizes([".next/static", "public"]);
  const mib = ({ path, bytes }) => `${path} (${(bytes / 1024 / 1024).toFixed(1)} MiB)`;
  const over = tooLarge(sizes);
  if (over.length > 0) {
    console.error(`check-asset-size: over the 25 MiB a static asset may be: ${over.map(mib).join(", ")}`);
    process.exit(1);
  }
  console.log(`Static assets: ${sizes.length} files, the largest ${mib(sizes[0])} of 25 MiB.`);
}
