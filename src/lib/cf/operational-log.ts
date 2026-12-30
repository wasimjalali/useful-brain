import type { SearchStage } from "../retrieve/types";

const OPERATIONAL_LOG_FIELDS = [
  "requestId",
  "principalKind",
  "operation",
  "status",
  "durationMs",
  "modelId",
  "inputTokens",
  "outputTokens",
  "retrievalConfigVersion",
  "corpusGeneration",
  "errorCode",
  "cause",
  "stage",
] as const;

export type OperationalLog = {
  requestId: string;
  principalKind?: "user" | "service_token";
  operation: string;
  status: "ok" | "error";
  durationMs: number;
  modelId?: string;
  inputTokens?: number;
  outputTokens?: number;
  retrievalConfigVersion?: string;
  corpusGeneration?: number;
  errorCode?: string;
  /** What an unexpected error was, as a code from errorCause. Never its own words. */
  cause?: string;
  /** What a failed search was waiting on. */
  stage?: SearchStage;
};

const ALLOWED_FIELDS = new Set<string>(OPERATIONAL_LOG_FIELDS);
const REQUEST_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FORBIDDEN_VALUE =
  /cf-access-jwt|authorization|bearer\s+[a-z0-9._-]+|BEGIN [A-Z ]+PRIVATE KEY/i;
const JWT_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

export function redactOperationalLog(entry: OperationalLog): Record<string, string | number> {
  const redacted: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(entry)) {
    if (!ALLOWED_FIELDS.has(key) || value === undefined) {
      continue;
    }
    if (key === "requestId" && typeof value === "string" && !REQUEST_ID_PATTERN.test(value)) {
      continue;
    }
    if (typeof value === "string" && (FORBIDDEN_VALUE.test(value) || JWT_SHAPE.test(value))) {
      continue;
    }
    if (typeof value === "string" || typeof value === "number") {
      redacted[key] = value;
    }
  }
  return redacted;
}

/** D1's documented failures, by the words their messages carry, each as a code. */
const D1_CAUSES: readonly (readonly [RegExp, string])[] = [
  [/network connection lost/i, "D1_NETWORK_LOST"],
  [/overloaded/i, "D1_OVERLOADED"],
  // Before reset: a limit's message ends in "reset" too.
  [/exceeded its CPU time limit|memory limit|exceeded timeout/i, "D1_LIMIT"],
  [/reset/i, "D1_RESET"],
  [/transient issue|replica disconnected/i, "D1_TRANSIENT"],
];

/** What an unexpected error was, without any of its message: a D1 or SQLite code, else the error's class. */
export function errorCause(error: unknown): string {
  if (!(error instanceof Error)) return "UNKNOWN";
  const sqlite = /\bSQLITE_[A-Z_]+/.exec(error.message)?.[0];
  if (sqlite) return sqlite;
  if (error.message.includes("D1_")) return D1_CAUSES.find(([words]) => words.test(error.message))?.[1] ?? "D1_OTHER";
  return /^[A-Za-z]{1,64}$/.test(error.name) ? error.name : "UNKNOWN";
}

export function writeOperationalLog(entry: OperationalLog): void {
  console.log(JSON.stringify(redactOperationalLog(entry)));
}
