import { SAMPLE_COMPANY_NAME } from "./sample-company";
import { DEFAULT_USEFUL_BRAIN_CONFIG } from "./useful-brain-config";

/** The names an admin saves in Settings. Brain stores them in D1. */
export type WorkspaceNames = {
  companyName: string;
  productName: string;
};

/** What every screen knows about the workspace it's in. */
export type WorkspaceBranding = {
  /** Null until an admin sets it: a sentence then says "your company" (`companyWords`). */
  companyName: string | null;
  productName: string;
  /** This is our made-up company, so its questions and evals can be shown (`holdsSampleCompany`). */
  sample: boolean;
};

/** What a company's own install shows until an admin saves names, and any screen when Brain can't be reached. */
export const DEFAULT_WORKSPACE_BRANDING: WorkspaceBranding = {
  companyName: null,
  productName: DEFAULT_USEFUL_BRAIN_CONFIG.productName,
  sample: false,
};

/** What our own staging and demo show until an admin saves names. */
export const SAMPLE_WORKSPACE_BRANDING: WorkspaceBranding = {
  ...DEFAULT_WORKSPACE_BRANDING,
  companyName: SAMPLE_COMPANY_NAME,
  sample: true,
};

/** The company inside a sentence. */
export const companyWords = ({ companyName }: Pick<WorkspaceBranding, "companyName">): string => companyName ?? "your company";

export const WORKSPACE_NAME_MAX = 60;

const FIELDS = {
  companyName: "Company name",
  productName: "Product name",
} as const satisfies Record<keyof WorkspaceNames, string>;

// Control, format (bidi overrides, zero-width) and line or paragraph separators: none belongs in a name.
const HIDDEN_CHARACTERS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

export type WorkspaceBrandingResult =
  | { ok: true; value: WorkspaceNames }
  | { ok: false; field: keyof WorkspaceNames | null; message: string };

function parseName(field: keyof WorkspaceNames, raw: unknown): string | { message: string } {
  const label = FIELDS[field];
  if (typeof raw !== "string") {
    return { message: `${label} is required.` };
  }
  const value = raw.trim();
  const length = [...value].length;
  if (length === 0) {
    return { message: `${label} is required.` };
  }
  if (length > WORKSPACE_NAME_MAX) {
    return { message: `${label} can be at most ${WORKSPACE_NAME_MAX} characters.` };
  }
  if (HIDDEN_CHARACTERS.test(value)) {
    return { message: `${label} can't contain hidden or control characters.` };
  }
  return value;
}

/**
 * The one check for a branding change, run by Settings as you type and by Brain before it stores anything: exactly the
 * two names, each trimmed, 1 to 60 characters and free of hidden characters.
 */
export function parseWorkspaceBranding(body: unknown): WorkspaceBrandingResult {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, field: null, message: "The request is invalid." };
  }
  const keys = Object.keys(body);
  if (keys.length !== 2 || !keys.every((key) => key in FIELDS)) {
    return { ok: false, field: null, message: "The request is invalid." };
  }
  const record = body as Record<string, unknown>;
  const value: Partial<WorkspaceNames> = {};
  for (const field of Object.keys(FIELDS) as Array<keyof WorkspaceNames>) {
    const parsed = parseName(field, record[field]);
    if (typeof parsed !== "string") {
      return { ok: false, field, message: parsed.message };
    }
    value[field] = parsed;
  }
  return { ok: true, value: value as WorkspaceNames };
}
