import type { ReactNode } from "react";

import type { SuggestionView } from "@/lib/contracts/chat-view";
import { NavLink } from "@/components/shell/nav-link";
import { useShell } from "@/components/shell/shell-context";
import { CompanyName } from "@/components/shell/workspace-branding";
import { ADMIN_ADDS } from "@/lib/empty-library";

import { plural } from "./format";
import { StarterQuestions } from "./starter-questions";

function PageLink({ href, children }: { href: string; children: ReactNode }) {
  const { navigate } = useShell();
  return (
    <NavLink
      className="ub-ring rounded-xs text-foreground underline decoration-border-strong underline-offset-4 transition-colors duration-(--app-dur-tone) hover:decoration-foreground"
      href={href}
      onNavigate={navigate}
    >
      {children}
    </NavLink>
  );
}

function NothingToRead() {
  const { documentsLive, identity } = useShell();
  const sources = <PageLink href="/admin/sources">Sources</PageLink>;
  if (identity?.isAdmin && documentsLive) {
    return <>None of the live documents are shared with you. Change who can read them in {sources}.</>;
  }
  return <>There are no documents you can read yet. {identity?.isAdmin ? <>Add some in {sources}.</> : ADMIN_ADDS}</>;
}

export function EmptyState({
  composer,
  documents,
  suggestions,
  idle = true,
  onPick,
}: {
  composer: ReactNode;
  /** How many documents the asker can read, when that's known: named and linked to the Library. With none, who adds them. */
  documents?: number;
  /** Every starter question the asker can be offered; four show at a time. */
  suggestions: SuggestionView[];
  /** Nothing is typed: the questions may turn over by themselves. */
  idle?: boolean;
  onPick: (question: string) => void;
}) {
  return (
    <div className="pt-44">
      <h1 className="m-0 text-3xl leading-10 font-semibold tracking-[-0.02em] text-foreground max-sm:wrap-anywhere">Ask about <CompanyName /></h1>
      <p className="m-0 mt-1 text-[15px] leading-6 text-foreground-3">
        {documents !== 0 ? (
          <>
            Answers come from the{" "}
            {documents ? <PageLink href="/library">{plural(documents, "document", "documents")}</PageLink> : "documents"} you
            can read, with citations.
          </>
        ) : (
          <NothingToRead />
        )}
      </p>
      <div className="mt-7">{composer}</div>
      <div className="mt-6">
        <StarterQuestions idle={idle} onPick={onPick} pool={suggestions} />
      </div>
    </div>
  );
}
