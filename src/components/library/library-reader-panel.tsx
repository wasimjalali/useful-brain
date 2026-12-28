"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

import { loadDocumentAction } from "@/app/chat-actions";
import { retrievalModeLabel } from "@/components/chat/answer-view";
import { DocumentReader, ReaderIndex } from "@/components/chat/late-parts";
import { readerFromDocument } from "@/components/chat/reader-view";
import { ShellPanel, useShell } from "@/components/shell/shell-context";
import type { ReaderDocumentView } from "@/lib/contracts/chat-view";

type Loaded =
  | { status: "loading" }
  | { status: "ready"; view: ReaderDocumentView }
  | { status: "missing" | "failed" };

const neverSubscribe = () => () => {};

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
 * The Library's document panel. The reader arrives late (see late-parts.tsx), so the Library never loads the
 * Markdown renderer up front; a full load with ?doc= draws it once the browser has hydrated.
 */
export function LibraryReaderPanel({
  documentId,
  title,
  onClose,
  onCopyLink,
}: {
  documentId: string;
  /** Shown while the document loads. */
  title: string;
  onClose: () => void;
  onCopyLink?: () => void;
}) {
  const shell = useShell();
  const hydrated = useSyncExternalStore(neverSubscribe, () => true, () => false);
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let current = true;
    void loadDocumentAction({ documentId })
      .catch(() => null)
      .then((result) => {
        if (!current) return;
        if (result?.ok) setLoaded({ status: "ready", view: readerFromDocument(result.data).view });
        else setLoaded({ status: result?.error.code === "NOT_FOUND" ? "missing" : "failed" });
      });
    return () => {
      current = false;
    };
  }, [documentId]);

  if (!hydrated) return null;

  // Expanded only while the panel is docked: a sheet on a narrow window has no room for the details column.
  const isExpanded = expanded && shell.panelDocked;
  return (
    <ShellPanel expanded={isExpanded} label="Document" onClose={onClose} open>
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
        onAsk={() => shell.navigate(`/chat?scope=${encodeURIComponent(documentId)}`)}
        onClose={onClose}
        onCopyLink={onCopyLink}
        onExpandedChange={shell.panelDocked ? setExpanded : undefined}
        unavailable={
          loaded.status === "missing"
            ? "This document isn't available"
            : loaded.status === "failed"
              ? "The document could not be loaded"
              : undefined
        }
      />
    </ShellPanel>
  );
}
