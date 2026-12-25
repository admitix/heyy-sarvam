import type { NextConfig } from "next";
import path from "node:path";
/**
 * The browser talks only to this origin: /api/v1/* is proxied to the API (API_INTERNAL_URL), so the learner cookie
 * is first-party and the API needs no CORS. Narration and Hey Coach clips are served by the API under the same path.
 */
const API = (process.env.API_INTERNAL_URL || "http://localhost:4000/api/v1").replace(/\/+$/, "");
const CSP = [
  "default-src 'self'",
  // 'wasm-unsafe-eval' for the on-device wake-word model (onnxruntime-web).
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "img-src 'self' data: blob:",
  "media-src 'self' blob: data:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
].join("; ");
const nextConfig: NextConfig = {
  turbopack: { root: path.join(__dirname) },
  poweredByHeader: false,
  output: "standalone",
  async rewrites() {
    return [{ source: "/api/v1/:path*", destination: `${API}/:path*` }];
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
    ];
  },
};
export default nextConfig;
