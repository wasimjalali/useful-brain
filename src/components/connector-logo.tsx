import Image from "next/image";
import type { ReactNode } from "react";

import { LifeBuoyIcon, PlugIcon, UploadIcon } from "@/components/icons";
import type { BrainConfigConnector } from "@/lib/contracts/brain-config";

/** GitHub's own mark (primer/octicons, mark-github-24, MIT), in ink: its brand rules allow only black or white. */
function GithubMark() {
  return (
    <svg aria-hidden="true" className="size-5" fill="currentColor" viewBox="0 0 24 24">
      <path d="M10.226 17.284c-2.965-.36-5.054-2.493-5.054-5.256 0-1.123.404-2.336 1.078-3.144-.292-.741-.247-2.314.09-2.965.898-.112 2.111.36 2.83 1.01.853-.269 1.752-.404 2.853-.404 1.1 0 1.999.135 2.807.382.696-.629 1.932-1.1 2.83-.988.315.606.36 2.179.067 2.942.72.854 1.101 2 1.101 3.167 0 2.763-2.089 4.852-5.098 5.234.763.494 1.28 1.572 1.28 2.807v2.336c0 .674.561 1.056 1.235.786 4.066-1.55 7.255-5.615 7.255-10.646C23.5 6.188 18.334 1 11.978 1 5.62 1 .5 6.188.5 12.545c0 4.986 3.167 9.12 7.435 10.669.606.225 1.19-.18 1.19-.786V20.63a2.9 2.9 0 0 1-1.078.224c-1.483 0-2.359-.808-2.987-2.313-.247-.607-.517-.966-1.034-1.033-.27-.023-.359-.135-.359-.27 0-.27.45-.471.898-.471.652 0 1.213.404 1.797 1.235.45.651.921.943 1.483.943.561 0 .92-.202 1.437-.719.382-.381.674-.718.944-.943" />
    </svg>
  );
}

export type ConnectorId = BrainConfigConnector["id"];

const LOGOS: Record<ConnectorId, ReactNode> = {
  uploads: <UploadIcon className="size-4.5" />,
  "support-desk": <LifeBuoyIcon className="size-4.5" />,
  github: <GithubMark />,
  // Google's own file (drive_2026, gstatic.com), in its own colors.
  "google-drive": <Image alt="" height={20} loading="eager" src="/brand/google-drive.svg" unoptimized width={20} />,
  // Two makers in one row, so neither one's mark.
  "connected-apps": <PlugIcon className="size-4.5" />,
};

/** A connector's logo, or its icon when it's built in, on a tile. Decorative: its name is always beside it. */
export function ConnectorLogo({ id }: { id: ConnectorId }) {
  return (
    <span
      aria-hidden="true"
      className="grid size-9 shrink-0 place-items-center rounded-lg bg-fill-picked text-foreground shadow-picked"
      data-connector-logo={id}
    >
      {LOGOS[id]}
    </span>
  );
}
