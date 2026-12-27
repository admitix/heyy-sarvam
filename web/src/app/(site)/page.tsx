import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import { ArrowRight, ArrowUpRight, AudioLines, Check, Mic, PenLine, Sparkles } from "lucide-react";
import { Nav } from "@/components/v2/nav";
import { SiteFooter } from "@/components/v2/site-footer";
import { AskBox, AskChips } from "@/components/courses/ask-box";
import { CourseCard, catalogueMeta } from "@/components/courses/course-card";
import { DubbedDemo, HowItWorks, LandingFx } from "@/components/courses/landing";
import { getCatalogue, getLive } from "@/lib/courses/api";
import { graph, organization, website } from "@/lib/seo";
import { LANGUAGES, type Lang } from "@/lib/lang";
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
  title: "heyy.coach: learn anything, in your language",
  description:
    "Type any subject and get a course from beginner to advanced. A voice tutor teaches it out loud. Ask Hey Coach your doubts. Practise every week. 11 languages.",
  alternates: { canonical: "/" },
};
export const revalidate = 30;

/** One sentence, said the way each language's lessons say it: everyday words in the language, technical words in English. */
const SAMPLES: Record<Lang, string> = {
  "en-IN": "A variable is a box that holds a value.",
  "hi-IN": "Variable एक डिब्बा है, जिसमें value रखी जाती है।",
  "bn-IN": "Variable হলো একটা বাক্স, যেখানে value রাখা হয়।",
  "ta-IN": "Variable ஒரு பெட்டி மாதிரி, அதுல value-ஐ வைக்கலாம்.",
  "te-IN": "Variable ఒక డబ్బా లాంటిది, అందులో value ని దాచుకోవచ్చు.",
  "kn-IN": "Variable ಒಂದು ಡಬ್ಬಿ ಇದ್ದ ಹಾಗೆ, ಅದರಲ್ಲಿ value ಇಡಬಹುದು.",
  "ml-IN": "Variable ഒരു പെട്ടി പോലെയാണ്, അതിൽ value സൂക്ഷിക്കാം.",
  "mr-IN": "Variable म्हणजे एक डबा, ज्यात value ठेवली जाते.",
  "gu-IN": "Variable એટલે એક ડબ્બો, જેમાં value રાખવામાં આવે છે.",
  "pa-IN": "Variable ਇੱਕ ਡੱਬਾ ਹੈ, ਜਿਸ ਵਿੱਚ value ਰੱਖੀ ਜਾਂਦੀ ਹੈ।",
  "od-IN": "Variable ହେଉଛି ଗୋଟିଏ ବାକ୍ସ, ଯେଉଁଥିରେ value ରଖାଯାଏ।",
};

const LESSON_PARTS = ["Short version", "Mental model", "Concepts", "Worked example", "Real-world use", "Common mistakes", "Exercise", "Self-check"];

const PLANS = [
  {
    name: "Free",
    price: "₹0",
    items: ["Lesson 1 of every course, no sign-up", "All of week 1 with a free account", "Voice tutor and Hey Coach for your doubts", "Graded practice", "Ask for new courses"],
    note: "No card. We checked twice.",
  },
  { name: "Pro · monthly or yearly", price: "Pro", items: ["Every week of every course", "Beginner to advanced", "Tutor, Hey Coach and practice in all of it"], note: "For people who finish things.", pro: true },
];

const FAQ = [
  { q: "Can it really teach any subject?", a: "Almost any. We say no to subjects that cause serious harm, such as weapons or malware. Sourdough is fine." },
  { q: "How fast is a new course ready?", a: "Lesson 1 is usually ready in about two minutes. The rest of the week arrives while you study." },
  { q: "Do I need an account?", a: "Not for lesson 1 of any course. A free account opens week 1, Hey Coach and practice. Pro opens every week." },
  { q: "What is “code-mixed”?", a: "Everyday words in your language, technical words in English. It is how most of us talk anyway." },
  { q: "Is Hey Coach listening all the time?", a: "The wake word check runs on your device. Your question goes to us after you say “Hey Coach” or press Ask." },
  { q: "Who writes the lessons?", a: "Sarvam 105B writes each lesson to a fixed structure. A second pass checks it for errors and sends it back for fixes." },
  { q: "Is this medical, legal or financial advice?", a: "No. Those courses explain the ideas. They tell you when to see a professional. We are a coach, not a doctor." },
];

/**
 * heyy.coach home. One promise (learn anything, in your language), one action (the ask box), then proof: how it works,
 * a real lesson, the languages, real courses, prices and plain answers. Copy follows Simplified Technical English.
 * Motion is GSAP in components/courses/landing.tsx; every word is in this HTML without it.
 */
export default async function Home() {
  const [cat, live] = await Promise.all([getCatalogue({ limit: 12 }), getLive()]);
  const courses = cat?.courses ?? [];
  const building = (live ?? []).filter((l) => l.status === "running" || l.status === "queued").length;
  const total = (cat?.streams ?? []).reduce((a, s) => a + s.n, 0);

  return (
    <>
      <JsonLd data={graph(organization(), website())} />
      <Nav active="home" />
      <LandingFx>
        <main id="main" className="heyy">
          {/* ── Hero ── */}
          <section className="px-2 pt-[76px] sm:px-4 sm:pt-[88px]">
            <div className="heyy-hero heyy-hero-first relative mx-auto max-w-[1400px] overflow-hidden rounded-[28px] px-5 pb-12 pt-10 sm:rounded-[36px] sm:px-10 sm:pb-16 sm:pt-14 lg:flex lg:items-center lg:px-14 lg:py-12 2xl:max-w-[1600px] 2xl:px-20">
              <div aria-hidden className="heyy-dots-bg absolute inset-0 opacity-50" />
              <div className="relative grid w-full items-center gap-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-6">
                <div>
                  {(building > 0 || total > 0) && (
                    <Link href="/courses" data-hero-after className="lv2-mono inline-flex items-center gap-2 rounded-full border border-[#0a0a08]/15 bg-[#fffcf2] px-3 py-1.5 text-[11px] uppercase tracking-[0.1em] text-[#2a2924] hover:border-[#0a0a08]">
                      <span className="heyy-live-dot" aria-hidden />
                      {building > 0 ? `${building} course${building > 1 ? "s" : ""} being written now` : `${total} courses ready to take`}
                      <ArrowRight aria-hidden size={12} />
                    </Link>
                  )}
                  <h1 data-headline className="heyy-display heyy-headline mt-5 text-[#0a0a08]">
                    <span data-split>Learn anything.</span>
                    <br />
                    <span data-hl className="heyy-hl">
                      <span>In your language.</span>
                    </span>
                  </h1>
                  <p data-hero-after className="mt-6 max-w-xl text-[18px] leading-relaxed text-[#2a2924] sm:text-[20px] 2xl:max-w-2xl 2xl:text-[22px]">
                    Type a subject. We build the course and teach it out loud. You ask doubts and practise every week.
                  </p>
                  <div data-hero-after className="mt-7 max-w-2xl">
                    <Suspense>
                      <AskBox />
                    </Suspense>
                    <div className="mt-4">
                      <AskChips />
                    </div>
                  </div>
                </div>
                <div data-hero-after className="relative mx-auto w-full max-w-[300px] sm:max-w-[420px] lg:max-w-[540px] 2xl:max-w-[660px]">
                  <div data-parallax="-50">
                    <div data-float="7">
                      <Image
                        src="/landing/hero-objects.webp"
                        alt=""
                        width={880}
                        height={880}
                        priority
                        sizes="(min-width: 1536px) 660px, (min-width: 1024px) 540px, (min-width: 640px) 420px, 300px"
                        className="heyy-objects h-auto w-full"
                      />
                    </div>
                  </div>
                  <p className="lv2-mono absolute bottom-2 right-0 rotate-[-3deg] rounded-full bg-[#0a0a08] px-3 py-1.5 text-[11px] text-[#d6ff2e] sm:right-4">
                    Code-mixed. Like you talk.
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* ── How it works ── */}
          <HowItWorks />

          {/* ── See it in your language (Sarvam Dubbing) ── */}
          <DubbedDemo />

          {/* ── A real lesson ── */}
          <section aria-labelledby="lesson-title" className="px-2 py-6 sm:px-4">
            <div className="relative mx-auto max-w-[1400px] overflow-hidden rounded-[28px] 2xl:max-w-[1600px] border border-[var(--lv2-hero-edge)] bg-[#0a0a08] px-5 py-16 text-[#f3f0e4] sm:rounded-[36px] sm:px-10 lg:px-14 lg:py-24">
              <div aria-hidden className="heyy-grid-dark absolute inset-0" />
              <div className="relative grid items-center gap-14 lg:grid-cols-2">
                <div data-reveal>
                  <p className="lv2-mono text-[12px] uppercase tracking-[0.12em] text-[#d6ff2e]">Inside every lesson</p>
                  <h2 id="lesson-title" className="heyy-display mt-3 text-[clamp(2.4rem,5vw,4.2rem)]">
                    Eight parts. <span className="heyy-hl">Zero fluff.</span>
                  </h2>
                  <p className="mt-5 max-w-md text-[17px] leading-relaxed text-white/75">
                    Every lesson has the same eight parts. Read the short version when you are busy. Do the exercise when you are not.
                  </p>
                  <ol className="mt-8 grid max-w-md grid-cols-2 gap-2">
                    {LESSON_PARTS.map((p, i) => (
                      <li key={p} className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2.5 text-[14px]">
                        <span className="lv2-mono text-[11px] text-[#ff7a4f]">0{i + 1}</span>
                        {p}
                      </li>
                    ))}
                  </ol>
                </div>

                <div data-reveal className="relative mx-auto w-full max-w-[520px] py-8 sm:py-10">
                  <article aria-label="Sample lesson" className="relative rounded-[24px] bg-[#fffcf2] p-6 text-[#0a0a08] shadow-[0_40px_80px_-30px_rgb(0_0_0/0.8)] sm:p-8">
                    <p className="lv2-mono text-[11px] uppercase text-[#66645b]">Personal finance · Week 1 · Lesson 3</p>
                    <h3 className="mt-2 text-[26px] font-semibold leading-tight tracking-[-0.02em]">
                      Compound interest, <span className="text-[#b02e08]">slowly</span>
                    </h3>
                    <p className="lv2-mono mt-5 text-[10px] uppercase text-[#b02e08]">Short version</p>
                    <p className="mt-1.5 text-[16px] leading-relaxed">
                      Compound interest matlab <span className="heyy-pen">interest pe bhi interest</span>. Time jitna zyada, growth utni tez.
                    </p>
                    <p className="lv2-mono mt-5 text-[10px] uppercase text-[#b02e08]">Worked example</p>
                    <div className="mt-1.5 rounded-xl bg-[#e8e3d2] px-4 py-3 text-[14px]">
                      ₹10,000 at 10% a year. Year 1: ₹11,000. Year 2: ₹12,100, not ₹12,000.
                    </div>
                    <div className="mt-5 flex items-center gap-3">
                      <span className="inline-flex items-center gap-2 rounded-full bg-[#0a0a08] px-4 py-2 text-[13px] font-semibold text-[#fffcf2]">
                        <AudioLines aria-hidden size={14} className="text-[#d6ff2e]" /> Teach me this lesson
                      </span>
                      <span className="text-[13px] text-[#66645b]">6 min</span>
                    </div>
                  </article>
                  {[
                    { t: "Hinglish mode", i: Sparkles, c: "-left-2 top-0 sm:-left-8", f: "6" },
                    { t: "Pen marks the page", i: PenLine, c: "-bottom-1 right-1 sm:-right-8 sm:bottom-auto sm:top-[96px]", f: "7" },
                    { t: "Answer out loud", i: Mic, c: "-bottom-1 -left-1 sm:-left-6 sm:bottom-0", f: "8" },
                    { t: "+20 XP · Coming Sunday", i: Check, c: "-right-2 -top-1 sm:-right-4", f: "6.5", dim: true },
                  ].map(({ t, i: Icon, c, f, dim }) => (
                    <span key={t} aria-hidden className={`absolute ${c}`}>
                      <span data-float={f} className={`heyy-chip ${dim ? "heyy-chip-soon" : ""}`}>
                        <span className="heyy-chip-icon">
                          <Icon size={13} />
                        </span>
                        {t}
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* ── Languages ── */}
          <section aria-labelledby="lang-title" className="py-24">
            <div data-reveal className="mx-auto max-w-6xl px-5 sm:px-6">
              <p className="lv2-mono text-[12px] uppercase tracking-[0.12em] text-[var(--lv2-ember)]">11 languages</p>
              <h2 id="lang-title" className="heyy-display mt-3 max-w-3xl text-[clamp(2.4rem,5vw,4.2rem)] text-[var(--lv2-ink)]">
                Your language. <span className="heyy-hl">Textbook</span> terms.
              </h2>
              <p className="mt-5 max-w-xl text-[17px] leading-relaxed text-[var(--lv2-ink-2)]">
                Lessons use everyday words in your language. Technical words stay in English, so they match your exams and your job. Pick a language at the top of any page.
              </p>
            </div>
            <div className="heyy-marquee mt-12" aria-label="One sentence in each language">
              {[0, 1].map((k) => (
                <ul key={k} aria-hidden={k === 1} className="heyy-marquee-track heyy-marquee-slow">
                  {LANGUAGES.map((l) => (
                    <li key={`${k}-${l.code}`} lang={l.code === "od-IN" ? "or-IN" : l.code} className="w-[280px] shrink-0 rounded-[22px] border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-5">
                      <p className="lv2-mono text-[11px] uppercase tracking-[0.08em] text-[var(--lv2-ember)]">{l.mix}</p>
                      <p className="mt-3 text-[17px] leading-snug text-[var(--lv2-ink)]">{SAMPLES[l.code]}</p>
                    </li>
                  ))}
                </ul>
              ))}
            </div>
          </section>

          {/* ── Courses ── */}
          {courses.length > 0 && (
            <section aria-labelledby="courses-title" className="border-y border-[var(--lv2-line)] bg-[var(--lv2-paper-2)] px-5 py-24 sm:px-6">
              <div className="mx-auto max-w-6xl">
                <div data-reveal className="flex flex-wrap items-end justify-between gap-4">
                  <div>
                    <p className="lv2-mono text-[12px] uppercase tracking-[0.12em] text-[var(--lv2-ember)]">The catalogue</p>
                    <h2 id="courses-title" className="heyy-display mt-3 text-[clamp(2.4rem,5vw,4.2rem)] text-[var(--lv2-ink)]">
                      Courses people are taking
                    </h2>
                  </div>
                  <Link href="/courses" className="inline-flex items-center gap-1.5 font-semibold text-[var(--lv2-ink)] underline-offset-4 hover:underline">
                    See all {total || ""} courses <ArrowRight aria-hidden size={16} />
                  </Link>
                </div>
                <ul className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                  {courses.slice(0, 6).map((c) => (
                    <li key={c.slug} data-reveal>
                      <CourseCard href={`/c/${c.slug}`} title={c.title} stream={c.stream} domain={c.domain} summary={c.summary} meta={catalogueMeta(c)} cover={c.cover_url} />
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          )}

          {/* ── Pricing teaser ── */}
          <section aria-labelledby="price-title" className="mx-auto max-w-6xl px-5 py-24 sm:px-6">
            <div data-reveal className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="lv2-mono text-[12px] uppercase tracking-[0.12em] text-[var(--lv2-ember)]">Pricing</p>
                <h2 id="price-title" className="heyy-display mt-3 text-[clamp(2.4rem,5vw,4.2rem)] text-[var(--lv2-ink)]">
                  Start <span className="heyy-hl">free</span>. Pay when you are hooked.
                </h2>
              </div>
              <Link href="/pricing" className="inline-flex items-center gap-1.5 font-semibold text-[var(--lv2-ink)] underline-offset-4 hover:underline">
                See prices <ArrowRight aria-hidden size={16} />
              </Link>
            </div>
            <ul className="mt-10 grid gap-5 md:grid-cols-2">
              {PLANS.map((p) => (
                <li
                  key={p.name}
                  data-reveal
                  className={`flex flex-col rounded-[24px] p-7 ${p.pro ? "lv2-inv-stamp border-2 border-[var(--lv2-ink)] bg-[var(--lv2-ink)] text-[var(--lv2-paper)]" : "border border-[var(--lv2-line)] bg-[var(--lv2-card)] text-[var(--lv2-ink)]"}`}
                >
                  <p className={`lv2-mono text-[11px] uppercase tracking-[0.1em] ${p.pro ? "lv2-inv-accent" : "text-[var(--lv2-muted)]"}`}>{p.name}</p>
                  <p className="heyy-display mt-3 text-[44px] leading-none">{p.price}</p>
                  <ul className="mt-6 space-y-2.5 text-[15px]">
                    {p.items.map((it) => (
                      <li key={it} className="flex gap-2.5">
                        <Check aria-hidden size={17} className={`mt-0.5 shrink-0 ${p.pro ? "lv2-inv-accent" : "lv2-ok"}`} />
                        {it}
                      </li>
                    ))}
                  </ul>
                  <p className={`mt-auto pt-8 text-[13px] italic ${p.pro ? "lv2-inv-soft" : "text-[var(--lv2-muted)]"}`}>{p.note}</p>
                </li>
              ))}
            </ul>
          </section>

          {/* ── FAQ ── */}
          <section aria-labelledby="faq-title" className="mx-auto max-w-3xl px-5 pb-24 sm:px-6">
            <h2 id="faq-title" data-reveal className="heyy-display text-[clamp(2.4rem,5vw,4.2rem)] text-[var(--lv2-ink)]">
              Questions
            </h2>
            <div className="mt-6 divide-y divide-[var(--lv2-line)] border-y border-[var(--lv2-line)]">
              {FAQ.map((f) => (
                <details key={f.q} className="group py-4">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 text-[17px] font-semibold text-[var(--lv2-ink)]">
                    {f.q}
                    <span aria-hidden className="text-[22px] leading-none text-[var(--lv2-muted)] transition group-open:rotate-45">
                      +
                    </span>
                  </summary>
                  <p className="mt-2 leading-relaxed text-[var(--lv2-ink-2)]">{f.a}</p>
                </details>
              ))}
            </div>
          </section>

          {/* ── Final ask ── */}
          <section className="px-2 pb-16 sm:px-4">
            <div className="heyy-hero relative mx-auto max-w-[1400px] overflow-hidden rounded-[28px] 2xl:max-w-[1600px] px-5 pb-14 pt-36 text-center sm:rounded-[36px] sm:px-10 md:py-24">
              <Image
                src="/landing/finish-objects.webp"
                alt=""
                width={1376}
                height={380}
                loading="lazy"
                sizes="(min-width: 1400px) 1400px, 100vw"
                className="heyy-objects-wide pointer-events-none absolute left-0 top-6 w-full md:left-1/2 md:top-1/2 md:max-w-[1400px] md:-translate-x-1/2 md:-translate-y-1/2"
              />
              <div className="relative mx-auto max-w-2xl">
                <h2 className="heyy-display text-[clamp(2.6rem,6vw,5rem)] text-[#0a0a08]">
                  What do you want to <span className="heyy-hl">learn</span>?
                </h2>
                <p className="mx-auto mt-4 max-w-md text-[17px] text-[#2a2924]">Type it below. Lesson 1 is a few minutes away. Procrastination is not a subject. Yet.</p>
                <div className="mt-8 text-left">
                  <Suspense>
                    <AskBox size="md" id="ask-final" />
                  </Suspense>
                </div>
                <Link href="/courses" className="mt-2 inline-flex items-center gap-1.5 text-[15px] font-semibold text-[#0a0a08] underline underline-offset-4">
                  Or browse the catalogue <ArrowUpRight aria-hidden size={15} />
                </Link>
              </div>
            </div>
          </section>
        </main>
      </LandingFx>
      <SiteFooter />
    </>
  );
}
