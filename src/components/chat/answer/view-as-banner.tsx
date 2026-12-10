import { EyeIcon } from "@/components/icons";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export function ViewAsBanner({
  name,
  department,
  documentCount,
  onExit,
}: {
  name: string;
  department: string;
  documentCount: number;
  onExit: () => void;
}) {
  return (
    <Alert
      className="flex h-11 shrink-0 items-center gap-2.5 rounded-none border-0 bg-primary px-4 py-0 text-[13px] text-primary-foreground *:[svg]:translate-y-0"
      role={undefined}
    >
      <EyeIcon className="size-4" />
      <span className="flex-1 truncate">
        <strong className="font-semibold">Viewing as {name}</strong> · {department} · {documentCount}{" "}
        {documentCount === 1 ? "document" : "documents"}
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
