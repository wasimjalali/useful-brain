import { CpuIcon } from "@/components/icons";
import { modelDisplayName } from "@/lib/labels";
import { Tip } from "@/ui/tip";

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
