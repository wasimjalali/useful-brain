import type { SeedDocumentInput } from "../store/corpus-seed";
import { loadNorthwindCorpus } from "./northwind-loader";

/** The Northwind corpus as seed documents, for its live eval. Node only: it reads content/northwind. */
export function northwindSeedDocuments(): SeedDocumentInput[] {
  return loadNorthwindCorpus().documents.map((document) => ({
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
