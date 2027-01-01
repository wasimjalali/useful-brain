import type { FeedbackReason } from "./contracts/chat";
import type { ReadRole } from "./contracts/people";
import { MODELS } from "./models/models";

/**
 * Read roles as groups of readers ("HR managers"): the one plural label map, for document readers,
 * their chips and the People groups. One person's role uses `READ_ROLE_NAMES` (contracts/people).
 */
const ROLE_LABELS: Record<ReadRole, string> = {
  standard: "Members",
  manager: "Managers",
  director: "Directors",
  hr_manager: "HR managers",
  finance_manager: "Finance managers",
  sales_manager: "Sales managers",
  support_manager: "Support managers",
  executive: "Executives",
  it_admin: "IT admins",
};

function capitalize(value: string): string {
  const spaced = value.replace(/_/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** Wire department ids ("hr", "sales") as people read them ("HR", "Sales"). */
export function departmentLabel(name: string): string {
  return name === "hr" ? "HR" : capitalize(name);
}

/** Wire role ids ("hr_manager") as people read them ("HR managers"). */
export function roleLabel(name: string): string {
  return Object.hasOwn(ROLE_LABELS, name) ? ROLE_LABELS[name as ReadRole] : capitalize(name);
}

/** "g-c305cf57-1b2a-..." as "g-c305cf57". Other ids are returned unchanged. */
export function shortGenerationId(id: string): string {
  return /^g-[0-9a-f]{8}/.exec(id)?.[0] ?? id;
}

const MODEL_NAMES: Record<string, string> = {
  ...Object.fromEntries(Object.values(MODELS).map(({ id, name }) => [id, name])),
  // Stored answers, eval runs and document indexes from before OpenRouter.
  "@cf/deepseek-ai/deepseek-v4.1-flash-1214": "DeepSeek V4.1 Flash",
  "@cf/deepseek-ai/deepseek-v4.1-flash-1017": "DeepSeek V4.1 Flash",
  "google/gemini-3.8-flash": "Gemini 3.8 Flash",
  "@cf/zai-org/glm-5.3-flash": "GLM 5.3 Flash",
  "@cf/zai-org/glm-5.3": "GLM 5.3",
  // The public demo answers from a script (src/lib/demo/demo-runtime.ts).
  "useful-brain-demo-script": "A script, no AI model",
  "baai/bge-m3": "BGE-M3",
  "@cf/baai/bge-m3": "BGE-M3",
  "@cf/qwen/qwen3-embedding-0.6b": "Qwen3 Embedding 0.6B",
  "@cf/baai/bge-reranker-base": "BGE Reranker Base",
};

/** A model id as people read it. Unknown ids are returned unchanged. */
export function modelDisplayName(id: string): string {
  return MODEL_NAMES[id] ?? id;
}

/** The same for someone who shouldn't have to read an id: "@cf/acme/mystery-large-2" is "Mystery Large 2". */
export function plainModelName(id: string): string {
  return (
    MODEL_NAMES[id] ??
    id
      .slice(id.lastIndexOf("/") + 1)
      .split(/[-_]+/)
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(" ")
  );
}

/** A document request's state, as the asker and the admin read it. */
export const REQUEST_STATUS_LABEL = { open: "Open", answered: "Answered", declined: "Declined" } as const;

export const FEEDBACK_REASON_LABEL: Record<FeedbackReason, string> = {
  wrong: "Wrong",
  outdated: "Outdated",
  incomplete: "Incomplete",
  missing_source: "Missing source",
};
