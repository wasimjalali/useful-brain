import { FileUpIcon } from "@/components/icons";
import type { ChatFileAnswer } from "@/lib/contracts/chat-files";

/** The label over each side of an answer to a question with the person's own file. */
export function SideLabel({ children }: { children: string }) {
  return <p className="m-0 shrink-0 text-[13px] leading-5 font-medium whitespace-nowrap text-foreground">{children}</p>;
}

/**
 * What the person's own file said, over the company's answer. Nothing here looks like a company source: no numbers, each
 * quote in a box of its own that says whose words they are. They're the file's words, so they're plain text: Markdown
 * would draw the links and pictures a file can hold.
 */
export function FileWords({ file }: { file: ChatFileAnswer }) {
  if (file.state === "deleted") {
    return (
      <p className="m-0 text-[13px] leading-5 text-muted-foreground">
        This question also used a file of yours. It&apos;s deleted, so what it said isn&apos;t shown any more.
      </p>
    );
  }
  return (
    <section aria-label="Your file" className="flex min-w-0 flex-col gap-2" data-file-words={file.name}>
      <div className="flex min-w-0 items-center gap-1.5">
        <FileUpIcon className="size-4 shrink-0 text-muted-foreground" />
        <SideLabel>Your file</SideLabel>
        <span className="min-w-0 truncate text-[13px] leading-5 text-muted-foreground">{file.name}</span>
      </div>
      {file.state === "quoted" ? (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {file.quotes.map((quote, index) => (
            <li className="flex flex-col items-start gap-1.5 rounded-lg border border-dashed border-border-strong px-3 py-2" key={index}>
              <q className="text-[15px] leading-6 wrap-anywhere whitespace-pre-line text-foreground">{quote}</q>
              <span className="rounded-full bg-fill px-2 text-xs leading-5 text-muted-foreground">Your file</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-0 text-[15px] leading-6 text-foreground">I found nothing in it to quote for this question.</p>
      )}
    </section>
  );
}
