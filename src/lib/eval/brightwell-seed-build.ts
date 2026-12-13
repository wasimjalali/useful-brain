import { readFileSync } from "node:fs";
import path from "node:path";

import { extractUploadText } from "../ingest/extract";
import type { SeedDocumentInput } from "../store/corpus-seed";
import { BRIGHTWELL_ROOT, loadBrightwellCorpus, type BrightwellDocument } from "./brightwell-corpus";

/** Formats only the vision model can read; the seed has no model, so they carry their ground-truth text. */
const MODEL_READ_FORMATS = new Set(["png", "jpg", "pdf-scan"]);

/**
 * The seed body for one Brightwell document: Markdown as written, text formats through the
 * upload extractor (so a seeded sheet reads exactly like an uploaded one), images and scans
 * from their ground truth.
 */
async function seedBody(document: BrightwellDocument, root: string): Promise<string> {
  if (document.format === "md" || MODEL_READ_FORMATS.has(document.format)) {
    return document.text.trim();
  }
  const bytes = new Uint8Array(readFileSync(path.join(root, document.file)));
  return (await extractUploadText(document.file, bytes, null)).text;
}

/** Builds the seed list behind brightwell-seed-documents.json. Node only: it reads content/brightwell. */
export async function buildBrightwellSeedDocuments(root = BRIGHTWELL_ROOT): Promise<SeedDocumentInput[]> {
  const seeds: SeedDocumentInput[] = [];
  for (const document of loadBrightwellCorpus(root)) {
    const sourceName = `Brightwell ${document.title}`;
    const sourcePath = `brightwell/${document.file}`;
    seeds.push({
      documentId: document.documentId,
      title: document.title,
      sourceName,
      sourcePath,
      accessScope: document.accessScope,
      allowedRoles: document.allowedRoles,
      allowedDepartments: document.allowedDepartments,
      body: await seedBody(document, root),
      metadata: {
        document_id: document.documentId,
        title: document.title,
        source_name: sourceName,
        source_path: sourcePath,
        department: document.department,
        access_scope: document.accessScope,
        allowed_roles: document.allowedRoles,
        allowed_departments: document.allowedDepartments,
        ...(document.ownerUserId ? { owner_user_id: document.ownerUserId } : {}),
        version: document.version,
        effective_date: document.effectiveDate,
        format: document.format,
      },
    });
  }
  return seeds;
}
