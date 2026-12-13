/**
 * Writes src/lib/eval/brightwell-seed-documents.json from content/brightwell.
 *   npm run build:brightwell-seed
 * brightwell-seed.test.ts fails when the file and the corpus disagree.
 */
import { writeFileSync } from "node:fs";

import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { buildBrightwellSeedDocuments } = await jiti.import("../../src/lib/eval/brightwell-seed-build.ts");
const documents = await buildBrightwellSeedDocuments();
writeFileSync(new URL("../../src/lib/eval/brightwell-seed-documents.json", import.meta.url), `${JSON.stringify(documents, null, 2)}\n`);
console.log(`wrote ${documents.length} Brightwell seed documents`);
