"use client";

import { useState, type ReactNode } from "react";

import { Button } from "@/ui/button";
import { DIALOG_PANEL } from "@/ui/dialog";
import { CitationLinkProvider } from "@/components/chat/evidence";
import { RecordAnswerText } from "@/components/chat/record-answer-text";
import { EMPTY_LIVE_TURN } from "@/components/chat/live-turn";
import { DocumentReader } from "@/components/chat/evidence/document-reader";
import { EvidencePanel } from "@/components/chat/evidence/evidence-panel";
import {
  AnswerActions,
  AnswerText,
  EmptyState,
  ErrorAlert,
  RestrictedNote,
  SourceChanged,
  SourcesRow,
  StatusLine,
  UserBubble,
  ViewAsBanner,
} from "@/components/chat/answer";
import { ApprovalCard } from "@/components/chat/answer/approval-card";
import { NoEvidence } from "@/components/chat/answer/no-evidence";
import { YourRequests } from "@/components/library/your-requests";
import { GroupsTable } from "@/components/admin/people/groups-table";
import { InviteDialog } from "@/components/admin/people/invite-dialog";
import type { ClosestDocument } from "@/lib/contracts/chat";
import type { OwnRequest } from "@/lib/contracts/document-requests";
import type { PeopleRowActions } from "@/components/admin/people/people-table";
import { PeopleView } from "@/components/admin/people/people-view";
import { GenerationCard } from "@/components/admin/sources/generation-card";
import { SourcesView } from "@/components/admin/sources/sources-view";
import { UploadDialog } from "@/components/admin/sources/upload-dialog";
import { ProofStage } from "@/components/auth/proof-stage";
import { LibraryBody } from "@/components/library/library-body";
import type { PaletteTab } from "@/components/search/palette-view";
import { PageProblem } from "@/components/auth/page-problem";
import { SearchDialog, SearchTypoLine } from "@/components/search/search-dialog";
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
  PastGenerationView,
  PersonRowView,
  SourceCounts,
  SourceRowView,
  UploadFileView,
} from "@/lib/contracts/admin-manage-view";
import { INVITE_WORKS } from "@/lib/contracts/people";

import { ConnectorSamples } from "./connector-samples";
import { ActivitySamples, DraftCheckSamples, OverviewSamples, ToFixSamples } from "./insights-samples";
import { EvalsSamples } from "./evals-samples";
import { ChatFileSamples } from "./chat-file-samples";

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
    text: "Every eligible parent receives 18 weeks of fully paid parental leave per child, at 100% of base salary.",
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
  reviewBy: "1 Sep 2026",
  reviewOverdue: true,
  readableBy: { label: "Everyone", everyone: true },
  owner: "HR",
  fileName: "parental-leave-policy.md",
  sections: [
    {
      heading: "Paid Leave Duration",
      text: "Every eligible parent receives 18 weeks of fully paid parental leave per child, at 100% of base salary.\n\nLeave starts on the date of birth or placement and can be taken in one block or in two parts within the first year.",
      marks: [{ start: 31, end: 103, citation: 1 }],
    },
    {
      heading: "Eligibility",
      text: "Employees become eligible after six months of continuous service. Leave is in addition to annual leave and sick leave.",
      marks: [{ start: 0, end: 118, citation: 2 }],
    },
  ],
};

const OWN_REQUESTS: OwnRequest[] = [
  { id: "dr-1", question: "Can contractors take parental leave?", status: "answered", createdAt: Date.UTC(2026, 9, 6), resolvedAt: Date.UTC(2026, 9, 8), unseen: true, followUpIn: null, messageId: null, scopeDocumentId: null },
  { id: "dr-2", question: "What is the per diem for travel to Lagos, and does it change when the client pays for the hotel?", status: "open", createdAt: Date.UTC(2026, 9, 7), resolvedAt: null, unseen: false, followUpIn: null, messageId: null, scopeDocumentId: null },
  { id: "dr-3", question: "Executive bonus plan", status: "declined", createdAt: Date.UTC(2026, 9, 1), resolvedAt: Date.UTC(2026, 9, 5), unseen: false, followUpIn: null, messageId: null, scopeDocumentId: null },
];
const CLOSEST: ClosestDocument[] = [
  { documentId: "bw_hr_hybrid_and_remote_work_policy", title: "Hybrid and Remote Work Policy", section: "Anchor Days and Office Attendance" },
  { documentId: "bw_hr_employee_handbook", title: "Employee Handbook", section: "Where we work" },
  { documentId: "bw_hr_new_hire_onboarding_guide", title: "New Hire Onboarding Guide", section: "Your first week" },
];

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
      text: "Every eligible parent receives 18 weeks of fully paid leave.",
      matches: [[54, 59]],
    },
    passage: {
      text: "Every eligible parent receives 18 weeks of fully paid leave.\n\n| Weeks | Pay |\n| --- | --- |\n| 1 to 18 | Full |\n| 19 to 26 | Unpaid leave |",
      matches: [[54, 59], [131, 136]],
    },
  },
  { id: "d4", title: "Leave Overview", titleMatches: [[0, 5]], department: "HR", section: null, snippet: null, passage: null },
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
  answerModel: "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
  embeddingModel: "@cf/baai/bge-m3",
  rerankerModel: "@cf/baai/bge-reranker-base",
  retrieval: "Hybrid, keyword and vector",
  passagesPerAnswer: 8,
  rerankFloor: 0.035,
  activeGeneration: "g-c305cf57",
  configVersion: "real-stack|300/30|0.70/0.30|emb-@cf/baai/bge-m3|kw6|kr3|cb0.05|rr20|@cf/baai/bge-reranker-base|floor0.035|top8|tc4|fts-stopword-or-v1",
};

// The rows mapAdminSettings can produce. None is `connectable`, as in the demo: a connectable one reads its own state
// from Brain (connector-samples.tsx shows those).
const CONNECTORS: SettingsConnector[] = [
  { id: "uploads", name: "Uploads", description: "Add files in Sources · 65 documents", status: "active" },
  { id: "support-desk", name: "Support desk", description: "Creates tickets, each one needs your approval", status: "revoked" },
  { id: "github", name: "GitHub", description: "Bring in files from a repository. They go live once you promote them in Sources.", status: "not_connected" },
  {
    id: "google-drive",
    name: "Google Drive",
    description: "Keep documents from shared folders up to date",
    status: "not_connected",
  },
  {
    id: "chat-files",
    name: "Files in chats",
    description: "People can ask about a file of their own. Only they can see it, for up to 24 hours. Each person can add 20 a day.",
    status: "on",
  },
  {
    id: "connected-apps",
    name: "Claude and ChatGPT",
    description: "People connect their own account and read only what they can read here. The text of documents they open goes to that app's company.",
    status: "off",
  },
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
  summary: "Embedding 640 of 1412 chunks · 31 documents",
};

const PAST_GENERATIONS: PastGenerationView[] = [
  { id: "g-1", liveLabel: "Live 1 Sep 2026 to 6 Oct 2026", emptied: false, documents: 60, chunks: 1290, promotedBy: "Jordan Ellis", comesBack: 0, readersChanged: 0 },
];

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
    dates: { effectiveDate: "2026-03-01", reviewBy: "2026-09-01" },
    reviewOverdue: true,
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
    dates: { effectiveDate: null, reviewBy: null },
    reviewOverdue: false,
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
  { id: "i1", email: "new.hire@brightwell.example", role: "Standard", department: "Sales", expiresLabel: "Expires 19 Dec 2026", expiresSoon: true, createdBy: "Jordan Ellis" },
];

const PEOPLE_ACTIONS: PeopleRowActions = {
  onViewAs: noop,
  onRoleChange: noop,
  onEditAccess: noop,
  onRemove: noop,
  onErase: noop,
  onReenable: noop,
  onResetLink: noop,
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
  // Long enough to wrap: the words stop near 75 characters and the small table lines up with them.
  {
    text: "Relay Premium is billed **per seat, per year** [1], and the price on the order form is the one that counts for the whole term, whatever the exchange rate does after the customer signs. Both plans, before tax:",
    citations: [1],
  },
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

/** A wide table takes the whole column, past the words above it. */
const WIDE_TABLE_ANSWER = [
  {
    text: "The two plans differ in more than price: billing, support hours and where the data lives all depend on which one the customer signs for [2].",
    citations: [2],
  },
  {
    text: [
      "| Plan | Billing | Minimum term | Support hours | First response | Renewal notice | Data region |",
      "|---|---|---|---|---|---|---|",
      "| Relay Basic | Yearly, in advance | 12 months | Weekdays, 9 to 5 | Next business day | 30 days | Canada or Ireland |",
      "| Relay Premium | Yearly or quarterly | 12 months | Every day, all hours | 2 hours | 60 days | Canada, Ireland or US |",
    ].join("\n"),
    citations: [2],
  },
];

const HEADCOUNT_ROWS = [
  "department: engineering; office: Denver; headcount: 92; open_roles: 6",
  "department: engineering; office: Dublin; headcount: 70; open_roles: 5",
  "department: engineering; office: Toronto; headcount: 28; open_roles: 2",
];
const HEADCOUNT = { retrieval: { results: [{ citationLabel: "[1]", text: HEADCOUNT_ROWS.join("\n") }] } };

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
              { text: "You get 18 weeks of fully paid parental leave per child, at 100% of base salary.", citations: [1] },
              { text: "You're eligible after six months of continuous service.", citations: [2] },
            ]}
          />
          <SourcesRow
            sources={[
              { n: 1, document: "Parental Leave Policy", section: "Paid Leave Duration" },
              { n: 2, document: "Parental Leave Policy", section: "Eligibility" },
            ]}
          />
          <SourcesRow
            sources={[
              { n: 1, document: "Employee Handbook", section: "Eligibility" },
              { n: 2, document: "You can't read this source any more", section: "", hidden: true },
              { n: 3, document: "You can't read this source any more", section: "", hidden: true },
            ]}
          />
          <SourceChanged disabled={false} documents={["Parental Leave Policy"]} onAskAgain={noop} />
          <SourceChanged disabled documents={["Parental Leave Policy", "Employee Handbook", "Travel Policy"]} onAskAgain={noop} />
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
          onRetry={noop}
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
          dates={{ effectiveDate: "2026-03-01", reviewBy: null }}
          datesNeeded={[{ name: "travel-policy-2026.md", effectiveDate: "2025-01-01", reviewBy: "2026-01-01" }]}
          files={UPLOAD_FILES}
          onAnswerDates={noop}
          onCancel={() => setUpload(false)}
          onDatesChange={noop}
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
          state={invite === "form" ? { status: "form" } : { status: "done", link: "https://brain.brightwell.example/invite/7f3c", note: INVITE_WORKS }}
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
          <div className="flex max-w-[720px] flex-col gap-8">
            <AnswerText paragraphs={MARKDOWN_ANSWER} />
            <AnswerText paragraphs={WIDE_TABLE_ANSWER} />
            {/* Spreadsheet rows as they're quoted: one alone, then neighbours of one shape. */}
            <RecordAnswerText answer={HEADCOUNT} paragraphs={[{ text: `${HEADCOUNT_ROWS[1]} [1]`, citations: [1] }]} />
            <RecordAnswerText answer={HEADCOUNT} paragraphs={HEADCOUNT_ROWS.map((row) => ({ text: `${row} [1]`, citations: [1] }))} />
          </div>
        </CitationLinkProvider>
      </Group>

      <Group title="A page that couldn't load">
        <PageProblem message="Couldn't load the Library." signedOut />
        <PageProblem message="Couldn't load the Library." signedOut={false} />
      </Group>
      <Group title="Search, a typo">
        <Sample name="corrected">
          <SearchTypoLine typo={{ kind: "corrected", query: "expense", onChoose: noop }} />
        </Sample>
        <Sample name="suggested">
          <SearchTypoLine typo={{ kind: "suggested", query: "parental leave", onChoose: noop }} />
        </Sample>
      </Group>

      <Group title="A file in a chat">
        <ChatFileSamples />
      </Group>

      <Group title="Status line">
        <Sample name="reading a file">
          <StatusLine live={{ ...EMPTY_LIVE_TURN, seq: 2, step: "file" }} startedAt={null} />
        </Sample>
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
        <NoEvidence documentsSearched={148} latencyMs={620} onEdit={noop} onOpenClosest={noop} onRequest={noop} onSearch={noop} requested={false} />
        <NoEvidence closest={CLOSEST} documentsSearched={148} latencyMs={620} onEdit={noop} onOpenClosest={noop} onRequest={noop} onSearch={noop} requested={false} />
        <NoEvidence documentsSearched={148} latencyMs={620} onEdit={noop} onOpenClosest={noop} onRequest={noop} onSearch={noop} requested />
        <NoEvidence documentsSearched={148} latencyMs={620} onEdit={noop} onOpenClosest={noop} onRequest={noop} onSearch={noop} outcome={{ outcome: "answered", refusedAgain: false }} requested={false} />
        <NoEvidence documentsSearched={148} latencyMs={620} onEdit={noop} onOpenClosest={noop} onRequest={noop} onSearch={noop} outcome={{ outcome: "declined", refusedAgain: false }} requested={false} />
        <NoEvidence documentsSearched={148} latencyMs={620} onEdit={noop} onOpenClosest={noop} onRequest={noop} onSearch={noop} outcome={{ outcome: "answered", refusedAgain: true }} requested={false} />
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
        <ViewAsBanner onExit={noop} person={{ id: "p1", displayName: "Priya Shah", department: "Support", readableDocuments: 112 }} />
        <RestrictedNote readers="Executives and HR" title="Executive compensation review" />
      </Group>

      <Group title="Library">
        <LibraryBody
          chips={LIBRARY_CHIPS}
          department="All"
          onDepartmentChange={noop}
          onOpen={noop}
          onQueryChange={noop}
          onRequest={noop}
          onSortChange={noop}
          openId={null}
          query=""
          rows={LIBRARY_ROWS}
          sort={{ key: "title", direction: "asc" }}
        />
        <LibraryBody
          chips={LIBRARY_CHIPS}
          department="HR"
          onDepartmentChange={noop}
          onOpen={noop}
          onQueryChange={noop}
          onRequest={noop}
          onSortChange={noop}
          openId={null}
          query="sabbatical"
          rows={[]}
          sort={{ key: "title", direction: "asc" }}
        />
        <YourRequests keptFor={6} onAskAgain={noop} requests={OWN_REQUESTS} />
        <YourRequests keptFor={null} onAskAgain={noop} requests={[]} />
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
        <OverviewSamples />
      </Group>

      <Group title="Admin to fix">
        <ToFixSamples />
        <DraftCheckSamples />
      </Group>

      <Group title="Admin evals">
        <EvalsSamples />
      </Group>

      <Group title="Admin activity">
        <ActivitySamples />
      </Group>

      <Group title="Admin sources">
        <SourcesView
          active={ACTIVE_GEN}
          busy={false}
          counts={SOURCE_COUNTS}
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
          pastGenerations={PAST_GENERATIONS}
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
            onRollback={noop}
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
            onRollback={noop}
          />
        </div>
      </Group>

      <Group title="Admin people">
        <PeopleView
          actions={PEOPLE_ACTIONS}
          adminCount={4}
          filter="all"
          headline="147 people can sign in"
          note="4 admins · 1 invite waiting, expires 19 Dec 2026"
          onFilterChange={noop}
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
        <Sample name="admin, workspace with one feature on">
          <div className={DIALOG_PANEL} style={{ height: SETTINGS_WINDOW.height }}>
            <SettingsPanel
              account={ADMIN_ACCOUNT}
              config={MODEL_CONFIG}
              chats={{ months: 12, wouldDelete: { 12: { chats: 0, requests: 0 }, 6: { chats: 4, requests: 1 }, 3: { chats: 9, requests: 2 } } }}
              connectors={CONNECTORS}
              initialSection="workspace"
              isAdmin
              onClose={noop}
              onSaveWorkspace={async () => null}
              onSetChatFiles={async () => null}
              onSetChatRetention={async () => null}
              onSetConnectedApps={async () => null}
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
        <ConnectorSamples />
        <Sample name="member, account">
          <div className={DIALOG_PANEL} style={{ height: SETTINGS_WINDOW.height }}>
            <SettingsPanel account={ACCOUNT} initialSection="account" isAdmin={false} onClose={noop} onSignOut={noop} />
          </div>
        </Sample>
      </Group>

      <Group title="Dialogs and overlays">
        <ShellDialogs />
        <div className="rounded-2xl bg-background p-2">
          <ProofStage sample />
        </div>
      </Group>
    </div>
  );
}
