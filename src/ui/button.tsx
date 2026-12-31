import { cva } from "class-variance-authority";
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

import { Button as BaseButton } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The app's buttons on the base Button: its markup, `data-slot` and focus outline, with Useful Brain's sizes (32, 34
 * and 36px), ink, soft and ghost looks and a disabled state that stays readable (no fade, a not-allowed cursor).
 */
const BASE_VARIANT = { primary: "default", secondary: "soft", ghost: "ghost" } as const;

export const appButton = cva(
  [
    "gap-1.75 rounded-lg text-sm leading-none font-medium",
    "transition-[background-color,opacity,scale,color] duration-(--app-dur-tone) ease-out",
    // Not `enabled:`, which a link (ButtonLink) never matches.
    "not-disabled:active:scale-(--app-press)",
    "disabled:pointer-events-auto disabled:cursor-not-allowed disabled:bg-fill disabled:text-muted-foreground disabled:opacity-100 disabled:shadow-none",
  ],
  {
    variants: {
      variant: {
        primary: "hover:bg-primary not-disabled:hover:opacity-86 not-disabled:active:opacity-76",
        secondary:
          "shadow-edge hover:bg-fill-hover focus-visible:shadow-edge-focus not-disabled:active:bg-fill-hover",
        ghost: "text-foreground hover:text-foreground not-disabled:hover:bg-fill not-disabled:active:bg-fill-hover",
      },
      size: { 32: "h-8 px-3", 34: "h-8.5 px-3.5", 36: "h-9 px-3.5" },
      icon: { true: "pl-3", false: "" },
    },
  },
);

/** At least 44px tall for a finger, without changing how a 32px button, or a taller one, looks. */
export const touchTall =
  "relative max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-1.5 pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-1.5";

type ButtonProps = Omit<ComponentProps<"button">, "className"> & {
  variant?: keyof typeof BASE_VARIANT;
  size?: 32 | 34 | 36;
  icon?: ReactNode;
  /** 44px tall for a finger (`touchTall`), for a 32px button a phone shows. */
  touch?: boolean;
};

export function Button({ variant = "secondary", size = 34, icon, touch = false, type = "button", children, ...props }: ButtonProps) {
  return (
    <BaseButton
      className={cn(appButton({ variant, size, icon: Boolean(icon) }), touch && touchTall)}
      type={type}
      variant={BASE_VARIANT[variant]}
      {...props}
    >
      {icon}
      {children}
    </BaseButton>
  );
}

type IconButtonProps = Omit<ComponentProps<"button">, "className" | "aria-label"> & {
  "aria-label": string;
};

/**
 * The 32px glyph button's look over a base ghost `size="icon"` Button: muted until hovered or pressed, its glyph
 * giving under the press (ub-press-glyph, globals.css), faint when disabled. Exported for base-built parts that render
 * their own Button (AI Elements' artifact actions).
 */
export const iconButtonClass = cn(
  "ub-press-glyph inline-grid place-items-center rounded-lg text-foreground-3",
  "transition-[background-color,color] duration-(--app-dur-tone) ease-out",
  "hover:bg-fill hover:text-foreground active:bg-fill-hover active:text-foreground",
  "aria-pressed:bg-fill aria-pressed:text-foreground",
  "disabled:pointer-events-auto disabled:cursor-not-allowed disabled:bg-transparent disabled:text-faint disabled:opacity-100",
);

/** A 32px glyph button: muted until hovered or pressed, faint when disabled. */
export function IconButton({ type = "button", ...props }: IconButtonProps) {
  return (
    <BaseButton
      className={iconButtonClass}
      size="icon"
      type={type}
      variant="ghost"
      {...props}
    />
  );
}

/** A Button's look on a link: for an action that goes to another page. */
export function ButtonLink({
  href,
  variant = "secondary",
  size = 34,
  icon,
  children,
  onClick,
  "aria-label": label,
}: {
  href: string;
  variant?: keyof typeof BASE_VARIANT;
  size?: 32 | 34 | 36;
  icon?: ReactNode;
  children: ReactNode;
  onClick?: () => void;
  "aria-label"?: string;
}) {
  return (
    <BaseButton asChild className={appButton({ variant, size, icon: Boolean(icon) })} variant={BASE_VARIANT[variant]}>
      <Link aria-label={label} href={href} onClick={onClick}>
        {icon}
        {children}
      </Link>
    </BaseButton>
  );
}
