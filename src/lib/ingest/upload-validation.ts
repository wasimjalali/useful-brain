import type { AccessScope } from "../acl/acl-group";
import { ADMIN_ROLE } from "../auth/admin";
import { calendarDay } from "../calendar-day";
import { BoundedIdError, parseMutatingIdempotencyKey } from "../cf/bounded-id";
import { WorkerValidationError } from "../cf/worker-errors";
import { DOCUMENT_READER_ROLES, ACCESS_DEPARTMENTS } from "../contracts/people";
import type { DocumentDates } from "../contracts/library";
import {
  UPLOAD_EXTENSIONS,
  UPLOAD_MAX_BYTES,
  type ReplacedDatesChoice,
  type UploadReaders,
  type UploadRequest,
} from "../contracts/sources";
import { sha256Hex } from "./digests";

export const MAX_UPLOAD_BYTES = UPLOAD_MAX_BYTES;
const MAX_UPLOAD_FILES = 25;
const MAX_FILE_NAME_LENGTH = 200;
export type UploadExtension = (typeof UPLOAD_EXTENSIONS)[number];

/** Department ids and reader roles come from the one access vocabulary. `admin` is never a read grant. */
const KNOWN_DEPARTMENTS = ACCESS_DEPARTMENTS;
const KNOWN_READER_ROLES = DOCUMENT_READER_ROLES;

export type UploadAcl = {
  accessScope: Exclude<AccessScope, "private">;
  allowedRoles: string[];
  allowedDepartments: string[];
};

function reject(): never {
  throw new WorkerValidationError();
}

function validNames(value: unknown, vocabulary: readonly string[]): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > vocabulary.length) {
    return reject();
  }
  const names = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string" || !vocabulary.includes(item) || item === ADMIN_ROLE) {
      return reject();
    }
    names.add(item);
  }
  return [...names].sort();
}

export function readersToAcl(readers: UploadReaders): UploadAcl {
  const record = readers as { kind?: unknown; names?: unknown } | null;
  if (!record || typeof record !== "object") {
    return reject();
  }
  if (record.kind === "everyone") {
    return { accessScope: "public", allowedRoles: [], allowedDepartments: [] };
  }
  if (record.kind === "departments") {
    return {
      accessScope: "department",
      allowedRoles: [],
      allowedDepartments: validNames(record.names, KNOWN_DEPARTMENTS),
    };
  }
  if (record.kind === "roles") {
    return {
      accessScope: "role",
      allowedRoles: validNames(record.names, KNOWN_READER_ROLES),
      allowedDepartments: [],
    };
  }
  return reject();
}

/** The inverse of `readersToAcl`, for showing a stored ACL as the readers an admin picked. */
export function aclToReaders(acl: UploadAcl): UploadReaders {
  if (acl.accessScope === "department") {
    return { kind: "departments", names: [...acl.allowedDepartments] };
  }
  if (acl.accessScope === "role") {
    return { kind: "roles", names: [...acl.allowedRoles] };
  }
  return { kind: "everyone" };
}

/** Null, or a day that exists written YYYY-MM-DD. Anything else is rejected, never rolled over to another day. */
function calendarDate(value: unknown): string | null {
  if (value === null) {
    return null;
  }
  return calendarDay(value) ?? reject();
}

/** Both dates must be named, so a request that forgets one can't clear it. */
export function parseDocumentDates(value: unknown): DocumentDates {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return reject();
  }
  const record = value as Record<string, unknown>;
  return { effectiveDate: calendarDate(record.effectiveDate), reviewBy: calendarDate(record.reviewBy) };
}

function parseReplacedDates(value: unknown): ReplacedDatesChoice {
  return value === "keep" || value === "replace" ? value : reject();
}

export function fileExtension(name: string): UploadExtension | null {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) {
    return null;
  }
  const extension = name.slice(dot + 1).toLowerCase();
  return (UPLOAD_EXTENSIONS as readonly string[]).includes(extension)
    ? (extension as UploadExtension)
    : null;
}

function normalizedFileName(name: string): string {
  return name.trim().toLowerCase();
}

function validFileName(name: unknown): string {
  if (typeof name !== "string") {
    return reject();
  }
  const trimmed = name.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_FILE_NAME_LENGTH ||
    /[/\\\u0000-\u001f\u007f]/.test(trimmed) ||
    trimmed.startsWith(".") ||
    fileExtension(trimmed) === null
  ) {
    return reject();
  }
  return trimmed;
}

/** A declared file: a name the pipeline accepts and a size within the limit. */
export function parseUploadFile(raw: unknown): { name: string; size: number } {
  if (!raw || typeof raw !== "object") {
    return reject();
  }
  const item = raw as { name?: unknown; size?: unknown };
  const name = validFileName(item.name);
  const size = item.size;
  if (typeof size !== "number" || !Number.isInteger(size) || size < 1 || size > MAX_UPLOAD_BYTES) {
    return reject();
  }
  return { name, size };
}

/** Validates the create-batch body. Every failure is the uniform validation error. */
export function parseUploadRequest(body: unknown): UploadRequest {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return reject();
  }
  const record = body as Record<string, unknown>;
  let idempotencyKey: string;
  try {
    idempotencyKey = parseMutatingIdempotencyKey(record.idempotencyKey);
  } catch (error) {
    if (error instanceof BoundedIdError) {
      return reject();
    }
    throw error;
  }
  readersToAcl(record.readers as UploadReaders);
  const rawFiles = record.files;
  if (!Array.isArray(rawFiles) || rawFiles.length === 0 || rawFiles.length > MAX_UPLOAD_FILES) {
    return reject();
  }
  const seen = new Set<string>();
  const files = rawFiles.map((raw: unknown) => {
    const file = parseUploadFile(raw);
    const key = normalizedFileName(file.name);
    if (seen.has(key)) {
      return reject();
    }
    seen.add(key);
    return file;
  });
  return {
    readers: record.readers as UploadReaders,
    idempotencyKey,
    files,
    ...(record.dates === undefined ? {} : { dates: parseDocumentDates(record.dates) }),
    ...(record.replacedDates === undefined ? {} : { replacedDates: parseReplacedDates(record.replacedDates) }),
  };
}

/** One stable document id per file name, so re-uploading replaces instead of duplicating. */
export async function uploadDocumentId(fileName: string): Promise<string> {
  return `upl-${(await sha256Hex(normalizedFileName(fileName))).slice(0, 24)}`;
}

export function uploadSourcePath(fileName: string): string {
  return `uploads/${fileName.trim()}`;
}
