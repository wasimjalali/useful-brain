import { ExternalLinkIcon } from "@/components/icons";
import { driveHref } from "@/lib/drive-href";
import { Tip } from "@/ui/tip";

/** Opens a file or folder in Google Drive, in a new tab. Shows nothing for a link that isn't on Google Drive. */
export function DriveLink({ name, url }: { name: string; url: string }) {
  const href = driveHref(url);
  if (!href) return null;
  return (
    <Tip text="Open in Google Drive">
      <a
        aria-label={`Open ${name} in Google Drive`}
        className="ub-ring ml-1 inline-flex shrink-0 rounded-sm p-0.5 text-foreground-3 hover:text-foreground"
        href={href}
        rel="noopener noreferrer"
        target="_blank"
      >
        <ExternalLinkIcon className="size-3" />
      </a>
    </Tip>
  );
}
