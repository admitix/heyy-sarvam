import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";
/** Crawlers that collect text for AI training: blocked from the whole site. */
const AI_CRAWLERS = [
  "GPTBot",
  "ChatGPT-User",
  "CCBot",
  "ClaudeBot",
  "anthropic-ai",
  "Google-Extended",
  "PerplexityBot",
  "Bytespider",
  "Amazonbot",
  "meta-externalagent",
];
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: AI_CRAWLERS, disallow: "/" },
      {
        userAgent: "*",
        allow: "/",
        disallow: [
          "/api/",
          "/*?lang=",
          "/login",
          "/signup",
          "/verify-email",
          "/reset-password",
          "/forgot-password",
          "/checkout",
          "/billing",
        ],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
