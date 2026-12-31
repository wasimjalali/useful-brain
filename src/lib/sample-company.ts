/** Brightwell: the made-up company whose documents, questions and evals our own staging and demo hold. */
export const SAMPLE_COMPANY_NAME = "Brightwell";

/**
 * Whether this deployment holds our made-up company. A company's own install runs as production and never does, and
 * nor does one that doesn't say what it is. Brain asks this once and sends the answer with the workspace names
 * (`WorkspaceBranding.sample`): everything else reads that.
 */
export function holdsSampleCompany(env: { RUNTIME_ENV?: string }): boolean {
  return env.RUNTIME_ENV === "development" || env.RUNTIME_ENV === "staging";
}
