"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ComponentProps } from "react";

import { markPrefetched } from "./page-freshness";

/** How long the pointer or focus rests on a link before its page is prefetched: sweeping past a list loads nothing. */
export const PREFETCH_REST_MS = 60;

type NavLinkProps = Omit<ComponentProps<typeof Link>, "href" | "prefetch" | "onNavigate"> & {
  href: string;
  /** A plain click goes here instead of to the router. A modified click (a new tab) stays the browser's. */
  onNavigate: (href: string) => void;
};

/** A rail link. It loads its page in full when the person is about to click it, not when it scrolls into view. */
export function NavLink({ href, onNavigate, ...props }: NavLinkProps) {
  const [wanted, setWanted] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  function want() {
    clearTimeout(timer.current);
    markPrefetched(href);
    setWanted(true);
  }
  function rest() {
    clearTimeout(timer.current);
    timer.current = setTimeout(want, PREFETCH_REST_MS);
  }
  function leave() {
    clearTimeout(timer.current);
    setWanted(false);
  }

  return (
    <Link
      {...props}
      href={href}
      onBlur={leave}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onNavigate(href);
      }}
      onFocus={rest}
      onPointerDown={want}
      onPointerEnter={rest}
      onPointerLeave={leave}
      prefetch={wanted}
    />
  );
}
