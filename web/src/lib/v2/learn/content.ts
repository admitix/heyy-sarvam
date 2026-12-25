import "server-only";
/** Shared lesson helpers for the server: section kinds, heading ids and code highlighting. */
import { createHighlighter, type Highlighter } from "shiki";
import { memoInProd } from "@/lib/memo";
import type { SectionKind } from "./section-kind";
export type { SectionKind };

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[`*_"“”']/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const LANGS = ["python", "json", "bash", "yaml", "sql", "typescript", "javascript", "java", "cpp", "c", "go", "html", "css"] as const;
let hl: Promise<Highlighter> | null = null;

async function highlightNow(code: string, lang: string): Promise<string> {
  hl ??= createHighlighter({
    themes: ["github-dark-default"],
    langs: [...LANGS],
  });
  const h = await hl;
  const id = (LANGS as readonly string[]).includes(lang) ? lang : "text";
  return h.codeToHtml(code, { lang: id, theme: "github-dark-default" });
}

export const highlight = memoInProd(
  highlightNow,
  (code, lang) => `${lang}\u0000${code}`,
);
export { slugify };
