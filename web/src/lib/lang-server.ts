import "server-only";
import { cookies } from "next/headers";
import { DEFAULT_LANG, LANG_COOKIE, isLang, type Lang } from "./lang";
/** The page's language: ?lang= wins (shareable, crawlable links), then the learner's saved choice. */
export async function requestLang(query?: string | string[]): Promise<Lang> {
  const q = Array.isArray(query) ? query[0] : query;
  if (isLang(q)) return q;
  const c = (await cookies()).get(LANG_COOKIE)?.value;
  return isLang(c) ? c : DEFAULT_LANG;
}
