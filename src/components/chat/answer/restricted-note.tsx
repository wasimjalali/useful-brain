import { EyeOffIcon } from "@/components/icons";
import { Alert } from "@/components/ui/alert";

/** An admin-only note under a refusal: the document exists, but the asker can't read it. */
export function RestrictedNote({ title, readers }: { title: string; readers: string }) {
  return (
    <Alert
      className="flex items-center gap-1.5 rounded-none border-0 bg-transparent p-0 text-xs leading-4 text-muted-foreground has-[>svg]:gap-x-1.5 *:[svg]:translate-y-0"
      role={undefined}
    >
      <EyeOffIcon className="size-3.5 shrink-0" />
      Only you see this: {title} exists, but only {readers} can read it.
    </Alert>
  );
}
