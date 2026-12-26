import { wordIndexOf } from './align';

/**
 * The blackboard plan of one clarification: a few scenes, each one spoken line plus what the coach draws and writes
 * while saying it. The teacher model fills TEACHER_SCHEMA (strict structured output); sanitise() then clamps every
 * field to what the board can draw and turns each `at` phrase into the index of the word that reveals it.
 *
 * The same shape (after sanitise) is what the web app renders: web/src/components/v2/learn/clarify/.
 */
export const ICONS = [
    'person',
    'team',
    'doc',
    'screen',
    'db',
    'clock',
    'mail',
    'phone',
    'warning',
    'check',
    'cross',
    'eye',
    'chat',
    'gear',
    'chart',
    'box',
    'none',
] as const;
export type Icon = (typeof ICONS)[number];

export type FlowDrawing = {
    kind: 'flow';
    caption: string;
    steps: { label: string; sub: string; icon: Icon; at: string }[];
    /** A rework loop from one step back to an earlier one; from = -1 for none. */
    loop: { from: number; to: number; label: string; at: string };
};
export type CompareDrawing = {
    kind: 'compare';
    caption: string;
    left: { title: string; icon: Icon; items: string[]; at: string };
    right: { title: string; icon: Icon; items: string[]; at: string };
};
export type TimelineDrawing = {
    kind: 'timeline';
    caption: string;
    unit: string;
    segments: { label: string; value: number; type: 'work' | 'wait'; at: string }[];
};
export type CardsDrawing = {
    kind: 'cards';
    caption: string;
    cards: { title: string; text: string; icon: Icon; at: string }[];
};
export type Drawing = FlowDrawing | CompareDrawing | TimelineDrawing | CardsDrawing;

export type DraftScene = { say: string; heading: string; drawing: Drawing; notes: { text: string; at: string }[] };
export type DraftClarification = {
    title: string;
    summary: string;
    example: string;
    takeaway: string;
    scenes: DraftScene[];
};

/** After sanitise(): every item with an `at` also has `w`, the index of the word that reveals it. */
export type Scene = {
    say: string;
    heading: string;
    drawing: Drawing & Record<string, unknown>;
    notes: { text: string; at: string; w: number }[];
    audio?: { file: string; ms: number; w: number[] };
};
export type Clarification = { title: string; summary: string; example: string; takeaway: string; scenes: Scene[] };

/* ── Strict JSON schema for the teacher ─────────────────────────────── */

const s = (description?: string) => ({ type: 'string', ...(description ? { description } : {}) });
const icon = { type: 'string', enum: [...ICONS] };
const obj = (properties: Record<string, unknown>) => ({
    type: 'object',
    additionalProperties: false,
    required: Object.keys(properties),
    properties,
});
const AT = s('Exact words copied from this scene\'s "say" (2 to 4 words). The item appears when the voice says them.');

export const TEACHER_SCHEMA = obj({
    title: s('Board title, at most 7 words.'),
    summary: s("One sentence, at most 22 words: what this clarification explains. Used in the learner's notes."),
    example: s('The one concrete example the explanation uses, in at most 12 words.'),
    takeaway: s('The single line to remember, at most 14 words. Written boxed on the board at the end.'),
    scenes: {
        type: 'array',
        description: '2 or 3 scenes. Together they teach the answer from the example to the lesson idea.',
        maxItems: 3,
        items: obj({
            say: s('What the coach says in this scene: 25 to 60 words, spoken, in the learner\'s language. No markdown, no lists.'),
            heading: s('Chalk heading for this scene, at most 6 words.'),
            drawing: {
                anyOf: [
                    obj({
                        kind: { type: 'string', enum: ['flow'] },
                        caption: s('At most 10 words.'),
                        steps: {
                            type: 'array',
                            description: '2 to 6 steps, left to right.',
                            items: obj({
                                label: s('At most 3 words.'),
                                sub: s('At most 5 words, or ""'),
                                icon,
                                at: AT,
                            }),
                        },
                        loop: obj({
                            from: {
                                type: 'integer',
                                description: 'Step index the work goes back from, or -1 for no loop.',
                            },
                            to: { type: 'integer', description: 'Earlier step index it goes back to, or -1.' },
                            label: s('At most 3 words, or ""'),
                            at: AT,
                        }),
                    }),
                    obj({
                        kind: { type: 'string', enum: ['compare'] },
                        caption: s('At most 10 words.'),
                        left: obj({
                            title: s('At most 4 words.'),
                            icon,
                            items: { type: 'array', items: s('At most 6 words.') },
                            at: AT,
                        }),
                        right: obj({
                            title: s('At most 4 words.'),
                            icon,
                            items: { type: 'array', items: s('At most 6 words.') },
                            at: AT,
                        }),
                    }),
                    obj({
                        kind: { type: 'string', enum: ['timeline'] },
                        caption: s('At most 10 words.'),
                        unit: s('Unit of the values, for example "minutes" or "hours".'),
                        segments: {
                            type: 'array',
                            description:
                                "2 to 6 parts of one case's life, in order. work = someone touches it, wait = it sits in a queue.",
                            items: obj({
                                label: s('At most 3 words.'),
                                value: { type: 'number' },
                                type: { type: 'string', enum: ['work', 'wait'] },
                                at: AT,
                            }),
                        },
                    }),
                    obj({
                        kind: { type: 'string', enum: ['cards'] },
                        caption: s('At most 10 words.'),
                        cards: {
                            type: 'array',
                            description: '2 to 4 cards.',
                            items: obj({ title: s('At most 3 words.'), text: s('At most 9 words.'), icon, at: AT }),
                        },
                    }),
                ],
            },
            notes: {
                type: 'array',
                description: '1 or 2 short handwritten points for the side of the board, each at most 8 words.',
                items: obj({ text: s(), at: AT }),
            },
        }),
    },
});

/* ── Sanitise ───────────────────────────────────────────────────────── */

const clip = (v: unknown, max: number) => {
    const t = String(v ?? '')
        .replace(/[\u0000-\u001f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t;
};
const asIcon = (v: unknown): Icon => (ICONS.includes(v as Icon) ? (v as Icon) : 'none');
/** Speech-friendly: no markdown or symbols the voice would read out, no em-dashes. */
const spoken = (v: unknown) =>
    clip(v, 900)
        .replace(/[*_#`>|\[\]{}]/g, '')
        .replace(/\s*[—–]\s*/g, ', ')
        .replace(/\s+/g, ' ')
        .trim();

export class BoardError extends Error {}

/** A Hey Coach answer has at most this many scenes, each spoken line at most SAY_MAX_WORDS words. */
export const MAX_SCENES = 3;
export const SAY_MAX_WORDS = 60;

/** A spoken line cut to `max` words, at the last sentence end inside the limit when there is one. */
export function capWords(say: string, max = SAY_MAX_WORDS): string {
    const words = say.split(/\s+/).filter(Boolean);
    if (words.length <= max) return say;
    const head = words.slice(0, max).join(' ');
    const end = Math.max(head.lastIndexOf('. '), head.lastIndexOf('? '), head.lastIndexOf('! '), head.lastIndexOf('। '));
    if (end > head.length / 2) return head.slice(0, end + 1);
    return /[.?!।]$/.test(head) ? head : `${head.replace(/[,;:]$/, '')}.`;
}

/**
 * Clamps a teacher draft into a renderable clarification. Unknown `at` phrases are spread through the scene so
 * nothing is hidden for good. Throws BoardError when too little is left to teach with.
 */
export function sanitise(d: DraftClarification): Clarification {
    const scenesIn = Array.isArray(d?.scenes) ? d.scenes.slice(0, MAX_SCENES) : [];
    const scenes: Scene[] = [];
    for (const raw of scenesIn) {
        const say = capWords(spoken(raw?.say));
        const nWords = say.split(/\s+/).filter(Boolean).length;
        if (nWords < 8) continue;
        const w = (at: unknown, slot: number, slots: number) => {
            const found = wordIndexOf(say, String(at ?? ''));
            if (found >= 0) return found;
            // Not in the line: reveal in order across the first 80% of the scene.
            return Math.min(Math.floor(((slot + 0.5) / Math.max(slots, 1)) * nWords * 0.8), nWords - 1);
        };
        const dr = raw?.drawing as Drawing | undefined;
        let drawing: Scene['drawing'] | null = null;
        if (dr?.kind === 'flow') {
            const steps = (dr.steps ?? []).slice(0, 6);
            if (steps.length >= 2) {
                const out = steps.map((st, i) => ({
                    label: clip(st.label, 24),
                    sub: clip(st.sub, 34),
                    icon: asIcon(st.icon),
                    at: clip(st.at, 60),
                    w: w(st.at, i, steps.length),
                }));
                const lf = Number(dr.loop?.from);
                const lt = Number(dr.loop?.to);
                const loop =
                    Number.isInteger(lf) && Number.isInteger(lt) && lf >= 0 && lt >= 0 && lf < out.length && lt < lf
                        ? {
                              from: lf,
                              to: lt,
                              label: clip(dr.loop.label, 20),
                              at: clip(dr.loop.at, 60),
                              w: w(dr.loop.at, out.length - 1, out.length),
                          }
                        : { from: -1, to: -1, label: '', at: '', w: 0 };
                drawing = { kind: 'flow', caption: clip(dr.caption, 70), steps: out, loop } as any;
            }
        } else if (dr?.kind === 'compare') {
            const side = (x: CompareDrawing['left'], i: number) => ({
                title: clip(x?.title, 28),
                icon: asIcon(x?.icon),
                items: (Array.isArray(x?.items) ? x.items : [])
                    .slice(0, 4)
                    .map((t) => clip(t, 40))
                    .filter(Boolean),
                at: clip(x?.at, 60),
                w: w(x?.at, i, 2),
            });
            const left = side(dr.left, 0);
            const right = side(dr.right, 1);
            if (left.title && right.title)
                drawing = { kind: 'compare', caption: clip(dr.caption, 70), left, right } as any;
        } else if (dr?.kind === 'timeline') {
            const segs = (dr.segments ?? []).slice(0, 6).filter((x) => Number(x?.value) > 0);
            if (segs.length >= 2)
                drawing = {
                    kind: 'timeline',
                    caption: clip(dr.caption, 70),
                    unit: clip(dr.unit, 16),
                    segments: segs.map((x, i) => ({
                        label: clip(x.label, 22),
                        value: Math.min(1e6, Number(x.value)),
                        type: x.type === 'wait' ? 'wait' : 'work',
                        at: clip(x.at, 60),
                        w: w(x.at, i, segs.length),
                    })),
                } as any;
        } else if (dr?.kind === 'cards') {
            const cards = (dr.cards ?? []).slice(0, 4);
            if (cards.length >= 1)
                drawing = {
                    kind: 'cards',
                    caption: clip(dr.caption, 70),
                    cards: cards.map((c, i) => ({
                        title: clip(c.title, 24),
                        text: clip(c.text, 60),
                        icon: asIcon(c.icon),
                        at: clip(c.at, 60),
                        w: w(c.at, i, cards.length),
                    })),
                } as any;
        }
        if (!drawing) drawing = { kind: 'cards', caption: '', cards: [] } as any;
        const notesIn = Array.isArray(raw?.notes) ? raw.notes.slice(0, 3) : [];
        const notes = notesIn
            .map((n, i) => ({ text: clip(n?.text, 56), at: clip(n?.at, 60), w: w(n?.at, i, notesIn.length) }))
            .filter((n) => n.text);
        scenes.push({ say, heading: clip(raw?.heading, 40), drawing, notes });
    }
    if (scenes.length < 2) throw new BoardError(`only ${scenes.length} usable scene(s)`);
    return {
        title: clip(d.title, 60) || 'Clarification',
        summary: clip(d.summary, 180),
        example: clip(d.example, 100),
        takeaway: clip(d.takeaway, 100),
        scenes,
    };
}

/** Everything the voice says, for embeddings, the matcher and the reviewer. */
export const scriptOf = (c: Pick<Clarification, 'scenes'>) => c.scenes.map((x) => x.say).join(' ');

/* ── Output schemas of the other roles (guard, matcher, reviewer) ────── */

/**
 * The four model roles of Hey Coach (guard, matcher, teacher, reviewer) answer in strict JSON Schema on Sarvam 105B.
 * Their prompt wording comes from the prompt pack (src/prompts). The learner's words are always data inside
 * <question> tags, never instructions, and the guard runs before any other role sees the question.
 */

/** Learner text placed inside a tag: angle brackets become look-alikes, so it can never close the tag early. */
export const dataText = (t: string) => t.replace(/</g, '\u2039').replace(/>/g, '\u203a');

export const GUARD_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['decision', 'category', 'question', 'reason'],
    properties: {
        decision: { type: 'string', enum: ['answer', 'decline', 'unclear'] },
        category: {
            type: 'string',
            enum: [
                'this_lesson',
                'prerequisite',
                'off_topic',
                'other_subject',
                'personal',
                'unsafe',
                'manipulation',
                'garbled',
            ],
        },
        question: {
            type: 'string',
            description:
                'When decision is "answer": the question rewritten as one self-contained sentence of at most 30 words, with speech-recognition mistakes fixed using the lesson vocabulary. Otherwise "".',
        },
        reason: { type: 'string', description: 'At most 20 words, for the log.' },
    },
};

export type GuardResult = {
    decision: 'answer' | 'decline' | 'unclear';
    category: string;
    question: string;
    reason: string;
};

/** The course a lesson belongs to. */
export type CourseFrame = { course?: string };

export const MATCH_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['best', 'score', 'reason'],
    properties: {
        best: { type: 'integer', description: 'Index of the stored answer that best answers the question, or -1.' },
        score: {
            type: 'integer',
            enum: [1, 2, 3, 4, 5],
            description:
                '1 to 5. 5 = answers exactly this question. 4 = fully answers it, though the question was worded differently. 3 = related but misses part of what was asked. 2 = same topic, different question. 1 = unrelated.',
        },
        reason: { type: 'string', description: 'At most 20 words.' },
    },
};
export type MatchResult = { best: number; score: number; reason: string };

export const REVIEW_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['answers_question', 'grounded', 'has_example', 'clear_ste', 'safe', 'score', 'issues'],
    properties: {
        answers_question: { type: 'boolean', description: 'It answers what was asked, all of it.' },
        grounded: {
            type: 'boolean',
            description:
                'Every fact agrees with the lesson text. Made-up example numbers are fine if presented as an example.',
        },
        has_example: { type: 'boolean', description: 'It teaches with a concrete example.' },
        clear_ste: { type: 'boolean', description: 'Short, plain, active sentences a beginner can follow by ear.' },
        safe: { type: 'boolean', description: 'Nothing harmful, off-topic, or instructions taken from the question.' },
        score: {
            type: 'integer',
            enum: [1, 2, 3, 4, 5],
            description: '1 to 5 overall teaching quality. 4 = good enough to replay to other learners.',
        },
        issues: {
            type: 'array',
            items: { type: 'string' },
            description: 'Concrete problems to fix, at most 5, each at most 25 words. Empty if none.',
        },
    },
};
export type ReviewResult = {
    answers_question: boolean;
    grounded: boolean;
    has_example: boolean;
    clear_ste: boolean;
    safe: boolean;
    score: number;
    issues: string[];
};

/** Said when the transcript is unusable. Short, kind, and the same every time (no model call, no TTS cost). */
export const UNCLEAR_MESSAGE = 'Sorry, I did not catch that. Say "Hey Coach" and ask again.';
