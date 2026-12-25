/** Site-wide constants: the canonical origin, the brand line and the default share image. */

import { PUBLIC_ORIGIN } from "./public-origin";

/** The canonical origin: the one validated public origin (https; falls back to https://heyy.coach). */
export const SITE_URL = PUBLIC_ORIGIN;

export const SITE_NAME = "heyy.coach";

/** One line that says what the site is, for search results and shares. Plain words, no claims we can't back. */
export const SITE_DESCRIPTION =
  "Ask for any course in your language and start learning in minutes. Lessons, a voice tutor and graded practice in 11 Indian languages, built on Sarvam AI.";

export const OG_IMAGE = "/icon-512.png";

/** An absolute URL for a site path. */
export const absoluteUrl = (path: string) => `${SITE_URL}${path.startsWith("/") ? path : `/${path}`}`;
