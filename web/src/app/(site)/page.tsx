import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ArrowRight, AudioLines, BookOpenCheck, Check, ClipboardCheck, Compass, Languages, PenLine, ShieldCheck, Sparkles } from "lucide-react";
import { Nav } from "@/components/v2/nav";
import { SiteFooter } from "@/components/v2/site-footer";
import { AskBox, AskChips } from "@/components/courses/ask-box";
import { CourseCard, catalogueMeta, toneOf } from "@/components/courses/course-card";
import { HeroStage } from "@/components/courses/hero-stage";
import { Reveal } from "@/components/courses/reveal";
import { getCatalogue, getLive } from "@/lib/courses/api";
import { graph, organization, website } from "@/lib/seo";
import { LANGUAGES } from "@/lib/lang";
import "./heyy.css";

/**
 * Renders schema.org JSON-LD (build it with lib/seo.ts). "<" is escaped so no value can close the script tag.
 * Server components only: the tag is in the initial HTML and React never renders it on the client.
 */
function JsonLd({ data }: { data: Record<string, unknown> }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}

export const metadata: Metadata = {
  title: "heyy.coach: any subject, a complete course, in your language",
  description:
    "Tell heyy.coach what you want to learn. Get a course from beginner to advanced with a voice tutor, Hey Coach and reviewed practice, in 11 Indian languages. Built on Sarvam AI.",
  alternates: { canonical: "/" },
};
export const revalidate = 30;

const STAGE: Record<string, string> = {
  queued: "In the queue",
  waiting: "Next up",
  outline: "Designing the curriculum",
  outline_done: "Curriculum ready",
  planning_week: "Planning lessons",
  week_planned: "Lessons planned",
  writing: "Writing lessons",
  reviewing: "Fact-checking",
  revising: "Improving",
  lesson_ready: "Lessons ready",
  practice: "Writing practice",
  done: "Ready",
};

/**
 * heyy.coach home. One promise (any subject, a complete course, fast), one action (the ask box), then proof: the live
 * strip, real courses, how it works, what is inside, the Sarvam AI behind it. Copy follows Simplified Technical English:
 * short sentences, active voice, one idea per sentence. Motion is CSS and motion/react, and stops for reduced motion.
 */
export default async function Home() {
  const [cat, live] = await Promise.all([getCatalogue({ limit: 12 }), getLive()]);
  const courses = cat?.courses ?? [];
  const building = (live ?? []).filter((l) => l.status === "running" || l.status === "queued");
  const strip = [
    ...(live ?? []).map((l) => ({ slug: l.slug, title: l.title, stream: l.stream, tag: STAGE[l.stage] ?? "Being written", hot: l.status === "running" })),
    ...courses.map((c) => ({ slug: c.slug, title: c.title, stream: c.stream, tag: `${c.weeks_planned} weeks`, hot: false })),
  ].filter((x, i, a) => a.findIndex((y) => y.slug === x.slug) === i);
  const total = (cat?.streams ?? []).reduce((a, s) => a + s.n, 0);

  return (
    <>
      <JsonLd data={graph(organization(), website())} />
      <Nav active="home" />
      <main id="main" className="heyy">
        {/* ── Hero ── */}
        <section className="relative overflow-hidden px-5 pb-20 pt-32 sm:px-6 sm:pt-40">
          <div aria-hidden className="heyy-hero-glow" />
          <div aria-hidden className="heyy-grid-bg" />
          <HeroStage />
          <div className="relative mx-auto max-w-3xl text-center">
            <Link href="/courses" className="heyy-pill-in lv2-mono inline-flex items-center gap-2 rounded-full border border-[var(--lv2-line)] bg-[var(--lv2-card)] px-3 py-1.5 text-[11px] uppercase tracking-[0.1em] text-[var(--lv2-ink-2)] hover:border-[var(--lv2-ink)]">
              <span className="heyy-live-dot" aria-hidden />
              {building.length ? `${building.length} course${building.length > 1 ? "s" : ""} being written now` : `${total} courses in the catalogue`}
              <ArrowRight aria-hidden size={12} />
            </Link>
            <h1 className="heyy-title heyy-rise mt-6 text-[var(--lv2-ink)]">
              Any subject.
              <br />
              <em className="heyy-serif heyy-shine">A complete course.</em>
            </h1>
            <p className="heyy-rise heyy-d1 mx-auto mt-6 max-w-xl text-[18px] leading-relaxed text-[var(--lv2-ink-2)] sm:text-[19px]">
              Tell us what you want to learn. We build a course from beginner to advanced, with a voice tutor, Hey Coach for your questions and practice that gets reviewed. Read and listen in your language: English or 10 Indian languages.
            </p>
            <div className="heyy-rise heyy-d2 mx-auto mt-9 max-w-2xl text-left">
              <Suspense>
                <AskBox autoFocus />
              </Suspense>
              <div className="mt-1 flex justify-center">
                <AskChips />
              </div>
            </div>
          </div>
        </section>

        {/* ── Live strip ── */}
        {strip.length > 0 && (
          <section aria-label="Courses on heyy.coach" className="heyy-strip border-y border-[var(--lv2-line)] bg-[var(--lv2-card)] py-4">
            <div className="heyy-marquee">
              {[0, 1].map((k) => (
                <ul key={k} aria-hidden={k === 1} className="heyy-marquee-track">
                  {strip.map((s) => (
                    <li key={`${k}-${s.slug}`}>
                      <Link href={`/c/${s.slug}`} tabIndex={k === 1 ? -1 : undefined} className="inline-flex items-center gap-2.5 whitespace-nowrap rounded-full px-4 py-1.5 text-[14px] text-[var(--lv2-ink)] hover:bg-[var(--lv2-paper)]">
                        <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: toneOf(s.stream) }} />
                        <span className="font-medium">{s.title}</span>
                        <span className={`lv2-mono text-[10px] uppercase ${s.hot ? "text-[var(--lv2-ember)]" : "text-[var(--lv2-muted)]"}`}>{s.tag}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ))}
            </div>
          </section>
        )}

        {/* ── How it works ── */}
        <section className="mx-auto max-w-6xl px-5 py-24 sm:px-6">
          <Reveal>
            <p className="lv2-mono text-[12px] uppercase tracking-[0.12em] text-[var(--lv2-ember)]">How it works</p>
            <h2 className="heyy-h2 mt-2 max-w-2xl text-[var(--lv2-ink)]">From a question to your first lesson in minutes</h2>
          </Reveal>
          <ol className="mt-12 grid gap-5 md:grid-cols-3">
            {[
              { n: "01", i: Compass, t: "Describe your goal", d: "Write what you want to learn, in your own words. We check the request and match it to the catalogue. If the course exists, it opens at once." },
              { n: "02", i: PenLine, t: "Start learning at once", d: "A new course gets a full curriculum, beginner to advanced. We open lesson 1 as soon as it is ready. The rest of the week arrives while you study." },
              { n: "03", i: BookOpenCheck, t: "Progress, and the course grows", d: "Practise and get your work reviewed. When you finish a lesson, we write the next one for you. Anyone after you gets it at once." },
            ].map((s, i) => (
              <Reveal as="li" key={s.n} delay={i * 0.08} className="heyy-step relative rounded-[24px] border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-7">
                <div className="flex items-center justify-between">
                  <span className="grid h-11 w-11 place-items-center rounded-2xl bg-[var(--lv2-ink)] text-[var(--lv2-volt)]">
                    <s.i aria-hidden size={20} />
                  </span>
                  <span className="lv2-mono text-[13px] text-[var(--lv2-muted)]">{s.n}</span>
                </div>
                <p className="mt-6 text-[21px] font-semibold text-[var(--lv2-ink)]">{s.t}</p>
                <p className="mt-2 leading-relaxed text-[var(--lv2-ink-2)]">{s.d}</p>
              </Reveal>
            ))}
          </ol>
        </section>

        {/* ── Shelves ── */}
        <section className="border-y border-[var(--lv2-line)] bg-[var(--lv2-paper-2)] px-5 py-24 sm:px-6">
          <div className="mx-auto max-w-6xl">
            <Reveal className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="lv2-mono text-[12px] uppercase tracking-[0.12em] text-[var(--lv2-ember)]">The catalogue</p>
                <h2 className="heyy-h2 mt-2 text-[var(--lv2-ink)]">Courses learners are taking now</h2>
              </div>
              <Link href="/courses" className="inline-flex items-center gap-1.5 font-semibold text-[var(--lv2-ink)] underline-offset-4 hover:underline">
                Browse all {total} courses <ArrowRight aria-hidden size={16} />
              </Link>
            </Reveal>
            <ul className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {courses.slice(0, 6).map((c, i) => (
                <Reveal as="li" key={c.slug} delay={i * 0.05}>
                  <CourseCard href={`/c/${c.slug}`} title={c.title} stream={c.stream} domain={c.domain} summary={c.summary} meta={catalogueMeta(c)} cover={c.cover_url} />
                </Reveal>
              ))}
            </ul>
          </div>
        </section>

        {/* ── Inside ── */}
        <section className="bg-[var(--lv2-ink)] px-5 py-24 text-[var(--lv2-paper)] sm:px-6">
          <div className="mx-auto max-w-6xl">
            <Reveal>
              <p className="lv2-mono text-[12px] uppercase tracking-[0.12em] text-[var(--lv2-volt)]">Inside every course</p>
              <h2 className="heyy-h2 mt-2 max-w-3xl">A tutor, a coach and a practice room in one place</h2>
            </Reveal>
            <div className="mt-12 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
              {[
                { i: Sparkles, t: "An AI tutor that points at the page", d: "The tutor teaches each lesson out loud. A pen marks the exact words it explains, and a board draws each idea." },
                { i: AudioLines, t: "Hey Coach", d: "Stuck? Say \u201cHey Coach\u201d and ask out loud, in your language. The coach answers on a blackboard and saves the answer to your notes." },
                { i: ClipboardCheck, t: "Practice that gets reviewed", d: "Every week ends with drills, a hands-on lab and a real-world task. You get a score and clear points to improve." },
                { i: BookOpenCheck, t: "Lessons built to stick", d: "Each lesson has a short summary, a mental model, a worked example, common mistakes, an exercise and a self-check." },
                { i: Languages, t: "In your language", d: "Pick one of 11 languages. The page, the tutor's voice and Hey Coach's answers all follow it." },
                { i: ShieldCheck, t: "Checked for accuracy and safety", d: "A second model reviews every lesson for errors. An independent safety model checks every request and every lesson." },
              ].map(({ i: Icon, t, d }, k) => (
                <Reveal key={t} delay={(k % 3) * 0.06} className="heyy-feature rounded-[24px] border border-white/10 bg-white/[0.03] p-7">
                  <Icon aria-hidden className="text-[var(--lv2-volt)]" />
                  <p className="mt-5 text-[19px] font-semibold">{t}</p>
                  <p className="mt-2 leading-relaxed text-white/70">{d}</p>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* ── Built on Sarvam AI ── */}
        <section id="how" className="mx-auto max-w-6xl scroll-mt-28 px-5 py-24 sm:px-6">
          <Reveal>
            <p className="lv2-mono text-[12px] uppercase tracking-[0.12em] text-[var(--lv2-ember)]">Built on Sarvam AI</p>
            <h2 className="heyy-h2 mt-2 max-w-3xl text-[var(--lv2-ink)]">Each part of a course uses the Sarvam model made for it</h2>
          </Reveal>
          <ul className="mt-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[
              ["Sarvam 105B", "Plans the curriculum, writes and reviews lessons, tutor scripts, practice and Hey Coach answers"],
              ["Saaras", "Hears your question in any of 11 languages, and detects which one you spoke"],
              ["Bulbul", "Gives the tutor and Hey Coach a voice in your language, made only when you press play"],
              ["Sarvam Translate", "Translates each lesson once per language, so the next learner gets it at once"],
              ["Gemma 4", "Checks every request and lesson for safety, as a second opinion"],
              ["EmbeddingGemma", "Matches your request to courses that exist, and your question to answers given before"],
            ].map(([m, d], k) => (
              <Reveal as="li" key={m} delay={(k % 3) * 0.05} className="flex items-start gap-3 rounded-2xl border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-5">
                <Check aria-hidden size={18} className="mt-1 shrink-0 text-[var(--lv2-moss)]" />
                <span>
                  <span className="block font-semibold text-[var(--lv2-ink)]">{m}</span>
                  <span className="text-[15px] text-[var(--lv2-ink-2)]">{d}</span>
                </span>
              </Reveal>
            ))}
          </ul>
          <p className="mt-8 text-[15px] text-[var(--lv2-ink-2)]">
            Learn in {LANGUAGES.map((l) => l.native).join(" · ")}
          </p>
        </section>
        {/* ── FAQ ── */}
        <section className="mx-auto max-w-3xl px-5 pb-24 sm:px-6">
          <h2 className="heyy-h2 text-[var(--lv2-ink)]">Questions</h2>
          <div className="mt-6 divide-y divide-[var(--lv2-line)] border-y border-[var(--lv2-line)]">
            {[
              { q: "Which subjects can I learn?", a: "Almost any subject you can learn: languages, music, programming, business, science, cooking and more. We decline only requests that teach serious harm, such as weapons, malware or self-harm." },
              { q: "How fast is a new course ready?", a: "Your first lesson is usually ready in about two minutes, and we open it for you. The rest of the week arrives while you study." },
              { q: "Who writes the courses?", a: "Sarvam 105B writes each lesson to a fixed structure. A second pass checks it for factual errors and wrong answers, and sends it back for fixes." },
              { q: "Which languages can I learn in?", a: "English, Hindi, Bengali, Tamil, Telugu, Kannada, Malayalam, Marathi, Gujarati, Punjabi and Odia. Choose one at the top of any page. Hey Coach also understands you if you ask in another of these languages." },
              { q: "Do I need an account?", a: "No. Your progress and notes are kept against a private cookie in this browser." },
              { q: "Why does a course sometimes open at once?", a: "Another learner asked for the same subject first. Courses are shared, so you get the finished course immediately." },
              { q: "Is my request public?", a: "No. The catalogue shows only the course title. It never shows what you typed or who asked." },
              { q: "Is this medical, legal or financial advice?", a: "No. Courses on those subjects teach understanding. They tell you when to talk to a qualified professional." },
            ].map((f) => (
              <details key={f.q} className="group py-4">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[17px] font-semibold text-[var(--lv2-ink)]">
                  {f.q}
                  <span aria-hidden className="text-[22px] leading-none text-[var(--lv2-muted)] transition group-open:rotate-45">+</span>
                </summary>
                <p className="mt-2 leading-relaxed text-[var(--lv2-ink-2)]">{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        {/* ── Final ask ── */}
        <section className="px-5 pb-24 sm:px-6">
          <div className="relative mx-auto max-w-4xl overflow-hidden rounded-[32px] bg-[var(--lv2-ink)] px-6 py-14 text-center text-[var(--lv2-paper)] sm:px-12">
            <div aria-hidden className="heyy-hero-glow opacity-60" />
            <h2 className="heyy-h2 relative">
              What will you <em className="heyy-serif">learn</em> next?
            </h2>
            <p className="relative mx-auto mt-3 max-w-lg text-white/70">Write it down. Your first lesson is a few minutes away.</p>
            <div className="relative mx-auto mt-8 max-w-2xl text-left">
              <Suspense>
                <AskBox size="md" id="ask-final" />
              </Suspense>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
