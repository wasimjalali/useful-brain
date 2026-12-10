"use client";

import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <Empty className="min-h-screen gap-4 rounded-none px-6 py-0">
      <EmptyHeader className="max-w-none gap-4">
        <EmptyTitle className="text-xl leading-7 font-semibold text-foreground">
          <h1>Something went wrong</h1>
        </EmptyTitle>
        <EmptyDescription className="max-w-md text-base leading-5 text-wrap text-foreground-3">
          {error.message || "The workspace hit an unexpected error. Try again."}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="max-w-none">
        <button className="btn btn-primary h-10 px-4 text-base leading-5" onClick={reset} type="button">
          Try again
        </button>
      </EmptyContent>
    </Empty>
  );
}
