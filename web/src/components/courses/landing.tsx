"use client";

import { useRef, useState, type ReactNode } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";
import { useGSAP } from "@gsap/react";
import { AudioLines, Check, ClipboardCheck, Mic, NotebookPen, PenLine, Play, Sparkles, Trophy } from "lucide-react";
import { cn } from "@/lib/utils";

gsap.registerPlugin(useGSAP, ScrollTrigger, SplitText);

const MOTION_OK = "(prefers-reduced-motion: no-preference)";

/**
 * The home page's motion layer. Every animation is added inside gsap.matchMedia for "no reduced motion", so a learner
 * who asks for less motion gets a still page with all content visible. The page's HTML is complete without this file.
 *   [data-split]     headline text, split into characters that rise in (SplitText)
 *   [data-hl]        the headline's highlighted phrase, swiped in after the text
 *   [data-float]     objects that bob gently (value: seconds per cycle)
 *   [data-parallax]  objects that drift while the page scrolls (value: pixels)
 *   [data-reveal]    blocks that fade up the first time they scroll into view
 */
export function LandingFx({ children, className }: { children: ReactNode; className?: string }) {
  const root = useRef<HTMLDivElement>(null);
  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add(MOTION_OK, () => {
        const hl = gsap.utils.toArray<HTMLElement>("[data-hl]");
        SplitText.create("[data-split]", {
          type: "chars",
          autoSplit: true,
          onSplit: (s) => {
            const tl = gsap.timeline();
            tl.set("[data-headline]", { visibility: "visible" });
            tl.from(s.chars, { yPercent: 80, autoAlpha: 0, rotate: 6, duration: 0.7, ease: "back.out(1.6)", stagger: 0.025 });
            if (hl.length) tl.from(hl, { scaleX: 0, transformOrigin: "0% 50%", duration: 0.55, ease: "power3.out" }, "-=0.35");
            tl.from("[data-hero-after]", { y: 18, autoAlpha: 0, duration: 0.6, ease: "power2.out", stagger: 0.08 }, "-=0.3");
            return tl;
          },
        });

        gsap.utils.toArray<HTMLElement>("[data-float]").forEach((el, i) => {
          const s = Number(el.dataset.float) || 6;
          gsap.to(el, { y: -14, rotate: i % 2 ? 1.5 : -1.5, duration: s / 2, ease: "sine.inOut", yoyo: true, repeat: -1, delay: i * 0.4 });
        });
        gsap.utils.toArray<HTMLElement>("[data-parallax]").forEach((el) => {
          gsap.to(el, {
            y: Number(el.dataset.parallax) || -60,
            ease: "none",
            scrollTrigger: { trigger: el, start: "top bottom", end: "bottom top", scrub: 0.6 },
          });
        });

        const reveal = gsap.utils.toArray<HTMLElement>("[data-reveal]");
        gsap.set(reveal, { autoAlpha: 0, y: 28 });
        ScrollTrigger.batch(reveal, {
          start: "top 88%",
          once: true,
          onEnter: (els) => gsap.to(els, { autoAlpha: 1, y: 0, duration: 0.7, ease: "power3.out", stagger: 0.08, overwrite: true }),
        });
      });
    },
    { scope: root },
  );
  return (
    <div ref={root} className={className}>
      {children}
    </div>
  );
}

type Step = { tab: string; title: string; body: string; aside: string; visual: ReactNode };

const STEPS: Step[] = [
  {
    tab: "Ask",
    title: "Type a subject. Get a course.",
    body: "Type any subject, or upload a syllabus. We plan a course from beginner to advanced. If the course exists, it opens at once.",
    aside: "Yes, “sourdough” counts as a subject.",
    visual: <AskVisual />,
  },
  {
    tab: "Learn out loud",
    title: "Press “Teach me this lesson”.",
    body: "A voice tutor reads the lesson to you. A pen marks the words it explains. A board draws each idea.",
    aside: "Like a tuition teacher, minus the strict uncle energy.",
    visual: <TeachVisual />,
  },
  {
    tab: "Ask Hey Coach",
    title: "Stuck? Say “Hey Coach”.",
    body: "Say the wake word or press Ask. Ask your doubt out loud. The coach draws and speaks the answer on a blackboard.",
    aside: "Every answer goes to your notes. You will need them.",
    visual: <CoachVisual />,
  },
  {
    tab: "Practice",
    title: "Practise every week.",
    body: "Each week has drills, a lab and a real-world task. We grade your work and tell you what to fix. You can speak your answers.",
    aside: "The grader is honest. Sometimes painfully.",
    visual: <PracticeVisual />,
  },
  {
    tab: "Finish",
    title: "Go from beginner to advanced.",
    body: "Each week builds on the last one. Finish the final week and you have done the whole course, at your own speed.",
    aside: "We cannot do the studying for you. We tried.",
    visual: <FinishVisual />,
  },
];

/**
 * "How it works": a tab strip with one large visual per step. On wide screens (and only with motion allowed) the
 * section pins while you scroll and the tabs step forward on their own; a click jumps to that step. Every panel is in
 * the HTML; the inactive ones are hidden from view and from assistive tech.
 */
export function HowItWorks() {
  const root = useRef<HTMLElement>(null);
  const pin = useRef<ScrollTrigger | null>(null);
  const [active, setActive] = useState(0);
  const n = STEPS.length;

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add(`${MOTION_OK} and (min-width: 1024px) and (min-height: 760px)`, () => {
        pin.current = ScrollTrigger.create({
          trigger: root.current,
          start: "top top",
          end: () => `+=${n * 420}`,
          pin: true,
          anticipatePin: 1,
          onUpdate: (self) => setActive(Math.min(n - 1, Math.floor(self.progress * n))),
        });
        return () => {
          pin.current = null;
        };
      });
    },
    { scope: root },
  );

  const go = (i: number) => {
    const st = pin.current;
    if (st) window.scrollTo({ top: st.start + ((i + 0.5) / n) * (st.end - st.start), behavior: "smooth" });
    setActive(i);
  };

  return (
    <section ref={root} id="how" aria-labelledby="how-title" className="scroll-mt-20 bg-[var(--lv2-paper)] px-4 py-20 sm:px-6 lg:flex lg:min-h-[min(100vh,1000px)] lg:flex-col lg:justify-center lg:py-16">
      <div className="mx-auto w-full max-w-6xl">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="lv2-mono text-[12px] uppercase tracking-[0.12em] text-[var(--lv2-ember)]">How it works</p>
            <h2 id="how-title" className="heyy-display mt-3 text-[clamp(2.4rem,5vw,4rem)] text-[var(--lv2-ink)]">
              Five steps. <span className="heyy-hl">No lectures</span> to sit through.
            </h2>
          </div>
          <p className="lv2-mono text-[12px] text-[var(--lv2-muted)]">
            Step {active + 1} of {n}
          </p>
        </div>

        <div role="tablist" aria-label="How heyy.coach works" className="heyy-tabs mt-8 flex overflow-x-auto rounded-2xl border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-1">
          {STEPS.map((s, i) => (
            <button
              key={s.tab}
              type="button"
              role="tab"
              id={`how-tab-${i}`}
              aria-selected={active === i}
              aria-controls={`how-panel-${i}`}
              tabIndex={active === i ? 0 : -1}
              onClick={() => go(i)}
              onKeyDown={(e) => {
                if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
                const next = (i + (e.key === "ArrowRight" ? 1 : n - 1)) % n;
                go(next);
                document.getElementById(`how-tab-${next}`)?.focus();
              }}
              className={cn(
                "relative flex min-h-11 flex-1 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-4 text-[14px] font-semibold transition-colors",
                active === i ? "bg-[var(--lv2-ink)] text-[var(--lv2-paper)]" : "text-[var(--lv2-ink-2)] hover:bg-[var(--lv2-paper-2)]",
              )}
            >
              <span className={cn("lv2-mono text-[11px]", active === i ? "text-[var(--lv2-volt)]" : "text-[var(--lv2-muted)]")}>0{i + 1}</span>
              {s.tab}
            </button>
          ))}
        </div>

        <div className="mt-5 grid">
          {STEPS.map((s, i) => (
            <div
              key={s.tab}
              role="tabpanel"
              id={`how-panel-${i}`}
              aria-labelledby={`how-tab-${i}`}
              inert={active !== i}
              className={cn(
                "heyy-panel grid gap-6 rounded-[28px] border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-5 [grid-area:1/1] sm:p-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-10",
                active === i ? "is-on" : "is-off",
              )}
            >
              <div className="flex flex-col">
                <span className="lv2-mono inline-flex w-fit rounded-full border border-[var(--lv2-line-strong)] px-2.5 py-1 text-[11px] text-[var(--lv2-ink-2)]">0{i + 1} / 0{n}</span>
                <h3 className="mt-5 text-[clamp(1.6rem,2.6vw,2.2rem)] font-semibold leading-tight tracking-[-0.02em] text-[var(--lv2-ink)]">{s.title}</h3>
                <p className="mt-3 max-w-md text-[16px] leading-relaxed text-[var(--lv2-ink-2)]">{s.body}</p>
                <p className="mt-auto pt-6 text-[14px] italic text-[var(--lv2-muted)]">{s.aside}</p>
              </div>
              <div className="relative min-h-[300px] overflow-hidden rounded-[22px] sm:min-h-[340px]">{s.visual}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ── Step visuals: static product mock-ups, decorative ── */

function Frame({ children, tone = "ember" }: { children: ReactNode; tone?: "ember" | "ink" | "volt" | "board" }) {
  const bg = {
    ember: "bg-[linear-gradient(135deg,#ff6a2f,#ff4410)]",
    ink: "bg-[linear-gradient(135deg,#1c1c19,#0a0a08)]",
    volt: "bg-[linear-gradient(135deg,#e6ff7a,#c2ef1f)]",
    board: "bg-[linear-gradient(135deg,#2f5d46,#1f3f30)]",
  }[tone];
  return (
    <div aria-hidden className={cn("absolute inset-0 flex items-center justify-center p-5 sm:p-8", bg)}>
      <div className="heyy-dots-bg absolute inset-0 opacity-40" />
      <div className="relative w-full max-w-[460px]">{children}</div>
    </div>
  );
}

function AskVisual() {
  const weeks = [
    ["W1", "Swaras and the sruti box", "Beginner"],
    ["W2", "Sarali varisai", "Beginner"],
    ["W3", "Alankarams in three speeds", "Intermediate"],
    ["W4", "Your first geetham", "Intermediate"],
    ["W5", "Varnams and manodharma", "Advanced"],
  ];
  return (
    <Frame tone="ember">
      <div className="rounded-2xl border-2 border-[#0a0a08] bg-[#fffcf2] p-2 pl-4 shadow-[5px_5px_0_#0a0a08]">
        <div className="flex items-center gap-2 text-[15px] text-[#0a0a08]">
          <Sparkles size={16} className="text-[#ff4410]" />
          <span className="flex-1 truncate font-medium">Carnatic music for beginners</span>
          <span className="rounded-xl bg-[#0a0a08] px-3 py-2 text-[12px] font-semibold text-[#fffcf2]">Build</span>
        </div>
      </div>
      <ol className="mt-4 space-y-1.5 rounded-2xl bg-[#0a0a08] p-4 text-[#f3f0e4]">
        {weeks.map(([w, t, l]) => (
          <li key={w} className="flex items-center gap-3 rounded-xl bg-white/[0.06] px-3 py-2 text-[13px]">
            <span className="lv2-mono text-[11px] text-[#d6ff2e]">{w}</span>
            <span className="truncate">{t}</span>
            <span className="lv2-mono ml-auto shrink-0 text-[10px] uppercase text-white/50">{l}</span>
          </li>
        ))}
      </ol>
    </Frame>
  );
}

function TeachVisual() {
  return (
    <Frame tone="ink">
      <div className="grid grid-cols-5 gap-3">
        <div className="col-span-3 rounded-2xl bg-[#fffcf2] p-4 text-[#0a0a08]">
          <p className="lv2-mono text-[10px] uppercase text-[#b02e08]">Mental model</p>
          <p className="mt-2 text-[14px] leading-relaxed">
            Recursion matlab ek function jo <span className="heyy-pen">khud ko call karta hai</span>, har baar ek chhote problem ke saath.
          </p>
          <div className="mt-3 flex items-center gap-2 text-[11px] text-[#2a2924]">
            <PenLine size={13} className="text-[#ff4410]" /> The pen follows the voice
          </div>
        </div>
        <div className="col-span-2 flex flex-col justify-between rounded-2xl bg-[#24513c] p-3 text-[#f3f0e4]">
          <svg viewBox="0 0 120 100" className="w-full" fill="none" stroke="#f3f0e4" strokeWidth="2" strokeLinecap="round">
            <rect x="35" y="6" width="50" height="18" rx="5" />
            <rect x="20" y="40" width="40" height="16" rx="5" />
            <rect x="12" y="74" width="30" height="14" rx="5" stroke="#d6ff2e" />
            <path d="M60 24 L42 40 M40 56 L28 74" />
          </svg>
          <p className="lv2-mono text-[9px] uppercase text-white/60">The board draws it</p>
        </div>
      </div>
      <div className="mt-3 flex items-center gap-3 rounded-2xl bg-[#ff4410] px-4 py-3 text-white">
        <span className="grid h-9 w-9 place-items-center rounded-full bg-white text-[#ff4410]">
          <Play size={15} fill="currentColor" />
        </span>
        <span className="text-[14px] font-semibold">Teach me this lesson</span>
        <span className="heyy-wave ml-auto flex h-6 items-center gap-[3px]">
          {[10, 18, 8, 22, 14, 20, 9, 16].map((h, i) => (
            <span key={i} style={{ height: h }} className="w-[3px] rounded-full bg-white/90" />
          ))}
        </span>
      </div>
    </Frame>
  );
}

function CoachVisual() {
  return (
    <Frame tone="board">
      <div className="ml-auto w-fit max-w-[80%] rounded-2xl rounded-br-md bg-[#fffcf2] px-4 py-2.5 text-[14px] text-[#0a0a08] shadow-lg">
        <span className="flex items-center gap-2">
          <Mic size={14} className="text-[#ff4410]" /> Hey Coach, SIP aur FD mein kya fark hai?
        </span>
      </div>
      <div className="heyy-chalk mt-4 rounded-2xl border-[6px] border-[#a9784a] bg-[#1f3f30] p-4 text-[#f3f0e4]">
        <p className="text-[15px]">SIP = har mahine thoda invest</p>
        <p className="mt-1 text-[15px]">FD = ek baar, fixed return</p>
        <svg viewBox="0 0 200 44" className="mt-2 w-full" fill="none" stroke="#f3f0e4" strokeWidth="2" strokeLinecap="round">
          <path d="M4 40 L40 34 L76 30 L112 22 L148 14 L196 4" stroke="#d6ff2e" />
          <path d="M4 40 L196 26" strokeDasharray="5 6" />
        </svg>
      </div>
      <div className="mt-3 flex items-center gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#d6ff2e] px-3 py-1.5 text-[12px] font-semibold text-[#0a0a08]">
          <NotebookPen size={13} /> Saved to notes
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-[12px] text-white/80">
          <AudioLines size={13} /> Speaking
        </span>
      </div>
    </Frame>
  );
}

function PracticeVisual() {
  return (
    <Frame tone="volt">
      <div className="rounded-2xl bg-[#fffcf2] p-4 text-[#0a0a08] shadow-[5px_5px_0_#0a0a08]">
        <div className="flex items-center justify-between">
          <p className="lv2-mono text-[10px] uppercase text-[#66645b]">Week 2 practice</p>
          <ClipboardCheck size={16} />
        </div>
        <ul className="mt-3 grid grid-cols-3 gap-2 text-center text-[12px] font-semibold">
          {["Drills", "Lab", "Real-world task"].map((t, i) => (
            <li key={t} className={cn("rounded-xl px-2 py-2", i === 0 ? "bg-[#0a0a08] text-[#fffcf2]" : "bg-[#e8e3d2]")}>
              {t}
            </li>
          ))}
        </ul>
        <div className="mt-4 flex items-end gap-3">
          <p className="heyy-display text-[56px] leading-none">8/10</p>
          <p className="pb-1.5 text-[13px] text-[#2a2924]">Good start. Fix two things.</p>
        </div>
        <ul className="mt-3 space-y-1.5 text-[13px]">
          <li className="flex gap-2"><Check size={15} className="mt-0.5 shrink-0 text-[#3d7a17]" /> Correct base case.</li>
          <li className="flex gap-2"><span className="mt-0.5 w-[15px] shrink-0 text-center font-bold text-[#b02e08]">!</span> You forgot the empty list.</li>
        </ul>
      </div>
      <div className="mt-3 inline-flex items-center gap-2 rounded-full bg-[#0a0a08] px-4 py-2 text-[13px] font-semibold text-[#fffcf2]">
        <Mic size={14} className="text-[#d6ff2e]" /> Answer out loud
      </div>
    </Frame>
  );
}

function FinishVisual() {
  return (
    <Frame tone="ink">
      <ol className="space-y-2">
        {["Week 1 · Beginner", "Week 2 · Beginner", "Week 3 · Intermediate", "Week 4 · Intermediate", "Week 5 · Advanced"].map((w) => (
          <li key={w} className="flex items-center gap-3 rounded-xl bg-white/[0.07] px-3 py-2.5 text-[13px] text-[#f3f0e4]">
            <span className="grid h-6 w-6 place-items-center rounded-full bg-[#d6ff2e] text-[#0a0a08]">
              <Check size={13} strokeWidth={3} />
            </span>
            {w}
            <span className="lv2-mono ml-auto text-[10px] uppercase text-[#d6ff2e]">Done</span>
          </li>
        ))}
      </ol>
      <div className="mt-3 flex items-center gap-3 rounded-2xl border border-dashed border-white/25 px-4 py-3 text-[13px] text-white/80">
        <Trophy size={18} className="shrink-0 text-[#ffc94d]" />
        <span>Journey map, XP and a weekly streak ring.</span>
        <span className="lv2-mono ml-auto shrink-0 rounded-full bg-[#ff4410] px-2 py-0.5 text-[10px] uppercase text-white">Coming Sunday</span>
      </div>
    </Frame>
  );
}

/* ── See it in your language: the product video, dubbed by Sarvam ── */

const DEMO = "/course-media/demo";
const DUBS = [
  { code: "en", lang: "en-IN", label: "English", src: `${DEMO}/heyy-demo-en.mp4` },
  { code: "hi", lang: "hi-IN", label: "हिन्दी", src: `${DEMO}/heyy-demo-hi.mp4` },
  { code: "mr", lang: "mr-IN", label: "मराठी", src: `${DEMO}/heyy-demo-mr.mp4` },
  { code: "ta", lang: "ta-IN", label: "தமிழ்", src: `${DEMO}/heyy-demo-ta.mp4` },
] as const;

/**
 * A 15-second product video with one tab per language. English is the tutor's own voice (Bulbul); the other three
 * are the same file dubbed by Sarvam Dubbing (api/src/core/ops/dub-demo.ts). A tab swaps the video's source and keeps
 * playing when the previous one was playing. Nothing loads until the learner presses play (preload="none").
 */
export function DubbedDemo() {
  const video = useRef<HTMLVideoElement>(null);
  const [active, setActive] = useState(0);
  const n = DUBS.length;

  const go = (i: number) => {
    const v = video.current;
    const playing = v ? !v.paused && !v.ended : false;
    setActive(i);
    if (!v) return;
    v.src = DUBS[i].src;
    if (playing) void v.play().catch(() => undefined);
  };

  return (
    <section aria-labelledby="dub-title" className="bg-[var(--lv2-paper)] px-4 pb-20 sm:px-6">
      <div className="mx-auto grid w-full max-w-6xl items-center gap-8 rounded-[28px] border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-5 sm:p-8 lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)] lg:gap-10">
        <div data-reveal>
          <p className="lv2-mono text-[12px] uppercase tracking-[0.12em] text-[var(--lv2-ember)]">See it in your language</p>
          <h2 id="dub-title" className="heyy-display mt-3 text-[clamp(2.1rem,4vw,3.4rem)] text-[var(--lv2-ink)]">
            Same lesson. <span className="heyy-hl">Your language.</span>
          </h2>
          <p className="mt-4 max-w-md text-[16px] leading-relaxed text-[var(--lv2-ink-2)]">
            One video, four voices. Pick a language and press play. The tutor sounds the same in all of them.
          </p>
          <p className="mt-4 text-[14px] italic text-[var(--lv2-muted)]">We did not hire four narrators. We asked nicely.</p>
          <div role="tablist" aria-label="Video language" className="heyy-tabs mt-6 flex overflow-x-auto rounded-2xl border border-[var(--lv2-line)] bg-[var(--lv2-paper)] p-1">
            {DUBS.map((d, i) => (
              <button
                key={d.code}
                type="button"
                role="tab"
                id={`dub-tab-${d.code}`}
                lang={d.lang}
                aria-selected={active === i}
                aria-controls="dub-panel"
                tabIndex={active === i ? 0 : -1}
                onClick={() => go(i)}
                onKeyDown={(e) => {
                  if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
                  const next = (i + (e.key === "ArrowRight" ? 1 : n - 1)) % n;
                  go(next);
                  document.getElementById(`dub-tab-${DUBS[next].code}`)?.focus();
                }}
                className={cn(
                  "min-h-11 flex-1 shrink-0 whitespace-nowrap rounded-xl px-3 text-[14px] font-semibold transition-colors",
                  active === i ? "bg-[var(--lv2-ink)] text-[var(--lv2-paper)]" : "text-[var(--lv2-ink-2)] hover:bg-[var(--lv2-paper-2)]",
                )}
              >
                {d.label}
              </button>
            ))}
          </div>
        </div>
        <figure id="dub-panel" role="tabpanel" aria-labelledby={`dub-tab-${DUBS[active].code}`} className="m-0">
          <video
            ref={video}
            controls
            playsInline
            preload="none"
            poster={`${DEMO}/heyy-demo-poster.jpg`}
            src={DUBS[0].src}
            className="aspect-[1920/1162] w-full rounded-[20px] border border-[var(--lv2-line)] bg-[#0a0a08] object-cover"
          />
          <figcaption className="lv2-mono mt-3 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--lv2-muted)]">
            <span>Dubbed by Sarvam Content Studio</span>
            <span lang={DUBS[active].lang}>{DUBS[active].label} · 0:15</span>
          </figcaption>
        </figure>
      </div>
    </section>
  );
}
