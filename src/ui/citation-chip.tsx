"use client";

import type { ButtonHTMLAttributes } from "react";

type CitationChipProps = Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "className" | "children" | "onClick"
> & {
  n: number | string;
  /** chip: a filled number (evidence). sup: a small outlined superscript in running text (answers). margin: a
   * number in the reader's left margin, level with its span. */
  variant?: "chip" | "sup" | "margin";
  /** Hovered or pinned. */
  active?: boolean;
  onHover?: (hovered: boolean) => void;
  onClick?: () => void;
};

export function CitationChip({
  n,
  variant = "chip",
  active = false,
  onHover,
  onClick,
  type = "button",
  onBlur,
  onFocus,
  onMouseEnter,
  onMouseLeave,
  ...props
}: CitationChipProps) {
  return (
    <button
      aria-label={`Citation ${n}`}
      className="ub-cite ub-ring"
      data-active={active ? "true" : undefined}
      data-variant={variant === "chip" ? undefined : variant}
      {...props}
      onBlur={(event) => {
        onBlur?.(event);
        onHover?.(false);
      }}
      onClick={onClick}
      onFocus={(event) => {
        onFocus?.(event);
        onHover?.(true);
      }}
      onMouseEnter={(event) => {
        onMouseEnter?.(event);
        onHover?.(true);
      }}
      onMouseLeave={(event) => {
        onMouseLeave?.(event);
        onHover?.(false);
      }}
      type={type}
    >
      {n}
    </button>
  );
}
