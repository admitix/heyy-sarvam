/**
 * Structured data (schema.org JSON-LD) for search engines. Plain builders, no React, so any server page can use
 * them; JsonLd in app/(site)/page.tsx renders the result. Only facts the site already states go in here.
 */
import { SITE_NAME, SITE_DESCRIPTION, SITE_URL, absoluteUrl } from "./site";

type Thing = Record<string, unknown>;

export const ORG_ID = `${SITE_URL}/#organization`;
const SITE_ID = `${SITE_URL}/#website`;

/** Admitix, the publisher of every page. */
export function organization(): Thing {
  return {
    "@type": "Organization",
    "@id": ORG_ID,
    name: "Admitix",
    url: SITE_URL,
    logo: absoluteUrl("/icon.svg"),
    email: "suyash@admitix.in",
  };
}

/** The site itself, published by Admitix. */
export function website(): Thing {
  return {
    "@type": "WebSite",
    "@id": SITE_ID,
    name: SITE_NAME,
    url: SITE_URL,
    description: SITE_DESCRIPTION,
    inLanguage: "en-GB",
    publisher: { "@id": ORG_ID },
  };
}

/** A breadcrumb trail. The first crumb (Home) is added here; pass the rest, ending with the current page. */
export function breadcrumbs(items: { name: string; path: string }[]): Thing {
  const all = [{ name: "Home", path: "/" }, ...items];
  return {
    "@type": "BreadcrumbList",
    itemListElement: all.map((c, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: c.name,
      item: absoluteUrl(c.path),
    })),
  };
}

/**
 * A self-paced online course. `workloadMinutes` becomes an ISO 8601 duration. Free by default; pass `subscription`
 * for one that is free to start with the rest on a subscription.
 */
export function course(c: {
  name: string;
  description: string;
  path: string;
  workloadMinutes?: number;
  teaches?: string[];
  parts?: { name: string; path: string }[];
  subscription?: { price: number; currency: string; url: string };
  /** A one-time price (the live cohort). Takes precedence over `subscription`. */
  oneTime?: { price: number; currency: string; url: string };
}): Thing {
  const workload =
    c.workloadMinutes && c.workloadMinutes > 0
      ? `PT${Math.max(1, Math.round(c.workloadMinutes / 60))}H`
      : undefined;
  return {
    "@type": "Course",
    "@id": `${absoluteUrl(c.path)}#course`,
    name: c.name,
    description: c.description,
    url: absoluteUrl(c.path),
    inLanguage: "en-GB",
    isAccessibleForFree: !c.subscription && !c.oneTime,
    provider: { "@id": ORG_ID },
    ...(c.teaches?.length ? { teaches: c.teaches } : {}),
    offers: c.oneTime
      ? {
          "@type": "Offer",
          category: "Paid",
          price: c.oneTime.price,
          priceCurrency: c.oneTime.currency,
          url: absoluteUrl(c.oneTime.url),
        }
      : c.subscription
        ? {
            "@type": "Offer",
            category: "Subscription",
            price: c.subscription.price,
            priceCurrency: c.subscription.currency,
            url: absoluteUrl(c.subscription.url),
          }
        : {
            "@type": "Offer",
            category: "Free",
            price: 0,
            priceCurrency: "USD",
            url: absoluteUrl(c.path),
          },
    hasCourseInstance: {
      "@type": "CourseInstance",
      courseMode: "Online",
      ...(workload ? { courseWorkload: workload } : {}),
    },
    ...(c.parts?.length
      ? {
          hasPart: c.parts.map((p) => ({
            "@type": "LearningResource",
            name: p.name,
            url: absoluteUrl(p.path),
          })),
        }
      : {}),
  };
}

/** A FAQ, from the questions and answers the page shows. */
export function faqPage(items: readonly { q: string; a: string }[]): Thing {
  return {
    "@type": "FAQPage",
    mainEntity: items.map((i) => ({
      "@type": "Question",
      name: i.q,
      acceptedAnswer: { "@type": "Answer", text: i.a },
    })),
  };
}

/** Wrap nodes in a graph. When a node points at the organisation by `@id`, the organisation node comes too. */
export function graph(...nodes: Thing[]): Thing {
  const hasOrg = nodes.some((n) => n["@id"] === ORG_ID);
  const needsOrg = !hasOrg && JSON.stringify(nodes).includes(`"${ORG_ID}"`);
  return {
    "@context": "https://schema.org",
    "@graph": needsOrg ? [organization(), ...nodes] : nodes,
  };
}
