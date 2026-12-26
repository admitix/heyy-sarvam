import { Anton, Geist } from "next/font/google";
import localFont from "next/font/local";
import { FlashToast } from "@/components/flash-toast";
import { MotionPrefs } from "@/components/motion-provider";
import "@/app/(site)/v2.css";

/**
 * The design system's root: the --lv2-* tokens (app/(site)/v2.css), Geist, Anton and Departure Mono. Used by the (site)
 * layout and by the root not-found page, which renders outside every route group. Instrument Serif comes from the
 * root layout (--font-instrument-serif). The theme is on <html> (THEME_SCRIPT), so nothing here differs before
 * hydration. Its children honour the OS "reduce motion" setting in every Motion animation (MotionPrefs).
 */
const geist = Geist({
  subsets: ["latin"],
  display: "swap",
  variable: "--lv2-font-sans",
});

// Anton: the condensed display face for big headlines (.heyy-display). One weight, Latin only.
const anton = Anton({
  subsets: ["latin"],
  weight: "400",
  display: "swap",
  variable: "--lv2-font-display",
});
// Departure Mono (MIT, Helena Zhang & Tobias Fried).
const departure = localFont({
  src: "../../app/(site)/fonts/DepartureMono-Regular.woff2",
  display: "swap",
  variable: "--lv2-font-mono",
  fallback: ["ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
});

export function SiteFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className={`lv2 relative min-h-screen ${geist.variable} ${anton.variable} ${departure.variable}`}>
      <MotionPrefs>{children}</MotionPrefs>
      <FlashToast />
    </div>
  );
}
