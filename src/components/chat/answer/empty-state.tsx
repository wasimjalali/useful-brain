import type { ReactNode } from "react";

import type { SuggestionView } from "@/lib/contracts/chat-view";
import { useWorkspaceBranding } from "@/components/shell/workspace-branding";

import { StarterQuestions } from "./starter-questions";

export function EmptyState({
  composer,
  suggestions,
  idle = true,
  onPick,
}: {
  composer: ReactNode;
  /** Every starter question the asker can be offered; four show at a time. */
  suggestions: SuggestionView[];
  /** Nothing is typed: the questions may turn over by themselves. */
  idle?: boolean;
  onPick: (question: string) => void;
}) {
  const { companyName } = useWorkspaceBranding();
  return (
    <div className="pt-44">
      <h1 className="m-0 text-2xl font-semibold leading-8 text-foreground">Ask about {companyName}</h1>
      <p className="m-0 mt-1.5 text-[15px] leading-6 text-foreground-3">
        Every answer cites the documents you can read.
      </p>
      <div className="mt-7">{composer}</div>
      <div className="mt-6">
        <StarterQuestions idle={idle} onPick={onPick} pool={suggestions} />
      </div>
    </div>
  );
}
