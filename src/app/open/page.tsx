import type { Metadata } from "next";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { OpenLanding } from "@/components/open/open-landing";
import { isDemoMode } from "@/lib/demo/demo-mode";

// Which site this is, is only known on a visit: a build that renders the page has no bindings to ask.
export const dynamic = "force-dynamic";

const title = "Useful Brain";
const description =
  "Answers from your company's own documents, with the passage behind each one, and a plain no when there isn't one.";

/** Our own marketing page: only the public demo has it. */
async function demoOnly(): Promise<void> {
  const { env } = await getCloudflareContext({ async: true });
  if (!isDemoMode(env as { DEMO_MODE?: string })) {
    notFound();
  }
}

/**
 * What a shared link shows. Its image needs a full address, which is the one the visitor asked for, as in the demo's
 * robots.txt and sitemap. Not a build-time value: with no page cache, the Worker renders this page on every visit.
 */
export async function generateMetadata(): Promise<Metadata> {
  await demoOnly();
  const host = (await headers()).get("host");
  const images = host
    ? [
        {
          url: `https://${host}/open/share.png`,
          width: 1200,
          height: 630,
          alt: "Useful Brain: Answers from your own documents, with the proof attached.",
        },
      ]
    : [];
  return {
    title,
    description,
    openGraph: { type: "website", title, description, images },
    twitter: { card: images.length ? "summary_large_image" : "summary", title, description, images },
  };
}

export default async function OpenPage() {
  await demoOnly();
  return <OpenLanding />;
}
