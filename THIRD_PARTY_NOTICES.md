# Third-party notices

heyy.coach uses the open-source components below. Each keeps its own licence. This
file lists the ones whose code or assets ship inside this repository, then the main
runtime dependencies.

## Code and assets in this repository

### Heed Wake Word (Apache-2.0)

The "Hey Coach" wake-word detector in `web/src/lib/v2/clarify/wake/` is adapted from
Heed's browser reference implementation. `preprocessing.js` and `filter-coeffs.js` are
Heed's, unmodified. `detector.ts` is a TypeScript adaptation.

- Copyright 2026 Andrei Bulzan
- Licence: Apache License 2.0, full text in
  [`web/src/lib/v2/clarify/wake/LICENSE-heed`](web/src/lib/v2/clarify/wake/LICENSE-heed)
- Notice: [`web/src/lib/v2/clarify/wake/NOTICE-heed`](web/src/lib/v2/clarify/wake/NOTICE-heed)

The wake-word model (`wake.onnx`, served from `/course-media/hey-coach/`) was trained with Heed's tooling.

### Departure Mono (MIT)

The monospace font in `web/src/app/(site)/fonts/`.

- Copyright (c) 2024 Helena Zhang and Tobias Fried
- Licence: MIT, full text in [`web/src/app/(site)/fonts/LICENSE.txt`](web/src/app/(site)/fonts/LICENSE.txt)

### ONNX Runtime Web (MIT)

`npm install` in `web/` copies the ONNX Runtime Web WebAssembly build into
`web/public/hey-coach/ort/` (not committed). Copyright (c) Microsoft Corporation.

## Runtime dependencies

Installed from npm, not committed. Licences as declared by each package.

| Package | Licence |
| --- | --- |
| Next.js, React, React DOM | MIT |
| Motion | MIT |
| Mermaid | MIT |
| Shiki | MIT |
| react-markdown, remark-gfm | MIT |
| Tailwind CSS, tailwind-merge, clsx | MIT |
| lucide-react | ISC |
| onnxruntime-web | MIT |
| NestJS (core, common, config, schedule, throttler, typeorm, platform-express) | MIT |
| Express | MIT |
| TypeORM, node-postgres (pg) | MIT |
| class-validator, class-transformer | MIT |
| winston | MIT |
| dotenv | BSD-2-Clause |
| google-auth-library (optional Cloud Storage for audio) | Apache-2.0 |

Fonts loaded through `next/font/google` (Geist, Instrument Serif, Caveat) are under the
SIL Open Font License 1.1.

## Services

Every AI feature calls Sarvam AI APIs (`api.sarvam.ai`): Sarvam 105B, Saaras, Bulbul,
Sarvam Translate, and Gemma 4 and EmbeddingGemma on Sarvam Token Factory. Use of these
services is subject to Sarvam AI's terms.
