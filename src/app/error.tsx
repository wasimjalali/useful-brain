"use client";

import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Button } from "@/ui/button";

/**
 * The last resort when a page crashes. It never shows the error's own words, which can carry internals; the digest
 * Next attaches is what to quote when reporting it. Reload starts the page over, which clears what a retry of the
 * same render wouldn't.
 */
export default function Error({ error }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <Empty className="min-h-screen gap-4 rounded-none px-6 py-0">
      <EmptyHeader className="max-w-none gap-4">
        <EmptyTitle className="text-xl leading-7 font-semibold text-foreground">
          <h1>Something went wrong</h1>
        </EmptyTitle>
        <EmptyDescription className="max-w-md text-base leading-5 text-wrap text-foreground-3">
          This page hit an error. Reload to try again.
        </EmptyDescription>
        {error.digest ? (
          <p className="font-mono text-xs leading-4 text-muted-foreground">Error {error.digest}</p>
        ) : null}
      </EmptyHeader>
      <EmptyContent className="max-w-none">
        <Button onClick={() => window.location.reload()} variant="primary">
          Reload
        </Button>
      </EmptyContent>
    </Empty>
  );
}
