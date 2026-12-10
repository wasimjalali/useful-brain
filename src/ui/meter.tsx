import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";

const TONE = {
  ink: "*:data-[slot=progress-indicator]:bg-foreground",
  muted: "*:data-[slot=progress-indicator]:bg-foreground-3",
} as const;

/**
 * A thin bar on the base Progress, its fill a rounded ink or muted bar. `percent` (0 to 100) sets the fill. Name it
 * with `label`, and say the value in words with `valueText` when a percentage would mislead; with no label it's hidden
 * from screen readers, for a bar whose number is already in the text beside it.
 */
export function Meter({
  percent,
  label,
  valueText,
  tone = "ink",
  className,
}: {
  percent: number;
  label?: string;
  valueText?: string;
  tone?: keyof typeof TONE;
  className?: string;
}) {
  const value = Math.min(100, Math.max(0, percent));
  // The base Progress keeps `value` for the fill and doesn't hand it to Radix, so the value attributes are set here.
  return (
    <Progress
      aria-hidden={label ? undefined : true}
      aria-label={label}
      aria-valuenow={value}
      aria-valuetext={valueText ?? `${Math.round(value)}%`}
      className={cn("*:data-[slot=progress-indicator]:rounded-full", TONE[tone], className)}
      value={value}
    />
  );
}
