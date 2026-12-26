import type { NextConfig } from "next";
import path from "node:path";
/**
 * The browser talks only to this origin: /api/v1/* is proxied to the API (API_INTERNAL_URL), so the learner cookie
 * is first-party and the API needs no CORS. Narration and Hey Coach clips are served by the API under the same path.
 */
const API = (process.env.API_INTERNAL_URL || "http://localhost:4000/api/v1").replace(/\/+$/, "");
const CSP = [
  "default-src 'self'",
  // 'wasm-unsafe-eval' for the on-device wake-word model (onnxruntime-web). js.stripe.com: embedded Checkout.
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://js.stripe.com",
  "connect-src 'self' https://api.stripe.com",
  // Stripe's embedded Checkout runs in its own frames.
  "frame-src https://js.stripe.com https://hooks.stripe.com https://checkout.stripe.com",
  "worker-src 'self' blob:",
  "img-src 'self' data: blob:",
  "media-src 'self' blob: data:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "form-action 'self' https://checkout.stripe.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
].join("; ");
/** Pages that carry a single-use token in the URL: never sent on in a Referer header. */
const TOKEN_ROUTES = ["/verify-email", "/reset-password"];
const nextConfig: NextConfig = {
  turbopack: { root: path.join(__dirname) },
  poweredByHeader: false,
  output: "standalone",
  async rewrites() {
    return [
      { source: "/api/v1/:path*", destination: `${API}/:path*` },
      // Production serves /course-media/* from the media bucket at the load balancer, before this app. Locally the
      // same paths (lesson art, the demo video, the Hey Coach wake model) come from the live site.
      { source: "/course-media/:path*", destination: "https://heyy.coach/course-media/:path*" },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: CSP },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          // The microphone is used by Hey Coach on this origin only.
          { key: "Permissions-Policy", value: "camera=(), geolocation=(), microphone=(self)" },
        ],
      },
      ...TOKEN_ROUTES.map((source) => ({ source, headers: [{ key: "Referrer-Policy", value: "no-referrer" }] })),
    ];
  },
};
export default nextConfig;
