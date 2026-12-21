"use client";

import { useState } from "react";

import { uploadHref } from "@/app/(app)/admin/overview/mappers";
import { UploadIcon } from "@/components/icons";
import type { UnansweredView } from "@/lib/contracts/admin-insights-view";
import { Button, ButtonLink } from "@/ui/button";
import { SectionHeader } from "@/ui/section-header";
import { TextTip } from "@/ui/tip";

/** Rows before Show more: the questions asked most, without pushing the rest of the page away. */
const SHOWN = 5;

/** What people asked and got no answer to, the most asked first, each with the way to add the missing document. */
export function UnansweredList({ items, days }: { items: UnansweredView[]; days: number }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, SHOWN);
  return (
    <section aria-label="Unanswered questions" className="flex min-w-0 flex-col">
      <SectionHeader title="Unanswered questions" />
      {items.length === 0 ? (
        <p className="m-0 py-3.5 text-sm leading-5 text-foreground-3">{`None in the last ${days} days`}</p>
      ) : (
        <ul aria-label="Unanswered questions" className="m-0 list-none p-0">
          {shown.map((item) => (
            <li className="flex items-center gap-4 border-b border-border py-3" key={item.id}>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <TextTip text={item.question}>
                  <span className="line-clamp-2 text-base leading-5 wrap-anywhere text-foreground">{item.question}</span>
                </TextTip>
                <span className="text-xs leading-4 text-muted-foreground">{item.meta}</span>
              </div>
              <ButtonLink
                aria-label={`Add document for: ${item.question}`}
                href={uploadHref(item.question)}
                icon={<UploadIcon className="size-3.5" />}
                size={32}
              >
                Add document
              </ButtonLink>
            </li>
          ))}
        </ul>
      )}
      {shown.length < items.length ? (
        <div className="-ml-3 pt-2">
          <Button onClick={() => setAll(true)} size={32} variant="ghost">
            {`Show ${items.length - SHOWN} more`}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
