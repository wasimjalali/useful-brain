type MarkTone = "dark" | "light";

// Two pages: an open book seen from above, which is also two hemispheres. Drawn on a 64-unit grid and cropped to
// its own bounds (56 x 44.6) so a height class sizes it like type. Each page is 25.6 wide with a 4.8 spine between
// them, wide enough to stay an open line at 16px. The right page is the left one mirrored across the spine.
export const MARK_VIEWBOX = "0 0 56 44.6";

const PAGE = "M25.6 6.1C20 1.8 11.5 0 2.4 .6Q0 .8 0 3.2V37.2Q0 39.6 2.4 39.4C11.5 38.8 20 40.6 25.6 44.6Z";

/** The two pages in one ink. Use inside an svg with MARK_VIEWBOX. */
export function UsefulBrainMarkPaths({ ink }: { ink: string }) {
  return (
    <>
      <path fill={ink} d={PAGE} />
      <path fill={ink} d={PAGE} transform="matrix(-1 0 0 1 56 0)" />
    </>
  );
}

/** The mark alone. Light = ink on the page; dark = the text color of the ink brand tile it sits on. */
export function UsefulBrainMark({
  tone = "light",
  className,
}: {
  tone?: MarkTone;
  className?: string;
}) {
  const ink = tone === "dark" ? "var(--primary-foreground)" : "var(--foreground)";

  return (
    <svg viewBox={MARK_VIEWBOX} fill="none" className={className} aria-hidden="true">
      <UsefulBrainMarkPaths ink={ink} />
    </svg>
  );
}

export function UsefulBrainAvatar({ className }: { className?: string }) {
  return (
    <span
      className={["grid size-8 shrink-0 place-items-center rounded-xl bg-primary", className]
        .filter(Boolean)
        .join(" ")}
    >
      <UsefulBrainMark tone="dark" className="h-auto w-[21px]" />
    </span>
  );
}

/**
 * Official lockup: mark + serif wordmark. Compact is the mark only. `name` is the workspace's product name.
 * The 0.13em drop centers the capitals on the mark: in a 1em line box Newsreader's cap middle sits above the box
 * middle. Measured in Chromium at 17px (2.2px high), same nudge as the rail's .ub-rail-wordmark.
 */
export function UsefulBrainLogo({ compact = false, name = "Useful Brain" }: { compact?: boolean; name?: string }) {
  return (
    <div className="flex items-center gap-2" aria-label={name}>
      <UsefulBrainMark tone="light" className="h-[19px] w-auto shrink-0" />
      {compact ? null : (
        <span className="font-(family-name:--app-font-brand) translate-y-[0.13em] text-[17px] font-medium leading-none tracking-[-0.02em] text-foreground">
          {name}
        </span>
      )}
    </div>
  );
}
