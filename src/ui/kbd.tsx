import type { ReactNode } from "react";

import { Kbd as BaseKbd } from "@/components/ui/kbd";

/** A key cap on the base Kbd: 18px, mono, with a hairline edge. */
export function Kbd({ children }: { children: ReactNode }) {
  return (
    <BaseKbd className="h-4.5 w-auto min-w-4.5 gap-0 rounded-sm border-0 px-1.25 font-mono text-2xs leading-none font-normal text-muted-foreground shadow-edge">
      {children}
    </BaseKbd>
  );
}
