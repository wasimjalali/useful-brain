import { notFound } from "next/navigation";

import { DesignCheckPanel } from "./design-check-panel";

export const metadata = { title: "Design check" };

export default function DesignCheckPage() {
  // Development only, plus the production build the UI suite screenshots (DESIGN_CHECK=1 at build time, read when
  // the page is prerendered; scripts/e2e-stack.sh).
  if (process.env.NODE_ENV === "production" && process.env.DESIGN_CHECK !== "1") {
    notFound();
  }
  return (
    <div className="grid gap-4 p-4 min-[1100px]:grid-cols-2">
      <DesignCheckPanel theme="light" />
      <DesignCheckPanel theme="dark" />
    </div>
  );
}
