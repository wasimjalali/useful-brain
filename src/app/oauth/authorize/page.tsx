import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { loadSignInBranding } from "@/app/auth-branding";
import { ConnectAppForm } from "@/components/auth/connect-app-form";
import { ConnectAppNotice, type ConnectProblem } from "@/components/auth/connect-app-notice";
import { signInPathFor } from "@/lib/auth/return-path";
import { brainJson } from "@/lib/cf/brain-client";
import type { ConnectRequest } from "@/lib/contracts/connected-apps";
import { AppError } from "@/lib/rag/app-errors";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { referrer: "no-referrer", title: (await loadSignInBranding()).productName };
}

type Search = Record<string, string | string[] | undefined>;

/** The query as the app sent it, repeats included: Brain refuses what a parser here might quietly settle. */
function queryOf(search: Search): string {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(search)) {
    for (const each of [value ?? []].flat()) query.append(name, each);
  }
  return query.toString();
}

const PROBLEMS: Partial<Record<AppError["code"], ConnectProblem>> = {
  VALIDATION_FAILED: "invalid",
  NOT_FOUND: "off",
  // The public demo refuses every change, this one included.
  FORBIDDEN: "off",
};

async function load(query: string): Promise<ConnectRequest | ConnectProblem | "signed-out"> {
  try {
    return await brainJson<ConnectRequest>("/connected-apps/consent", { json: { query } });
  } catch (error) {
    if (error instanceof AppError) {
      return error.code === "AUTH_REQUIRED" ? "signed-out" : (PROBLEMS[error.code] ?? "unavailable");
    }
    console.error("connect_request_load_failed", error instanceof Error ? error.name : "unknown");
    return "unavailable";
  }
}

/** Where an app sends someone to connect it. Nothing happens until they press Connect app. */
export default async function ConnectAppPage({ searchParams }: { searchParams: Promise<Search> }) {
  const query = queryOf(await searchParams);
  const request = await load(query);
  if (request === "signed-out") {
    redirect(signInPathFor(query));
  }
  const branding = await loadSignInBranding();
  return typeof request === "string" ? (
    <ConnectAppNotice branding={branding} problem={request} />
  ) : (
    <ConnectAppForm branding={branding} query={query} request={request} />
  );
}
