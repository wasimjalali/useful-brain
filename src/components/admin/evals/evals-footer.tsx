import { CpuIcon, LockIcon } from "@/components/icons";
import { modelDisplayName } from "@/lib/labels";
import { Tip } from "@/ui/tip";

export function EvalsFooter() {
  return (
    <div className="flex h-[52px] shrink-0 items-center gap-2.5 border-t border-border text-xs leading-4 text-muted-foreground">
      <LockIcon className="size-[13px]" />
      <span>Read-only here. Run the suite from the repo:</span>
      <span className="font-mono text-xs leading-4 text-foreground-3">npm run eval:northwind</span>
    </div>
  );
}

export function ModelChip({ model }: { model: string }) {
  return (
    <Tip text={model}>
      <span className="inline-flex h-[30px] items-center gap-2 rounded-lg bg-fill px-2.5 text-xs leading-4 font-medium text-foreground">
        <CpuIcon className="size-3.5 text-foreground-3" />
        {modelDisplayName(model)}
      </span>
    </Tip>
  );
}
