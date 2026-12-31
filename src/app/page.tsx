import { cookies } from "next/headers";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { redirect } from "next/navigation";

import { loadHomeDestination } from "@/app/shell-data";
import { SESSION_COOKIE_NAME } from "@/lib/auth/session-cookie";

export const dynamic = "force-dynamic";

/** Sign-in without a session cookie, else the person's own start page (which sends an ended session to sign in). */
export default async function Home() {
  const { env } = await getCloudflareContext({ async: true });
  if ((env as { IDENTITY_MODE?: string }).IDENTITY_MODE === "session" && !(await cookies()).get(SESSION_COOKIE_NAME)?.value) {
    redirect("/login");
  }
  redirect(await loadHomeDestination());
}
