"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { loadDocumentAction } from "@/app/chat-actions";
import { readerFromDocument } from "@/components/chat/answer-view";
import { ShellPanel, useShell } from "@/components/shell/shell-context";
import type { ReaderDocumentView } from "@/lib/contracts/chat-view";

import { DocumentReader } from "./document-reader";
import { ReaderIndex, retrievalModeLabel } from "./reader-index";

type Loaded =
  | { status: "loading" }
  | { status: "ready"; view: ReaderDocumentView }
  | { status: "missing" | "failed" };

/** The reader's body while the document loads: the title the caller knows, nothing else yet. */
function placeholder(title: string): ReaderDocumentView {
  return { title, version: "", effective: "", readableBy: { label: "", everyone: false }, owner: "", sections: [] };
}

/**
 * One document in the reader beside a page such as Sources: loads it with the viewer's own read rights, so a
 * document they can't read says it isn't available. Key it by the document id: a new id starts a new load.
 */
export function DocumentPanel({
  documentId,
  title,
  onClose,
}: {
  documentId: string;
  /** Shown while the document loads. */
  title: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const shell = useShell();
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

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      shell.showToast({ key: "reader-link", text: "Link copied." });
    } catch {
      shell.showToast({ key: "reader-link", text: "Couldn't copy the link." });
    }
  }

  // Expanded only while the panel is docked: a sheet on a narrow window has no room for the details column.
  const isExpanded = expanded && shell.panelDocked;
  return (
    <ShellPanel expanded={isExpanded} label="Document" onClose={onClose} open>
      <DocumentReader
        activeN={null}
        adminDetails={
          shell.identity?.isAdmin ? (
            <ReaderIndex documentId={documentId} retrievalMode={retrievalModeLabel(shell.retrievalMode)} />
          ) : undefined
        }
        doc={loaded.status === "ready" ? loaded.view : placeholder(title)}
        expanded={isExpanded}
        loading={loaded.status === "loading"}
        onAsk={() => router.push(`/chat?scope=${encodeURIComponent(documentId)}`)}
        onClose={onClose}
        onCopyLink={() => void copyLink()}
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
