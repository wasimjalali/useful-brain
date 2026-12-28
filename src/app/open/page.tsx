import type { Metadata } from "next";

import { OpenLanding } from "@/components/open/open-landing";

export const metadata: Metadata = {
  title: "Useful Brain",
  description:
    "Answers from your company's own documents, with the passage behind each one, and a plain no when there isn't one.",
};

export default function OpenPage() {
  return <OpenLanding />;
}
