import { EyeIcon } from "@/components/icons";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { AssumedPersonEcho } from "@/lib/contracts/turn";
import { departmentLabel } from "@/lib/labels";

export function ViewAsBanner({
  person,
  onExit,
}: {
  /** Null until an answer names them (a reload of a blank View as chat). */
  person: AssumedPersonEcho | null;
  onExit: () => void;
}) {
  return (
    <Alert
      className="flex h-11 shrink-0 items-center gap-2.5 rounded-none border-0 bg-primary px-4 py-0 text-[13px] text-primary-foreground *:[svg]:translate-y-0"
      role={undefined}
    >
      <EyeIcon className="size-4" />
      <span className="flex-1 truncate">
        <strong className="font-semibold">Viewing as {person?.displayName ?? "someone else"}</strong> ·{" "}
        {person
          ? `${person.department ? departmentLabel(person.department) : "No department"} · ${person.readableDocuments} ${
              person.readableDocuments === 1 ? "document" : "documents"
            }`
          : "Answers use their access, not yours"}
      </span>
      <Button
        className="ub-ring h-7 rounded-lg bg-primary-foreground px-3 text-[13px] font-medium text-primary hover:bg-primary-foreground"
        onClick={onExit}
        style={{ ["--app-ring-gap" as string]: "var(--primary)" }}
        type="button"
      >
        Exit
      </Button>
    </Alert>
  );
}
