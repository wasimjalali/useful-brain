import { Item, ItemGroup } from "@/components/ui/item";
import { Button } from "@/ui/button";
import { TextTip } from "@/ui/tip";
import { UploadIcon } from "@/components/icons";
import type { UnansweredView } from "@/lib/contracts/admin-insights-view";

import { SectionHeader } from "./section-header";

export function UnansweredList({
  items,
  onAddDocument,
}: {
  items: UnansweredView[];
  onAddDocument: (item: UnansweredView) => void;
}) {
  return (
    <section className="flex min-w-0 flex-col">
      <SectionHeader
        right={<span className="text-muted-foreground">Asks</span>}
        title="Unanswered questions"
      >
        <span className="text-xs leading-4 text-muted-foreground">What to add next</span>
      </SectionHeader>
      <ItemGroup className="gap-0">
        {items.map((item) => (
          <Item
            className="group -mx-3 grid w-auto min-h-[60px] grid-cols-[minmax(0,1fr)_40px] items-center gap-x-4 gap-y-0.5 border-0 px-3 py-2 text-[length:inherit] duration-[120ms] hover:bg-fill focus-within:bg-fill"
            key={item.id}
            role="listitem"
          >
            <div className="flex min-w-0 flex-col gap-0.5">
              <TextTip text={item.question}>
                <span className="line-clamp-2 text-base leading-5 wrap-anywhere text-foreground">{item.question}</span>
              </TextTip>
              {/* The button shares the meta line, so the question has the whole column. */}
              <div className="flex min-h-8 items-center justify-between gap-3">
                <span className="min-w-0 text-xs leading-4 text-muted-foreground">{item.meta}</span>
                <span className="flex shrink-0 opacity-0 transition-opacity duration-[120ms] group-hover:opacity-100 group-focus-within:opacity-100">
                  <Button
                    aria-label={`Add document for: ${item.question}`}
                    icon={<UploadIcon className="size-3.5" />}
                    onClick={() => onAddDocument(item)}
                    size={32}
                    variant="secondary"
                  >
                    Add document
                  </Button>
                </span>
              </div>
            </div>
            <span className="text-right text-base leading-5 font-medium text-foreground">{item.asks}</span>
          </Item>
        ))}
      </ItemGroup>
    </section>
  );
}
