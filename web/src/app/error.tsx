"use client";

import "@/app/(site)/v2.css";
import { ErrorView } from "@/components/v2/error-view";

/**
 * A page outside the site frame failed. It still gets the design system's tokens (the fonts fall back to the
 * system sans, since they load with the frame). Pages inside the frame use app/(site)/error.tsx.
 */
export default function Error({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="lv2 min-h-screen">
      <ErrorView reset={reset} />
    </div>
  );
}
