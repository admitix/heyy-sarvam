/** The site proxies /api/v1 on its own origin, so production needs no other origin. */
const DEFAULT_ORIGINS = ['http://localhost:3000'];

/**
 * Allowed browser origins for CORS (local development, where the site and the API run on two ports).
 * A '*' entry is dropped (credentials are enabled, so a wildcard is never valid) unless
 * NODE_ENV !== 'production', where it is kept for local development convenience.
 */
export function getAllowedOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
    const list = env.CORS_ORIGINS
        ? env.CORS_ORIGINS.split(',')
              .map((o) => o.trim())
              .filter(Boolean)
        : DEFAULT_ORIGINS;
    return env.NODE_ENV === 'production' ? list.filter((o) => o !== '*') : list;
}
