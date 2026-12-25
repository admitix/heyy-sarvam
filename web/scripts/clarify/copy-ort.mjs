#!/usr/bin/env node
/**
 * Copies the ONNX Runtime Web WASM build (pinned in package.json) into public/hey-coach/ort/, where the "Hey Coach"
 * wake-word detector loads it from. Self-hosted so the mic feature never depends on a third-party CDN.
 *   node scripts/clarify/copy-ort.mjs
 */
import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SRC = path.join(ROOT, "node_modules/onnxruntime-web/dist");
const OUT = path.join(ROOT, "public/hey-coach/ort");
mkdirSync(OUT, { recursive: true });
for (const f of ["ort.wasm.min.js", "ort-wasm-simd-threaded.wasm", "ort-wasm-simd-threaded.mjs"]) {
  copyFileSync(path.join(SRC, f), path.join(OUT, f));
  console.log(`copied ${f}`);
}
