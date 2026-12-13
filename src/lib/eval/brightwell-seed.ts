import type { SeedDocumentInput } from "../store/corpus-seed";
import seed from "./brightwell-seed-documents.json";

/** The Brightwell corpus as seed documents: the demo, local and e2e corpus. Rebuild with `npm run build:brightwell-seed`. */
export function brightwellSeedDocuments(): SeedDocumentInput[] {
  return seed as SeedDocumentInput[];
}
