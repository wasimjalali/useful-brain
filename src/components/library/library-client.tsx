"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { loadDocumentAction } from "@/app/chat-actions";
import { requestDocumentAction } from "@/app/library-actions";
import { readerFromDocument } from "@/components/chat/answer-view";
import { DocumentReader } from "@/components/chat/evidence/document-reader";
import { ReaderIndex, retrievalModeLabel } from "@/components/chat/evidence/reader-index";
import { ShellPanel, useShell } from "@/components/shell/shell-context";
import type { ReaderDocumentView } from "@/lib/contracts/chat-view";
import type { LibraryDocument } from "@/lib/contracts/library";
import { buildChips, filterDocuments, toRows } from "@/lib/library/mappers";

import { LibraryBody } from "./library-body";

type Reader = {
  documentId: string;
  status: "loading" | "ready" | "missing" | "failed";
  view: ReaderDocumentView | null;
  expanded: boolean;
};

const UNAVAILABLE = {
  missing: "This document isn't available",
  failed: "The document could not be loaded",
} as const;

/** The reader's body while the document loads: the title from the list, nothing else yet. */
function placeholder(title: string): ReaderDocumentView {
  return { title, version: "", effective: "", readableBy: { label: "", everyone: false }, owner: "", sections: [] };
}

export function LibraryClient({
  documents,
  loading = false,
}: {
  documents: LibraryDocument[];
  loading?: boolean;
}) {
  const router = useRouter();
  const shell = useShell();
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

  // --- the reader beside the list -------------------------------------------
  // A link that names a document (?doc=<id>) opens it.
  const [linkedId] = useState(() => searchParams?.get("doc") || null);
  const [reader, setReader] = useState<Reader | null>(() =>
    linkedId ? { documentId: linkedId, status: "loading", view: null, expanded: false } : null,
  );
  const readerSeq = useRef(0);

  const fetchDocument = useCallback(async (seq: number, documentId: string) => {
    const result = await loadDocumentAction({ documentId }).catch(() => null);
    if (seq !== readerSeq.current) return;
    setReader((current) => {
      if (!current) return current;
      if (!result || !result.ok) {
        return { ...current, status: result?.error.code === "NOT_FOUND" ? "missing" : "failed" };
      }
      return { ...current, status: "ready", view: readerFromDocument(result.data).view };
    });
  }, []);

  function openDocument(documentId: string) {
    readerSeq.current += 1;
    setReader((current) => ({ documentId, status: "loading", view: null, expanded: current?.expanded ?? false }));
    void fetchDocument(readerSeq.current, documentId);
  }

  // The reader starts loading for a linked document; this fetches it, once.
  const linked = useRef(false);
  useEffect(() => {
    if (linked.current || !linkedId) return;
    linked.current = true;
    readerSeq.current += 1;
    void fetchDocument(readerSeq.current, linkedId);
  }, [fetchDocument, linkedId]);

  // The open document lives in the URL, so a reload or a copied link comes back to it.
  const openId = reader?.documentId ?? null;
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (openId) params.set("doc", openId);
    else params.delete("doc");
    const next = params.toString();
    const target = `${window.location.pathname}${next ? `?${next}` : ""}`;
    if (target !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(null, "", target);
    }
  }, [openId]);

  function closeReader() {
    readerSeq.current += 1;
    setReader(null);
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      shell.showToast({ key: "reader-link", text: "Link copied." });
    } catch {
      shell.showToast({ key: "reader-link", text: "Couldn't copy the link." });
    }
  }

  const titleOf = (documentId: string) => documents.find((document) => document.id === documentId)?.title ?? "";

  return (
    <>
      <LibraryBody
        chips={chips}
        department={activeDepartment}
        loading={loading}
        onDepartmentChange={setDepartment}
        onOpen={(documentId) => {
          if (documentId !== openId) openDocument(documentId);
        }}
        onQueryChange={setQuery}
        onRequest={async (question) => {
          const result = await requestDocumentAction(question);
          setFailedQuery(result.ok ? null : question.trim());
          if (result.ok) {
            setRequestedQueries((current) => new Set(current).add(question.trim()));
          }
        }}
        openId={openId}
        query={query}
        requestError={failedQuery !== null && failedQuery === query.trim()}
        requested={requestedQueries.has(query.trim())}
        rows={rows}
      />
      {/* Keyed by the document, so the panel registers again for each row it opens and closing returns focus to
          the row that opened it (the shell remembers the opener when a panel registers). */}
      <ShellPanel
        expanded={reader?.expanded ?? false}
        key={reader?.documentId ?? ""}
        label="Document"
        onClose={closeReader}
        open={reader !== null}
      >
        {reader ? (
          <DocumentReader
            activeN={null}
            adminDetails={
              shell.identity?.isAdmin ? (
                <ReaderIndex documentId={reader.documentId} retrievalMode={retrievalModeLabel(shell.retrievalMode)} />
              ) : undefined
            }
            doc={reader.view ?? placeholder(titleOf(reader.documentId))}
            expanded={reader.expanded}
            loading={reader.status === "loading"}
            onAsk={() => router.push(`/chat?scope=${encodeURIComponent(reader.documentId)}`)}
            onClose={closeReader}
            onCopyLink={() => void copyLink()}
            onExpandedChange={
              shell.panelDocked
                ? (expanded) => setReader((current) => (current ? { ...current, expanded } : current))
                : undefined
            }
            unavailable={reader.status === "missing" || reader.status === "failed" ? UNAVAILABLE[reader.status] : undefined}
          />
        ) : null}
      </ShellPanel>
    </>
  );
}
