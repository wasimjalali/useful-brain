import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

import type { AccessScope } from "../acl/acl-group";
import { DOCUMENT_READER_ROLES, NORTHWIND_DEPARTMENTS } from "../contracts/people";
import { EvalCorpusError, parseFrontmatter } from "./northwind-loader";

/** How a Brightwell document is stored. `pdf-scan` is a PDF with page images and no text layer. */
export const BRIGHTWELL_FORMATS = ["md", "pdf", "docx", "png", "jpg", "csv", "xlsx", "pdf-scan"] as const;
export type BrightwellFormat = (typeof BRIGHTWELL_FORMATS)[number];

export type BrightwellDocument = {
  documentId: string;
  title: string;
  file: string;
  format: BrightwellFormat;
  department: string;
  accessScope: AccessScope;
  allowedRoles: string[];
  allowedDepartments: string[];
  ownerUserId: string | null;
  version: string;
  effectiveDate: string;
  /** What a reader sees: the markdown body, or the exact text rendered into a non-markdown file. */
  text: string;
};

type ManifestEntry = {
  document_id: string;
  title: string;
  file: string;
  format: string;
  department: string;
  access_scope: string;
  allowed_roles: string[];
  allowed_departments: string[];
  owner_user_id?: string;
  version: string;
  effective_date: string;
};

const NON_DOCUMENT_FILES = new Set(["manifest.json"]);
const SCOPES = new Set<string>(["public", "role", "department", "private"]);

export const BRIGHTWELL_ROOT = path.join(process.cwd(), "content/brightwell");
export const BRIGHTWELL_TRUTH_ROOT = path.join(process.cwd(), "content/brightwell-source/rendered-text");

/** Every file under the corpus root except the manifest and question sets, as `dept/name.ext`. */
export function corpusFiles(root = BRIGHTWELL_ROOT): string[] {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) {
        walk(full);
      } else if (!NON_DOCUMENT_FILES.has(name) && !name.endsWith("questions.json")) {
        files.push(path.relative(root, full));
      }
    }
  };
  walk(root);
  return files.sort();
}

function checkAcl(entry: ManifestEntry): void {
  const id = entry.document_id;
  if (!SCOPES.has(entry.access_scope)) {
    throw new EvalCorpusError(`${id} has invalid access_scope ${entry.access_scope}`);
  }
  for (const department of entry.allowed_departments) {
    if (!(NORTHWIND_DEPARTMENTS as readonly string[]).includes(department)) {
      throw new EvalCorpusError(`${id} names unknown department ${department}`);
    }
  }
  for (const role of entry.allowed_roles) {
    if (!(DOCUMENT_READER_ROLES as readonly string[]).includes(role)) {
      throw new EvalCorpusError(`${id} names unknown reader role ${role}`);
    }
  }
  const needs = { public: [0, 0], department: [0, 1], role: [1, 0], private: [0, 0] }[entry.access_scope as AccessScope];
  if ((needs[0] > 0) !== entry.allowed_roles.length > 0 || (needs[1] > 0) !== entry.allowed_departments.length > 0) {
    throw new EvalCorpusError(`${id} has grants that don't match access_scope ${entry.access_scope}`);
  }
  if ((entry.access_scope === "private") !== Boolean(entry.owner_user_id)) {
    throw new EvalCorpusError(`${id}: an owner is required for private documents and only for them`);
  }
}

/** Loads content/brightwell through its manifest and fails loud on any drift between manifest and files. */
export function loadBrightwellCorpus(root = BRIGHTWELL_ROOT, truthRoot = BRIGHTWELL_TRUTH_ROOT): BrightwellDocument[] {
  const manifest = JSON.parse(readFileSync(path.join(root, "manifest.json"), "utf8")) as { documents: ManifestEntry[] };
  const seen = new Set<string>();
  const documents = manifest.documents.map((entry): BrightwellDocument => {
    if (seen.has(entry.document_id)) {
      throw new EvalCorpusError(`duplicate document_id ${entry.document_id}`);
    }
    seen.add(entry.document_id);
    if (!(BRIGHTWELL_FORMATS as readonly string[]).includes(entry.format)) {
      throw new EvalCorpusError(`${entry.document_id} has unknown format ${entry.format}`);
    }
    checkAcl(entry);
    let text: string;
    if (entry.format === "md") {
      const parsed = parseFrontmatter(readFileSync(path.join(root, entry.file), "utf8"));
      for (const key of ["document_id", "access_scope", "department", "version", "effective_date"] as const) {
        if (String(parsed.meta[key]) !== String(entry[key])) {
          throw new EvalCorpusError(`${entry.file} front matter ${key} disagrees with the manifest`);
        }
      }
      for (const key of ["allowed_roles", "allowed_departments"] as const) {
        if (JSON.stringify(parsed.meta[key]) !== JSON.stringify(entry[key])) {
          throw new EvalCorpusError(`${entry.file} front matter ${key} disagrees with the manifest`);
        }
      }
      text = parsed.body;
    } else {
      statSync(path.join(root, entry.file));
      text = readFileSync(path.join(truthRoot, `${entry.document_id}.txt`), "utf8");
    }
    return {
      documentId: entry.document_id,
      title: entry.title,
      file: entry.file,
      format: entry.format as BrightwellFormat,
      department: entry.department,
      accessScope: entry.access_scope as AccessScope,
      allowedRoles: entry.allowed_roles,
      allowedDepartments: entry.allowed_departments,
      ownerUserId: entry.owner_user_id ?? null,
      version: entry.version,
      effectiveDate: entry.effective_date,
      text,
    };
  });
  const listed = documents.map((document) => document.file).sort();
  if (JSON.stringify(listed) !== JSON.stringify(corpusFiles(root))) {
    throw new EvalCorpusError("content/brightwell files and manifest.json disagree");
  }
  return documents;
}
