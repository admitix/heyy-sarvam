/**
 * Renders schema.org JSON-LD (build it with lib/seo.ts). "<" is escaped so no value can close the script tag.
 * Server components only: the tag is in the initial HTML and React never renders it on the client.
 */
export function JsonLd({ data }: { data: Record<string, unknown> }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}
