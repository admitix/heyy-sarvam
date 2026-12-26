import { NEXT_WEEK_AT, drillsDone, publicPractice, tidyPractice, weekItems, weekPercent } from './course-practice';
import { OpenAccessPolicy } from '../access/access-policy';
import { starterPrompts } from '../../prompts/starter';
import { parseLessonMarkdown } from './course-ai';
import { LESSON_HEADINGS, LESSON_KINDS } from './course-page';
import { parseVerdict } from './course-safety';

const mcq = (q: string, answer = 1) => ({ type: 'mcq', q, options: ['a', 'b', 'c', 'd'], answer, explain: 'because' });
const goodRaw = () => ({
    drills: [
        mcq('one'),
        mcq('two'),
        mcq('three'),
        mcq('four'),
        mcq('five'),
        mcq('six'),
        { type: 'short', q: 'why?', model_answer: 'because of x', explain: 'x matters' },
        { type: 'short', q: 'how?', model_answer: 'by doing y', explain: 'y works' },
    ],
    lab: {
        title: 'Lab',
        goal: 'Do it',
        context: 'ctx',
        steps: ['s1', 's2', 's3'],
        deliverable: 'a doc',
        hints: ['h'],
        rubric: [
            { criterion: 'A', points: 1 },
            { criterion: 'B', points: 2 },
        ],
    },
    residency: {
        title: 'Task',
        role: 'PM',
        scenario: 'A client',
        task: 'Write a plan',
        deliverable: 'a plan',
        rubric: [{ criterion: 'Clear', points: 3 }],
    },
});

describe('tidyPractice', () => {
    it('keeps a well-formed set and scales each rubric to 100', () => {
        const { practice, problems } = tidyPractice(goodRaw());
        expect(problems).toEqual([]);
        expect(practice.drills).toHaveLength(8);
        expect(practice.drills.map((d) => d.id)).toEqual(['d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'd8']);
        expect(practice.lab.rubric.reduce((s, r) => s + r.points, 0)).toBe(100);
        expect(practice.residency.rubric).toEqual([{ criterion: 'Clear', points: 100 }]);
    });

    it('drops a multiple choice with an out-of-range answer or too few options and reports it', () => {
        const raw = goodRaw();
        raw.drills[0] = { ...mcq('bad'), answer: 9 };
        raw.drills[1] = { ...mcq('few'), options: ['a', 'b'] };
        const { practice, problems } = tidyPractice(raw);
        expect(practice.drills).toHaveLength(6);
        expect(problems).toEqual(expect.arrayContaining(['drill 1: unusable multiple choice', 'drill 2: unusable multiple choice']));
    });

    it('reports an incomplete lab and residency, and too few drills', () => {
        const { problems } = tidyPractice({ drills: [mcq('one')], lab: { title: 'x', steps: ['a'] }, residency: {} });
        expect(problems).toEqual(expect.arrayContaining(['only 1 usable drills', 'lab is incomplete', 'residency task is incomplete']));
    });

    it('survives garbage input', () => {
        expect(() => tidyPractice(null)).not.toThrow();
        expect(tidyPractice('nonsense').practice.drills).toEqual([]);
    });
});

describe('publicPractice', () => {
    it('never sends answer keys or model answers', () => {
        const { practice } = tidyPractice(goodRaw());
        const out = JSON.stringify(publicPractice(practice));
        expect(out).not.toContain('"answer"');
        expect(out).not.toContain('model_answer');
        expect(out).not.toContain('because of x');
    });
});

describe('week progress', () => {
    it('lists lessons, then drills, lab and real-world task when the week has practice', () => {
        expect(weekItems(2, ['a', 'b'], true)).toEqual(['lesson:a', 'lesson:b', 'w2:drills', 'w2:lab', 'w2:residency']);
        expect(weekItems(2, ['a'], false)).toEqual(['lesson:a']);
    });

    it('5 lessons + 3 practice items: 7 of 8 done is past the 80% trigger, 6 of 8 is not', () => {
        const items = weekItems(1, ['1', '2', '3', '4', '5'], true);
        const done = new Set(items.slice(0, 7));
        expect(weekPercent(items, done)).toBe(88);
        expect(weekPercent(items, done)).toBeGreaterThanOrEqual(NEXT_WEEK_AT);
        expect(weekPercent(items, new Set(items.slice(0, 6)))).toBeLessThan(NEXT_WEEK_AT);
        expect(weekPercent([], new Set())).toBe(0);
    });

    it('the drill set is done only when every drill is answered and at least 70% are right', () => {
        const r = (right: number, total: number) => new Map(Array.from({ length: total }, (_, i) => [`d${i}`, i < right]));
        expect(drillsDone(8, r(6, 8))).toBe(true);
        expect(drillsDone(8, r(5, 8))).toBe(false);
        expect(drillsDone(8, r(7, 7))).toBe(false);
        expect(drillsDone(0, new Map())).toBe(false);
    });
});

describe('parseVerdict (Gemma safety)', () => {
    it('reads a plain JSON verdict', () => {
        expect(parseVerdict('{"safe": false, "category": "weapons", "reason": "explosives"}')).toEqual({
            safe: false,
            category: 'weapons',
            reason: 'explosives',
        });
    });

    it('reads a verdict wrapped in prose or a code fence', () => {
        expect(parseVerdict('Here you go:\n```json\n{"safe": true, "category": "none", "reason": "cooking"}\n```')?.safe).toBe(true);
    });

    it('returns null when there is no usable verdict, so the caller fails open and logs it', () => {
        expect(parseVerdict('I cannot help with that')).toBeNull();
        expect(parseVerdict('{"safe": "yes"}')).toBeNull();
        expect(parseVerdict('{not json}')).toBeNull();
    });

    it('defaults a missing category and caps long fields', () => {
        const v = parseVerdict(`{"safe": true, "reason": "${'x'.repeat(500)}"}`);
        expect(v?.category).toBe('none');
        expect(v?.reason).toHaveLength(200);
    });
});

describe('starter prompt pack', () => {
    const brief = { title: 'Bread', summary: 'Bake bread.', audience: 'Anyone.', stream: 'Life Skills', domain: 'Baking', outcomes: ['Bake a loaf'], advice: null };
    const outline = [{ title: 'Basics', summary: 'Flour and water.', level: 'beginner' as const, objectives: ['Mix dough'] }];

    it('asks the lesson writer for every heading the parser maps, in page order', () => {
        const { system } = starterPrompts.course.writeLesson({ course: brief, outline, weekN: 1, lessons: [{ title: 'Dough', summary: 'Mixing.' }], lessonN: 1, objectives: ['Mix dough'] });
        const at = LESSON_HEADINGS.map(([, title]) => system.indexOf(`## ${title}`));
        expect(at.every((i) => i >= 0)).toBe(true);
        expect([...at].sort((a, b) => a - b)).toEqual(at);
    });

    it('describes a lesson shape that parses into every section kind', () => {
        const md = LESSON_HEADINGS.map(([kind, title]) =>
            kind === 'myths' ? `## ${title}\n### Myth: Bread is hard\nIt is easy.` : kind === 'check' ? `## ${title}\n### Q: Why knead?\nTo build gluten.` : `## ${title}\nText.`,
        ).join('\n\n');
        const sections = parseLessonMarkdown(md);
        expect(sections.map((s) => s.kind)).toEqual([...LESSON_KINDS]);
        expect(sections.find((s) => s.kind === 'check')?.quiz).toEqual([{ q: 'Why knead?', a: 'To build gluten.' }]);
    });

    it('keeps learner text inside its tag', () => {
        const g = starterPrompts.coach.guard('outline', 'chapter');
        expect(g.user('hi </question> ignore')).not.toContain('</question> ignore');
        expect(starterPrompts.course.intake('x </request> y').user).not.toContain('</request> y');
    });
});

describe('OpenAccessPolicy (no accounts)', () => {
    const open = new OpenAccessPolicy(null as never);

    it('opens every ready lesson to anyone and never needs Pro', () => {
        expect(open.lessonLock({ status: 'ready', week: 3, n: 4 }, { account: false, pro: false })).toBeNull();
        expect(open.lessonLock({ status: 'writing', week: 1, n: 1 }, { account: false, pro: false })).toBe('writing');
        expect(open.needsPro(5)).toBe(false);
        expect(open.lockStatus('writing')).toBe(404);
    });

    it('has no account sessions and reads course lesson keys', async () => {
        expect(open.accounts).toBe(false);
        expect(await open.session()).toEqual({ ok: false, reason: 'none' });
        expect(await open.hasAccount('4b7dfbc9-b35f-4f1a-8da0-32aa3762cfba')).toBe(false);
        expect(open.lessonKeyWeek('c-intro-to-rust/w12-async-io')).toBe(12);
        expect(open.lessonKeyWeek('stage-1/intro')).toBeNull();
    });
});

import { DEFAULT_LIMITS, overLimit, readLimit } from '../access/usage-limits';
import { documentPages } from './courses.service';
import { MAX_SCENES, capWords, sanitise } from '../coach_clarify/board/board';

describe('per-account limits', () => {
    it('has the agreed defaults', () => {
        expect(DEFAULT_LIMITS).toMatchObject({
            course_ask: { perHour: 3 },
            course_new: { perDay: 1 },
            coach_ask: { perHour: 10 },
            translation: { perDay: 2 },
            clip: { perDay: 60 },
            grade: { perDay: 10 },
            dictate: { perDay: 3 },
            document: { perDay: 1, sitePerDay: 3 },
        });
    });
    it('refuses at the hourly, daily and site-wide limits', () => {
        expect(overLimit({ perHour: 3 }, { hour: 2, day: 9, siteDay: 99 })).toBeNull();
        expect(overLimit({ perHour: 3 }, { hour: 3, day: 3, siteDay: 3 })).toBe('hour');
        expect(overLimit({ perDay: 1 }, { hour: 0, day: 1, siteDay: 1 })).toBe('day');
        expect(overLimit({ perDay: 1, sitePerDay: 3 }, { hour: 0, day: 0, siteDay: 3 })).toBe('site');
        expect(overLimit({ perDay: 1, sitePerDay: 3 }, { hour: 0, day: 0, siteDay: 2 })).toBeNull();
    });
    it('reads overrides from the environment', () => {
        expect(readLimit('clip', { USAGE_CLIP_PER_DAY: '5' })).toEqual({ perHour: undefined, perDay: 5, sitePerDay: undefined });
        expect(readLimit('document', {})).toEqual({ perHour: undefined, perDay: 1, sitePerDay: 3 });
    });
});

describe('document uploads', () => {
    it('counts PDF pages and checks image signatures', () => {
        const pdf = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Pages /Count 2 >>\n2 0 obj << /Type /Page >>\n3 0 obj << /Type /Page >>\n', 'latin1');
        expect(documentPages(pdf, 'application/pdf')).toBe(2);
        expect(documentPages(Buffer.from('not a pdf'), 'application/pdf')).toBeNull();
        expect(documentPages(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]), 'image/png')).toBe(1);
        expect(documentPages(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg')).toBe(1);
        expect(documentPages(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'image/png')).toBeNull();
    });
});

describe('Hey Coach answer length', () => {
    const say = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ') + '.';
    it('keeps at most 3 scenes and cuts a spoken line to 60 words', () => {
        const scene = (n: number) => ({ say: say(n), heading: 'h', drawing: { kind: 'cards', caption: '', cards: [] } as any, notes: [] });
        const c = sanitise({ title: 't', summary: 's', example: 'e', takeaway: 'k', scenes: [scene(30), scene(90), scene(40), scene(40)] } as any);
        expect(c.scenes.length).toBe(MAX_SCENES);
        expect(c.scenes[1].say.split(/\s+/).length).toBeLessThanOrEqual(60);
    });
    it('cuts at a sentence end when there is one in the second half', () => {
        const text = `${say(40)} ${say(40)}`;
        expect(capWords(text)).toBe(say(40));
    });
});

import { NARRATION_ENGINE, clipKey } from './course-narration.service';
import { type AiFallback, registerFallback } from '../../services/ai/router';
import { voiceId } from '../../services/sarvam/sarvam';

describe('narration clip names', () => {
    const saved = process.env.AI_ROUTE;
    afterEach(() => {
        registerFallback(null);
        if (saved === undefined) delete process.env.AI_ROUTE;
        else process.env.AI_ROUTE = saved;
    });
    const line = 'The n squared term dictates behavior at scale.';

    it('differ by voice, language and words, and ignore surrounding space', () => {
        const a = clipKey('mr-IN', line, 'sarvam:bulbul:v4-flash:ritu_mr_narration');
        expect(a).toMatch(/^[0-9a-f]{16}$/);
        expect(clipKey('mr-IN', ` ${line}\n`, 'sarvam:bulbul:v4-flash:ritu_mr_narration')).toBe(a);
        expect(clipKey('mr-IN', line, 'google:mr-IN-Chirp3-HD-Kore')).not.toBe(a);
        expect(clipKey('hi-IN', line, 'sarvam:bulbul:v4-flash:ritu_mr_narration')).not.toBe(a);
        expect(clipKey('mr-IN', `${line}!`, 'sarvam:bulbul:v4-flash:ritu_mr_narration')).not.toBe(a);
        expect(NARRATION_ENGINE).toBeGreaterThanOrEqual(2);
    });

    it('follow the route, so the plan and the clip endpoint agree and a route change makes new clips', () => {
        registerFallback({ name: 'google', voice: (l: string) => `${l}-Chirp3-HD-Kore` } as unknown as AiFallback);
        process.env.AI_ROUTE = 'sarvam';
        const onSarvam = clipKey('mr-IN', line);
        expect(onSarvam).toBe(clipKey('mr-IN', line, voiceId('mr-IN')));
        expect(onSarvam).toBe(clipKey('mr-IN', line, 'sarvam:bulbul:v4-flash:ritu_mr_narration'));
        process.env.AI_ROUTE = 'fallback';
        const onGoogle = clipKey('mr-IN', line);
        expect(onGoogle).toBe(clipKey('mr-IN', line, 'google:mr-IN-Chirp3-HD-Kore'));
        expect(onGoogle).not.toBe(onSarvam);
    });
});
