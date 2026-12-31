"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { markOutcomesSeenAction, requestDocumentByQuestionAction } from "@/app/library-actions";
import { NEW_CHAT, writeDraft } from "@/components/chat/drafts";
import { DocumentPanel } from "@/components/chat/evidence/document-panel";
import { warmLateParts } from "@/components/chat/late-parts";
import { useShell } from "@/components/shell/shell-context";
import type { OwnRequest } from "@/lib/contracts/document-requests";
import type { LibraryDocument } from "@/lib/contracts/library";
import { buildChips, filterDocuments, toRows } from "@/lib/library/mappers";
import { Segmented } from "@/ui/segmented";
import { StatusDot } from "@/ui/status";

import { LibraryBody } from "./library-body";
import { DEFAULT_LIBRARY_SORT, sortLibraryDocuments, type LibrarySort } from "./library-sort";
import { useContentMatches } from "./use-content-matches";
import { YourRequests } from "./your-requests";

type LibraryView = "documents" | "requests";

export function LibraryClient({
  documents,
  requests,
}: {
  documents: LibraryDocument[];
  /** The person's own document requests, or null when they couldn't load. */
  requests: OwnRequest[] | null;
}) {
  const shell = useShell();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [query, setQuery] = useState("");
  const [department, setDepartment] = useState("All");
  const [sort, setSort] = useState<LibrarySort>(DEFAULT_LIBRARY_SORT);
  const [requestedQueries, setRequestedQueries] = useState<ReadonlySet<string>>(new Set());
  const [failedQuery, setFailedQuery] = useState<string | null>(null);
  const openRowButtonRef = useRef<HTMLButtonElement>(null);

  // The reader's code (the Markdown renderer above all) isn't in the Library's first load; fetch it once idle, as the
  // chat page does, so the first open draws at once.
  useEffect(() => {
    if (window.requestIdleCallback) window.requestIdleCallback(() => void warmLateParts(), { timeout: 2000 });
    else setTimeout(() => void warmLateParts(), 200);
  }, []);

  // Titles and headings match at once; the server's matches by content only ever pick more of the rows held here.
  const content = useContentMatches(query);
  const named = useMemo(() => filterDocuments(documents, query), [documents, query]);
  const inside = useMemo(() => {
    const listed = new Set(named.map((document) => document.id));
    return documents.filter((document) => content.matches.has(document.id) && !listed.has(document.id));
  }, [content.matches, documents, named]);
  const matched = useMemo(() => [...named, ...inside], [named, inside]);
  // The person's order, and the one they picked for this search: null is best match, the server's ranking.
  const [searchSort, setSearchSort] = useState<LibrarySort | null>(null);
  const searched = query.trim() !== "";
  if (!searched && searchSort) setSearchSort(null);
  const bestMatch = searched && !searchSort && content.matches.size > 0;
  const shownSort = bestMatch ? null : ((searched ? searchSort : null) ?? sort);
  const chips = useMemo(() => buildChips(matched), [matched]);
  // A chip that no longer exists for this query must not leave the table filtered to nothing.
  const activeDepartment = chips.some((chip) => chip.label === department) ? department : "All";
  // Best match first, title matches included; what the server didn't rank (a few letters typed) follows. Until its
  // first answer the title matches stand in the person's order. Rows are keyed by document, so focus moves with one.
  const rows = useMemo(() => {
    let ordered = sortLibraryDocuments(matched, shownSort ?? sort);
    if (!shownSort) {
      const rank = new Map([...content.matches.keys()].map((id, index) => [id, index]));
      ordered = ordered.sort((a, b) => (rank.get(a.id) ?? rank.size) - (rank.get(b.id) ?? rank.size));
    }
    return toRows(ordered, activeDepartment).map((row) => {
      const match = content.matches.get(row.id);
      const why = inside.some((document) => document.id === row.id) && match
        ? [match.section, match.snippet?.text].filter(Boolean).join(" · ")
        : "";
      return why ? { ...row, why } : row;
    });
  }, [matched, inside, shownSort, sort, activeDepartment, content.matches]);
  // The heading to open at, when the row was found by what's inside it.
  const [landing, setLanding] = useState<{ id: string; section: string | null } | null>(null);

  // The document open in the shared reader beside the list. A link that names one (?doc=<id>) opens it, and so does
  // any later change of the URL's document (the rail's Library link to a bare /library closes it).
  const urlDoc = searchParams?.get("doc") || null;
  const [openId, setOpenId] = useState<string | null>(urlDoc);
  const [seenUrlDoc, setSeenUrlDoc] = useState(urlDoc);
  if (urlDoc !== seenUrlDoc) {
    setSeenUrlDoc(urlDoc);
    setOpenId(urlDoc);
  }

  // Documents, or Your requests (?view=requests), kept in the URL the same way.
  const urlView: LibraryView = searchParams?.get("view") === "requests" ? "requests" : "documents";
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

  // The open document lives in the URL, so a reload or a copied link comes back to it. While a page is on its way this
  // waits: the write would cancel it.
  const { switching } = shell;
  useEffect(() => {
    if (switching) return;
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
  }, [openId, switching, view]);

  function closeReader() {
    setOpenId(null);
  }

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
      <div className="px-12 pt-5 max-md:px-5">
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
        <div className="px-12 pt-3 pb-8 max-md:px-5">
          <YourRequests
            keptFor={shell.keepChats}
            onAskAgain={({ question, status, followUpIn, messageId, scopeDocumentId, scopeHidden }) => {
              // As in the chat: no wider question is asked unsaid. The next press has what this reads again.
              if (scopeHidden === "unchecked" && status !== "answered") {
                shell.showToast({ key: "document-check", text: "Couldn't check the document this question was about. Try again in a moment.", tone: "error" });
                router.refresh();
                return;
              }
              // A follow-up goes back to its chat: on its own, "And for Dublin?" can't be answered. It names the
              // answer it repeats, so sent unchanged it's read where it was first asked, and Brain picks its documents.
              const about = scopeDocumentId && status !== "answered" ? { id: scopeDocumentId } : undefined;
              // About a document the person can't read now, the saved question couldn't be asked: it's a new one, about all.
              const repeatOf = scopeHidden && status !== "answered" ? null : messageId;
              if (followUpIn) writeDraft(followUpIn, question, repeatOf ?? undefined, about);
              else writeDraft(NEW_CHAT, question);
              // With no chat to go back to (a first question, or a deleted chat), a new one about the same document asks
              // it. Once answered, the answer may be in another document.
              const blank = about ? `/chat?scope=${encodeURIComponent(about.id)}` : "/chat";
              shell.navigate(followUpIn ? `/chat/${encodeURIComponent(followUpIn)}` : blank);
            }}
            requests={requests}
          />
        </div>
      ) : (
        <LibraryBody
          chips={chips}
          department={activeDepartment}
          documentsLive={shell.documentsLive}
          isAdmin={shell.identity?.isAdmin}
          onDepartmentChange={setDepartment}
          onOpen={(id) => {
            const found = rows.find((row) => row.id === id)?.why;
            setLanding({ id, section: found ? (content.matches.get(id)?.section ?? null) : null });
            setOpenId(id);
          }}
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
          onSortChange={searched ? setSearchSort : setSort}
          openId={openId}
          openRowButtonRef={openRowButtonRef}
          query={query}
          requestError={failedQuery !== null && failedQuery === query.trim()}
          requested={requestedQueries.has(query.trim())}
          rows={rows}
          searchError={content.error}
          searching={content.searching}
          onRetrySearch={content.retry}
          sort={shownSort}
        />
      )}
      {/* Keyed by the document: a new row starts a new load, and the panel registers again, so closing it returns
          focus to the row that opened it (the shell remembers the opener when a panel registers). */}
      {openId ? (
        <DocumentPanel
          documentId={openId}
          key={openId}
          onClose={closeReader}
          onCopyLink={() => void copyLink()}
          opener={() => openRowButtonRef.current}
          section={landing?.id === openId ? landing.section : null}
          title={documents.find((document) => document.id === openId)?.title ?? ""}
        />
      ) : null}
    </>
  );
}
