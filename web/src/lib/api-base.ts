/**
 * Where the API is. The browser calls it on this origin (/api/v1, proxied by next.config.ts), so the learner cookie
 * is first-party and no CORS is needed. The server calls it directly.
 */
export const PUBLIC_API = "/api/v1";
export const SERVER_API = (process.env.API_INTERNAL_URL || "http://localhost:4000/api/v1").replace(/\/+$/, "");
