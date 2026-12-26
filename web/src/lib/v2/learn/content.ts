import "server-only";
/** Shared lesson helpers for the server: section kinds, heading ids and code highlighting. */
import { createHighlighter, type Highlighter } from "shiki";
import type { SectionKind } from "./section-kind";
export type { SectionKind };

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[`*_"“”']/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/**
 * Keep an async loader's answer for the life of the server process, in production only. For content read from
 * disk that only changes on deploy (lessons, drills, client projects, the residency), now that the gated pages render
 * per request. In development every call reads afresh, so edits show up without a restart. A failed load is not
 * kept, so the next request tries again.
 */
function memoInProd<A extends unknown[], R>(
  fn: (...args: A) => Promise<R>,
  key: (...args: A) => string = () => "",
): (...args: A) => Promise<R> {
  if (process.env.NODE_ENV !== "production") return fn;
  const cache = new Map<string, Promise<R>>();
  return (...args: A) => {
    const k = key(...args);
    let hit = cache.get(k);
    if (!hit) {
      hit = fn(...args);
      cache.set(k, hit);
      hit.catch(() => cache.delete(k));
    }
    return hit;
  };
}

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
