import type { Metadata } from "next";
import { Instrument_Serif } from "next/font/google";
import { SmoothScrollLinks } from "@/components/smooth-scroll-links";
import { MotionProvider } from "@/components/motion-provider";
import { ThemeScript, ThemeSync } from "@/components/v2/theme-sync";
import { SITE_URL, SITE_NAME, SITE_DESCRIPTION, OG_IMAGE } from "@/lib/site";
import "./globals.css";

/**
 * The root of every page. Every page lives in the (site) route group, which adds the design system's frame
 * (components/v2/site-frame.tsx: tokens, Geist, Departure Mono, the flash toast); the root not-found page uses
 * the same frame. Instrument Serif loads here (--font-instrument-serif).
 */
const instrumentSerif = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
  display: "swap",
  variable: "--font-instrument-serif",
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: `${SITE_NAME}: any subject, a complete course`,
  description: SITE_DESCRIPTION,
  applicationName: "heyy.coach",
  category: "education",
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1, "max-video-preview": -1 },
  },
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    locale: "en_IN",
    images: [{ url: OG_IMAGE, width: 1200, height: 630, type: "image/webp", alt: SITE_NAME }],
  },
  twitter: { card: "summary_large_image", images: [OG_IMAGE] },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`relative antialiased ${instrumentSerif.variable}`} suppressHydrationWarning>
      <head>
        {/* Light or dark, before the body paints (suppressHydrationWarning on <html> covers the attribute it sets). */}
        <ThemeScript />
      </head>
      <body suppressHydrationWarning>
        <ThemeSync />
        <MotionProvider>
          {children}
          <SmoothScrollLinks />
        </MotionProvider>
      </body>
    </html>
  );
}
