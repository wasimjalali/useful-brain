import type { ReactNode } from "react";

import { ScrollPane } from "@/ui/scroll-pane";

/** Scrolling body for pages that live inside the stage. */
export function PageBody({ children }: { children: ReactNode }) {
  return (
    <ScrollPane className="flex-1">
      <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-8 sm:py-10">{children}</div>
    </ScrollPane>
  );
}
