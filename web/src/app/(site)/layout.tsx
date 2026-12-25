import { SiteFrame } from "@/components/v2/site-frame";

/** The new design for the whole site: tokens, fonts and the theme (see components/v2/site-frame.tsx). */
export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return <SiteFrame>{children}</SiteFrame>;
}
