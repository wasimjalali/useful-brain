// The small remark and rehype steps around Streamdown's own, as the in-house agent runs them (inhouse
// app/src/screens/chat/markdown/plugins.ts). Structural types only (the trees are mdast and hast).

interface Node {
  type: string;
  value?: string;
  children?: Node[];
  tagName?: string;
  properties?: Record<string, unknown>;
  identifier?: string;
  position?: { start: { offset?: number }; end: { offset?: number } };
  align?: (string | null)[];
}

/** Raw HTML is never passed through: it shows as the text it was written as (a document that names `<order-id>` keeps it). */
export function remarkHtmlAsText() {
  const FLOW = new Set(["root", "blockquote", "listItem", "footnoteDefinition"]);
  const walk = (node: Node) => {
    if (!node.children) return;
    node.children = node.children.map((child) => {
      if (child.type !== "html") {
        walk(child);
        return child;
      }
      const text: Node = { type: "text", value: child.value ?? "" };
      return FLOW.has(node.type) ? { type: "paragraph", children: [text] } : text;
    });
  };
  return walk;
}

/** What Markdown draws nothing for shows as the text it was written as: a link's definition, and a note nothing refers to. */
export function remarkHiddenAsText() {
  return (tree: Node, file: { value: unknown }) => {
    const source = String(file.value);
    const noted = new Set<string | undefined>();
    const find = (node: Node) => {
      if (node.type === "footnoteReference") noted.add(node.identifier);
      node.children?.forEach(find);
    };
    find(tree);
    const isHidden = (node: Node) => node.type === "definition" || (node.type === "footnoteDefinition" && !noted.has(node.identifier));
    const walk = (node: Node) => {
      node.children = node.children?.flatMap((child) => {
        walk(child);
        if (!isHidden(child)) return [child];
        const value = source.slice(child.position?.start.offset, child.position?.end.offset);
        // The definition stays, for the links that use it.
        return [{ type: "paragraph", children: [{ type: "text", value }] }, child];
      });
    };
    walk(tree);
  };
}

/** A row with more cells than the header widens the table (the extra headers are blank): GFM would drop those cells. */
export function remarkTableWidth() {
  const walk = (node: Node) => {
    if (node.type === "table" && node.children?.length) {
      const head = node.children[0];
      const width = Math.max(...node.children.map((row) => row.children?.length ?? 0));
      const cells = head.children ?? [];
      while (cells.length < width) cells.push({ type: "tableCell", children: [] });
      head.children = cells;
      node.align = Array.from({ length: width }, (_, i) => node.align?.[i] ?? null);
    }
    node.children?.forEach(walk);
  };
  return walk;
}

/** `HTTPS://host/` is https: the sanitizer step reads a scheme as written and would drop an address with a capital in it. */
export function rehypeLowercaseSchemes() {
  return (tree: Node) => {
    const walk = (node: Node) => {
      if (node.type === "element" && node.properties) {
        for (const key of ["href", "src"]) {
          const value = node.properties[key];
          if (typeof value === "string") {
            node.properties[key] = value.replace(/^([a-z][a-z0-9+.-]*):/i, (_, scheme: string) => `${scheme.toLowerCase()}:`);
          }
        }
      }
      node.children?.forEach(walk);
    };
    walk(tree);
  };
}

/** A cell that reads as one value: digits with a currency, sign, unit, separators or a short date, and no words. Kept on one line. */
export const numberLike = (text: string): boolean => {
  const t = text.trim();
  return t !== "" && t.length <= 24 && /\d/.test(t) && /^[\d\s.,:%+\-–/$€£¥()#xX×]*(?:[A-Za-z]{1,3})?$/.test(t);
};
