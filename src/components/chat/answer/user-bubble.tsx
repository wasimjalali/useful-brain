import type { ReactNode } from "react";

import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Message } from "@/components/ui/message";

/** The person's question: their message, on the right, in a soft bubble. */
export function UserBubble({ children }: { children: ReactNode }) {
  return (
    <Message align="end">
      <Bubble className="max-w-[640px] *:data-[slot=bubble-content]:bg-fill">
        <BubbleContent className="rounded-card border-0 px-4 py-2.5 text-[15px] leading-6 whitespace-pre-wrap">
          {children}
        </BubbleContent>
      </Bubble>
    </Message>
  );
}
