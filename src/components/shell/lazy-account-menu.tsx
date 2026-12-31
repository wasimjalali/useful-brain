"use client";

import type { ComponentProps } from "react";

import type * as Code from "./account-menu";
import { lazyCode } from "./lazy-code";

const { load, prefetch, useCode } = lazyCode("the account menu", () => import("./account-menu"));
export { load as loadAccountMenu, prefetch as prefetchAccountMenu };

/** The account menu: nothing until its code is here. */
export function AccountMenu(props: ComponentProps<typeof Code.AccountMenu>) {
  const here = useCode();
  return here && <here.AccountMenu {...props} />;
}
