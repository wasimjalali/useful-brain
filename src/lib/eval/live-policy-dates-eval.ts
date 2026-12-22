/**
 * The live policy-dates eval: does an answer quote the version of a policy that is in effect? It asks 15 questions of
 * a small synthetic corpus of its own (`content/policy-dates`, 30 documents), never the locked Brightwell one, on the
 * live layer and scorer of live-brightwell-eval.ts. The documents of those 15 never write out their dates: only their
 * metadata has them, so a Brain that doesn't show the model a date can only guess between two versions.
 *
 *   npx wrangler dev --config workers/brain/wrangler.jsonc --port 8789 --persist-to <fresh dir>   # not one with Brightwell
 *   npx jiti src/lib/eval/live-policy-dates-eval.ts --live http://127.0.0.1:8789
 *   npx jiti src/lib/eval/live-policy-dates-eval.ts --live http://127.0.0.1:8789 \
 *     --questions content/policy-dates/title-variant-questions.json                   # 3 pairs with a year or "v2" in the title
 *
 * A question passes on citing the right document, stating its fact and not citing the other one. It takes the flags of
 * live-brightwell-eval.ts.
 */
import path from "node:path";

import type { SeedDocumentInput } from "../store/corpus-seed";
import { runEvalSet } from "./live-brightwell-eval";
import { loadDocuments } from "./northwind-loader";

export const POLICY_DATES_ROOT = path.join(process.cwd(), "content/policy-dates");
export const POLICY_DATES_QUESTIONS_FILE = path.join(POLICY_DATES_ROOT, "questions.json");
export const POLICY_DATES_TITLES_FILE = path.join(POLICY_DATES_ROOT, "title-variant-questions.json");

export function policyDatesSeedDocuments(): SeedDocumentInput[] {
  return loadDocuments(POLICY_DATES_ROOT).map((document) => ({
    documentId: document.documentId,
    title: document.title,
    sourceName: document.sourceName,
    sourcePath: document.sourcePath,
    accessScope: document.accessScope,
    allowedRoles: document.allowedRoles,
    allowedDepartments: document.allowedDepartments,
    body: document.body,
    metadata: document.metadata,
  }));
}

const entry = process.argv[1]?.replace(/\\/g, "/");
if (entry?.endsWith("live-policy-dates-eval.ts") || entry?.endsWith("live-policy-dates-eval.js")) {
  runEvalSet(
    {
      corpus: "policy-dates",
      seed: policyDatesSeedDocuments(),
      questionsFile: POLICY_DATES_QUESTIONS_FILE,
      lockedDir: "policy-dates",
    },
    process.argv.slice(2),
  ).catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
