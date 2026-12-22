"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { markOutcomesSeenAction, requestDocumentByQuestionAction } from "@/app/library-actions";
import { NEW_CHAT, writeDraft } from "@/components/chat/drafts";
import { DocumentPanel } from "@/components/chat/evidence/document-panel";
import { useShell } from "@/components/shell/shell-context";
import type { OwnRequest } from "@/lib/contracts/document-requests";
import type { LibraryDocument } from "@/lib/contracts/library";
import { buildChips, filterDocuments, toRows } from "@/lib/library/mappers";
import { Segmented } from "@/ui/segmented";
import { StatusDot } from "@/ui/status";

import { LibraryBody } from "./library-body";
import { YourRequests } from "./your-requests";

type LibraryView = "documents" | "requests";

export function LibraryClient({
  documents,
  requests,
  loading = false,
}: {
  documents: LibraryDocument[];
  /** The person's own document requests, or null when they couldn't load. */
  requests: OwnRequest[] | null;
  loading?: boolean;
}) {
  const shell = useShell();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [query, setQuery] = useState("");
  const [department, setDepartment] = useState("All");
  const [requestedQueries, setRequestedQueries] = useState<ReadonlySet<string>>(new Set());
  const [failedQuery, setFailedQuery] = useState<string | null>(null);

  const matched = useMemo(() => filterDocuments(documents, query), [documents, query]);
  const chips = useMemo(() => buildChips(matched), [matched]);
  // A chip that no longer exists for this query must not leave the table filtered to nothing.
  const activeDepartment = chips.some((chip) => chip.label === department) ? department : "All";
  const rows = useMemo(() => toRows(matched, activeDepartment), [matched, activeDepartment]);

  // The document open in the shared reader beside the list. A link that names one (?doc=<id>) opens it, and so does
  // any later change of the URL's document (the rail's Library link to a bare /library closes it). The loading
  // skeleton opens nothing: the page that replaces it would load the document a second time.
  const urlDoc = loading ? null : searchParams?.get("doc") || null;
  const [openId, setOpenId] = useState<string | null>(urlDoc);
  const [seenUrlDoc, setSeenUrlDoc] = useState(urlDoc);
  if (urlDoc !== seenUrlDoc) {
    setSeenUrlDoc(urlDoc);
    setOpenId(urlDoc);
  }

  // Documents, or Your requests (?view=requests), kept in the URL the same way.
  const urlView: LibraryView = !loading && searchParams?.get("view") === "requests" ? "requests" : "documents";
  const [view, setView] = useState<LibraryView>(urlView);
  const [seenUrlView, setSeenUrlView] = useState(urlView);
  if (urlView !== seenUrlView) {
    setSeenUrlView(urlView);
    setView(urlView);
  }

  // The newest outcome not seen yet. It's seen once Your requests shows it, and the rail's dot goes with the tab's.
  const { markOutcomesSeen, outcomesSeenThrough } = shell;
  const newest = Math.max(0, ...(requests ?? []).map((request) => (request.unseen ? (request.resolvedAt ?? 0) : 0)));
  const newOutcome = newest > outcomesSeenThrough;
  useEffect(() => {
    if (view !== "requests" || !newOutcome) return;
    markOutcomesSeen(newest);
    void markOutcomesSeenAction(newest).then(
      (result) => {
        // The dot comes back with the next page load: nothing for the person to do.
        if (!result.ok) console.error("outcomes_seen_failed", result.error.code);
      },
      (error: unknown) => console.error("outcomes_seen_failed", error),
    );
  }, [markOutcomesSeen, newOutcome, newest, view]);

  // The open document lives in the URL, so a reload or a copied link comes back to it. The skeleton leaves the URL
  // alone: it names the document the page will open.
  useEffect(() => {
    if (loading) return;
    const params = new URLSearchParams(window.location.search);
    if (openId) params.set("doc", openId);
    else params.delete("doc");
    if (view === "requests") params.set("view", "requests");
    else params.delete("view");
    const next = params.toString();
    const target = `${window.location.pathname}${next ? `?${next}` : ""}`;
    if (target !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(null, "", target);
    }
  }, [loading, openId, view]);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      shell.showToast({ key: "reader-link", text: "Link copied." });
    } catch {
      shell.showToast({ key: "reader-link", text: "Couldn't copy the link." });
    }
  }

  return (
    <>
      <div className="px-12 pt-5">
        <Segmented
          label="Documents or your requests"
          mode="tablist"
          onChange={(value) => {
            setView(value as LibraryView);
            setOpenId(null);
          }}
          options={[
            { value: "documents", label: "Documents" },
            {
              value: "requests",
              label: "Your requests",
              count: requests?.length || undefined,
              icon: newOutcome ? <StatusDot label="New outcome" tone="ink" /> : undefined,
            },
          ]}
          value={view}
        />
      </div>
      {view === "requests" ? (
        <div className="px-12 pt-3 pb-8">
          <YourRequests
            onAskAgain={({ question, followUpIn }) => {
              // A follow-up goes back to its chat: on its own, "And for Dublin?" can't be answered.
              writeDraft(followUpIn ?? NEW_CHAT, question);
              shell.navigate(followUpIn ? `/chat/${encodeURIComponent(followUpIn)}` : "/chat");
            }}
            requests={requests}
          />
        </div>
      ) : (
        <LibraryBody
          chips={chips}
          department={activeDepartment}
          loading={loading}
          onDepartmentChange={setDepartment}
          onOpen={setOpenId}
          onQueryChange={setQuery}
          onRequest={async (question) => {
            const result = await requestDocumentByQuestionAction(question);
            setFailedQuery(result.ok ? null : question.trim());
            if (result.ok) {
              setRequestedQueries((current) => new Set(current).add(question.trim()));
              // Your requests lists it now, and so do an admin's pages.
              router.refresh();
            }
          }}
          openId={openId}
          query={query}
          requestError={failedQuery !== null && failedQuery === query.trim()}
          requested={requestedQueries.has(query.trim())}
          rows={rows}
        />
      )}
      {/* Keyed by the document: a new row starts a new load, and the panel registers again, so closing it returns
          focus to the row that opened it (the shell remembers the opener when a panel registers). */}
      {openId ? (
        <DocumentPanel
          documentId={openId}
          key={openId}
          onClose={() => setOpenId(null)}
          onCopyLink={() => void copyLink()}
          title={documents.find((document) => document.id === openId)?.title ?? ""}
        />
      ) : null}
    </>
  );
}
