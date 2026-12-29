import Link from "next/link";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { ArrowUpRight } from "lucide-react";
import { highlight, slugify } from "@/lib/v2/learn/content";
import { Mermaid } from "./mermaid";
import { ScrollRegion } from "./scroll-region";

/**
 * Lesson markdown → React, on the server. Code is highlighted with Shiki at
 * build time (no highlighter ships to the browser); mermaid fences
 * hand off to client islands. Raw HTML is not rendered: content.ts has already turned
 * the only HTML the lessons use (<details>) into structured data.
 */

async function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const html = await highlight(code, lang);
  const label = lang && lang !== "text" ? lang : "text";
  return (
    <figure className="lv2-code">
      <figcaption className="flex items-center justify-between border-b border-[var(--lv2-moss-line)] px-4 py-2">
        <span className="lv2-mono text-[12px] uppercase text-[var(--lv2-moss-muted)]">{label}</span>
        <span className="flex gap-1.5" aria-hidden>
          <span className="h-2 w-2 rounded-full bg-[rgb(255_255_255/0.12)]" />
          <span className="h-2 w-2 rounded-full bg-[rgb(255_255_255/0.12)]" />
          <span className="h-2 w-2 rounded-full bg-[rgb(255_255_255/0.12)]" />
        </span>
      </figcaption>
      <div dangerouslySetInnerHTML={{ __html: html }} />
    </figure>
  );
}

const text = (node: unknown): string => {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(text).join("");
  if (node && typeof node === "object" && "props" in node) {
    return text((node as { props: { children?: unknown } }).props.children);
  }
  return "";
};

const components: Components = {
  pre: ({ children }) => <>{children}</>,
  code: ({ className, children }) => {
    const lang = /language-(\w+)/.exec(className ?? "")?.[1];
    const src = String(children ?? "").replace(/\n$/, "");
    const block = lang !== undefined || src.includes("\n");
    if (!block) return <code>{children}</code>;
    if (lang === "mermaid") return <Mermaid chart={src} />;
    return <CodeBlock code={src} lang={lang ?? "text"} />;
  },
  // `role` is set only on stacked tables (labelCells, below); plain tables keep their implicit semantics.
  table: ({ node, children, role }) => {
    void node;
    return (
      <ScrollRegion className="lv2-table" label="Table, scrolls sideways">
        <table role={role}>{children}</table>
      </ScrollRegion>
    );
  },
  // An empty header cell (the corner of a matrix table) still needs a name for screen readers.
  th: ({ node, children, ...props }) => {
    void node;
    return <th {...props}>{text(children).trim() ? children : <span className="sr-only">Row</span>}</th>;
  },
  // Task-list items ("- [ ] …") render a read-only checkbox; name it, since the item text sits outside it.
  input: ({ node, type, checked, ...props }) => {
    void node;
    if (type !== "checkbox") return <input type={type} {...props} />;
    return (
      <input
        type="checkbox"
        checked={!!checked}
        disabled
        readOnly
        aria-label={checked ? "Done" : "To do"}
        className="mr-1.5 align-[-2px] accent-[var(--lv2-ember)]"
      />
    );
  },
  h3: ({ children }) => <h3 id={slugify(text(children))}>{children}</h3>,
  a: ({ href = "", children }) => {
    if (href.startsWith("/")) return <Link href={href}>{children}</Link>;
    const external = /^https?:/.test(href);
    return (
      <a href={href} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
        {children}
        {external && <ArrowUpRight aria-hidden size={12} className="ml-0.5 inline align-[-1px] opacity-60" />}
      </a>
    );
  },
};

/** h3 ids under a prefix, for pages that render several documents whose sub-headings repeat ("Files", "Columns"). */
const prefixed = new Map<string, Components>();
function componentsFor(idPrefix: string): Components {
  if (!idPrefix) return components;
  let c = prefixed.get(idPrefix);
  if (!c) {
    c = { ...components, h3: ({ children }) => <h3 id={`${idPrefix}${slugify(text(children))}`}>{children}</h3> };
    prefixed.set(idPrefix, c);
  }
  return c;
}

/** A bare hast node: just what `labelCells` reads and writes. */
type HastNode = { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: HastNode[] };
const hastText = (n: HastNode): string => (n.type === "text" ? (n.value ?? "") : (n.children ?? []).map(hastText).join(""));
/**
 * For tables that stack into one card per row below 640 px (`stackTables`, v2.css `.lv2-stack`): each body cell gets
 * its column's header as `data-label` (shown above the cell once stacked), and the table explicit ARIA table roles,
 * since a table restyled with `display: block` can lose its table semantics in some browsers.
 */
function labelCells() {
  const ROLE: Record<string, string> = { table: "table", thead: "rowgroup", tbody: "rowgroup", tr: "row", th: "columnheader", td: "cell" };
  const walk = (n: HastNode) => {
    if (n.tagName === "table") {
      const rows = (part: string) => (n.children ?? []).filter((c) => c.tagName === part).flatMap((c) => (c.children ?? []).filter((r) => r.tagName === "tr"));
      const heads = (rows("thead")[0]?.children ?? []).filter((c) => c.tagName === "th").map((c) => hastText(c).trim());
      for (const r of rows("tbody"))
        (r.children ?? []).filter((c) => c.tagName === "td").forEach((c, i) => {
          if (heads[i]) c.properties = { ...c.properties, dataLabel: heads[i] };
        });
      const mark = (x: HastNode) => {
        if (x.tagName && ROLE[x.tagName]) x.properties = { ...x.properties, role: ROLE[x.tagName] };
        (x.children ?? []).forEach(mark);
      };
      mark(n);
      return;
    }
    (n.children ?? []).forEach(walk);
  };
  return (tree: HastNode) => walk(tree);
}

/**
 * A translated lesson is put back together from chunks with a blank line between them, and a chunk can end in the
 * middle of a table. A blank line ends a GFM table, so the rest of its rows showed as text with pipes. Table rows
 * split only by blank lines are joined again; a new table (a row then a delimiter row) and code blocks are left alone.
 */
export function joinTableRows(md: string): string {
  if (!md.includes("|")) return md;
  const lines = md.split("\n");
  const row = (l: string) => /^\s*\|.*\|\s*$/.test(l);
  const delim = (l: string) => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(l);
  const out: string[] = [];
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    out.push(l);
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    if (fence || !row(l)) continue;
    let j = i + 1;
    while (j < lines.length && lines[j].trim() === "") j++;
    if (j > i + 1 && j < lines.length && row(lines[j]) && !delim(lines[j + 1] ?? "")) i = j - 1;
  }
  return out.join("\n");
}

export function Markdown({
  md,
  className = "",
  idPrefix = "",
  stackTables = false,
}: {
  md: string;
  className?: string;
  idPrefix?: string;
  /** Below 640 px, tables become one stacked card per row with each cell under its column's name (the lab kit's manifests). */
  stackTables?: boolean;
}) {
  return (
    <div className={`lv2-prose ${stackTables ? "lv2-stack " : ""}${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={stackTables ? [labelCells] : undefined} components={componentsFor(idPrefix)}>
        {joinTableRows(md)}
      </ReactMarkdown>
    </div>
  );
}
