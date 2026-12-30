"use client";

import { lazy, Suspense, useState, type ComponentProps, type ComponentType } from "react";

import { fetchRemend } from "../markdown/streamdown-remend";
import { fetchApprovalCard } from "./answer/late-approval-card";
import { fetchNoEvidence } from "./answer/late-no-evidence";
import { loadQuoteCard } from "./answer/late-quote-card";
import type { AssistantTurn as AssistantTurnType, LiveAnswer as LiveAnswerType } from "./conversation-turn";
import type { AnswerEvidence as AnswerEvidenceType } from "./evidence/answer-evidence";
import type { DocumentReader as DocumentReaderType } from "./evidence/document-reader";
import type { ReaderIndex as ReaderIndexType } from "./evidence/reader-index";

// A blank chat has no answer and no open panel, so the code that draws them (the Markdown renderer above all) isn't
// in its first load. warmLateParts fetches it once the page is idle, long before a first answer can arrive. A saved
// chat has answers in its first HTML, so its page brings its own AssistantTurn (saved-chat-session.tsx).
//
// Nothing here draws on the server. `typeof window` is a constant in each build, so the server's bundle drops the
// imports behind it instead of carrying a second copy of the renderer for every cold start to parse.

function browserOnly(): never {
  throw new Error("A late part of the chat was drawn on the server. Import it directly there.");
}

/**
 * A component whose code arrives after the page. Once it has, it renders directly: React.lazy would suspend on its
 * first render even with the module cached, and flash the fallback. A failed load goes to the nearest error boundary,
 * and the next mount tries again (React.lazy keeps a rejected import for good).
 */
function latePart<P extends object>(load: () => Promise<ComponentType<P>>) {
  let ready: ComponentType<P> | null = null;
  const fetchPart = async () => {
    ready = await load();
    return { default: ready };
  };
  const fresh = () =>
    lazy(() =>
      fetchPart().catch((error: unknown) => {
        pending = fresh();
        throw error;
      }),
    );
  let pending = fresh();

  function LatePart(props: P) {
    const [Part] = useState<ComponentType<P>>(() => ready ?? (pending as unknown as ComponentType<P>));
    return (
      <Suspense
        fallback={
          <p className="m-0 px-5 py-4 text-[13px] text-foreground-3" role="status">
            Loading
          </p>
        }
      >
        <Part {...props} />
      </Suspense>
    );
  }
  return [LatePart, fetchPart] as const;
}

export const [AssistantTurn, fetchAssistantTurn] = latePart<ComponentProps<typeof AssistantTurnType>>(async () =>
  (typeof window === "undefined" ? browserOnly() : import("./conversation-turn")).then((mod) => mod.AssistantTurn),
);
export const [LiveAnswer, fetchLiveAnswer] = latePart<ComponentProps<typeof LiveAnswerType>>(async () =>
  (typeof window === "undefined" ? browserOnly() : import("./conversation-turn")).then((mod) => mod.LiveAnswer),
);
export const [AnswerEvidence, fetchAnswerEvidence] = latePart<ComponentProps<typeof AnswerEvidenceType>>(async () =>
  (typeof window === "undefined" ? browserOnly() : import("./evidence/answer-evidence")).then((mod) => mod.AnswerEvidence),
);
export const [DocumentReader, fetchDocumentReader] = latePart<ComponentProps<typeof DocumentReaderType>>(async () =>
  (typeof window === "undefined" ? browserOnly() : import("./evidence/document-reader")).then((mod) => mod.DocumentReader),
);
export const [ReaderIndex, fetchReaderIndex] = latePart<ComponentProps<typeof ReaderIndexType>>(async () =>
  (typeof window === "undefined" ? browserOnly() : import("./evidence/reader-index")).then((mod) => mod.ReaderIndex),
);

/** Fetches every late part. A head start only: if it fails, the part loads again when it's first shown (remend: at the next chat or Library mount). */
export async function warmLateParts(): Promise<void> {
  try {
    await Promise.all([
      fetchAssistantTurn(),
      fetchLiveAnswer(),
      fetchAnswerEvidence(),
      fetchDocumentReader(),
      fetchReaderIndex(),
      // Used by Copy (chat-view.tsx).
      import("./answer-copy"),
      fetchApprovalCard(),
      fetchNoEvidence(),
      loadQuoteCard(),
      // Finishes the Markdown of an answer still revealing.
      fetchRemend(),
    ]);
  } catch (error) {
    console.warn("Useful Brain: fetching the answer view early failed; it loads again when it's needed.", error);
  }
}
