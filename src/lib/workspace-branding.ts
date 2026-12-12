import { DEFAULT_USEFUL_BRAIN_CONFIG } from "./useful-brain-config";

/** The workspace's names, shown across the app. Admins edit them in Settings; Brain stores them in D1. */
export type WorkspaceBranding = {
  companyName: string;
  productName: string;
};

/** What every screen shows until an admin saves names of their own. */
export const DEFAULT_WORKSPACE_BRANDING: WorkspaceBranding = {
  companyName: DEFAULT_USEFUL_BRAIN_CONFIG.companyName,
  productName: DEFAULT_USEFUL_BRAIN_CONFIG.productName,
};

export const WORKSPACE_NAME_MAX = 60;

const FIELDS = {
  companyName: "Company name",
  productName: "Product name",
} as const satisfies Record<keyof WorkspaceBranding, string>;

// Control, format (bidi overrides, zero-width) and line or paragraph separators: none belongs in a name.
const HIDDEN_CHARACTERS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

export type WorkspaceBrandingResult =
  | { ok: true; value: WorkspaceBranding }
  | { ok: false; field: keyof WorkspaceBranding | null; message: string };

function parseName(field: keyof WorkspaceBranding, raw: unknown): string | { message: string } {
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
  const value: Partial<WorkspaceBranding> = {};
  for (const field of Object.keys(FIELDS) as Array<keyof WorkspaceBranding>) {
    const parsed = parseName(field, record[field]);
    if (typeof parsed !== "string") {
      return { ok: false, field, message: parsed.message };
    }
    value[field] = parsed;
  }
  return { ok: true, value: value as WorkspaceBranding };
}
