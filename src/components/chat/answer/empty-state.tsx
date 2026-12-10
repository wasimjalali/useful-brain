import type { ReactNode } from "react";

import type { SuggestionView } from "@/lib/contracts/chat-view";
import { DEFAULT_USEFUL_BRAIN_CONFIG } from "@/lib/useful-brain-config";

export function EmptyState({
  composer,
  suggestions,
  onPick,
}: {
  composer: ReactNode;
  suggestions: SuggestionView[];
  onPick: (question: string) => void;
}) {
  return (
    <div className="pt-12 min-[768px]:pt-44">
      <h1 className="m-0 text-2xl font-semibold leading-8 text-foreground">Ask about {DEFAULT_USEFUL_BRAIN_CONFIG.companyName}</h1>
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
  className = "",
}: {
  suggestions: SuggestionView[];
  onPick: (question: string) => void;
  className?: string;
}) {
  return (
    <ul className={`m-0 flex list-none flex-col p-0 ${className}`}>
      {suggestions.map((suggestion) => (
        <li key={suggestion.question}>
          <button
            className="ub-ring group flex h-11 w-full items-center gap-4 rounded-lg px-3 text-left transition-colors duration-[120ms] hover:bg-fill"
            onClick={() => onPick(suggestion.question)}
            type="button"
          >
            <span className="flex-1 truncate text-base leading-5 text-foreground-3 group-hover:text-foreground">
              {suggestion.question}
            </span>
            <span className="shrink-0 text-xs leading-4 text-muted-foreground">{suggestion.department}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
