# heyy.coach on Sarvam AI

**Any subject. A complete course. In your language.**

Type what you want to learn. heyy.coach writes a course from beginner to advanced, opens
the first lesson in minutes, and teaches it out loud. Stuck? Say "Hey Coach" and ask, in
any of 11 languages. The coach answers on a blackboard, in your language.

Built for the [Sarvam Year-End Hackathon 2026](https://www.sarvam.ai/year-end-hackathon),
track **Resolution 04: Learn a New Skill**.

## What a learner gets

- **A course on request.** Any subject. A curriculum from beginner to advanced, written
  one week at a time. When a learner finishes 80% of a week, the next week is written.
- **Lessons built to stick.** Each lesson has the short version, a mental model, core
  concepts, a worked example, real-world use, common misconceptions, an exercise and a
  self-check.
- **A voice tutor.** "Teach with AI" reads the lesson aloud. A pen marks the words it is
  explaining and a board draws each idea.
- **Hey Coach.** A wake word runs in the browser. Say "Hey Coach", ask your question out
  loud, and get an answer drawn and spoken on a blackboard. Answers are saved to notes.
- **Practice that gets graded.** Drills, a hands-on lab and a real-world task every week,
  reviewed with a score and points to improve.
- **11 languages.** English, Hindi, Bengali, Tamil, Telugu, Kannada, Malayalam, Marathi,
  Gujarati, Punjabi and Odia. The page, the tutor's voice and Hey Coach all follow the
  learner's choice.
- **No account needed.** A signed, HttpOnly cookie keeps progress and notes.

## Sarvam AI in every step

| Step | Sarvam product | Where |
| --- | --- | --- |
| Understand the request, plan the course, write and review lessons, write tutor scripts, practice and grading | **Sarvam 105B** (`sarvam-105b`) | `api/src/services/sarvam/sarvam.ts` (`llmGenerate`, `llmJson`) |
| Hey Coach: check the question, write the answer, review it | **Sarvam 105B** | `api/src/modules/coach_clarify/providers/sarvam.ts` |
| Hear the learner's question, detect the language spoken | **Saaras v4** (`saaras:v4`) | `transcribe()` in `sarvam.ts` |
| Voice the tutor and Hey Coach, per language | **Bulbul** (`bulbul:v4-flash`, `bulbul:v3`) | `speak()` in `sarvam.ts` |
| Translate lessons and tutor lines | **Sarvam Translate** (`sarvam-translate:v1`) | `translate()` in `sarvam.ts` |
| Second, independent safety check on every request and lesson | **Gemma 4** on Sarvam Token Factory (`gemma4`) | course safety check |
| Match a request to an existing course; match a question to an earlier answer | **EmbeddingGemma** on Sarvam Token Factory (`embeddinggemma-2`) | `embedText()` in `sarvam.ts` |

All calls go to `https://api.sarvam.ai` with the `api-subscription-key` header.

### Credits are spent only when a learner needs something

- Nothing is voiced in advance. A tutor line is translated and voiced the first time any
  learner plays it, then stored and reused (keyed by language and text).
- A lesson is translated once per language, then served from the database.
- A course is shared. The second learner who asks for the same subject gets the finished
  course at once (EmbeddingGemma match plus a Sarvam 105B check).
- Hey Coach reuses an earlier answer when it fully answers the new question.
- Daily caps per learner and a global daily spend counter.

## Architecture

```
browser ──► web (Next.js 16, React 19)          same origin: /api/v1/* is proxied
              │   lesson pages render on the server (crawlable, ?lang= per language)
              │   wake word on device (ONNX Runtime Web), mic audio only after "Hey Coach"
              ▼
            api (NestJS 11) ──► Sarvam AI (105B, Saaras, Bulbul, Translate, Token Factory)
              │   course worker: plan → write → review → safety → tutor plan → practice
              ▼
            PostgreSQL 16 + pgvector (halfvec(768) embeddings)
```

- `api/` NestJS API. Modules: `courses` (requests, catalogue, worker, progress,
  practice, narration, translation, and every course model call), `coach_clarify`
  (Hey Coach), `access` (learner sessions, guards, the access policy), `learner`
  (anonymous signed-cookie sessions). `api/src/prompts/` holds the prompt pack interface
  and a starter pack.
- `api/src/core/` private submodule (`admitix/heyy-core`) with the production prompt
  texts, accounts and billing. It is optional. See [Private components](#private-components).
- `web/` Next.js site: home and ask box, catalogue, course page, lesson page with the
  tutor and Hey Coach, practice room, language picker.

## Security

- Anonymous learner sessions: HMAC-SHA256 signed, HttpOnly, `SameSite=Lax`, `Secure` in
  production. The API refuses to start in production without a 32+ character
  `LEARNER_SECRET`.
- Every write needs the `X-Coach-Session: 1` header, which a cross-site form cannot send.
- Input validation on every route (`class-validator`, whitelist and forbid unknown fields),
  parameterised SQL only, per-IP and per-learner rate limits, request size limits.
- Strict Content Security Policy and security headers on the site. The browser talks
  only to its own origin.
- Secrets come from the environment only. No keys in the repository.
- Learner audio is sent to Sarvam only after the wake word. The voice setup recordings
  never leave the browser.

## Run it locally

Requirements: Node.js 20+, Docker, a Sarvam API key from
[dashboard.sarvam.ai](https://dashboard.sarvam.ai).

```bash
# 1. Database (PostgreSQL 16 with pgvector)
docker run -d --name heyy-pg -p 55433:5432 \
  -e POSTGRES_USER=heyy -e POSTGRES_PASSWORD=heyy -e POSTGRES_DB=heyy_sarvam \
  pgvector/pgvector:pg16

# 2. API
cd api
cp .env.example .env          # set SARVAM_API_KEY and LEARNER_SECRET
npm install
npm run migration:run
npm run start:dev             # http://localhost:4100/api/v1/health

# 3. Web
cd ../web
cp .env.example .env.local
npm install
npm run dev                   # http://localhost:3000
```

`api/src/core` is a private submodule. Without it the API still builds and runs, with the
starter prompt pack and no accounts or billing (every lesson open). The live site shows the
full product.

## Private components

The production prompt texts, accounts and Pro billing are Admitix's work and live in a
private repository mounted at `api/src/core`. Everything that talks to Sarvam AI, the
output schemas and validators, the product code, the database schema and the site are in
this repository.

## Licence

Copyright (c) 2026 Admitix. All rights reserved. The code is published for reading and
evaluation only. See [LICENSE](LICENSE).

Open-source components keep their own licences. See
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The Hey Coach wake word is adapted from Heed
(Apache-2.0).
