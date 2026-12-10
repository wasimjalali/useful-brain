import type { ReactNode } from "react";

/** Hovered or pinned citations pass `active` to darken from --app-highlight to --app-highlight-strong. */
export function Highlight({ active = false, children }: { active?: boolean; children: ReactNode }) {
  return (
    <mark className="ub-mark" data-active={active ? "true" : undefined}>
      {children}
    </mark>
  );
}
