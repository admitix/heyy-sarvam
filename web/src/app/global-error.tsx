"use client";

/**
 * The root layout itself failed, so nothing else (CSS, fonts, theme) can be relied on: inline styles in the design
 * system's light palette only.
 */
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "24px",
          background: "#f3f0e4",
          color: "#0a0a08",
          fontFamily: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
        }}
      >
        <main style={{ width: "100%", maxWidth: "520px" }}>
          <p
            style={{
              margin: 0,
              fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
              fontSize: "11px",
              letterSpacing: "0.04em",
              textTransform: "uppercase",
              color: "#cc3300",
            }}
          >
            Something went wrong
          </p>
          <h1 style={{ margin: "12px 0 0", fontSize: "34px", lineHeight: 1.08, letterSpacing: "-0.03em", fontWeight: 600 }}>
            heyy.coach didn&rsquo;t load.
          </h1>
          <p style={{ margin: "14px 0 0", fontSize: "16px", lineHeight: 1.6, color: "#2a2924" }}>
            It&rsquo;s on our side, not yours. Try again in a moment. Your progress is saved in this browser.
          </p>
          <button
            type="button"
            onClick={() => reset()}
            style={{
              marginTop: "28px",
              cursor: "pointer",
              border: "none",
              background: "#0a0a08",
              color: "#f3f0e4",
              fontSize: "15px",
              fontWeight: 600,
              padding: "14px 22px",
              borderRadius: "12px",
            }}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
