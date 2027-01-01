/**
 * Every table of both databases, and what erasing a removed person does to what it holds of them (decision 0033).
 * erase-person.test.ts fails when a table or a column isn't here: decide what an erase does to it
 * (src/lib/store/erase-person.ts), then add it. A table with nothing about a person is only its columns.
 */
type PersonData = {
  /** The columns that hold a person's id, email or name. */
  who: string[];
  /** The columns that hold their words, or what they were told. */
  words?: string[];
  /** Its other columns: no person's id, name or words. */
  rest?: string;
  /** `gone`: their rows are deleted. `kept`: the rows stay and lead to an account with no name. */
  erase: "gone" | "kept";
  note?: string;
};

export const OPERATIONS_TABLES: Record<string, PersonData | string> = {
  principals: { who: ["id", "subject"], rest: "kind created_at", erase: "kept", note: "the email becomes a made-up one. The operator script's own row is no person" },
  auth_users: { who: ["id", "email", "name", "disabled_by"], rest: "password_hash created_at updated_at disabled_at erased_at", erase: "kept", note: "name, email and password are overwritten, and updated_at moves, so an app approved before never connects" },
  roles: { who: ["principal_id"], rest: "role", erase: "gone" },
  departments: { who: ["principal_id"], rest: "department", erase: "gone" },
  auth_sessions: { who: ["user_id"], rest: "id token_hash expires_at created_at", erase: "gone" },
  auth_login_attempts: { who: ["email"], rest: "attempted_at", erase: "gone", note: "and everyone's, once the sign-in window is over" },
  password_resets: { who: ["user_id", "created_by"], rest: "token_hash expires_at created_at", erase: "gone" },
  invites: { who: ["email", "created_by"], rest: "id role department token_hash expires_at accepted_at created_at", erase: "gone", note: "the ones to their email; ones they sent and others accepted stay. One nobody used goes by itself 30 days after it expired" },
  conversations: { who: ["owner_principal_id"], words: ["title"], rest: "id created_at updated_at", erase: "gone" },
  messages: { who: [], words: ["content", "structured_paragraphs_json"], rest: "id conversation_id request_id role status answer_type answer_model embedding_model embedding_dimensions prompt_version retrieval_config_version corpus_generation_id error_code created_at updated_at completion_token parent_user_message_id latency_ms passages_retrieved best_candidate_department input_tokens output_tokens cached_tokens reasoning_tokens cost_usd scope_document_id chat_file_id", erase: "gone", note: "with the chat" },
  evidence_snapshots: { who: [], words: ["text"], rest: "message_id rank score chunk_id source section token_estimate citation_label document_id generation_id vector_score keyword_score fused_score rerank_score", erase: "gone", note: "with the chat" },
  turn_completion_claims: { who: [], rest: "message_id completion_token created_at", erase: "gone", note: "with the chat" },
  turn_steps: { who: [], words: ["detail_json"], rest: "message_id seq step duration_ms", erase: "gone", note: "with the chat" },
  agent_runs: { who: ["principal_id"], rest: "id conversation_id status model prompt_version corpus_generation_id evidence_message_id created_at updated_at", erase: "gone", note: "with the chat" },
  tool_calls: { who: [], words: ["argument_fingerprint", "normalized_arguments_json", "redacted_result"], rest: "id run_id tool status created_at", erase: "gone", note: "with the chat" },
  approvals: { who: ["principal_id"], words: ["argument_fingerprint", "display_arguments_json"], rest: "idempotency_key conversation_id tool expires_at status created_at run_id", erase: "gone", note: "with the chat" },
  request_id_claims: { who: ["owner_principal_id"], rest: "request_id conversation_id user_message_id assistant_message_id created_at payload_digest", erase: "gone" },
  chat_files: { who: ["owner_principal_id"], words: ["file_name", "text"], rest: "id conversation_id request_id byte_size state reason created_at expires_at", erase: "gone" },
  chat_file_quotes: { who: [], words: ["text"], rest: "message_id position chat_file_id", erase: "gone", note: "with the file" },
  chat_file_people: { who: ["principal_id"], rest: "day files turned_away read_id read_until", erase: "gone" },
  message_feedback: { who: ["principal_id"], words: ["reason"], rest: "message_id value created_at", erase: "gone" },
  document_requests: { who: ["principal_id", "resolved_by"], words: ["question", "question_normalized"], rest: "id message_id created_at status resolved_at seen_at scope_document_id", erase: "gone", note: "ones they resolved for others stay" },
  question_counts: { who: ["principal_id"], rest: "day questions eval_questions", erase: "gone" },
  connected_app_events: { who: ["principal_id"], rest: "id action connection_id client_id client_name redirect_host document_id created_at", erase: "gone" },
  question_fixes: { who: ["created_by"], words: ["question_normalized"], rest: "id generation_id document_id status created_at settled_at", erase: "gone", note: "the ones for their questions, unless one waits for someone else too. Settled ones go by themselves after 60 days" },
  question_marks: { who: ["created_by"], words: ["question_normalized"], rest: "id file_id generation_id document_id status created_at settled_at", erase: "gone", note: "as question_fixes. Settled ones go by themselves after 60 days" },
  dismissed_problems: { who: ["dismissed_by"], words: ["problem_key"], rest: "kind through dismissed_at", erase: "gone", note: "the ones for their questions. They go by themselves after 60 days" },
  tickets: { who: ["principal_id"], words: ["customer", "subject"], rest: "seq idempotency_key run_id desk priority created_at", erase: "kept", note: "their name and email are cut out of the text" },
  admin_audit: { who: ["admin_principal_id", "target_id"], words: ["before_json", "after_json"], rest: "id action target_type request_id created_at", erase: "kept", note: "their email is cut out of invite rows, and so is one that never joined, 30 days after its last invite ended" },
  view_as_audits: { who: ["admin_principal_id", "assumed_principal_id"], rest: "id request_id question_sha256 answer_type cited_document_ids_json diagnostic_shown created_at", erase: "kept", note: "only a digest of the question" },
  eval_runs: { who: ["owner_principal_id"], rest: "id status total passed started_at finished_at results_json corpus_generation_id answer_model prompt_version retrieval_config_version heartbeat_at", erase: "kept", note: "the questions are the eval's own" },
  connector_states: { who: ["revoked_by"], rest: "connector_id status revoked_at updated_at", erase: "kept" },
  workspace_settings: { who: ["updated_by"], rest: "id company_name product_name updated_at", erase: "kept" },
  chat_retention: { who: ["updated_by"], rest: "id months updated_at", erase: "kept" },
  // Keyed by a digest, with no way back to a person: only which tool ran and the ticket's number.
  idempotent_effects: "idempotency_key status result_json created_at updated_at",
  // Written only by made-up tools that no chat offers.
  synthetic_mutating_effects: "idempotency_key tool normalized_arguments_json created_at",
  service_health_events: "seq service status code at",
};

/** Corpus rows name a person only by id, for documents' history. All of them stay. */
const byId = (who: string[], rest: string): PersonData => ({ who, rest, erase: "kept" });

export const CORPUS_TABLES: Record<string, PersonData | string> = {
  corpus_generations: byId(["promoted_by"], "id state chunking_version embedding_model embedding_dimensions metadata_index_ready error_code created_at updated_at promoted_at emptying_since emptied_at document_count"),
  drafts: byId(["created_by"], "generation_id slot kind base_generation_id base_copied_at job_enqueued_at finalize_owner closed_at purged_at created_at"),
  upload_batches: byId(["created_by"], "id generation_id access_scope allowed_roles allowed_departments idempotency_key job_enqueued_at created_at source_id effective_date review_by replaced_dates replaces_document"),
  draft_actions: byId(["requested_by"], "id generation_id kind document_id access_scope allowed_roles allowed_departments status error_code job_enqueued_at created_at finished_at sets_dates effective_date review_by"),
  connectors: byId(["created_by", "updated_by"], "id kind source_id owner repo branch path_prefix access_scope allowed_roles allowed_departments status token_ciphertext token_iv token_wrapped_key token_key_id revision revoked_at sync_failing_since created_at updated_at"),
  connector_syncs: byId(["requested_by"], "id connector_id idempotency_key status owner repo branch path_prefix access_scope allowed_roles allowed_departments commit_sha generation_id error_code deadline_at job_enqueued_at created_at updated_at finished_at"),
  drive_folders: byId(["auto_publish_by", "created_by", "updated_by"], "id source_id folder_id name access_scope allowed_roles allowed_departments state auto_publish_stopped next_sync_at sync_failing_since revision created_at updated_at"),
  drive_syncs: byId(["requested_by"], "id drive_folder_id idempotency_key trigger_kind status access_scope allowed_roles allowed_departments generation_id error_code error_item changes_json deadline_at job_enqueued_at created_at updated_at finished_at"),
  conflict_scans: byId(["requested_by"], "id generation_id scope checked_at roles departments detector status unchecked over_limit created_at finished_at"),
  admin_audit: byId(["admin_principal_id"], "id action target_type target_id before_json after_json request_id created_at"),
  // A private document names its owner by id in `metadata`. It stays, and nobody else may ever read it.
  chunks: { who: ["metadata"], rest: "id chunk_id document_id document_version_id generation_id heading chunk_index content start_offset end_offset content_digest vector_id acl_group access_scope allowed_roles allowed_departments created_at", erase: "kept" },
  document_catalog: { who: ["metadata"], rest: "id document_id generation_id title department version effective_date headings_json access_scope allowed_roles allowed_departments chunk_count file_name updated_at review_by", erase: "kept" },
  document_bodies: "document_id generation_id body reconstructed",
  document_versions: "id document_id generation_id r2_key content_digest byte_size created_at",
  documents: "id source_id path access_scope created_at",
  sources: "id kind display_name config_json created_at",
  corpus_state: "singleton active_generation_id",
  vector_mutations: "generation_id mutation_id recorded_at",
  reconciliation_audits: "id generation_id status missing_count orphan_count created_at",
  upload_files: "id batch_id file_name byte_size document_id r2_key stage error_code chunks_total chunks_embedded created_at updated_at source_path source_url in_base",
  draft_checks: "generation_id status reconciled reconcile_mode acl_leaks live_recall questions_run error_code started_at finished_at inventory_checked orphan_vectors orphan_vectors_in_draft titles_searched titles_missed",
  discarded_vectors: "generation_id vector_id",
  drive_file_issues: "drive_folder_id file_id version name error_code updated_at",
  drive_pdf_reads: "drive_folder_id file_id version reader failed_tries tried_at sync_id",
  conflicts: "id detector a_document_id a_digest a_start a_end b_document_id b_digest b_start b_end difference found_at",
  conflict_pair_checks: "passages_digest detector a_document_id a_digest b_document_id b_digest documents_digest found checked_at",
};
