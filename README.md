# heyy.coach on Sarvam AI

**Any subject. A complete course. In your language.**

Type what you want to learn. heyy.coach writes a course from beginner to advanced, opens
the first lesson in minutes, and teaches it out loud. Stuck? Say "Hey Coach" and ask, in
any of 11 languages. The coach answers on a blackboard, in your language.

Built for the [Sarvam Year-End Hackathon 2026](https://www.sarvam.ai/year-end-hackathon),
track **Resolution 04: Learn a New Skill**.

## What a learner gets

- **A course on request.** Any subject. A curriculum from beginner to advanced, written
  one lesson at a time: each lesson is written when a learner finishes the one before.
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
   the tutor reads it aloud (Bulbul) while a pen marks the page and a board draws each idea.
3. Create a free account (email sign-up). Now the tutor voices new lines in your language,
   and **Translate into …** on a lesson puts the whole page in your language.
4. Ask **Hey Coach**: say "Hey Coach" (or press Ask) and ask a doubt out loud. Saaras hears
   it, Sarvam 105B answers on a blackboard, Bulbul speaks it.
5. Type any subject in the ask box on the home page to get a new course, or upload a
   syllabus (Document AI). In practice, press **Speak your answer** (Dictate).

Daily credit caps protect the shared Sarvam budget (see [Credit safeguards](#credit-safeguards)).
If a cap is reached, everything already made keeps working and new work resumes the next day.

## Sarvam AI products and where the code calls them

Every Sarvam call is in this repository. Links point at the exact function.

| Sarvam product | What it does in heyy.coach | Called from |
| --- | --- | --- |
| **Sarvam 105B** (`sarvam-105b`, chat completions with strict JSON Schema) | Understands the request, plans the course, writes and reviews each lesson, writes the tutor's chapter-by-chapter plan, writes weekly practice and grades it, translates whole lessons (one JSON call per section) | [`llmGenerate`](api/src/services/sarvam/sarvam.ts#L187), [`llmJson`](api/src/services/sarvam/sarvam.ts#L249); pipeline steps [`intake`](api/src/modules/courses/course-ai.ts#L241), [`judgeSame`](api/src/modules/courses/course-ai.ts#L260) (fallback), [`writeLesson`](api/src/modules/courses/course-ai.ts#L376), [`reviewLesson`](api/src/modules/courses/course-ai.ts#L393), [`writeTutorPlan`](api/src/modules/courses/course-tutor.ts#L408), [`writePractice`](api/src/modules/courses/course-practice.ts#L97), [`gradeTask`](api/src/modules/courses/course-practice.ts#L293), [`translateSectionLlm`](api/src/modules/courses/course-ai.ts#L450) |
| **Sarvam 105B** for Hey Coach | Rewrites the question when Prism is unsure or it is not in English, picks an earlier answer to reuse, writes the blackboard answer (at most 3 scenes of 25 to 60 words), reviews it | [`SarvamClarify.json`](api/src/modules/coach_clarify/providers/sarvam.ts#L48); [`guard`](api/src/modules/coach_clarify/coach-clarify.service.ts#L397), [`findReuse`](api/src/modules/coach_clarify/coach-clarify.service.ts#L460), [`teach`](api/src/modules/coach_clarify/coach-clarify.service.ts#L534) |
| **Sarvam Prism** (`sarvam-prism`, Decisions API `/v2/systemone`) | Calibrated yes/no and choice decisions: "is this the same subject as an existing course?" and Hey Coach's answer / decline / unclear. Used at a probability of 0.6 or more, otherwise Sarvam 105B decides | [`decide`](api/src/services/sarvam/sarvam.ts#L496), [`judgeSame`](api/src/modules/courses/course-ai.ts#L260), [`prismGuard`](api/src/modules/coach_clarify/coach-clarify.service.ts#L431), [`SarvamClarify.decide`](api/src/modules/coach_clarify/providers/sarvam.ts#L96) |
| **Saaras v4** (`saaras:v4`, speech to text) | Hears the learner's spoken question in any of 11 languages and detects which one | [`transcribeQuestion`](api/src/modules/coach_clarify/providers/sarvam.ts#L110), [`transcribe`](api/src/services/sarvam/sarvam.ts#L378) |
| **Dictate** (`/v2/dictate`, clip) | "Speak your answer" in the practice room: up to a minute of speech (two 30-second clips) becomes clean text the learner edits before submitting | [`dictateClip`](api/src/services/sarvam/sarvam.ts#L530), [`dictate`](api/src/modules/courses/course-progress.service.ts#L236), route [`dictate`](api/src/modules/courses/courses.controller.ts#L117) |
| **Bulbul** (`bulbul:v4-flash`, `bulbul:v3`, text to speech) | The tutor's voice and Hey Coach's voice, per language, made on first play and stored | [`speak`](api/src/services/sarvam/sarvam.ts#L334), [`synthesise`](api/src/modules/coach_clarify/providers/sarvam.ts#L126), narration [`clip`](api/src/modules/courses/course-narration.service.ts#L115) |
| **Mayura / Sarvam Translate** (`sarvam-translate:v1`) | Puts each tutor line into the learner's language before Bulbul voices it, translates Hey Coach's answers, and stands in for any lesson section the 105B translation gets wrong | [`translate`](api/src/services/sarvam/sarvam.ts#L456), narration [`clip`](api/src/modules/courses/course-narration.service.ts#L115), Hey Coach [`inLanguageBoard`](api/src/modules/coach_clarify/coach-clarify.service.ts#L699), lesson [`translateLessonSections`](api/src/modules/courses/courses.service.ts#L560) |
| **Document AI** (Parse, `/doc-ai/v1/job/parse`) | "Start a course from your syllabus or notes": reads an uploaded PDF or photo (up to 3 pages, never stored), then Sarvam 105B turns the text into a course request | [`parseDocument`](api/src/services/sarvam/sarvam.ts#L567), [`requestFromDocument`](api/src/modules/courses/courses.service.ts#L264), [`courseFromDocument`](api/src/modules/courses/course-ai.ts#L421), route [`requestFromDocument`](api/src/modules/courses/courses.controller.ts#L206) |
| **Token Factory: Gemma 4** (`gemma4`) | A second, independent safety check on every course request and every lesson before it is published | [`gemmaSafety`](api/src/modules/courses/course-safety.ts#L29) |
| **Token Factory: EmbeddingGemma 2** (`embeddinggemma-2`, `/v2/embeddings`) | Matches a request to a course that already exists, and a Hey Coach question to an earlier answer | [`embedText`](api/src/services/sarvam/sarvam.ts#L278), [`embed`](api/src/modules/courses/course-ai.ts#L403), [`SarvamClarify.embed`](api/src/modules/coach_clarify/providers/sarvam.ts#L87) |

All calls go to `https://api.sarvam.ai` ([`SARVAM_BASE`](api/src/services/sarvam/sarvam.ts#L32))
with the `api-subscription-key` header read from `SARVAM_API_KEY`.

### How a course is made

```
request ─► Sarvam 105B intake ─► Gemma 4 safety ─► EmbeddingGemma match ─► Prism "same subject?" (reuse a course?)
        ─► Sarvam 105B outline + week 1 plan ─► lesson 1: write ─► review ─► Gemma 4 safety ─► publish
        ─► Sarvam 105B tutor plan for that lesson
learner finishes lesson N ─► lesson N+1 is written the same way (one job, one lesson)
learner opens a week's practice ─► Sarvam 105B practice for that week
syllabus upload ─► Document AI parse ─► Sarvam 105B topic ─► the request path above
learner plays a line ─► Sarvam Translate ─► Bulbul ─► stored and reused
"Hey Coach" ─► Saaras ─► Prism guard (105B when unsure) ─► EmbeddingGemma reuse ─► 105B answer + review
           ─► Sarvam Translate ─► Bulbul ─► blackboard
```

### Credits are spent only when a learner needs something

- Nothing is voiced in advance. A tutor line is translated and voiced the first time a
  signed-in learner plays it, then stored and reused (keyed by language and text). The
  player fetches at most the next two lines ahead.
- Lessons are written on demand: a new course gets its outline and lesson 1; each later
  lesson is written when a signed-in learner finishes the one before. A week's practice is
  written when an account first opens it.
- A lesson is translated only when a signed-in learner presses **Translate into …**, once per
  language, then served from the database to everyone. Page views and crawlers never
  trigger a translation.
- A course is shared. The second learner who asks for the same subject gets the finished
  course at once (EmbeddingGemma match plus a Sarvam Prism check).
- Hey Coach reuses an earlier answer when it fully answers the new question.

### Credit safeguards

Every Sarvam call goes through one rupee ledger ([`SarvamLedger`](api/src/services/sarvam/budget.ts#L181)) before it is sent
([`post`](api/src/services/sarvam/sarvam.ts#L69)). Costs are Sarvam's list prices plus 18% GST ([`PRICES`](api/src/services/sarvam/budget.ts#L30)), recorded
per IST day and feature in `sarvam_spend`, which the API and the worker share.

- **Daily cap.** `SARVAM_DAILY_CAP_INR` (default ₹60). At the cap every new call is refused
  with HTTP 503 and a plain message until midnight IST ([`refusal`](api/src/services/sarvam/budget.ts#L101)). Warnings are logged once a
  day at 50% and 80% of the cap (`sarvam spend 50% of daily cap`, `sarvam spend 80% of daily cap`).
- **Feature shares.** Each feature has its own share of the cap (`SARVAM_SHARE_<FEATURE>_INR`):
  voice ₹20, coach ₹15, courses ₹12, translation ₹5, practice ₹3, extras (Prism, Dictate,
  Document AI) ₹5. Calls priced by length (speech, translation) are checked against their
  estimated cost first.
- **Pause switch.** `SARVAM_PAUSED=true` refuses every Sarvam call at once.
- **Per-person limits** ([`DEFAULT_LIMITS`](api/src/modules/access/usage-limits.ts#L17)), counted in Postgres and answered with 429:
  1 new course per account per day and 3 course requests per hour; 3 new Hey Coach answers
  per day (reuses are free) and 10 questions per hour; 2 lesson translations per day; 60 new
  tutor voice lines per day (signed-out visitors hear stored lines, or the browser's voice);
  10 practice reviews per day; 3 spoken answers per day; 1 course from a document per day
  (3 site-wide).
- **When the budget is out**, everything already made keeps working: stored lessons,
  translations, voice lines and Hey Coach answers. Lessons waiting to be written stay queued.

## Architecture

```
browser ──► web (Next.js 16, React 19)          same origin: /api/v1/* is proxied
              │   lesson pages render on the server (English indexed; other languages on request)
              │   wake word on device (ONNX Runtime Web), mic audio only after "Hey Coach"
              ▼
            api (NestJS 11) ──► Sarvam AI (105B, Prism, Saaras, Dictate, Bulbul, Translate, Document AI, Token Factory)
              │   course worker, one lesson per job: plan → write → review → safety → tutor plan
              ▼
            PostgreSQL 16 + pgvector (halfvec(768) embeddings)
```

- `api/` NestJS API. Modules: `courses` (requests, catalogue, worker, progress,
  practice, narration, translation, and every course model call), `coach_clarify`
  (Hey Coach), `access` (guards, the access policy, per-person usage limits), `learner`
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
- `robots.txt` keeps AI-training crawlers (GPTBot, CCBot, ClaudeBot and others) off the
  site and keeps every crawler off the per-language pages.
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
