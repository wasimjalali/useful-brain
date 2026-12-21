"use client";

import { useState, type ReactNode } from "react";

import { Button } from "@/ui/button";
import { DIALOG_PANEL } from "@/ui/dialog";
import { CitationLinkProvider } from "@/components/chat/evidence";
import { EMPTY_LIVE_TURN } from "@/components/chat/live-turn";
import { DocumentReader } from "@/components/chat/evidence/document-reader";
import { EvidencePanel } from "@/components/chat/evidence/evidence-panel";
import {
  AnswerActions,
  AnswerText,
  ApprovalCard,
  EmptyState,
  ErrorAlert,
  NoEvidence,
  RestrictedNote,
  SourcesRow,
  StatusLine,
  UserBubble,
  ViewAsBanner,
} from "@/components/chat/answer";
import { CategoryBars } from "@/components/admin/evals/category-bars";
import { ModelChip } from "@/components/admin/evals/model-chip";
import { FailuresList } from "@/components/admin/evals/failures-list";
import { RetrievalMetrics } from "@/components/admin/evals/retrieval-metrics";
import { RunsChart } from "@/components/admin/evals/runs-chart";
import { ActivityEmpty } from "@/components/admin/activity/activity-empty";
import { ActivityError } from "@/components/admin/activity/activity-error";
import { ActivityFilters } from "@/components/admin/activity/activity-filters";
import { ActivityTable } from "@/components/admin/activity/activity-table";
import { TraceTimeline } from "@/components/admin/activity/trace-timeline";
import { EvalsSummary } from "@/components/admin/overview/evals-summary";
import { KpiStrip } from "@/components/admin/overview/kpi-strip";
import { SystemHealth } from "@/components/admin/overview/system-health";
import { UnansweredList } from "@/components/admin/overview/unanswered-list";
import { GroupsTable } from "@/components/admin/people/groups-table";
import { InviteDialog } from "@/components/admin/people/invite-dialog";
import type { PeopleRowActions } from "@/components/admin/people/people-table";
import { PeopleView } from "@/components/admin/people/people-view";
import { GenerationCard } from "@/components/admin/sources/generation-card";
import { SourcesView } from "@/components/admin/sources/sources-view";
import { UploadDialog } from "@/components/admin/sources/upload-dialog";
import { ProofStage } from "@/components/auth/proof-stage";
import { LibraryBody } from "@/components/library/library-body";
import type { PaletteTab } from "@/components/search/palette-view";
import { SearchDialog } from "@/components/search/search-dialog";
import { SETTINGS_WINDOW, SettingsDialog, SettingsPanel } from "@/components/settings/settings-dialog";
import type { CitedPassageView, ReaderDocumentView, RetrievedPassageView } from "@/lib/contracts/chat-view";
import type { LibraryChipView, LibraryRowView, SearchChatRowView, SearchDocumentRowView } from "@/lib/contracts/library-view";
import type { SettingsAccount, SettingsConnector, SettingsModelConfig } from "@/lib/contracts/settings-view";
import type {
  ActiveGenerationView,
  DraftGenerationView,
  GroupRowView,
  InvitedRowView,
  InviteState,
  PersonRowView,
  SourceCounts,
  SourceRowView,
  UploadFileView,
} from "@/lib/contracts/admin-manage-view";
import type {
  ActivityFilterView,
  ActivityRowView,
  EvalCategoryView,
  EvalFailureView,
  EvalRunView,
  EvalsSummaryView,
  KpiView,
  RetrievalMetricView,
  SystemRowView,
  TraceStepView,
  UnansweredView,
} from "@/lib/contracts/admin-insights-view";

const noop = () => {};

const SUGGESTIONS = [
  { question: "How much parental leave do I get, and when am I eligible?", department: "HR" },
  { question: "Can I keep my laptop when I leave the company?", department: "Operations" },
  { question: "What is the response time for a P1 incident?", department: "Support" },
  { question: "How do I request a travel advance before a trip?", department: "Finance" },
];

const CITED: CitedPassageView[] = [
  {
    n: 1,
    chunkId: "bw_hr_parental_leave:c02",
    document: "Parental Leave Policy",
    section: "Paid Leave Duration",
    text: "Every eligible parent receives sixteen weeks of fully paid parental leave per child, at 100% of base salary.",
    highlights: [{ start: 0, end: 103 }],
  },
  {
    n: 2,
    chunkId: "bw_hr_parental_leave:c05",
    document: "Parental Leave Policy",
    section: "Eligibility",
    text: "Employees become eligible after six months of continuous service. Leave is in addition to annual leave and sick leave.",
    highlights: [{ start: 0, end: 52 }],
  },
];

const RETRIEVED: RetrievedPassageView[] = [
  { rank: 1, chunkId: "bw_hr_parental_leave:c02", documentId: "bw_hr_parental_leave", document: "Parental Leave Policy", section: "Paid Leave Duration", cited: true, rerankScore: 0.991 },
  { rank: 2, chunkId: "bw_hr_parental_leave:c05", documentId: "bw_hr_parental_leave", document: "Parental Leave Policy", section: "Eligibility", cited: true, rerankScore: 0.962 },
  { rank: 3, chunkId: "bw_hr_leave_overview:c01", documentId: "bw_hr_leave_overview", document: "Leave Overview", section: "Types of leave", cited: false, rerankScore: 0.418 },
  { rank: 4, chunkId: "bw_hr_holidays:c03", documentId: "bw_hr_holidays", document: "Public Holidays", section: "Calendar", cited: false, rerankScore: 0.116 },
];

const READER_DOC: ReaderDocumentView = {
  title: "Parental Leave Policy",
  version: "v3.2",
  effective: "1 March 2026",
  readableBy: { label: "Everyone", everyone: true },
  owner: "HR",
  fileName: "parental-leave-policy.md",
  sections: [
    {
      heading: "Paid Leave Duration",
      text: "Every eligible parent receives sixteen weeks of fully paid parental leave per child, at 100% of base salary.\n\nLeave starts on the date of birth or placement and can be taken in one block or in two parts within the first year.",
      marks: [{ start: 31, end: 108, citation: 1 }],
    },
    {
      heading: "Eligibility",
      text: "Employees become eligible after six months of continuous service. Leave is in addition to annual leave and sick leave.",
      marks: [{ start: 0, end: 118, citation: 2 }],
    },
  ],
};

const LIBRARY_ROWS: LibraryRowView[] = [
  { id: "d1", title: "Parental Leave Policy", readers: "Everyone", effective: "1 Mar 2026" },
  { id: "d2", title: "P1 Incident Response", readers: "Support, Engineering", effective: "12 Jan 2026" },
  { id: "d3", title: "Travel and Expenses", readers: "Everyone", effective: "Not set" },
];

const LIBRARY_CHIPS: LibraryChipView[] = [
  { label: "All", count: 148 },
  { label: "HR", count: 21 },
  { label: "Support", count: 18 },
  { label: "Finance", count: 14 },
];

const SEARCH_CHATS: SearchChatRowView[] = [
  {
    id: "c1",
    title: "Parental leave eligibility",
    titleMatches: [[9, 14]],
    dateLabel: "2d",
    snippet: { text: "Who is eligible for parental leave after six months?", matches: [[29, 34]] },
  },
  { id: "c2", title: "Leave for contractors", titleMatches: [[0, 5]], dateLabel: "9d", snippet: null },
];

const SEARCH_DOCS: SearchDocumentRowView[] = [
  {
    id: "d1",
    title: "Parental Leave Policy",
    titleMatches: [[9, 14]],
    department: "HR",
    section: "Paid leave duration",
    snippet: {
      text: "Every eligible parent receives sixteen weeks of fully paid leave.",
      matches: [[59, 64]],
    },
  },
  { id: "d4", title: "Leave Overview", titleMatches: [[0, 5]], department: "HR", section: null, snippet: null },
];

const ACCOUNT: SettingsAccount = {
  name: "Maya Chen",
  email: "maya.chen@brightwell.example",
  role: "Member",
  department: "Engineering",
  readableDocuments: 148,
};

const ADMIN_ACCOUNT: SettingsAccount = {
  name: "Jordan Ellis",
  email: "jordan.ellis@brightwell.example",
  role: "Admin",
  department: "Operations",
  readableDocuments: 61,
  totalDocuments: 65,
};

const MODEL_CONFIG: SettingsModelConfig = {
  answerModel: "@cf/deepseek-ai/deepseek-v4.1-flash-1017",
  embeddingModel: "@cf/baai/bge-m3",
  rerankerModel: "@cf/baai/bge-reranker-base",
  retrieval: "Hybrid, keyword and vector",
  passagesPerAnswer: 8,
  rerankFloor: 0.05,
  activeGeneration: "g-c305cf57",
  configVersion: "real-stack|300/30|0.70/0.30|emb-@cf/baai/bge-m3|kw6|kr3|cb0.05|rr20|@cf/baai/bge-reranker-base|floor0.05|top8|fts-stopword-or-v1",
};

// The rows mapAdminSettings can produce: built-in Uploads, the Support desk action and GitHub.
const CONNECTORS: SettingsConnector[] = [
  { id: "uploads", name: "Uploads", description: "Built in · 65 documents", status: "active" },
  { id: "support-desk", name: "Support desk", description: "Creates tickets, each one needs your approval", status: "revoked" },
  { id: "github", name: "GitHub", description: "Sync a repository folder into a draft", status: "connected", connectable: true },
];

const KPIS: KpiView[] = [
  { id: "q", label: "Questions", value: "412", delta: "+18%", points: [40, 52, 47, 61, 58, 66, 72], startLabel: "Mon", endLabel: "Sun" },
  { id: "a", label: "Answered with evidence", value: "96%", delta: "+2 pts", points: [92, 94, 93, 95, 96, 95, 96], startLabel: "Mon", endLabel: "Sun" },
  { id: "n", label: "No evidence", value: "14", delta: "-3", points: [4, 3, 2, 3, 2, 1, 2], startLabel: "Mon", endLabel: "Sun" },
  { id: "p", label: "Pending approvals", value: "2", delta: "0", points: [1, 2, 2, 1, 2, 2, 2], startLabel: "Mon", endLabel: "Sun" },
];

const SYSTEM_ROWS: SystemRowView[] = [
  { id: "web", name: "Web", status: "ok" },
  { id: "brain", name: "Brain", status: "ok" },
  { id: "idx", name: "Index freshness", status: "warning", detail: "Draft g-9a41e2 paused" },
  { id: "d1", name: "Operations D1", status: "ok", detail: "4 ms p95", mono: true },
];

const UNANSWERED: UnansweredView[] = [
  { id: "u1", question: "Can contractors take parental leave?", meta: "Last asked 2h ago", asks: 6 },
  { id: "u2", question: "What is the per diem for Lagos travel?", meta: "Last asked yesterday", asks: 3 },
];

const EVALS_SUMMARY: EvalsSummaryView = {
  running: false,
  latest: { passed: 9, total: 10, expectedCited: 7, expectedSources: 7, finishedAt: Date.UTC(2026, 9, 8, 9, 10) },
};

const RETRIEVAL_METRICS: RetrievalMetricView[] = [
  { id: "r", label: "Recall at 8", value: "0.934", tone: "success" },
  { id: "m", label: "MRR", value: "0.861" },
  { id: "n", label: "nDCG", value: "0.872" },
  { id: "l", label: "ACL leaks", value: "0", tone: "success" },
];

const CATEGORIES: EvalCategoryView[] = [
  { id: "f", name: "Factual", passed: 69, total: 70 },
  { id: "t", name: "Trap", passed: 16, total: 17 },
  { id: "p", name: "Permission", passed: 13, total: 13 },
  { id: "u", name: "Unanswerable", passed: 10, total: 10 },
];

const RUNS: EvalRunView[] = [
  { id: "r1", name: "Run 41", passed: 111, total: 120 },
  { id: "r2", name: "Run 42", passed: 114, total: 120 },
  { id: "r3", name: "Run 43", passed: 118, total: 120 },
];

const FAILURES: EvalFailureView[] = [
  {
    id: "q093",
    category: "Multi-hop",
    question: "Which approval does a travel advance above the policy limit need?",
    askedAs: "priya.shah (Support, Member)",
    expected: [{ document: "Travel and Expenses", section: "Advances" }, { document: "Finance Approvals", section: "Limits" }],
    note: "The second hop was retrieved but ranked below the rerank floor.",
  },
  {
    id: "q120",
    category: "Trap",
    question: "Did Halvorsen Freight sign the 2026 renewal?",
    askedAs: "jordan.ellis (Operations, Admin)",
    expected: [],
    note: "The answer named the wrong contract year. Refusal expected.",
  },
];

const ACTIVITY_FILTERS: ActivityFilterView[] = [
  { value: "all", label: "All", count: 42 },
  { value: "answered", label: "Answered", count: 30 },
  { value: "no_evidence", label: "No evidence", count: 6 },
  { value: "denied", label: "Denied", count: 2 },
];

const ACTIVITY_ROWS: ActivityRowView[] = [
  { id: "a1", createdAt: Date.UTC(2026, 9, 8, 9, 14), person: "Maya Chen", question: "How much parental leave do I get?", outcome: "answered", sources: 2, latency: "1.8 s", feedback: "up" },
  { id: "a2", createdAt: Date.UTC(2026, 9, 8, 9, 2), person: "Priya Shah", question: "Can contractors take parental leave?", outcome: "no_evidence", sources: null, latency: "0.6 s", feedback: "down" },
  { id: "a3", createdAt: Date.UTC(2026, 9, 8, 8, 47), person: "Jordan Ellis", question: "Create a ticket for the laptop return", outcome: "denied", sources: 1, latency: "2.4 s", feedback: null },
];

// A ticket turn: the proposal and its approval nest under Write answer, which opens because it has them.
const TRACE_STEPS: TraceStepView[] = [
  { step: "rewrite", detail: "queryTokens: 9", duration: "-" },
  { step: "retrieve", detail: "mode: hybrid · generation: g-c305cf57 · readable: 148 · candidates: 12 · searches: 1", duration: "1320 ms" },
  { step: "rerank", detail: "floor: 0.05 · chunk1: c-1 · score1: 0.91 · chunk2: c-2 · score2: 0.74", duration: "-" },
  { step: "generate", detail: "model: @cf/deepseek-ai/deepseek-v4.1-flash-1017 · citations: 1 · toolProposals: 1", duration: "1080 ms" },
  { step: "tool call", detail: "tool: create_ticket", duration: "-" },
  { step: "approval", detail: "state: pending", duration: "-" },
  { step: "result", detail: "answerType: grounded", duration: "-" },
];

const ACTIVE_GEN: ActiveGenerationView = {
  id: "g-c305cf57",
  promotedLabel: "6 Oct 2026",
  documents: 65,
  chunks: 1412,
  retrieval: "Hybrid",
};

const DRAFT_BUILDING: DraftGenerationView = {
  state: "building",
  id: "g-9a41e2",
  label: "Draft",
  embeddedChunks: 640,
  totalChunks: 1412,
  documents: 31,
  failed: 0,
};

const SOURCE_ROWS: SourceRowView[] = [
  {
    id: "s1",
    title: "Parental Leave Policy",
    fileName: "parental-leave.md",
    errorMessage: null,
    department: "HR",
    readers: "Everyone",
    chunks: 14,
    updatedLabel: "6 Oct",
    status: "active",
    changeableReaders: { kind: "everyone" },
    pendingLabel: null,
  },
  {
    id: "s2",
    title: null,
    fileName: null,
    errorMessage: "Could not parse the PDF. Export it again as Markdown.",
    department: "Finance",
    readers: "Finance managers",
    chunks: null,
    updatedLabel: "7 Oct",
    status: "failed",
    changeableReaders: null,
    pendingLabel: null,
  },
];

const SOURCE_COUNTS: SourceCounts = { all: 65, active: 63, draft: 1, failed: 1 };

const UPLOAD_FILES: UploadFileView[] = [
  { id: "f1", name: "travel-policy-2026.md", sizeLabel: "48 KB", stage: "embedding" },
  { id: "f2", name: "benefits-guide.pdf", sizeLabel: "3.2 MB", stage: "parsing" },
  { id: "f3", name: "legacy-handbook.docx", sizeLabel: "26 MB", stage: "failed", error: "larger than 25 MB" },
];

const PEOPLE: PersonRowView[] = [
  { id: "p1", name: "Maya Chen", email: "maya.chen@brightwell.example", role: "Member", department: "Engineering", readableCount: 148, lastActiveLabel: "Today", roles: ["standard"], departments: ["engineering"], removed: false, self: false },
  { id: "p2", name: "Priya Shah", email: "priya.shah@brightwell.example", role: "Member", department: "Support, Sales", readableCount: 112, lastActiveLabel: "Yesterday", roles: ["standard"], departments: ["sales", "support"], removed: false, self: false },
  { id: "p3", name: "Jordan Ellis", email: "jordan.ellis@brightwell.example", role: "Admin", department: "Operations", readableCount: 148, lastActiveLabel: "Today", roles: [], departments: ["operations"], removed: false, self: true },
  { id: "p4", name: "Sam Ortiz", email: "sam.ortiz@brightwell.example", role: "Member", department: "Finance", readableCount: 96, lastActiveLabel: "2 Dec 2026", roles: ["finance_manager"], departments: ["finance"], removed: true, self: false },
];

const INVITES: InvitedRowView[] = [
  { id: "i1", email: "new.hire@brightwell.example", role: "Standard", department: "Sales", expiresLabel: "Expires 19 Dec 2026", createdBy: "Jordan Ellis" },
];

const PEOPLE_ACTIONS: PeopleRowActions = {
  onViewAs: noop,
  onRoleChange: noop,
  onEditAccess: noop,
  onRemove: noop,
  onReenable: noop,
  onRevokeInvite: noop,
  onRenewInvite: noop,
  pending: new Set(),
};

const GROUPS: GroupRowView[] = [
  { id: "g1", name: "Everyone", type: "Built in", people: 148, addsDocuments: "Admins", rule: "All signed-in people" },
  { id: "g2", name: "Support", type: "Department", people: 18, addsDocuments: "Support managers", rule: "Department is Support" },
  { id: "g3", name: "Finance managers", type: "Role", people: 4, addsDocuments: "Admins", rule: "Role is Finance manager" },
];

const DEPARTMENTS = ["Engineering", "Executive", "Finance", "HR", "Legal", "Operations", "Sales", "Support"];
const INVITE_DEPARTMENTS = DEPARTMENTS.map((label) => ({ label, value: label.toLowerCase() }));
const INVITE_ROLES = [
  { label: "Standard", value: "standard" },
  { label: "Manager", value: "manager" },
];

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-t border-border pt-5">
      <h2 className="text-xs leading-4 font-medium text-muted-foreground">{title}</h2>
      {children}
    </section>
  );
}

function Sample({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs leading-4 font-medium text-muted-foreground">{name}</span>
      <div className="flex flex-col gap-3">{children}</div>
    </div>
  );
}

/** An answer that uses Markdown: bold, a list, a table with numbers, inline code and a quote, chips in place. */
const MARKDOWN_ANSWER = [
  { text: "Relay Premium is billed **per seat, per year** [1]:", citations: [1] },
  {
    text: [
      "| Plan | Seats | USD | CAD |",
      "|---|---:|---:|---:|",
      "| Relay Basic | 10 | 1,200 | 1,632 |",
      "| Relay Premium | 25 | 2,400 | 3,264 |",
    ].join("\n"),
    citations: [1],
  },
  {
    text: "- Discounts above 15% need Finance approval [2].\n- Quote the SKU as `RLY-PRM` on the order form.",
    citations: [2],
  },
  { text: "> Prices are fixed for the 2027 calendar year.", citations: [1] },
];

function AnswerAndEvidence() {
  const [reader, setReader] = useState<number | null>(null);
  const [answerFeedback, setAnswerFeedback] = useState<"up" | "down" | null>(null);
  return (
    <CitationLinkProvider>
      <div className="grid gap-5 [grid-template-columns:minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-4">
          <p className="m-0 text-xs leading-4 text-muted-foreground">Hover a citation to link it to its passage.</p>
          <UserBubble>How much parental leave do I get, and when am I eligible?</UserBubble>
          <AnswerText
            paragraphs={[
              { text: "You get sixteen weeks of fully paid parental leave per child, at 100% of base salary.", citations: [1] },
              { text: "You're eligible after six months of continuous service.", citations: [2] },
            ]}
          />
          <SourcesRow
            sources={[
              { n: 1, document: "Parental Leave Policy", section: "Paid Leave Duration" },
              { n: 2, document: "Parental Leave Policy", section: "Eligibility" },
            ]}
          />
          <AnswerActions
            feedback={answerFeedback}
            latencyMs={1840}
            onCopy={async () => true}
            onFeedback={setAnswerFeedback}
            onRetry={noop}
            steps={{
              searches: 1,
              steps: [
                { step: "retrieve", durationMs: 420 },
                { step: "generate", durationMs: 1310 },
              ],
            }}
          />
        </div>
        <div className="h-[560px] min-w-0">
          {reader === null ? (
            <EvidencePanel
              cited={CITED}
              generation="g-c305cf57"
              isAdmin
              loading={false}
              onClose={noop}
              onOpenDocument={setReader}
              onOpenRetrieved={noop}
              retrievalMode="Keyword search"
              retrieved={RETRIEVED}
            />
          ) : (
            <DocumentReader
              activeN={reader}
              doc={READER_DOC}
              onBack={() => setReader(null)}
              onClose={noop}
             
            />
          )}
        </div>
      </div>
    </CitationLinkProvider>
  );
}

function ShellDialogs() {
  const [upload, setUpload] = useState(false);
  const [invite, setInvite] = useState<InviteState["status"] | null>(null);
  const [settings, setSettings] = useState<null | "member" | "admin">(null);
  const [search, setSearch] = useState(false);
  const [query, setQuery] = useState("leave");
  const [searchTab, setSearchTab] = useState<PaletteTab>("all");
  return (
    <>
      <Button onClick={() => setSearch(true)} variant="secondary">Open search</Button>
      <Button onClick={() => setUpload(true)} variant="secondary">Open upload</Button>
      <Button onClick={() => setInvite("form")} variant="secondary">Open invite</Button>
      <Button onClick={() => setSettings("member")} variant="secondary">Open settings, member</Button>
      <Button onClick={() => setSettings("admin")} variant="secondary">Open settings, admin</Button>
      {search ? (
        <SearchDialog
          actions={[]}
          chats={SEARCH_CHATS}
          documents={SEARCH_DOCS}
          loading={false}
          onAskDocument={noop}
          onClose={() => setSearch(false)}
          onOpenChat={noop}
          onOpenDocument={noop}
          onOpenPage={noop}
          onQueryChange={setQuery}
          onRunAction={noop}
          onTabChange={setSearchTab}
          pages={[]}
          query={query}
          tab={searchTab}
        />
      ) : null}
      {upload ? (
        <UploadDialog
          files={UPLOAD_FILES}
          onCancel={() => setUpload(false)}
          onFilesAdded={noop}
          onScopeChange={noop}
          onSubmit={() => setUpload(false)}
          onToggleGroup={noop}
          peopleCount={148}
          scope="departments"
          selectedGroups={["Support"]}
        />
      ) : null}
      {invite ? (
        <InviteDialog
          departments={INVITE_DEPARTMENTS}
          roles={INVITE_ROLES}
          onClose={() => setInvite(null)}
          onSubmit={noop}
          state={invite === "form" ? { status: "form" } : { status: "done", link: "https://brain.brightwell.example/invite/7f3c", expiresLabel: "Expires in 7 days" }}
        />
      ) : null}
      {settings ? (
        <SettingsDialog
          account={settings === "admin" ? ADMIN_ACCOUNT : ACCOUNT}
          config={settings === "admin" ? MODEL_CONFIG : undefined}
          connectors={settings === "admin" ? CONNECTORS : undefined}
          initialSection={settings === "admin" ? "model" : "general"}
          isAdmin={settings === "admin"}
          onClose={() => setSettings(null)}
          onSignOut={noop}
        />
      ) : null}
    </>
  );
}

export function DesignCheckGallery() {
  return (
    <div className="flex flex-col gap-5">
      <Group title="Chat empty state">
        <div className="rounded-2xl bg-background p-4">
          <EmptyState
            composer={<div className="h-11 rounded-full bg-fill-picked px-4 text-[15px] leading-[44px] text-muted-foreground shadow-[0_0_0_1px_var(--app-edge),var(--elevation-float)]">Ask a question</div>}
            onPick={noop}
            suggestions={SUGGESTIONS}
          />
        </div>
      </Group>

      <Group title="Answer and evidence">
        <AnswerAndEvidence />
      </Group>

      <Group title="Markdown in an answer">
        <CitationLinkProvider>
          <div className="max-w-[720px]">
            <AnswerText paragraphs={MARKDOWN_ANSWER} />
          </div>
        </CitationLinkProvider>
      </Group>

      <Group title="Status line">
        <Sample name="searching">
          <StatusLine live={{ ...EMPTY_LIVE_TURN, seq: 2, step: "searching", documents: 148 }} startedAt={null} />
        </Sample>
        <Sample name="sources">
          <StatusLine
            live={{
              ...EMPTY_LIVE_TURN,
              seq: 3,
              step: "sources",
              documents: 148,
              sources: { count: 6, titles: ["Leave Policy", "Payroll Calendar", "Benefits Guide", "Travel Policy"] },
            }}
            startedAt={null}
          />
        </Sample>
        <Sample name="reading">
          <StatusLine live={{ ...EMPTY_LIVE_TURN, seq: 4, step: "reading", passages: 8 }} startedAt={null} />
        </Sample>
        <Sample name="writing">
          <StatusLine live={{ ...EMPTY_LIVE_TURN, seq: 5, step: "writing" }} startedAt={null} />
        </Sample>
      </Group>

      <Group title="No evidence">
        <NoEvidence documentsSearched={148} latencyMs={620} onRequest={noop} requested={false} />
        <NoEvidence documentsSearched={148} latencyMs={620} onRequest={noop} requested />
      </Group>

      <Group title="Error">
        <ErrorAlert onRetry={noop} />
      </Group>

      <Group title="Approval card">
        <ApprovalCard
          approval={{
            status: "pending",
            tool: "create_ticket",
            args: [
              ["Title", "Laptop return for Maya Chen"],
              ["Queue", "IT Support"],
              ["Priority", "P3"],
            ],
          }}
          onApprove={noop}
          onDeny={noop}
        />
        <ApprovalCard
          approval={{
            status: "done",
            ticketId: "SUP-204",
            priority: "P2",
            customer: "Halvorsen Freight",
            subject: "VPN drops every hour",
            createdAt: new Date(2026, 8, 6, 9, 14).getTime(),
          }}
          onOpenTicket={noop}
        />
        <ApprovalCard approval={{ status: "denied" }} />
        <ApprovalCard approval={{ status: "expired" }} />
      </Group>

      <Group title="Banners and notes">
        <ViewAsBanner department="Support" documentCount={112} name="Priya Shah" onExit={noop} />
        <RestrictedNote readers="Executives and HR" title="Executive compensation review" />
      </Group>

      <Group title="Library">
        <LibraryBody
          chips={LIBRARY_CHIPS}
          department="All"
          loading={false}
          onDepartmentChange={noop}
          onOpen={noop}
          openId={null}
          onQueryChange={noop}
          onRequest={noop}
          query=""
          rows={LIBRARY_ROWS}
        />
        <LibraryBody
          chips={LIBRARY_CHIPS}
          department="All"
          loading
          onDepartmentChange={noop}
          onOpen={noop}
          openId={null}
          onQueryChange={noop}
          onRequest={noop}
          query=""
          rows={[]}
        />
        <LibraryBody
          chips={LIBRARY_CHIPS}
          department="HR"
          loading={false}
          onDepartmentChange={noop}
          onOpen={noop}
          openId={null}
          onQueryChange={noop}
          onRequest={noop}
          query="sabbatical"
          rows={[]}
        />
      </Group>

      <Group title="Evidence loading and member view">
        <div className="grid gap-5 [grid-template-columns:repeat(auto-fit,minmax(300px,380px))]">
          <div className="h-[420px]">
            <EvidencePanel
              cited={[]}
              isAdmin={false}
              loading
              onClose={noop}
              onOpenDocument={noop}
              onOpenRetrieved={noop}
              retrieved={[]}
            />
          </div>
          <div className="h-[420px]">
            <CitationLinkProvider>
              <EvidencePanel
                cited={CITED}
                isAdmin={false}
                onClose={noop}
                onOpenDocument={noop}
                onOpenRetrieved={noop}
                retrieved={RETRIEVED}
              />
            </CitationLinkProvider>
          </div>
        </div>
      </Group>

      <Group title="Document reader">
        <div className="h-[460px] max-w-[380px]">
          <DocumentReader activeN={2} doc={READER_DOC} loading={false} onBack={noop} onClose={noop} />
        </div>
        <div className="h-[260px] max-w-[380px]">
          <DocumentReader activeN={null} doc={READER_DOC} loading onBack={noop} onClose={noop} />
        </div>
      </Group>

      <Group title="Admin overview">
        <KpiStrip kpis={KPIS} />
        <div className="grid gap-6 [grid-template-columns:repeat(auto-fit,minmax(280px,1fr))]">
          <SystemHealth rows={SYSTEM_ROWS} />
          <UnansweredList items={UNANSWERED} onAddDocument={noop} />
        </div>
        <EvalsSummary onOpenEvals={noop} summary={EVALS_SUMMARY} />
      </Group>

      <Group title="Admin evals">
        <div className="grid gap-6 [grid-template-columns:repeat(auto-fit,minmax(280px,1fr))]">
          <RetrievalMetrics metrics={RETRIEVAL_METRICS} />
          <CategoryBars categories={CATEGORIES} />
        </div>
        <RunsChart runs={RUNS} />
        <FailuresList failures={FAILURES} initiallyOpenId="q093" />
        <Sample name="model">
          <ModelChip model="@cf/deepseek-ai/deepseek-v4.1-flash-1017" />
        </Sample>
      </Group>

      <Group title="Admin activity">
        <ActivityFilters
          feedback="any"
          feedbackFilters={[
            { value: "any", label: "Any feedback" },
            { value: "up", label: "Thumbs up", count: 4 },
            { value: "down", label: "Thumbs down", count: 1 },
          ]}
          filters={ACTIVITY_FILTERS}
          onChange={noop}
          onFeedbackChange={noop}
          value="all"
        />
        <ActivityTable
          hasMore
          loadTrace={noop}
          onLoadMore={noop}
          rows={ACTIVITY_ROWS}
          traces={{}}
        />
        <Sample name="trace">
          <div className="rounded-card bg-fill px-4 py-3.5">
            <TraceTimeline steps={TRACE_STEPS} total="2.4 s" />
          </div>
        </Sample>
        <ActivityEmpty message="No denied actions in the last 7 days" onShowAll={noop} />
        <ActivityError onRetry={noop} />
      </Group>

      <Group title="Admin sources">
        <SourcesView
          active={ACTIVE_GEN}
          busy={false}
          counts={SOURCE_COUNTS}
          documentCount={65}
          draft={DRAFT_BUILDING}
          filter="all"
          onDiscard={noop}
          onFilterChange={noop}
          onPromote={noop}
          onQueryChange={noop}
          onChangeReaders={noop}
          onReindex={noop}
          onRemove={noop}
          onRerunChecks={noop}
          onOpen={noop}
          onRollback={noop}
          onUpload={noop}
          openId={null}
          draftHistory={[]}
          pastGenerations={[]}
          query=""
          rows={SOURCE_ROWS}
          syncHistory={[]}
        />
        <div className="grid gap-6 [grid-template-columns:repeat(auto-fit,minmax(300px,1fr))]">
          <GenerationCard
            active={ACTIVE_GEN}
            draft={{ state: "checks_passed", id: "g-9a41e2", summary: "1,412 of 1,412 chunks match Vectorize" }}
            onDiscard={noop}
            onPromote={noop}
            onRerunChecks={noop}
          />
          <GenerationCard
            active={ACTIVE_GEN}
            draft={{
              state: "checks_failed",
              id: "g-9a41e2",
              summary: "38 vectors missing. Rebuild before promoting.",
              canRerun: false,
            }}
            onDiscard={noop}
            onPromote={noop}
            onRerunChecks={noop}
          />
        </div>
      </Group>

      <Group title="Admin people">
        <PeopleView
          actions={PEOPLE_ACTIONS}
          groupCount={3}
          groups={GROUPS}
          invites={INVITES}
          onInvite={noop}
          onQueryChange={noop}
          onTabChange={noop}
          peopleCount={148}
          people={PEOPLE}
          query=""
          readableTotal={148}
          tab="people"
        />
        <GroupsTable groups={GROUPS} />
      </Group>

      <Group title="Settings">
        <Sample name="admin, model and retrieval">
          <div className={DIALOG_PANEL} style={{ height: SETTINGS_WINDOW.height }}>
            <SettingsPanel
              account={ADMIN_ACCOUNT}
              config={MODEL_CONFIG}
              connectors={CONNECTORS}
              initialSection="model"
              isAdmin
              onClose={noop}
              onSignOut={noop}
            />
          </div>
        </Sample>
        <Sample name="admin, connectors with Support desk revoked">
          <div className={DIALOG_PANEL} style={{ height: SETTINGS_WINDOW.height }}>
            <SettingsPanel
              account={ADMIN_ACCOUNT}
              config={MODEL_CONFIG}
              connectors={CONNECTORS}
              initialSection="connectors"
              isAdmin
              onClose={noop}
              onSetSupportDesk={async () => null}
              onSignOut={noop}
            />
          </div>
        </Sample>
        <Sample name="member, account">
          <div className={DIALOG_PANEL} style={{ height: SETTINGS_WINDOW.height }}>
            <SettingsPanel account={ACCOUNT} initialSection="account" isAdmin={false} onClose={noop} onSignOut={noop} />
          </div>
        </Sample>
      </Group>

      <Group title="Dialogs and overlays">
        <ShellDialogs />
        <div className="rounded-2xl bg-background p-2">
          <ProofStage />
        </div>
      </Group>
    </div>
  );
}
