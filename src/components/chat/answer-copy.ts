import type { SourceRefView } from "@/lib/contracts/chat-view";

/** A run of words: spaces as the browser shows them, line breaks kept, each citation as its number in brackets. */
function wordsOf(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? "").replace(/\s+/g, " ");
  if (!(node instanceof Element)) return "";
  if (node.matches(".ub-cite")) return ` [${node.textContent}]`;
  if (node.matches("br")) return "\n";
  if (node.matches("input")) return (node as HTMLInputElement).checked ? "[x] " : "[ ] ";
  const words = [...node.childNodes].map(wordsOf).join("");
  // Without its line, a struck old price would read as a live one.
  return node.matches("del") ? `~~${words}~~` : words;
}

const tidy = (words: string) => words.replace(/ {2,}/g, " ").replace(/ ?\n ?/g, "\n").trim();

const BLOCKS = "p, h3, h4, h5, h6, ul, ol, blockquote, hr, [data-md-table], [data-slot=code-block]";

function listOf(list: Element): string {
  const start = list.matches("ol") ? (list as HTMLOListElement).start : null;
  return [...list.children]
    .map((item, index) => {
      const marker = start === null ? "- " : `${start + index}. `;
      return marker + blocksOf(item, "\n").replace(/\n/g, `\n${" ".repeat(marker.length)}`);
    })
    .join("\n");
}

function blockOf(block: Element): string {
  if (block.matches("ul, ol")) return listOf(block);
  if (block.matches("blockquote")) return blocksOf(block, "\n\n");
  if (block.matches("[data-md-table]")) {
    return [...block.querySelectorAll("tr")]
      .map((row) => [...row.children].map((cell) => tidy(wordsOf(cell))).join(" | "))
      .join("\n");
  }
  if (block.matches("[data-slot=code-block]")) {
    return block.querySelector("[data-slot=code-block-content]")?.textContent ?? "";
  }
  return tidy(wordsOf(block));
}

/** An element's blocks, with loose words between them (a tight list item's) as blocks of their own. */
function blocksOf(parent: Element, between: string): string {
  const out: string[] = [];
  let loose = "";
  const flush = () => {
    out.push(tidy(loose));
    loose = "";
  };
  for (const child of parent.childNodes) {
    if (child instanceof Element && child.matches(BLOCKS)) {
      flush();
      out.push(blockOf(child));
    } else loose += wordsOf(child);
  }
  flush();
  return out.filter(Boolean).join(between);
}

/** The cited sections in the answer's order, each once with every number that cites it. */
function sourceLines(sources: SourceRefView[]): string[] {
  const lines = new Map<string, { numbers: string; name: string }>();
  for (const { n, display, document, documentId, section } of sources) {
    const key = JSON.stringify([documentId ?? document, section]);
    const number = `[${display ?? n}]`;
    const line = lines.get(key);
    if (line) line.numbers += ` ${number}`;
    else lines.set(key, { numbers: number, name: section ? `${document}, ${section}` : document });
  }
  return [...lines.values()].map(({ numbers, name }) => `${numbers} ${name}`);
}

/** The words of the person's own file, which a paste has to tell from the company's as the screen does. */
function fileLines(shown: Element): string[] {
  const file = shown.querySelector("[data-file-words]");
  if (!file) return [];
  const quotes = [...file.querySelectorAll("q")].map((quote) => `"${quote.textContent}"`);
  const says = quotes.length > 0 ? quotes : ["Nothing in it to quote for this question."];
  return [[`Your file (${file.getAttribute("data-file-words")})`, ...says].join("\n"), "Company documents"];
}

/**
 * What Copy puts on the clipboard: the answer as plain text, then its sources under the same numbers. The words are read
 * from the answer as it's drawn in `shown`, not from the stored Markdown, so a paste holds only what the person saw: no
 * Markdown signs (but the ~~ around struck words), link addresses or citations that didn't pass the check.
 */
export function answerCopy(shown: Element, sources: SourceRefView[]): string {
  const paragraphs = [...shown.querySelectorAll("[data-look=answer]")].map((root) => blocksOf(root, "\n\n"));
  const lines = sourceLines(sources);
  const searched = shown.querySelector("[data-searched]")?.textContent;
  return [...fileLines(shown), ...paragraphs, ...(searched ? [searched] : []), ...(lines.length > 0 ? [["Sources", ...lines].join("\n")] : [])].join("\n\n");
}
