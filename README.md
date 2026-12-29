<div align="center">

# heyy.coach

**Any subject. A complete course. In your language.**

An AI tutor that writes a full course on anything you ask for, teaches it out loud,
and answers your doubts by voice, in 11 Indian languages. Built on Sarvam AI.

[**Live site → heyy.coach**](https://heyy.coach) · [**Demo video (3.5 min)**](https://drive.google.com/file/d/1GQNqY-jAXloyfWGocCyJAmAQqM_ZRV4K/view?usp=sharing) · Sarvam Year-End Hackathon 2026 · Track: _Resolution 04, Learn a New Skill_

<img src="https://heyy.coach/course-media/docs/home.jpg" alt="heyy.coach home page: type any subject and get a course" width="900">

</div>

## Overview

Most good courses are in English, cost a lot and stop at the basics. heyy.coach lets anyone
type what they want to learn, for example _"Carnatic music for beginners"_ or _"Kubernetes
for data engineers"_, and get a structured course from beginner to advanced, in their own
language.

Each lesson is taught by a voice tutor that points at the page as it speaks. When a learner
is stuck, they say **"Hey Coach"** and ask out loud. The coach answers on a blackboard, in
the language they spoke.

## Features

|                                 |                                                                                                                                                                                                   |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 📚 **A course on request**      | Any subject, planned from beginner to advanced. Every lesson has a short version, a mental model, core concepts, a worked example, real-world use, common mistakes, an exercise and a self-check. |
| 🗣️ **A voice tutor**            | "Teach me this lesson" reads the lesson aloud. A pen marks the words being explained and a board draws each idea.                                                                                 |
| 🎙️ **Hey Coach**                | A wake word runs in the browser. Ask a doubt out loud and get an answer drawn and spoken on a blackboard, saved to your notes.                                                                    |
| ✅ **Graded practice**          | Drills, a hands-on lab and a real-world task every week, reviewed with a score and points to improve. Answers can be spoken.                                                                      |
| 🌏 **11 languages**             | English, Hindi, Bengali, Tamil, Telugu, Kannada, Malayalam, Marathi, Gujarati, Punjabi and Odia, for the page, the tutor's voice and Hey Coach.                                                   |
| 📄 **Start from your syllabus** | Upload a syllabus or notes (PDF or photo) and get a course built around it.                                                                                                                       |

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="https://heyy.coach/course-media/docs/course.jpg" alt="A course page, week by week"></td>
    <td width="50%"><img src="https://heyy.coach/course-media/docs/lesson.jpg" alt="A lesson in Kannada with the voice tutor"></td>
  </tr>
  <tr>
    <td align="center"><sub>A course, week by week</sub></td>
    <td align="center"><sub>A lesson in Kannada, with the voice tutor and Hey Coach</sub></td>
  </tr>
</table>

<p align="center">
  <img src="https://heyy.coach/course-media/docs/main-screen-sketch.jpg" alt="Sketch of the main screen: the lesson, the tutor's board and the Hey Coach blackboard" width="820"><br>
  <sub>The main screen: lesson, tutor and Hey Coach blackboard</sub>
</p>

## Try it

Watch the [demo video](https://drive.google.com/file/d/1GQNqY-jAXloyfWGocCyJAmAQqM_ZRV4K/view?usp=sharing) (3.5 min, recorded on the live site), or try it yourself:

1. Open **[heyy.coach](https://heyy.coach)** and pick your language at the top.
2. Open any course and its first lesson (no account needed), then press **Teach me this lesson**.
3. Create a free account, then press **Ask** or say **"Hey Coach"** to ask a doubt out loud.
4. Type a subject in the box on the home page to get a new course.

## How it works

### Making a course

```mermaid
flowchart LR
    A[Learner asks for a subject] --> B[Sarvam 105B<br/>understands the request]
    B --> C{Gemma 4<br/>safety check}
    C --> D{EmbeddingGemma + Prism<br/>course exists?}
    D -- yes --> E[Open the existing course]
    D -- no --> F[Sarvam 105B<br/>plans the curriculum]
    F --> G[Sarvam 105B<br/>writes and reviews the lesson]
    G --> H{Gemma 4<br/>safety check}
    H --> I[Sarvam 105B<br/>writes the tutor plan]
    I --> J[Lesson published]
```

Lessons are written one at a time: the next lesson is written when a learner finishes the one before.

### Teaching a lesson

```mermaid
flowchart LR
    A[Learner presses play] --> B[Sarvam Translate<br/>line into their language]
    B --> C[Bulbul<br/>voices the line]
    C --> D[Stored and reused<br/>for every learner]
    D --> E[Pen marks the page,<br/>board draws the idea]
```

### Asking Hey Coach

```mermaid
sequenceDiagram
    participant L as Learner
    participant B as Browser
    participant S as Sarvam AI
    L->>B: "Hey Coach, ..."
    Note over B: Wake word runs on device
    B->>S: Saaras: speech to text
    B->>S: Prism: is this about the lesson?
    B->>S: EmbeddingGemma: answered before?
    B->>S: Sarvam 105B: write and review the answer
    B->>S: Sarvam Translate + Bulbul: in the learner's language
    S-->>L: Answer drawn and spoken on the blackboard
```

## Built with Sarvam AI

Every Sarvam call is in this repository.

| Sarvam product                      | Used for                                                                                                                 | Code                                                                                                                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Sarvam 105B**                     | Course planning, lesson writing and review, tutor plans, practice and grading, Hey Coach answers, lesson translation     | [`llmJson`](api/src/services/sarvam/sarvam.ts#L282), [`writeLesson`](api/src/modules/courses/course-ai.ts#L376), [`writeTutorPlan`](api/src/modules/courses/course-tutor.ts#L408) |
| **Sarvam Prism**                    | Calibrated yes/no decisions (Decisions API): "same subject as an existing course?", "is this question about the lesson?" | [`decide`](api/src/services/sarvam/sarvam.ts#L760)                                                                                                                                |
| **Saaras v4**                       | Hears spoken questions and detects the language                                                                          | [`transcribe`](api/src/services/sarvam/sarvam.ts#L453)                                                                                                                            |
| **Dictate**                         | Spoken answers in practice, as clean code-mixed text: the language in its own script, English terms in Latin letters     | [`dictateClip`](api/src/services/sarvam/sarvam.ts#L814)                                                                                                                           |
| **Bulbul**                          | The tutor's and Hey Coach's voice in each language                                                                       | [`speak`](api/src/services/sarvam/sarvam.ts#L398)                                                                                                                                 |
| **Sarvam Translate**                | Tutor lines and Hey Coach answers in the learner's language                                                              | [`translate`](api/src/services/sarvam/sarvam.ts#L569)                                                                                                                             |
| **Document AI**                     | Reads an uploaded syllabus or notes (Parse: text in reading order, billed per page)                                      | [`parseDocument`](api/src/services/sarvam/sarvam.ts#L864)                                                                                                                         |
| **Content Studio: Dubbing**         | The home page's product video, dubbed from English into Hindi, Marathi and Tamil in the tutor's voice                    | [`dub`](api/src/services/sarvam/dubbing.ts#L149)                                                                                                                                  |
| **Token Factory: Gemma 4**          | An independent safety check on every request and lesson                                                                  | [`gemmaSafety`](api/src/modules/courses/course-safety.ts#L29)                                                                                                                     |
| **Token Factory: EmbeddingGemma 2** | Matches requests to existing courses and questions to earlier answers                                                    | [`embedText`](api/src/services/sarvam/sarvam.ts#L311)                                                                                                                             |

## Tech stack

| Layer               | Technology                                         |
| ------------------- | -------------------------------------------------- |
| Web                 | Next.js 16, React 19, Tailwind CSS, Motion         |
| API                 | NestJS 11, TypeORM                                 |
| Database            | PostgreSQL 16 with pgvector                        |
| On-device wake word | ONNX Runtime Web                                   |
| Payments            | Stripe                                             |
| Hosting             | Google Cloud Run, Cloud SQL, Cloud Storage and CDN |

## Getting started

**Requirements:** Node.js 20+, Docker and a Sarvam API key from [dashboard.sarvam.ai](https://dashboard.sarvam.ai).

```bash
# Database
docker run -d --name heyy-pg -p 55433:5432 \
  -e POSTGRES_USER=heyy -e POSTGRES_PASSWORD=heyy -e POSTGRES_DB=heyy_sarvam \
  pgvector/pgvector:pg16

# API (http://localhost:4100/api/v1/health)
cd api
cp .env.example .env        # set SARVAM_API_KEY and LEARNER_SECRET
npm install
npm run migration:run
npm run start:dev

# Web (http://localhost:3000)
cd ../web
cp .env.example .env.local
npm install
npm run dev
```

## Project structure

```text
heyy-sarvam/
├── api/                      NestJS API
│   └── src/
│       ├── services/sarvam/  every Sarvam AI call
│       ├── modules/courses/  course pipeline, lessons, tutor, practice, translation
│       ├── modules/coach_clarify/  Hey Coach
│       ├── modules/access/   sessions, guards, usage limits
│       ├── prompts/          prompt interface and a starter set
│       ├── migrations/       database schema
│       └── core/             private module (see below)
├── web/                      Next.js site
│   └── src/
│       ├── app/              pages
│       ├── components/       lesson, tutor, Hey Coach, practice
│       └── lib/              API client, wake word, languages
```

`api/src/core` is a private module with the production prompts, accounts and billing. The
app builds and runs without it, using the starter prompts with every lesson open.

## License

Copyright © 2026 Admitix. All rights reserved. The code is published for reading and
evaluation only; see [LICENSE](LICENSE). Open-source components keep their own licences;
see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
