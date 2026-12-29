import type { ReactNode } from "react";

import type { SuggestionView } from "@/lib/contracts/chat-view";
import { NavLink } from "@/components/shell/nav-link";
import { useShell } from "@/components/shell/shell-context";
import { useWorkspaceBranding } from "@/components/shell/workspace-branding";

import { plural } from "./format";
import { StarterQuestions } from "./starter-questions";

function LibraryLink({ documents }: { documents: number }) {
  const { navigate } = useShell();
  return (
    <NavLink
      className="ub-ring rounded-xs text-foreground underline decoration-border-strong underline-offset-4 transition-colors duration-(--app-dur-tone) hover:decoration-foreground"
      href="/library"
      onNavigate={navigate}
    >
      {plural(documents, "document", "documents")}
    </NavLink>
  );
}

export function EmptyState({
  composer,
  documents = 0,
  suggestions,
  idle = true,
  onPick,
}: {
  composer: ReactNode;
  /** How many documents the asker can read, when that's known: named and linked to the Library. */
  documents?: number;
  /** Every starter question the asker can be offered; four show at a time. */
  suggestions: SuggestionView[];
  /** Nothing is typed: the questions may turn over by themselves. */
  idle?: boolean;
  onPick: (question: string) => void;
}) {
  const { companyName } = useWorkspaceBranding();
  return (
    <div className="pt-44">
      <h1 className="m-0 text-3xl leading-10 font-semibold tracking-[-0.02em] text-foreground max-sm:text-lg max-sm:leading-6 max-sm:wrap-anywhere">Ask about {companyName}</h1>
      <p className="m-0 mt-1 text-[15px] leading-6 text-foreground-3">
        Answers come from the{" "}
        {documents > 0 ? (
          <LibraryLink documents={documents} />
        ) : (
          "documents"
        )}{" "}
        you can read, with citations.
      </p>
      <div className="mt-7">{composer}</div>
      <div className="mt-6">
        <StarterQuestions idle={idle} onPick={onPick} pool={suggestions} />
      </div>
    </div>
  );
}
