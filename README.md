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
- **Free to start.** Lesson 1 of every course needs no account. A free account opens
  week 1, Hey Coach and practice; Pro opens every week.

## Try it in 60 seconds

1. Open **https://heyy.coach** and pick your language at the top (11 languages).
2. Open any course and its first lesson: no account needed. Press **Teach me this lesson**:
   the tutor reads it aloud in your language (Bulbul) while a pen marks the page.
3. Create a free account to ask **Hey Coach**: say "Hey Coach" (or press Ask) and ask a
   doubt out loud. Saaras hears it, Sarvam 105B answers on a blackboard, Bulbul speaks it.
4. Type any subject in the ask box on the home page to get a new course (free account).

## Sarvam AI products and where the code calls them

Every Sarvam call is in this repository. Links point at the exact function.

| Sarvam product | What it does in heyy.coach | Called from |
| --- | --- | --- |
| **Sarvam 105B** (`sarvam-105b`, chat completions with strict JSON Schema) | Understands the request, plans the course, writes and reviews every lesson, writes the tutor's chapter-by-chapter plan, writes weekly practice and grades it | [`llmGenerate`](api/src/services/sarvam/sarvam.ts#L141), [`llmJson`](api/src/services/sarvam/sarvam.ts#L201); pipeline steps [`intake`](api/src/modules/courses/course-ai.ts#L222), [`judgeSame`](api/src/modules/courses/course-ai.ts#L233), [`writeLesson`](api/src/modules/courses/course-ai.ts#L326), [`reviewLesson`](api/src/modules/courses/course-ai.ts#L342), [`writeTutorPlan`](api/src/modules/courses/course-tutor.ts#L408), [`writePractice`](api/src/modules/courses/course-practice.ts#L97), [`gradeTask`](api/src/modules/courses/course-practice.ts#L291) |
| **Sarvam 105B** for Hey Coach | Checks the question is about the lesson, picks an earlier answer to reuse, writes the blackboard answer, reviews it | [`SarvamClarify.json`](api/src/modules/coach_clarify/providers/sarvam.ts#L44); [`guard`](api/src/modules/coach_clarify/coach-clarify.service.ts#L377), [`findReuse`](api/src/modules/coach_clarify/coach-clarify.service.ts#L403), [`teach`](api/src/modules/coach_clarify/coach-clarify.service.ts#L477) |
| **Saaras v4** (`saaras:v4`, speech to text) | Hears the learner's spoken question in any of 11 languages and detects which one | [`transcribeQuestion`](api/src/modules/coach_clarify/providers/sarvam.ts#L92), [`transcribe`](api/src/services/sarvam/sarvam.ts#L327) |
| **Bulbul** (`bulbul:v4-flash`, `bulbul:v3`, text to speech) | The tutor's voice and Hey Coach's voice, per language, made on first play and stored | [`speak`](api/src/services/sarvam/sarvam.ts#L285), [`synthesise`](api/src/modules/coach_clarify/providers/sarvam.ts#L107), narration [`clip`](api/src/modules/courses/course-narration.service.ts#L110) |
| **Mayura / Sarvam Translate** (`sarvam-translate:v1`) | Translates each lesson once per language, the tutor's lines before they are voiced, and Hey Coach's answers | [`translate`](api/src/services/sarvam/sarvam.ts#L394), lesson [`translation`](api/src/modules/courses/courses.controller.ts#L166), Hey Coach [`inLanguageBoard`](api/src/modules/coach_clarify/coach-clarify.service.ts#L642) |
| **Token Factory: Gemma 4** (`gemma4`) | A second, independent safety check on every course request and every lesson before it is published | [`gemmaSafety`](api/src/modules/courses/course-safety.ts#L28) |
| **Token Factory: EmbeddingGemma 2** (`embeddinggemma-2`, `/v2/embeddings`) | Matches a request to a course that already exists, and a Hey Coach question to an earlier answer | [`embedText`](api/src/services/sarvam/sarvam.ts#L230), [`embed`](api/src/modules/courses/course-ai.ts#L352), [`SarvamClarify.embed`](api/src/modules/coach_clarify/providers/sarvam.ts#L82) |

All calls go to `https://api.sarvam.ai` ([`SARVAM_BASE`](api/src/services/sarvam/sarvam.ts#L14))
with the `api-subscription-key` header read from `SARVAM_API_KEY`.

### How a course is made

```
request ─► Sarvam 105B intake ─► Gemma 4 safety ─► EmbeddingGemma match (reuse a course?)
        ─► Sarvam 105B plan ─► per lesson: write ─► review ─► Gemma 4 safety ─► publish
        ─► Sarvam 105B tutor plan (per chapter) ─► Sarvam 105B practice
learner plays a line ─► Sarvam Translate ─► Bulbul ─► stored and reused
"Hey Coach" ─► Saaras ─► Sarvam 105B guard ─► EmbeddingGemma reuse ─► 105B answer + review
           ─► Sarvam Translate ─► Bulbul ─► blackboard
```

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
