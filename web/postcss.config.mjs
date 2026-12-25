import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

// This app sits inside a multi-project folder. If a lockfile exists in the
// PARENT directory, Next infers it as the workspace root and runs the PostCSS
// transform with that as its working directory. Tailwind v4's `base` defaults
// to `process.cwd()`, so class-candidate scanning would crawl every sibling
// project. Pinning `base` keeps scanning inside this app.
//
// NOTE: this does NOT fix "Can't resolve 'tailwindcss'" — `base` only governs
// source scanning, not `@import` resolution, and `turbopack.root` in
// next.config.ts doesn't help either (the plugin never reads Next's config).
// That failure is caused by the parent lockfile itself; see README/notes.
const projectRoot = dirname(fileURLToPath(import.meta.url));

const config = {
  plugins: {
    "@tailwindcss/postcss": { base: projectRoot },
  },
};

export default config;
