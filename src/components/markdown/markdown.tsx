"use client";

// The one Markdown renderer, on Streamdown, set up the way the in-house agent runs it (inhouse
// app/src/screens/chat/markdown/renderer.tsx): GFM (tables, task lists, strikethrough), a single newline as a line
// break, half-written Markdown closed while text is still revealing, raw HTML shown as text, and every element drawn
// with our own classes (none of Streamdown's Tailwind classes reach the page). Citation chips and highlighted spans
// sit inside it at character offsets of the raw text (marks.ts).
//
// Links: an answer links nowhere (its words are the model's); a document passage or the reader opens https links in
// a new tab, nothing else. Pictures never load: their words show instead.

import { Children, createContext, isValidElement, useContext, useMemo, type ComponentProps, type ReactNode } from "react";
import remarkBreaks from "remark-breaks";
import { Streamdown, defaultRehypePlugins, defaultRemarkPlugins, type Components, type ExtraProps } from "streamdown";

import { CodeBlock, CodeBlockActions, CodeBlockContent, CodeBlockCopyButton } from "@/components/ui/code-block";
import { cn } from "@/lib/utils";
import { Highlight } from "@/ui/highlight";

import { encodeMarks, rehypeMarks, revealPrefix, visibleLength, type TextMark } from "./marks";
import { numberLike, rehypeLowercaseSchemes, remarkHiddenAsText, remarkHtmlAsText, remarkTableWidth } from "./plugins";

export type { TextMark };

/** `answer`: an answer's words (15px). `passage`: a cited passage in the evidence panel. `reader`: a document section. */
export type MarkdownLook = "answer" | "passage" | "reader";

/** How the marks draw. A cite with no renderer draws nothing; a highlight with none is a plain highlight. */
export type MarkRenderers = {
  cite?: (n: number) => ReactNode;
  highlight?: (id: number, first: boolean, children: ReactNode) => ReactNode;
};

const NO_RENDERERS: MarkRenderers = {};
/** Where `harden` resolves a relative address; never a real host. */
const ORIGIN = "https://app.invalid";
const MarkContext = createContext<MarkRenderers>(NO_RENDERERS);

// Streamdown's defaults, filtered rather than rebuilt so a release's change to them shows up here: `raw` (HTML
// passthrough) goes, and `harden` is set up per look below. The sanitizer and the rest stay.
const keptRehype = Object.fromEntries(Object.entries(defaultRehypePlugins).filter(([name]) => name !== "raw" && name !== "harden"));
const harden = defaultRehypePlugins.harden;
if (!Array.isArray(harden)) throw new Error("Streamdown changed its harden plugin: update components/markdown/markdown.tsx.");
const [hardenPlugin] = harden;

const REMARK = [...Object.values(defaultRemarkPlugins), remarkHtmlAsText, remarkHiddenAsText, remarkBreaks, remarkTableWidth];

type HastNode = NonNullable<ExtraProps["node"]>;
type Props<K extends keyof HTMLElementTagNameMap> = ComponentProps<K> & ExtraProps;

const textOf = (node: { type: string; value?: string; children?: unknown[] } | undefined): string =>
  !node ? "" : node.type === "text" ? (node.value ?? "") : (node.children ?? []).map((c) => textOf(c as never)).join("");

const ROOT: Record<MarkdownLook, string> = {
  // Words stop near 75 characters. A table or a code block is at least as wide as the words, and grows with its own
  // content up to the whole column.
  answer: "gap-3 text-[15px] leading-6 [&>:not([data-md-table],[data-slot=code-block])]:max-w-[512px]",
  passage: "gap-2 text-[13px] leading-[21px] [text-wrap:pretty]",
  reader: "gap-3.5 text-[15px] leading-[25px] [text-wrap:pretty]",
};

/** Heading tags by Markdown level: an answer sits under the chat's own headings, a passage or section under its title. */
const TAGS: Record<MarkdownLook, readonly ("h3" | "h4" | "h5" | "h6")[]> = {
  answer: ["h3", "h4", "h5", "h6", "h6", "h6"],
  passage: ["h4", "h5", "h6", "h6", "h6", "h6"],
  reader: ["h4", "h5", "h6", "h6", "h6", "h6"],
};

const LIST = "m-0 flex flex-col gap-1 pl-5 marker:text-muted-foreground [li_&]:mt-1";

function Mark({ node, children }: Props<"span">) {
  const renderers = useContext(MarkContext);
  const kind = node?.properties?.dataMark;
  if (kind === "cite") {
    const chip = renderers.cite?.(Number(node?.properties?.dataN)) ?? null;
    // Its children are the space before it. With the word joiner (CSS, so a copy never holds it), the line can't
    // break between the word and the chip.
    if (chip === null) return <>{children}</>;
    // A later chip of a long run: the line may break before it.
    if (node?.properties?.dataFree) {
      return (
        <>
          <wbr />
          {chip}
        </>
      );
    }
    return (
      <span className="ub-cite-join">
        {children}
        <span aria-hidden className="ub-cite-glue" />
        {chip}
      </span>
    );
  }
  if (kind === "highlight") {
    const id = Number(node?.properties?.dataId);
    const first = node?.properties?.dataFirst === true;
    return <>{renderers.highlight ? renderers.highlight(id, first, children) : <Highlight>{children}</Highlight>}</>;
  }
  // The sanitizer turns a link or picture it blocks into a span of its words: plain words.
  return <>{children}</>;
}

const isChip = (child: ReactNode) => isValidElement<ExtraProps>(child) && child.props.node?.properties?.dataMark === "cite";

/** A cell's chips side by side (spaces between them too) stay on one line: a narrow column would stack them. */
function keepChipsTogether(children: ReactNode): ReactNode[] {
  const parts = Children.toArray(children);
  const out: ReactNode[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    if (!isChip(parts[i])) {
      out.push(parts[i]);
      continue;
    }
    let end = i + 1;
    for (let next = end; next < parts.length; next += 1) {
      const part = parts[next];
      if (isChip(part)) end = next + 1;
      else if (typeof part !== "string" || part.trim()) break;
    }
    out.push(
      <span className="whitespace-nowrap" key={`chips-${i}`}>
        {parts.slice(i, end)}
      </span>,
    );
    i = end - 1;
  }
  return out;
}

function build(look: MarkdownLook): Components {
  const tags = TAGS[look];
  const heading = (level: number) =>
    function Heading({ children }: Props<"h3">) {
      const Tag = tags[level - 1];
      return <Tag className="m-0 font-semibold text-foreground">{children}</Tag>;
    };
  function Link({ href, children }: Props<"a">) {
    // `harden` resolves a relative address against ORIGIN: that is no place to go either.
    if (look === "answer" || typeof href !== "string" || !/^https:\/\//.test(href) || new URL(href).origin === ORIGIN) {
      return <>{children}</>;
    }
    return (
      <a className="font-medium text-foreground underline underline-offset-2 hover:text-foreground-3" href={href} rel="noreferrer" target="_blank">
        {children}
      </a>
    );
  }
  return {
    h1: heading(1),
    h2: heading(2),
    h3: heading(3),
    h4: heading(4),
    h5: heading(5),
    h6: heading(6),
    p: ({ children }: Props<"p">) => <p className="m-0">{children}</p>,
    strong: ({ children }: Props<"strong">) => <strong className="font-semibold">{children}</strong>,
    em: ({ children }: Props<"em">) => <em>{children}</em>,
    del: ({ children }: Props<"del">) => <del>{children}</del>,
    hr: () => <hr className="m-0 border-0 border-t border-border" />,
    blockquote: ({ children }: Props<"blockquote">) => (
      <blockquote className="m-0 flex flex-col gap-2 border-l-2 border-border pl-3 text-foreground-3">{children}</blockquote>
    ),
    ul: ({ children }: Props<"ul">) => <ul className={cn(LIST, "list-disc")}>{children}</ul>,
    ol: ({ children, start }: Props<"ol">) => (
      <ol className={cn(LIST, "list-decimal")} start={start}>
        {children}
      </ol>
    ),
    li: ({ children }: Props<"li">) => <li className="pl-0.5">{children}</li>,
    code: ({ children }: Props<"code">) => <code className="rounded-xs bg-muted px-1 py-px font-mono text-[0.9em]">{children}</code>,
    a: Link,
    // A picture is its words (it never loads: a remote picture in a document is not ours to fetch).
    img: ({ alt }: Props<"img">) => <>{alt ?? ""}</>,
    span: Mark,
    // A task list's box: shown, not editable, and named.
    input: ({ checked }: Props<"input">) => (
      <input aria-label={checked ? "Done" : "To do"} checked={!!checked} className="mr-1.5 align-middle" disabled readOnly type="checkbox" />
    ),
    // A code block: its text comes from the tree (the `code` inside), not from rendered children.
    pre: ({ node }: Props<"pre">) => {
      const code = node?.children.find((c): c is HastNode => c.type === "element" && c.tagName === "code");
      const text = textOf(code).replace(/\n$/, "");
      return (
        <CodeBlock size="sm">
          <CodeBlockActions>
            <CodeBlockCopyButton value={text} />
          </CodeBlockActions>
          <CodeBlockContent>{text}</CodeBlockContent>
        </CodeBlock>
      );
    },
    table: ({ children }: Props<"table">) => (
      // Focusable so a keyboard can scroll a wide table sideways.
      <div className="min-w-0 overflow-x-auto rounded-lg border border-border" data-md-table="" role="region" aria-label="Table" tabIndex={0}>
        <table className="w-full border-collapse text-[13px] leading-5 tabular-nums">{children}</table>
      </div>
    ),
    thead: ({ children }: Props<"thead">) => <thead className="bg-muted">{children}</thead>,
    tbody: ({ children }: Props<"tbody">) => <tbody>{children}</tbody>,
    tr: ({ children }: Props<"tr">) => <tr className="border-b border-divider last:border-b-0">{children}</tr>,
    th: ({ children }: Props<"th">) => (
      <th className="px-3 py-2 text-left align-bottom font-strong whitespace-nowrap text-foreground-3" scope="col">
        {children}
      </th>
    ),
    // A value (an amount, a count, a date) stays on one line; words wrap at a readable width.
    td: ({ children, node }: Props<"td">) => {
      const number = numberLike(textOf(node));
      return (
        <td
          className={cn("px-3 py-2 align-top text-foreground", number ? "whitespace-nowrap" : "min-w-24 max-w-80 break-words")}
          data-cell={number ? "number" : "text"}
        >
          {keepChipsTogether(children)}
        </td>
      );
    },
    sub: "sub",
    sup: "sup",
    section: "section",
  };
}

// One component set per look, built once, so every element keeps its component type for the life of the page.
const COMPONENTS: Record<MarkdownLook, Components> = { answer: build("answer"), passage: build("passage"), reader: build("reader") };
// Props built once, so Streamdown's memo can match: a change it can't see in the text or components (the trailing
// chips) reaches it through `data-trailing`.
const LINK_SAFETY = { enabled: false };
const NO_AUTOLINK = ["mailto"];
const NO_MARKS: readonly TextMark[] = [];
const NO_NUMBERS: readonly number[] = [];
/** One block, so a highlight or a trailing chip sees the whole text. */
const single = (markdown: string) => [markdown];

export function Markdown({
  text,
  look,
  marks = NO_MARKS,
  trailing = NO_NUMBERS,
  shown,
  renderers = NO_RENDERERS,
  className,
}: {
  text: string;
  look: MarkdownLook;
  /** Chips and highlights at offsets of `text`. */
  marks?: readonly TextMark[];
  /** Chips after the text's last words. */
  trailing?: readonly number[];
  /** How many visible characters show (an answer revealing); all when left out. */
  shown?: number;
  renderers?: MarkRenderers;
  className?: string;
}) {
  const source = encodeMarks(text, marks);
  const live = shown !== undefined && shown < visibleLength(source);
  const trailingKey = trailing.join(",");
  const rehype = useMemo(
    () => [
      rehypeLowercaseSchemes,
      ...Object.values(keptRehype),
      [
        hardenPlugin,
        {
          defaultOrigin: ORIGIN,
          allowedLinkPrefixes: look === "answer" ? [] : ["*"],
          allowedImagePrefixes: [],
          allowedProtocols: [],
          allowDataImages: false,
          linkBlockPolicy: "text-only",
          imageBlockPolicy: "text-only",
          blockedLinkClass: "",
          blockedImageClass: "",
        },
      ],
      // Last, once the sanitizer (which would drop its data attributes) and harden are done with the tree.
      [rehypeMarks, { trailing: trailingKey ? trailingKey.split(",").map(Number) : [] }],
    ],
    [look, trailingKey],
  );
  return (
    <MarkContext value={renderers}>
      <Streamdown
        // Always `streaming`: `static` is a different tree, so switching when the reveal ends would remount the text.
        // Once it is all shown, `parseIncompleteMarkdown` off leaves it as written.
        className={cn("flex min-w-0 flex-col space-y-0", ROOT[look], className)}
        components={COMPONENTS[look]}
        controls={false}
        // Streamdown's memo compares the text, the components and `data-*` props, not the rehype plugins.
        data-trailing={trailingKey}
        data-look={look}
        disableAutolinkProtocols={NO_AUTOLINK}
        isAnimating={live}
        lineNumbers={false}
        linkSafety={LINK_SAFETY}
        mode="streaming"
        parseIncompleteMarkdown={live}
        parseMarkdownIntoBlocksFn={single}
        rehypePlugins={rehype as never}
        remarkPlugins={REMARK}
        skipHtml
      >
        {live ? revealPrefix(source, shown) : source}
      </Streamdown>
    </MarkContext>
  );
}
