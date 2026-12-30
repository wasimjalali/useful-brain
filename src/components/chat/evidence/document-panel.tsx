"use client";

import { useEffect, useState } from "react";

import { loadDocumentAction } from "@/app/chat-actions";
import { SESSION_ENDED, SIGN_IN } from "@/components/auth/sign-in-again";
import { retrievalModeLabel } from "@/components/chat/answer-view";
// Late: the reader brings the Markdown renderer, which a page with no open document doesn't need.
import { DocumentReader, ReaderIndex } from "@/components/chat/late-parts";
import { readerFromDocument } from "@/components/chat/reader-view";
import { ShellPanel, useShell } from "@/components/shell/shell-context";
import type { ReaderDocumentView } from "@/lib/contracts/chat-view";
import type { DraftDocumentResponse } from "@/lib/contracts/sources";
import type { ActionResult } from "@/lib/rag/app-errors";

type Loaded =
  | { status: "loading" }
  | { status: "ready"; view: ReaderDocumentView }
  | { status: "missing" | "failed" | "signed_out" | "readers_only" };

const UNAVAILABLE = {
  missing: "This document isn't available",
  failed: "The document could not be loaded",
  signed_out: SESSION_ENDED,
  readers_only: "The text is only shown to this file's readers",
};

/** The reader's body while the document loads: the title the caller knows, nothing else yet. */
function placeholder(title: string): ReaderDocumentView {
  return {
    title,
    version: "",
    effective: "",
    reviewBy: "",
    reviewOverdue: false,
    readableBy: { label: "", everyone: false },
    owner: "",
    fileName: "",
    sections: [],
  };
}

/**
 * One document in the reader beside a page such as Sources: loads it with the viewer's own read rights, so a
 * document they can't read says it isn't available. Key it by the document id: a new id starts a new load. It offers
 * Copy link only when given `onCopyLink`: a page whose URL reopens the document (the Library's ?doc=) passes one.
 * Given `readDraft`, it shows a file as the open draft holds it; chat can't answer from that, so there's no Ask.
 */
export function DocumentPanel({
  documentId,
  title,
  onClose,
  onCopyLink,
  readDraft,
  opener,
  section,
}: {
  documentId: string;
  /** Shown while the document loads. */
  title: string;
  onClose: () => void;
  onCopyLink?: () => void;
  /** Reads the draft's copy instead of the live one. A new function reads again, so keep the same one while it's open. */
  readDraft?: () => Promise<ActionResult<DraftDocumentResponse>>;
  opener?: () => HTMLElement | null;
  /** A heading to open at, such as the one a Library search matched. */
  section?: string | null;
}) {
  const shell = useShell();
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const [expanded, setExpanded] = useState(false);
  // Bumped by Retry to read the document again.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    const read = async (): Promise<ActionResult<DraftDocumentResponse>> => {
      if (readDraft) return readDraft();
      const live = await loadDocumentAction({ documentId });
      return live.ok ? { ok: true, data: { readable: true, document: live.data } } : live;
    };
    void read()
      .catch(() => null)
      .then((result) => {
        if (!current) return;
        if (result?.ok) {
          setLoaded(
            result.data.readable
              ? { status: "ready", view: readerFromDocument(result.data.document).view }
              : { status: "readers_only" },
          );
        } else {
          const code = result?.error.code;
          setLoaded({ status: code === "NOT_FOUND" ? "missing" : code === "AUTH_REQUIRED" ? "signed_out" : "failed" });
        }
      });
    return () => {
      current = false;
    };
  }, [documentId, readDraft, attempt]);

  function retry() {
    setLoaded({ status: "loading" });
    setAttempt((value) => value + 1);
  }

  // Expanded only while the panel is docked: a sheet on a narrow window has no room for the details column.
  const isExpanded = expanded && shell.panelDocked;
  return (
    <ShellPanel expanded={isExpanded} label="Document" onClose={onClose} open opener={opener}>
      <DocumentReader
        activeN={null}
        adminDetails={
          shell.identity?.isAdmin ? (
            <ReaderIndex
              chunkCount={loaded.status === "ready" ? loaded.view.chunkCount : undefined}
              documentId={documentId}
              retrievalMode={retrievalModeLabel(shell.retrievalMode)}
            />
          ) : undefined
        }
        doc={loaded.status === "ready" ? loaded.view : placeholder(title)}
        expanded={isExpanded}
        loading={loaded.status === "loading"}
        onAsk={readDraft ? undefined : () => shell.navigate(`/chat?scope=${encodeURIComponent(documentId)}`)}
        onClose={onClose}
        onCopyLink={onCopyLink}
        onExpandedChange={shell.panelDocked ? setExpanded : undefined}
        section={section}
        unavailable={loaded.status === "loading" || loaded.status === "ready" ? undefined : UNAVAILABLE[loaded.status]}
        unavailableAction={
          loaded.status === "signed_out" ? SIGN_IN : loaded.status === "failed" ? { label: "Retry", onClick: retry } : undefined
        }
      />
    </ShellPanel>
  );
}
