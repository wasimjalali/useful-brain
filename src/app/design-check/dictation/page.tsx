import { notFound } from "next/navigation";

import { DictationCheck } from "./dictation-check";

export const metadata = { title: "Design check, dictation" };

/**
 * The composer with its mic, for e2e/dictation.spec.ts: the demo stack the suite runs on has no dictation. Like the
 * design check it isn't in a production build, so nobody can reach it on the public demo.
 */
export default function DictationCheckPage() {
  if (process.env.NODE_ENV === "production" && process.env.DESIGN_CHECK !== "1") {
    notFound();
  }
  return <DictationCheck />;
}
