"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { requestDocumentByQuestionAction } from "@/app/library-actions";
import { DocumentPanel } from "@/components/chat/evidence/document-panel";
import { markPagesChanged } from "@/components/shell/page-freshness";
import { useShell } from "@/components/shell/shell-context";
import type { LibraryDocument } from "@/lib/contracts/library";
import { buildChips, filterDocuments, toRows } from "@/lib/library/mappers";

import { LibraryBody } from "./library-body";

export function LibraryClient({
  documents,
  loading = false,
}: {
  documents: LibraryDocument[];
  loading?: boolean;
}) {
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

  // The open document lives in the URL, so a reload or a copied link comes back to it. The skeleton leaves the URL
  // alone: it names the document the page will open.
  useEffect(() => {
    if (loading) return;
    const params = new URLSearchParams(window.location.search);
    if (openId) params.set("doc", openId);
    else params.delete("doc");
    const next = params.toString();
    const target = `${window.location.pathname}${next ? `?${next}` : ""}`;
    if (target !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(null, "", target);
    }
  }, [loading, openId]);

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
            markPagesChanged();
            setRequestedQueries((current) => new Set(current).add(question.trim()));
          }
        }}
        openId={openId}
        query={query}
        requestError={failedQuery !== null && failedQuery === query.trim()}
        requested={requestedQueries.has(query.trim())}
        rows={rows}
      />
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
