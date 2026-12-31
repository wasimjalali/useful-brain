"use client";

import type { ReactNode } from "react";

import { ErrorAlert } from "@/components/chat/answer";
import type { ChatFileView } from "@/components/chat/files/chat-file-store";
import { DropHere } from "@/components/chat/files/drop-area";
import { FileSlot } from "@/components/chat/files/file-slot";
import { chatFileMessage } from "@/lib/ingest/chat-file-rules";

const noop = () => {};

const READY: ChatFileView = {
  state: "ready",
  id: "cf-1",
  name: "Northwind supplier contract 2027.pdf",
  waiting: false,
  removing: false,
  replacing: false,
  unreadable: false,
  slow: false,
  notice: null,
  offer: null,
};

/** The composer's box, without its field: a page may hold only one of those. */
function Slot({ name, view, fresh = false }: { name: string; view: Partial<ChatFileView>; fresh?: boolean }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs leading-4 font-medium text-muted-foreground">{name}</span>
      <div className="flex w-full max-w-[720px] flex-col rounded-[22px] bg-fill-picked pt-3.5 pr-2 pb-3.5 pl-5 shadow-[0_0_0_1px_var(--app-edge),var(--elevation-float)]">
        <FileSlot
          fresh={fresh}
          onAgain={noop}
          onDismiss={noop}
          onKeep={noop}
          onRecheck={noop}
          onRemove={noop}
          onReplace={noop}
          view={{ ...READY, ...view }}
        />
        <Placeholder>Ask a question</Placeholder>
      </div>
    </div>
  );
}

function Placeholder({ children }: { children: ReactNode }) {
  return <span className="text-[15px] leading-6 text-muted-foreground">{children}</span>;
}

/** Every state of a chat's own file, over the field and in the answer. */
export function ChatFileSamples() {
  return (
    <>
      <Slot name="waiting for the last one" view={{ state: "reading", waiting: true }} />
      <Slot name="reading" view={{ state: "reading" }} />
      <Slot fresh name="ready, before its first question" view={{}} />
      <Slot name="ready" view={{}} />
      <Slot name="couldn't be read" view={{ state: "failed", unreadable: true, notice: { text: chatFileMessage("NO_TEXT"), action: null } }} />
      <Slot name="couldn't be read, may work later" view={{ state: "failed", unreadable: true, notice: { text: chatFileMessage("READ_FAILED"), action: "again" } }} />
      <Slot name="not added" view={{ state: "failed", name: "Payroll.xlsx", notice: { text: chatFileMessage("UNSUPPORTED_FORMAT"), action: null } }} />
      <Slot name="a second file" view={{ offer: "Contoso offer.docx" }} />
      <Slot name="checking" view={{ state: "checking", slow: true }} />
      <div className="relative h-40">
        <DropHere />
      </div>
      <ErrorAlert code="FILE_GONE" onAddFile={noop} onAskWithoutFile={noop} onRetry={noop} />
      <ErrorAlert code="FILE_GONE" onAskWithFile={noop} onAskWithoutFile={noop} onRetry={noop} />
      <ErrorAlert code="FILE_GONE" onRetry={noop} waitsForFile />
    </>
  );
}
