"use client";

import type { ComponentProps, ComponentType, ReactNode } from "react";

import {
  Artifact,
  ArtifactAction,
  ArtifactActions,
  ArtifactClose,
  ArtifactContent,
  ArtifactHeader,
  ArtifactTitle,
} from "@/components/ai-elements/artifact";
import { cn } from "@/lib/utils";
import { iconButtonClass } from "@/ui/button";
import { ScrollPane } from "@/ui/scroll-pane";

// The evidence inspector's frame (the evidence panel and the document reader) on AI Elements' Artifact parts. The
// classes undo the parts' card look (border, rounding, shadow, the header's tint and rule), so the inspector stays a
// flat column on the stage's card.

/** The inspector's landmark: a full-height `aside` that clips its body. */
export function Inspector({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Artifact asChild className="h-full min-h-0 w-full flex-1 rounded-none border-0 bg-card shadow-none">
      <aside aria-label={label}>{children}</aside>
    </Artifact>
  );
}

/** The 52px header row: the title, then actions at the end. */
export function InspectorHeader({ className, ...props }: ComponentProps<typeof ArtifactHeader>) {
  return (
    <ArtifactHeader className={cn("h-[52px] shrink-0 border-b-0 bg-transparent py-0 pl-5 pr-3", className)} {...props} />
  );
}

/** The panel's heading, an `h2`. */
export function InspectorTitle({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <ArtifactTitle asChild className={cn("m-0 text-base leading-5 font-semibold", className)}>
      <h2>{children}</h2>
    </ArtifactTitle>
  );
}

export { ArtifactActions as InspectorActions };

/** A 32px glyph action with its name as hidden text. */
export function InspectorAction({
  icon,
  label,
  onClick,
  ...props
}: Omit<ComponentProps<"button">, "className" | "onClick"> & {
  icon: ComponentType<{ className?: string }>;
  label: string;
  onClick: () => void;
}) {
  // The rest is what a `Tip` around it hands down.
  return <ArtifactAction {...props} className={iconButtonClass} icon={icon} label={label} onClick={onClick} size="icon" />;
}

/** The close action. `label` names what it closes when "Close" alone is unclear. */
export function InspectorClose({
  label,
  onClick,
  ...props
}: Omit<ComponentProps<"button">, "className" | "onClick"> & { label?: string; onClick: () => void }) {
  return <ArtifactClose {...props} aria-label={label} className={iconButtonClass} onClick={onClick} size="icon" />;
}

/**
 * The scrolling body: fills the rest of the column and scrolls on the app's ScrollPane. Extra props land on the
 * outer element, so it can be a base `TabsContent` (`asChild`) panel; the inspector clips its edge, so a focused
 * panel's outline sits inside it.
 */
export function InspectorBody({ className, children, ...props }: ComponentProps<"div">) {
  return (
    <ArtifactContent className={cn("flex min-h-0 flex-col overflow-hidden p-0 focus-visible:-outline-offset-2", className)} {...props}>
      <ScrollPane className="flex-1">{children}</ScrollPane>
    </ArtifactContent>
  );
}
