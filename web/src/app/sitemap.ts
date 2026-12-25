import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";
import { getCatalogue, getCourse } from "@/lib/courses/api";
export const dynamic = "force-dynamic";
/** The home page, the catalogue, pricing, every course and every ready lesson. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const out: MetadataRoute.Sitemap = [
    { url: `${SITE_URL}/`, lastModified: now, changeFrequency: "daily", priority: 1 },
    { url: `${SITE_URL}/courses`, lastModified: now, changeFrequency: "daily", priority: 0.9 },
    { url: `${SITE_URL}/pricing`, changeFrequency: "monthly", priority: 0.5 },
  ];
  const cat = await getCatalogue({ limit: 120 });
  for (const c of cat?.courses ?? []) {
    out.push({ url: `${SITE_URL}/c/${c.slug}`, changeFrequency: "weekly", priority: 0.8 });
    const d = await getCourse(c.slug);
    for (const w of d?.weeks ?? [])
      for (const l of w.lessons)
        if (l.status === "ready") out.push({ url: `${SITE_URL}/c/${c.slug}/${w.n}/${l.slug}`, changeFrequency: "monthly", priority: 0.6 });
  }
  return out;
}
