"use client";

import { Component, type ReactNode } from "react";

/**
 * Catches a crash inside one overlay (search, settings, the evidence panel): the overlay closes and a toast says so,
 * while the page under it keeps working. Mounted with the overlay, so the next open tries again.
 */
export class OverlayBoundary extends Component<
  { children: ReactNode; what: string; onCrash: (message: string) => void },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error(`Useful Brain: ${this.props.what} crashed and was closed.`, error);
    this.props.onCrash(`Couldn't open ${this.props.what}. Reload and try again.`);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}
