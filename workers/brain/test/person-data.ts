/**
 * Every table of both databases, and what erasing a removed person does to what it holds of them (decision 0033).
 * erase-person.test.ts fails when a table, or a column that names a person, isn't here: decide what an erase does to it
 * (src/lib/store/erase-person.ts), then add it. Null: nothing about a person.
 */
type PersonData = {
  /** The columns that hold a person's id, email or name. */
  who: string[];
  /** The columns that hold their words, or what they were told. */
  words?: string[];
  /** `gone`: their rows are deleted. `kept`: the rows stay and lead to an account with no name. */
  erase: "gone" | "kept";
  note?: string;
};

export const OPERATIONS_TABLES: Record<string, PersonData | null> = {
  principals: { who: ["id", "subject"], erase: "kept", note: "the email becomes a made-up one. The operator script's own row is no person" },
  auth_users: { who: ["id", "email", "name", "disabled_by"], erase: "kept", note: "name, email and password are overwritten, and updated_at moves, so an app approved before never connects" },
  roles: { who: ["principal_id"], erase: "gone" },
  departments: { who: ["principal_id"], erase: "gone" },
  auth_sessions: { who: ["user_id"], erase: "gone" },
  auth_login_attempts: { who: ["email"], erase: "gone" },
  password_resets: { who: ["user_id", "created_by"], erase: "gone" },
  invites: { who: ["email", "created_by"], erase: "gone", note: "the ones to their email; ones they sent and others accepted stay" },
  conversations: { who: ["owner_principal_id"], words: ["title"], erase: "gone" },
  messages: { who: [], words: ["content", "structured_paragraphs_json"], erase: "gone", note: "with the chat" },
  evidence_snapshots: { who: [], words: ["text"], erase: "gone", note: "with the chat" },
  turn_completion_claims: { who: [], erase: "gone", note: "with the chat" },
  turn_steps: { who: [], words: ["detail_json"], erase: "gone", note: "with the chat" },
  agent_runs: { who: ["principal_id"], erase: "gone", note: "with the chat" },
  tool_calls: { who: [], words: ["normalized_arguments_json", "redacted_result"], erase: "gone", note: "with the chat" },
  approvals: { who: ["principal_id"], words: ["display_arguments_json"], erase: "gone", note: "with the chat" },
  request_id_claims: { who: ["owner_principal_id"], erase: "gone" },
  chat_files: { who: ["owner_principal_id"], words: ["file_name", "text"], erase: "gone" },
  chat_file_quotes: { who: [], words: ["text"], erase: "gone", note: "with the file" },
  chat_file_people: { who: ["principal_id"], erase: "gone" },
  message_feedback: { who: ["principal_id"], words: ["reason"], erase: "gone" },
  document_requests: { who: ["principal_id", "resolved_by"], words: ["question", "question_normalized"], erase: "gone", note: "ones they resolved for others stay" },
  question_counts: { who: ["principal_id"], erase: "gone" },
  connected_app_events: { who: ["principal_id"], erase: "gone" },
  question_fixes: { who: ["created_by"], words: ["question_normalized"], erase: "gone", note: "the ones for their questions, unless one waits for someone else too" },
  question_marks: { who: ["created_by"], words: ["question_normalized"], erase: "gone", note: "as question_fixes" },
  dismissed_problems: { who: ["dismissed_by"], words: ["problem_key"], erase: "gone", note: "the ones for their questions" },
  tickets: { who: ["principal_id"], words: ["customer", "subject"], erase: "kept", note: "their name and email are cut out of the text" },
  admin_audit: { who: ["admin_principal_id", "target_id"], words: ["before_json", "after_json"], erase: "kept", note: "their email is cut out of invite rows" },
  view_as_audits: { who: ["admin_principal_id", "assumed_principal_id"], erase: "kept", note: "only a digest of the question" },
  eval_runs: { who: ["owner_principal_id"], erase: "kept", note: "the questions are the eval's own" },
  connector_states: { who: ["revoked_by"], erase: "kept" },
  workspace_settings: { who: ["updated_by"], erase: "kept" },
  chat_retention: { who: ["updated_by"], erase: "kept" },
  // Keyed by a digest, with no way back to a person: only which tool ran and the ticket's number.
  idempotent_effects: null,
  // Written only by made-up tools that no chat offers.
  synthetic_mutating_effects: null,
  service_health_events: null,
};

/** Corpus rows name a person only by id, for documents' history. All of them stay. */
const byId = (...who: string[]): PersonData => ({ who, erase: "kept" });

export const CORPUS_TABLES: Record<string, PersonData | null> = {
  corpus_generations: byId("promoted_by"),
  drafts: byId("created_by"),
  upload_batches: byId("created_by"),
  draft_actions: byId("requested_by"),
  connectors: byId("created_by", "updated_by"),
  connector_syncs: byId("requested_by"),
  drive_folders: byId("auto_publish_by", "created_by", "updated_by"),
  drive_syncs: byId("requested_by"),
  conflict_scans: byId("requested_by"),
  admin_audit: byId("admin_principal_id"),
  // A private document names its owner by id in `metadata`. It stays, and nobody else may ever read it.
  chunks: { who: ["metadata"], erase: "kept" },
  document_catalog: { who: ["metadata"], erase: "kept" },
  document_bodies: null,
  document_versions: null,
  documents: null,
  sources: null,
  corpus_state: null,
  vector_mutations: null,
  reconciliation_audits: null,
  upload_files: null,
  draft_checks: null,
  discarded_vectors: null,
  drive_file_issues: null,
  drive_pdf_reads: null,
  conflicts: null,
  conflict_pair_checks: null,
};
