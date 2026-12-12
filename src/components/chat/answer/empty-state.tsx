import type { ReactNode } from "react";

import { Suggestion, Suggestions } from "@/components/ai-elements/suggestion";
import type { SuggestionView } from "@/lib/contracts/chat-view";
import { useWorkspaceBranding } from "@/components/shell/workspace-branding";

export function EmptyState({
  composer,
  suggestions,
  onPick,
}: {
  composer: ReactNode;
  suggestions: SuggestionView[];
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
      <SuggestionList className="mt-6" onPick={onPick} suggestions={suggestions} />
    </div>
  );
}

/** Starter questions; picking one fills the composer. */
export function SuggestionList({
  suggestions,
  onPick,
  className,
}: {
  suggestions: SuggestionView[];
  onPick: (question: string) => void;
  className?: string;
}) {
  return (
    <Suggestions className={className}>
      {suggestions.map((suggestion) => (
        <Suggestion
          className="ub-ring group flex h-11 w-full justify-start gap-4 rounded-lg px-3 text-left font-normal whitespace-normal duration-[120ms] hover:bg-fill"
          key={suggestion.question}
          onClick={onPick}
          suggestion={suggestion.question}
          variant="ghost"
        >
          <span className="flex-1 truncate text-base leading-5 text-foreground-3 group-hover:text-foreground">
            {suggestion.question}
          </span>
          <span className="shrink-0 text-xs leading-4 text-muted-foreground">{suggestion.department}</span>
        </Suggestion>
      ))}
    </Suggestions>
  );
}
