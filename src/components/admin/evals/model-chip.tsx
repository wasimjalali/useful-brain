import { modelDisplayName } from "@/lib/labels";
import { Tip } from "@/ui/tip";

export function ModelChip({ model }: { model: string }) {
  return (
    <Tip text={model}>
      <span className="inline-flex items-center rounded-[5px] bg-fill px-2 py-1 text-[11.5px] leading-4 font-medium text-foreground-3">
        {modelDisplayName(model)}
      </span>
    </Tip>
  );
}
