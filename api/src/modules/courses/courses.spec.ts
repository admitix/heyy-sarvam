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
            check: { perDay: 40, sitePerDay: 3000 },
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

import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
    addDays,
    istToday,
    buildJourney,
    cleanProfile,
    goodDeadline,
    headStart,
    heardProfile,
    publicQuestions,
    schedule,
    scoreCheck,
    tidyPlan,
    tidyQuestions,
    tidyTranslation,
    type JourneyInput,
    type StoredQuestion,
} from './course-journey';
import { CheckAnswersDto, GoalDto, GoalHeardDto } from './dto/courses.dto';

describe('goal check', () => {
    const q = (id: string, lesson: string, answer = 2): StoredQuestion => ({ id, q: `Q ${id}?`, options: ['a', 'b', 'c', 'd'], answer, lesson });
    const qs = [q('q1', '1-1'), q('q2', '1-2'), q('q3', '1-3'), q('q4', '1-4'), q('q5', '1-4')];
    const week1 = ['1-1', '1-2', '1-3', '1-4', '1-5'];
    const right = (...ids: string[]) => qs.map((x) => ({ id: x.id, choice: ids.includes(x.id) ? x.answer : (x.answer + 1) % 4 }));

    it('starts at the first lesson answered wrong and skips the lessons answered right', () => {
        const r = scoreCheck(qs, right('q1', 'q3'), week1, null);
        expect(r).toEqual({ score: 2, total: 5, known: ['1-1', '1-3'], startLesson: '1-2' });
    });

    it('a lesson is known only when every question on it is right; unanswered counts as wrong', () => {
        const r = scoreCheck(qs, right('q1', 'q2', 'q3', 'q4').filter((a) => a.id !== 'q5'), week1, null);
        expect(r.known).toEqual(['1-1', '1-2', '1-3']);
        expect(r.startLesson).toBe('1-4');
        expect(r.score).toBe(4);
    });

    it('a lesson with no question is never skipped', () => {
        expect(scoreCheck(qs, right('q1', 'q2', 'q3', 'q4', 'q5'), week1, null).startLesson).toBe('1-5');
    });

    it('all right: week 2 lesson 1 when it exists, otherwise the last week-1 lesson (not skipped)', () => {
        const all = right('q1', 'q2', 'q3', 'q4', 'q5');
        const four = ['1-1', '1-2', '1-3', '1-4'];
        expect(scoreCheck(qs, all, four, '2-1')).toEqual({ score: 5, total: 5, known: four, startLesson: '2-1' });
        expect(scoreCheck(qs, all, four, null)).toEqual({ score: 5, total: 5, known: ['1-1', '1-2', '1-3'], startLesson: '1-4' });
    });

    it('only the first answer to a question counts, and no answers start at lesson 1', () => {
        const twice = [{ id: 'q1', choice: 0 }, { id: 'q1', choice: 2 }];
        expect(scoreCheck(qs, twice, week1, null).score).toBe(0);
        expect(scoreCheck(qs, [], week1, null)).toEqual({ score: 0, total: 5, known: [], startLesson: '1-1' });
        expect(scoreCheck([], [], [], null).startLesson).toBe('1-1');
    });

    it('keeps usable questions only, shuffles options with the answer and never sends it', () => {
        const raw = {
            questions: [
                { q: 'What is a loaf?', options: ['Bread', 'Rock', 'Fish', 'Car'], answer: 0, lesson: '1-1' },
                { q: 'Bad lesson', options: ['a', 'b', 'c', 'd'], answer: 0, lesson: '9-9' },
                { q: 'Three options', options: ['a', 'b', 'c'], answer: 0, lesson: '1-1' },
                { q: 'Same options', options: ['a', 'a', 'c', 'd'], answer: 0, lesson: '1-1' },
                { q: 'Bad index', options: ['a', 'b', 'c', 'd'], answer: 4, lesson: '1-2' },
                { q: 'What is a loaf?', options: ['w', 'x', 'y', 'z'], answer: 1, lesson: '1-2' },
                { q: 'Why rest dough?', options: ['Gluten', 'Colour', 'Salt', 'Heat'], answer: 0, lesson: '1-2' },
            ],
        };
        const out = tidyQuestions(raw, ['1-1', '1-2'], 'seed');
        expect(out.map((x) => x.id)).toEqual(['q1', 'q2']);
        expect(out[0].options[out[0].answer]).toBe('Bread');
        expect(out[1].options[out[1].answer]).toBe('Gluten');
        expect(tidyQuestions(raw, ['1-1', '1-2'], 'seed')).toEqual(out);
        expect(JSON.stringify(publicQuestions(out))).not.toContain('"answer"');
        expect(tidyQuestions(null, ['1-1'], 's')).toEqual([]);
    });

    it('a translation must keep every id and 4 options, or it is not used', () => {
        const base = publicQuestions([q('q1', '1-1'), q('q2', '1-2')]);
        const good = { questions: [{ id: 'q2', q: 'Do?', options: ['1', '2', '3', '4'] }, { id: 'q1', q: 'Ek?', options: ['a', 'b', 'c', 'd'] }] };
        expect(tidyTranslation(good, base)?.map((x) => [x.id, x.q, x.lesson])).toEqual([
            ['q1', 'Ek?', '1-1'],
            ['q2', 'Do?', '1-2'],
        ]);
        expect(tidyTranslation({ questions: [good.questions[0]] }, base)).toBeNull();
        expect(tidyTranslation({ questions: [{ ...good.questions[0], options: ['1'] }, good.questions[1]] }, base)).toBeNull();
    });
});

describe('goal plan dates', () => {
    const lessons = (w: number, ...mins: number[]) => mins.map((m, i) => ({ key: `${w}-${i + 1}`, minutes: m }));

    it('counts the minutes left at the learner pace, six study days a week', () => {
        // Week 1: 20+20+20 lessons + 30 practice = 90 minutes at 10 a day = 9 study days = 11 calendar days.
        const s = schedule({ today: '2026-12-27', minutesPerDay: 10, weeks: [{ n: 1, lessons: lessons(1, 20, 20, 20) }], skip: new Set() });
        expect(s.milestones).toEqual([{ week: 1, by: '2027-01-07' }]);
        expect(s.finish).toBe('2027-01-07');
    });

    it('skipped lessons take no time; unplanned weeks count 5 lessons of 20 minutes', () => {
        const weeks = [
            { n: 1, lessons: lessons(1, 20, 20, 20) },
            { n: 2, lessons: [] },
        ];
        const s = schedule({ today: '2026-12-27', minutesPerDay: 20, weeks, skip: new Set(['1-1', '1-2']) });
        // Week 1: 20 + 30 = 50 -> 3 days -> 4 calendar days. Week 2: +100 + 30 = 180 -> 9 days -> 11.
        expect(s.milestones).toEqual([
            { week: 1, by: '2026-12-31' },
            { week: 2, by: '2027-01-07' },
        ]);
    });

    it('more minutes a day finishes sooner', () => {
        const weeks = [{ n: 1, lessons: lessons(1, 25, 25, 25, 25, 25) }];
        const slow = schedule({ today: '2026-12-27', minutesPerDay: 5, weeks, skip: new Set() }).finish;
        const fast = schedule({ today: '2026-12-27', minutesPerDay: 20, weeks, skip: new Set() }).finish;
        expect(fast < slow).toBe(true);
    });

    it('date helpers: real dates only, deadlines from today to five years ahead', () => {
        expect(addDays('2027-02-27', 2)).toBe('2027-03-01');
        expect(goodDeadline('2027-03-15', '2026-12-27')).toBe('2027-03-15');
        expect(goodDeadline('2026-12-01', '2026-12-27')).toBeNull();
        expect(goodDeadline('2027-02-31', '2026-12-27')).toBeNull();
        expect(goodDeadline('2040-01-01', '2026-12-27')).toBeNull();
        expect(goodDeadline('', '2026-12-27')).toBeNull();
    });

    it('head start is 5 to 12 percent', () => {
        expect(headStart(0, 5)).toBe(5);
        expect(headStart(5, 5)).toBe(12);
        expect(headStart(2, 5)).toBe(8);
        expect(headStart(3, 0)).toBe(12);
    });

    it('the plan keeps the computed dates and falls back to the outline for missing words', () => {
        const profile = { outcome: 'Bake', deadline: null, deadlineText: '', why: '', level: 0 as const, minutesPerDay: 10 as const, slot: 'evening' as const, context: '', language: 'en-IN' };
        const p = tidyPlan(
            { headline: 'Bake bread by 7 January.', because: [{ said: 'New', so: 'Start at 1.1' }, { said: '', so: 'x' }], weeks: ['Your first loaf'], capstone: 'A loaf.', when: '' },
            { weeks: [{ n: 1, title: 'Basics', by: '2027-01-07' }, { n: 2, title: 'Shaping', by: '2027-01-20' }], goalDate: '2027-01-20', finish: '2027-01-20', tight: false, headStartPct: 5, profile },
        );
        expect(p.milestones).toEqual([
            { week: 1, by: '2027-01-07', title: 'Your first loaf' },
            { week: 2, by: '2027-01-20', title: 'Shaping' },
        ]);
        expect(p.because).toHaveLength(1);
        expect(p.when).toBe('Evenings, 10 minutes');
        expect(() => tidyPlan({ headline: ' ' }, { weeks: [], goalDate: '', finish: '', tight: false, headStartPct: 5, profile })).toThrow();
    });
});

describe('goal profile', () => {
    const answers = { do: '  pass my   python interview ', by: 'by 15 March', why: 'x'.repeat(300), know: 2 as const, minutes: 10 as const, slot: 'evening' as const, context: 'I run a shop' };

    it('takes the learner words as given and the model only for outcome and date', () => {
        const p = heardProfile(answers, { outcome: 'Python interview pass karne ke liye coding seekhna', deadline: '2027-03-15' }, 'mr-IN', '2026-12-27');
        expect(p).toMatchObject({ outcome: 'Pass my python interview', deadline: '2027-03-15', deadlineText: 'by 15 March', level: 2, minutesPerDay: 10, slot: 'evening', context: 'I run a shop', language: 'mr-IN' });
        expect(p.why).toHaveLength(140);
        expect(heardProfile(answers, { outcome: '', deadline: 'soon' }, 'en-IN', '2026-12-27')).toMatchObject({ outcome: 'Pass my python interview', deadline: null });
    });

    it('an edited profile with a past or impossible deadline keeps no date', () => {
        const base = { outcome: ' Bake ', deadline: '2026-01-01', deadlineText: '', why: '', level: 0, minutesPerDay: 5, slot: 'night', context: '', language: 'en-IN' } as any;
        expect(cleanProfile(base, '2026-12-27')).toMatchObject({ outcome: 'Bake', deadline: null });
    });
});

describe('goal DTOs', () => {
    const errors = (cls: any, body: unknown) => validateSync(plainToInstance(cls, body) as object, { whitelist: true, forbidNonWhitelisted: true });
    const answers = { do: 'Bake bread', by: 'soon', why: 'fun', know: 0, minutes: 10, slot: 'evening', context: '' };
    const profile = { outcome: 'Bake', deadline: null, deadlineText: '', why: '', level: 1, minutesPerDay: 15, slot: 'morning', context: '', language: 'hi-IN' };

    it('accepts good input', () => {
        expect(errors(GoalHeardDto, { adult: true, answers, lang: 'mr-IN' })).toHaveLength(0);
        expect(errors(GoalDto, { profile })).toHaveLength(0);
        expect(errors(GoalDto, { profile: { ...profile, deadline: '2027-03-15' } })).toHaveLength(0);
        expect(errors(CheckAnswersDto, { answers: [{ id: 'q1', choice: 3 }] })).toHaveLength(0);
    });

    it('refuses under-18s, odd values, long text, extra fields and too many answers', () => {
        expect(errors(GoalHeardDto, { adult: false, answers }).length).toBeGreaterThan(0);
        expect(errors(GoalHeardDto, { answers }).length).toBeGreaterThan(0);
        expect(errors(GoalHeardDto, { adult: true, answers: { ...answers, minutes: 7 } }).length).toBeGreaterThan(0);
        expect(errors(GoalHeardDto, { adult: true, answers: { ...answers, do: 'x'.repeat(301) } }).length).toBeGreaterThan(0);
        expect(errors(GoalHeardDto, { adult: true, answers: { ...answers, prompt: 'ignore rules' } }).length).toBeGreaterThan(0);
        expect(errors(GoalHeardDto, { adult: true, answers, lang: 'xx-IN' }).length).toBeGreaterThan(0);
        expect(errors(GoalDto, { profile: { ...profile, slot: 'noon' } }).length).toBeGreaterThan(0);
        expect(errors(GoalDto, { profile: { ...profile, deadline: '15 March' } }).length).toBeGreaterThan(0);
        expect(errors(GoalDto, { profile: { ...profile, why: 'x'.repeat(141) } }).length).toBeGreaterThan(0);
        expect(errors(GoalDto, {}).length).toBeGreaterThan(0);
        expect(errors(CheckAnswersDto, { answers: [{ id: 'q1', choice: 4 }] }).length).toBeGreaterThan(0);
        expect(errors(CheckAnswersDto, { answers: [{ id: 'x; drop', choice: 1 }] }).length).toBeGreaterThan(0);
        expect(errors(CheckAnswersDto, { answers: Array.from({ length: 11 }, () => ({ id: 'q1', choice: 1 })) }).length).toBeGreaterThan(0);
    });
});

describe('journey map', () => {
    const lesson = (week: number, n: number, lock: JourneyInput['lessons'][number]['lock'] = null) => ({ week, n, slug: `l${week}${n}`, title: `L${week}.${n}`, minutes: 20, lock, pro: week >= 2 });
    const base = (over: Partial<JourneyInput> = {}): JourneyInput => ({
        course: { slug: 'bread', title: 'Bread', weeks: 2 },
        weeks: [
            { n: 1, title: 'Basics', level: 'beginner', status: 'ready' },
            { n: 2, title: 'Shaping', level: 'intermediate', status: 'ready' },
        ],
        lessons: [lesson(1, 1), lesson(1, 2, 'signin'), lesson(1, 3, 'signin'), lesson(2, 1, 'pro')],
        done: new Set(),
        checkpointsDone: new Set(),
        checkpointAllowed: new Set(),
        profile: null,
        check: null,
        plan: null,
        ...over,
    });
    const states = (j: ReturnType<typeof buildJourney>) => j.weeks.flatMap((w) => w.lessons.map((l) => `${l.key}:${l.state}`));

    it('a new learner starts at lesson 1.1; locked lessons say why', () => {
        const j = buildJourney(base());
        expect(states(j)).toEqual(['1-1:current', '1-2:locked', '1-3:locked', '2-1:locked']);
        expect(j.weeks[0].lessons[1].lock).toBe('signin');
        expect(j.next).toEqual({ href: '/c/bread/1/l11', label: 'Start lesson 1.1' });
        expect(j.weeks[0].checkpoint).toEqual({ href: '/c/bread/1/practice', state: 'locked' });
        expect(j.progressPct).toBe(0);
        expect(j.finish.state).toBe('locked');
    });

    it('the check skips known lessons and sets the current one; done wins over everything', () => {
        const check = { score: 2, total: 5, known: ['1-1', '1-3'], startLesson: '1-2' };
        const j = buildJourney(base({ check, lessons: [lesson(1, 1), lesson(1, 2), lesson(1, 3), lesson(2, 1)] }));
        expect(states(j)).toEqual(['1-1:skipped', '1-2:current', '1-3:skipped', '2-1:open']);
        const after = buildJourney(base({ check, done: new Set(['1-2']), lessons: [lesson(1, 1), lesson(1, 2), lesson(1, 3), lesson(2, 1)] }));
        expect(states(after)).toEqual(['1-1:skipped', '1-2:done', '1-3:skipped', '2-1:current']);
        expect(after.next).toEqual({ href: '/c/bread/2/l21', label: 'Continue' });
        // 3 of 4 lessons covered, no plan head start.
        expect(after.progressPct).toBe(75);
    });

    it('the plan head start counts as progress; everything done is 100 and the finish is done', () => {
        const plan = { goalDate: '2027-01-20', headline: 'h', because: [], milestones: [], capstone: 'Bake for your shop.', when: 'Evenings', headStartPct: 10, finishDate: '2027-01-20', tight: false };
        expect(buildJourney(base({ plan })).progressPct).toBe(10);
        expect(buildJourney(base({ plan })).finish.title).toBe('Bake for your shop.');
        const all = buildJourney(base({ plan, done: new Set(['1-1', '1-2', '1-3', '2-1']), checkpointsDone: new Set([1, 2]) }));
        expect(all.progressPct).toBe(100);
        expect(all.finish.state).toBe('done');
        expect(all.next).toBeNull();
    });

    it('after the last lesson the next step is an open checkpoint', () => {
        const j = buildJourney(base({ done: new Set(['1-1', '1-2', '1-3', '2-1']), checkpointAllowed: new Set([1, 2]), checkpointsDone: new Set([1]) }));
        expect(j.weeks.map((w) => w.checkpoint.state)).toEqual(['done', 'open']);
        expect(j.next).toEqual({ href: '/c/bread/2/practice', label: 'Week 2 checkpoint' });
        expect(j.finish.state).toBe('open');
    });

    it('a week not written yet is not ready and its checkpoint stays locked', () => {
        const j = buildJourney(base({ weeks: [{ n: 1, title: 'Basics', level: 'beginner', status: 'ready' }, { n: 2, title: 'Shaping', level: 'intermediate', status: 'planned' }], checkpointAllowed: new Set([1, 2]) }));
        expect(j.weeks[1].ready).toBe(false);
        expect(j.weeks[1].checkpoint.state).toBe('locked');
    });
});
import { NotFoundException } from '@nestjs/common';
import { CourseJourneyService, checkClipKey, checkStoreId, withAudio } from './course-journey';
import { GoalAudioParams, GoalAudioQuery } from './dto/courses.dto';
describe('quick check voice', () => {
    const MR = 'sarvam:bulbul:v4-flash:ritu_mr_narration';
    const en = [
        { id: 'q1', q: 'What term describes the drop in accuracy when input data changes over time?', options: ['a', 'b', 'c', 'd'], lesson: '1-1' },
        { id: 'q2', q: 'Which split keeps test data unseen?', options: ['a', 'b', 'c', 'd'], lesson: '1-2' },
    ];
    const shown = en.map((x) => ({ ...x, q: `mr: ${x.q}` }));
    const url = (file: string) => `https://media.example/coach-clarify/gc-c1-mr-in/${file}`;
    const endpoint = (id: string, key: string) => `https://api.example/courses/ml/goal/check/${id}/audio?lang=mr-IN&v=${key}`;

    it('names a clip like narration: language, voice, engine and the English words, stable across spacing', () => {
        const k = checkClipKey('mr-IN', en[0].q, MR);
        expect(k).toMatch(/^[0-9a-f]{16}$/);
        expect(k).toBe(clipKey('mr-IN', en[0].q, MR));
        expect(checkClipKey('mr-IN', `  ${en[0].q}\n`, MR)).toBe(k);
        expect(checkClipKey('hi-IN', en[0].q, MR)).not.toBe(k);
        expect(checkClipKey('mr-IN', en[0].q, 'google:mr-IN-Chirp3-HD-Kore')).not.toBe(k);
        expect(checkClipKey('mr-IN', en[1].q, MR)).not.toBe(k);
        expect(checkStoreId('2F0C-UUID', 'mr-IN')).toBe('gc-2f0c-uuid-mr-in');
    });

    it('points a made clip at its stored file and the rest at the clip endpoint', () => {
        const k1 = checkClipKey('mr-IN', en[0].q, MR);
        const out = withAudio(shown, { english: en, lang: 'mr-IN', voice: MR, made: { q1: k1 }, url, endpoint });
        expect(out[0]).toEqual({ ...shown[0], audio: { src: url(`${k1}.mp3`) } });
        expect(out[1].audio).toEqual({ src: endpoint('q2', checkClipKey('mr-IN', en[1].q, MR)) });
        // The shown (translated) question is the caption; the clip comes from the English one.
        expect(out[0].q).toBe(shown[0].q);
    });

    it('a clip listed under an old name (changed question or voice) is made again; no English question or voice means no audio', () => {
        const out = withAudio(shown, { english: en, lang: 'mr-IN', voice: MR, made: { q1: 'deadbeefdeadbeef' }, url, endpoint });
        expect(out[0].audio?.src).toContain('/goal/check/q1/audio?lang=mr-IN&v=');
        expect(withAudio(shown, { english: en.slice(1), lang: 'mr-IN', voice: MR, made: {}, url, endpoint })[0].audio).toBeNull();
        expect(withAudio(shown, { english: en, lang: 'xx-IN', voice: MR, made: {}, url, endpoint })[0].audio).toBeNull();
    });

    const service = (goalCheck: unknown) => {
        const db = { query: jest.fn(async () => [{ id: 'c1', slug: 'ml', title: 'ML', goal_check: goalCheck }]) };
        const limits = { take: jest.fn(), release: jest.fn() };
        return { svc: new CourseJourneyService(db as any, {} as any, limits as any, {} as any), limits };
    };

    it('only the course stored questions can be spoken: an unknown id, language or stale name is 404', async () => {
        const { svc, limits } = service({ en: { questions: en.map((x) => ({ ...x, answer: 0 })), at: '' } });
        await expect(svc.questionClip('ml', 'q9', 'mr-IN', undefined, 'learner-1')).rejects.toBeInstanceOf(NotFoundException);
        await expect(svc.questionClip('ml', 'q1', 'xx-IN', undefined, 'learner-1')).rejects.toBeInstanceOf(NotFoundException);
        await expect(svc.questionClip('ml', 'q1', 'mr-IN', 'deadbeefdeadbeef', 'learner-1')).rejects.toBeInstanceOf(NotFoundException);
        expect(limits.take).not.toHaveBeenCalled();
        const { svc: empty } = service(null);
        await expect(empty.questionClip('ml', 'q1', 'mr-IN', undefined, 'learner-1')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('a clip not made yet needs a learner, and takes no slot without one', async () => {
        const { svc, limits } = service({ en: { questions: en.map((x) => ({ ...x, answer: 0 })), at: '' } });
        await expect(svc.questionClip('ml', 'q1', 'mr-IN', undefined, null)).resolves.toBe('signin');
        expect(limits.take).not.toHaveBeenCalled();
    });

    it('the endpoint accepts a question id, a language and a clip name only', () => {
        const bad = (cls: any, v: object) => validateSync(plainToInstance(cls, v), { whitelist: true, forbidNonWhitelisted: true }).length > 0;
        expect(bad(GoalAudioParams, { slug: 'ml', id: 'q1' })).toBe(false);
        expect(bad(GoalAudioParams, { slug: 'ml', id: '../x' })).toBe(true);
        expect(bad(GoalAudioQuery, { lang: 'mr-IN', v: 'a1b2c3d4e5f60718' })).toBe(false);
        expect(bad(GoalAudioQuery, { lang: 'mr-IN', v: 'zz' })).toBe(true);
        expect(bad(GoalAudioQuery, {})).toBe(true);
        expect(bad(GoalAudioQuery, { lang: 'mr-IN', text: 'say this' })).toBe(true);
    });
});

import * as sarvam from '../../services/sarvam/sarvam';
import {
    currentKey,
    enforceCut,
    expandWeeks,
    fitBudget,
    isOptional,
    publicPlan,
    renderHeadline,
    restamp,
    trimmedSkip,
    type CutWeek,
    type StoredPlan,
} from './course-journey';
import { GoalDeadlineDto } from './dto/courses.dto';

describe('short path: fit math', () => {
    const week = (n: number, mins: number[]): CutWeek => ({ n, title: `W${n}`, level: 'beginner', planned: mins.length > 0, lessons: mins.map((m, i) => ({ key: `${n}-${i + 1}`, title: `L${n}.${i + 1}`, minutes: m })) });

    it('the budget counts 6 study days in every 7 calendar days, at the learner pace', () => {
        expect(fitBudget('2027-01-01', '2027-01-15', 20)).toBe(Math.floor((14 * 6) / 7) * 20);
        expect(fitBudget('2027-01-01', '2027-01-01', 20)).toBe(0);
        expect(fitBudget('2027-01-10', '2027-01-01', 20)).toBe(0);
    });

    it('a path fits its budget exactly when schedule() finishes it on or before the deadline', () => {
        const today = '2027-01-01';
        for (const mins of [5, 10, 15, 20])
            for (let days = 1; days < 60; days += 3) {
                const deadline = addDays(today, days);
                const budget = fitBudget(today, deadline, mins);
                for (const total of [budget - 30, budget, budget + 1, budget + 45]) {
                    if (total <= PRACTICE) continue;
                    const s = schedule({ today, minutesPerDay: mins, weeks: [{ n: 1, lessons: [{ key: '1-1', minutes: total - PRACTICE }] }], skip: new Set() });
                    expect([total, s.finish <= deadline]).toEqual([total, total <= budget]);
                }
            }
    });
    const PRACTICE = 30;

    it('weeks not planned yet are estimated from the course average lesson', () => {
        const { weeks, avg } = expandWeeks(
            [
                { n: 1, title: 'A', level: 'beginner' },
                { n: 2, title: 'B', level: 'advanced' },
            ],
            [
                { week: 1, n: 1, title: 'x', minutes: 10 },
                { week: 1, n: 2, title: 'y', minutes: 30 },
            ],
        );
        expect(avg).toBe(20);
        expect(weeks[1].planned).toBe(false);
        expect(weeks[1].lessons.map((l) => l.key)).toEqual(['2-1', '2-2', '2-3', '2-4', '2-5']);
        expect(weeks[1].lessons.every((l) => l.minutes === 20)).toBe(true);
    });

    it('tight: the deadline is before the finish at this pace; the full course total is reported', () => {
        const weeks = [week(1, [20, 20, 20]), week(2, [20, 20])];
        const s = schedule({ today: '2027-01-01', minutesPerDay: 10, weeks, skip: new Set() });
        expect(s.minutes).toBe(100 + 60);
        const deadline = '2027-01-10';
        expect(deadline < s.finish).toBe(true);
        expect(s.minutes > fitBudget('2027-01-01', deadline, 10)).toBe(true);
    });

    it('the headline is short: the goal and the date from the template, or the goal and the date', () => {
        expect(renderHeadline('Lead AI Engineer {date} paryant', '2027-02-19', 'Lead AI Engineer')).toBe('Lead AI Engineer 19 Feb 2027 paryant');
        expect(renderHeadline('Lead AI Engineer banne sathi 10 January tight ahe, target 19 February 2027 theva.', '2027-02-19', 'Lead AI Engineer')).toBe('Lead AI Engineer: 19 Feb 2027');
    });
});

describe('short path: the cut', () => {
    const week = (n: number, mins: number[], planned = true): CutWeek => ({
        n,
        title: `W${n}`,
        level: 'beginner',
        planned,
        lessons: (planned ? mins : [20, 20, 20, 20, 20]).map((m, i) => ({ key: `${n}-${i + 1}`, title: `L${n}.${i + 1}`, minutes: m })),
    });
    const weeks = [week(1, [20, 20, 20, 20]), week(2, [20, 20, 20, 20]), week(3, [20, 20, 20]), week(4, [], false)];
    const all = (r: ReturnType<typeof enforceCut>) => r.rule.weeks.flatMap((w) => w.keys);
    const minutesOf = (r: ReturnType<typeof enforceCut>, skip = new Set<string>()) => {
        const t = trimmedSkip(weeks, skip, r.rule);
        return schedule({ today: '2027-01-01', minutesPerDay: 20, weeks, ...t }).minutes;
    };

    it('keeps the must-keep lessons, done lessons and the last checkpoint, and never goes over the budget', () => {
        const proposal = { weeks: [1, 2, 3, 4].map((n) => ({ n, action: 'keep', keep: [] })) };
        const skip = new Set(['2-2']);
        for (const budget of [130, 200, 300, 400]) {
            const r = enforceCut({ weeks, proposal, skip, mustKeep: new Set(['1-1', '2-3']), budget });
            expect(r.fits).toBe(true);
            expect(r.minutes).toBeLessThanOrEqual(budget);
            expect(minutesOf(r, skip)).toBe(r.minutes);
            expect(all(r)).toEqual(expect.arrayContaining(['1-1', '2-2', '2-3']));
            expect(r.rule.weeks.find((w) => w.n === 4)!.mode).not.toBe('drop');
        }
    });

    it('follows the model where it can, drops trimmed weeks before kept ones, and keeps teaching order', () => {
        const proposal = {
            weeks: [
                { n: 1, action: 'keep', keep: [] },
                { n: 2, action: 'trim', keep: ['2-1', '2-3', '9-9'] },
                { n: 3, action: 'drop', keep: ['3-1'] },
                { n: 4, action: 'trim', keep: [] },
            ],
        };
        // The proposal costs 110 + 70 + 0 + 90 = 270 minutes.
        const r = enforceCut({ weeks, proposal, skip: new Set(), mustKeep: new Set(['1-1']), budget: 270 });
        expect(r.rule.weeks.map((w) => [w.n, w.mode, w.keys])).toEqual([
            [1, 'keep', ['1-1', '1-2', '1-3', '1-4']],
            [2, 'trim', ['2-1', '2-3']],
            [3, 'drop', []],
            [4, 'trim', ['4-1', '4-2', '4-3']],
        ]);
        // Time left over refills weeks that stay, in teaching order; a dropped week stays dropped.
        const roomy = enforceCut({ weeks, proposal, skip: new Set(), mustKeep: new Set(['1-1']), budget: 310 });
        expect(roomy.rule.weeks.map((w) => [w.n, w.mode])).toEqual([[1, 'keep'], [2, 'keep'], [3, 'drop'], [4, 'trim']]);
        expect(roomy.minutes).toBe(310);
        // Over the budget: the trimmed weeks lose lessons first, from the end.
        const tight = enforceCut({ weeks, proposal, skip: new Set(), mustKeep: new Set(['1-1']), budget: 200 });
        expect(tight.minutes).toBeLessThanOrEqual(200);
        expect(all(tight).slice(0, 4)).toEqual(['1-1', '1-2', '1-3', '1-4']);
        const keys = all(tight);
        expect([...keys].sort((a, b) => Number(a.replace('-', '.')) - Number(b.replace('-', '.')))).toEqual(keys);
        expect(tight.kept).toBe(keys.length);
        expect(tight.total).toBe(16);
    });

    it('says so when even the minimum does not fit', () => {
        const r = enforceCut({ weeks, proposal: {}, skip: new Set(), mustKeep: new Set(['1-1', '3-2']), budget: 60 });
        expect(r.fits).toBe(false);
        expect(all(r)).toEqual(expect.arrayContaining(['1-1', '3-2']));
    });

    it('optional lessons follow the rule; a week planned later keeps its first lessons', () => {
        const rule = { weeks: [{ n: 4, mode: 'trim' as const, keys: ['4-1', '4-2'] }, { n: 3, mode: 'drop' as const, keys: [] }] };
        expect(['4-1', '4-2', '4-3', '4-6'].map((k) => isOptional(rule, 4, k))).toEqual([false, false, true, true]);
        expect(isOptional(rule, 3, '3-1')).toBe(true);
        expect(isOptional(rule, 1, '1-1')).toBe(false);
        expect(isOptional(null, 1, '1-1')).toBe(false);
        expect(currentKey(weeks, new Set(['1-1']), '1-1')).toBe('1-2');
    });

    it('the plan the learner gets never carries the template, rule or cached cut', () => {
        const stored: StoredPlan = { goalDate: '2027-01-10', headline: 'h', because: [], milestones: [{ week: 1, by: '2027-01-05', title: 'One' }], capstone: '', when: '', headStartPct: 5, finishDate: '2027-02-19', tight: true, tpl: 'Bake {date}', rule: { weeks: [] }, cut: { key: 'k', raw: {} } };
        const pub = publicPlan(stored)!;
        expect(Object.keys(pub)).not.toEqual(expect.arrayContaining(['tpl']));
        expect(JSON.stringify(pub)).not.toMatch(/"(tpl|rule|cut)"/);
        const profile = { outcome: 'Bake', deadline: '2027-01-10', deadlineText: '', why: '', level: 0 as const, minutesPerDay: 20 as const, slot: 'evening' as const, context: '', language: 'en-IN' };
        const re = restamp(stored, { profile, milestones: [{ week: 1, by: '2027-01-09' }], finish: '2027-01-09', weeks: [{ n: 1, title: 'One' }], rule: null, trim: null });
        expect(re).toMatchObject({ tight: false, goalDate: '2027-01-10', headline: 'Bake 10 Jan 2027', finishDate: '2027-01-09' });
    });

    it('the deadline DTO: move, keep with preview, or keep with confirm and a key', () => {
        const errors = (body: unknown) => validateSync(plainToInstance(GoalDeadlineDto, body) as object, { whitelist: true, forbidNonWhitelisted: true });
        const key = 'a'.repeat(64);
        expect(errors({ choice: 'move' })).toHaveLength(0);
        expect(errors({ choice: 'keep', preview: true })).toHaveLength(0);
        expect(errors({ choice: 'keep', confirm: true, key })).toHaveLength(0);
        expect(errors({ choice: 'keep' }).length).toBeGreaterThan(0);
        expect(errors({ choice: 'keep', confirm: true }).length).toBeGreaterThan(0);
        expect(errors({ choice: 'keep', confirm: true, key: 'x; drop' }).length).toBeGreaterThan(0);
        expect(errors({ choice: 'keep', preview: 'yes' }).length).toBeGreaterThan(0);
        expect(errors({ choice: 'cut' }).length).toBeGreaterThan(0);
        expect(errors({ choice: 'move', weeks: [1] }).length).toBeGreaterThan(0);
    });
});

describe('short path: per learner only', () => {
    const today = istToday();
    const course = { id: 'c1', slug: 'pm', title: 'PM', summary: '', audience: '', stream: 'Business', domain: '', outcomes: [], advice_banner: null, weeks_planned: 4, goal_check: null };
    const weeks = [1, 2, 3, 4].map((n) => ({ n, title: `Week ${n}`, level: 'beginner', status: n < 3 ? 'ready' : 'planned', summary: '', objectives: [] }));
    const lessons = [1, 2].flatMap((w) => [1, 2, 3, 4, 5].map((n) => ({ id: `l${w}${n}`, week: w, n, slug: `l${w}${n}`, title: `L${w}.${n}`, summary: '', objectives: [], minutes: 20, status: 'ready' })));
    const profile = { outcome: 'Run a launch', deadline: addDays(today, 14), deadlineText: 'in two weeks', why: '', level: 1, minutesPerDay: 20, slot: 'evening', context: '', language: 'en-IN' };
    const plan: StoredPlan = { goalDate: profile.deadline, headline: 'x', tpl: 'Run a launch by {date}', because: [], milestones: weeks.map((w) => ({ week: w.n, by: today, title: w.title })), capstone: 'Launch.', when: 'Evenings', headStartPct: 5, finishDate: addDays(today, 60), tight: true, trim: null };

    const fakeDb = () => {
        const goals: Record<string, any> = {
            A: { id: 'gA', learner: 'A', profile: { ...profile }, check_result: null, plan: structuredClone(plan), plan_key: 'k' },
            B: { id: 'gB', learner: 'B', profile: { ...profile }, check_result: null, plan: structuredClone(plan), plan_key: 'k' },
        };
        const byId = (id: string) => Object.values(goals).find((g) => g.id === id);
        const writes: string[] = [];
        const query = jest.fn(async (sql: string, args: any[] = []) => {
            if (/^\s*(UPDATE|INSERT|DELETE)/i.test(sql)) writes.push(sql.replace(/\s+/g, ' ').trim());
            if (/FROM courses WHERE slug/.test(sql)) return [course];
            if (/FROM course_weeks/.test(sql)) return weeks;
            if (/FROM course_lessons/.test(sql)) return lessons;
            if (/FROM course_goals WHERE learner_id/.test(sql)) return goals[args[0]] ? [goals[args[0]]] : [];
            if (/FROM course_progress/.test(sql)) return [];
            if (/SET plan = jsonb_set\(plan, '\{cut\}'/.test(sql)) byId(args[0]).plan.cut = JSON.parse(args[1]);
            else if (/SET profile = \$2, plan = \$3/.test(sql)) Object.assign(byId(args[0]), { profile: JSON.parse(args[1]), plan: JSON.parse(args[2]) });
            else if (/UPDATE course_goals SET plan = \$2/.test(sql)) byId(args[0]).plan = JSON.parse(args[1]);
            return [];
        });
        return { db: { query }, goals, writes };
    };
    const learner = (id: string) => ({ id, account: false }) as any;
    const states = (j: any) => j.weeks.flatMap((w: any) => w.lessons.map((l: any) => `${l.key}:${l.state}`));

    it("learner A's short path changes only A's goal row; B's journey and the course stay the same", async () => {
        const { db, goals, writes } = fakeDb();
        const limits = { take: jest.fn(async () => ({})), release: jest.fn() };
        const svc = new CourseJourneyService(db as any, new OpenAccessPolicy(null as never), limits as any, { queueNext: jest.fn(async () => undefined) } as any);
        const spy = jest.spyOn(sarvam, 'llmJson').mockResolvedValue({
            data: { weeks: [{ n: 1, action: 'keep', keep: [] }, { n: 2, action: 'trim', keep: ['2-1', '2-2'] }, { n: 3, action: 'drop', keep: [] }, { n: 4, action: 'trim', keep: [] }], means: 'You can run the core of a launch.' },
            usage: { input: 100, output: 50, cached: 0 },
            model: 'gemini-2.5-flash',
        } as any);
        try {
            const beforeB = await svc.journey(learner('B'), 'pm');
            const r = (await svc.deadline(learner('A'), 'pm', { choice: 'keep', preview: true })) as any;
            expect(r.cut.fits).toBe(true);
            expect(r.cut.keptMinutes).toBeLessThanOrEqual(r.cut.budgetMinutes);
            expect(goals.A.plan.rule ?? null).toBeNull();
            // The same inputs again: the cached proposal, no second call.
            const again = (await svc.deadline(learner('A'), 'pm', { choice: 'keep', preview: true })) as any;
            expect(again.cut.key).toBe(r.cut.key);
            expect(spy).toHaveBeenCalledTimes(1);
            await expect(svc.deadline(learner('A'), 'pm', { choice: 'keep', confirm: true, key: 'f'.repeat(64) })).rejects.toThrow('changed');
            const a = ((await svc.deadline(learner('A'), 'pm', { choice: 'keep', confirm: true, key: r.cut.key })) as any).journey;
            expect(states(a)).toContain('2-3:optional');
            expect(a.weeks.find((w: any) => w.n === 3).optional).toBe(true);
            expect(a.plan.tight).toBe(false);
            expect(a.plan.trim).toMatchObject({ keptLessons: r.cut.keptLessons, totalLessons: r.cut.totalLessons, droppedWeeks: [3] });
            expect(a.plan.milestones.filter((m: any) => !m.optional).every((m: any) => m.by <= profile.deadline)).toBe(true);
            expect(a.plan.headline).toContain('Run a launch by');
            expect(JSON.stringify(a)).not.toMatch(/"(rule|tpl|cut)"/);

            const afterB = await svc.journey(learner('B'), 'pm');
            expect(afterB).toEqual(beforeB);
            expect(states(afterB).some((s: string) => s.endsWith(':optional'))).toBe(false);
            expect(goals.B.plan).toEqual(plan);
            // Every write went to A's goal row; the course, its weeks and lessons were never written.
            expect(writes.length).toBeGreaterThan(0);
            for (const w of writes) {
                expect(w).toMatch(/^UPDATE course_goals SET .* WHERE id = \$1$/);
                expect(w).not.toMatch(/courses|course_weeks|course_lessons/);
            }
            expect(db.query.mock.calls.filter(([sql]) => /^\s*UPDATE/.test(sql)).every(([, args]) => args[0] === 'gA')).toBe(true);

            const back = (await svc.restore(learner('A'), 'pm')).journey;
            expect(states(back).some((s: string) => s.endsWith(':optional'))).toBe(false);
            expect(back.plan!.tight).toBe(true);
            expect(back.plan!.trim).toBeNull();

            const moved = ((await svc.deadline(learner('A'), 'pm', { choice: 'move' })) as any).journey;
            expect(moved.plan.tight).toBe(false);
            expect(moved.profile.deadline).toBe(moved.plan.finishDate);
            expect(moved.plan.goalDate).toBe(moved.plan.finishDate);
            expect(goals.B.profile.deadline).toBe(profile.deadline);
        } finally {
            spy.mockRestore();
        }
    });
});

/* ── "Your turn" checks ─────────────────────────────────────────────── */
import { checkCount, checkSlots, hintGivesAway, narrationMinutes, planLines, tidyChecks } from './course-tutor';
import {
    CourseProgressService,
    answerCovers,
    attemptOf,
    checkOutcome,
    clipWords,
    countActivities,
    fixedReply,
    goalDaysOf,
    parseReply,
    readDecision,
    repairRefusal,
    skipWords,
    typedLanguage,
    weekStartOf,
    weekView,
} from './course-progress.service';
import { ExplainAnswerDto, ExplainCheckParams, WeekRepairDto } from './dto/courses.dto';
import { BudgetError, istDay, ledger } from '../../services/sarvam/budget';
import { LimitError } from '../access/usage-limits';
import { prompts as activePrompts } from '../../prompts';

const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
const chapter = (id: string, title: string, sayWords = 120) => ({ id, title, section: id, steps: [{ say: words(sayWords), find: { in: `#${id}` }, mark: 'none', visual: 'keep', covers: {} }] });
const plan7 = () => ({
    chapters: [
        chapter('objectives', "What you'll be able to do"),
        chapter('short', 'The short version'),
        chapter('mental', 'A shop with one counter'),
        chapter('concepts', 'Queues and workers'),
        chapter('worked', 'Rush hour at the bakery'),
        chapter('myths', 'More staff is not always faster'),
        chapter('check', 'Check yourself'),
    ],
});
const page7 = plan7().chapters.map((c) => ({ id: c.id, kind: c.id, title: c.title, blocks: [], hidden: [], h3: [] }));
const rawCheck = (after: string, extra: Record<string, unknown> = {}) => ({
    after,
    kind: 'explain',
    question: 'In your own words, why does a queue grow when work arrives faster than it is done?',
    ideal: 'Work waits when it arrives faster than it is finished. The waiting line grows. It shrinks only when the rate of work goes up.',
    points: [
        { text: 'Arrivals faster than service make work wait', must: true },
        { text: 'The waiting line keeps growing', must: false },
    ],
    hint: 'Picture the bakery counter at eight in the morning.',
    misconceptions: ['More staff always fixes it'],
    terms: ['queue', 'throughput', 'queue'],
    ...extra,
});

describe('explain-back checks: count and placement', () => {
    it('one check per six minutes of narration, at least one, at most three', () => {
        expect(checkCount(2)).toBe(1);
        expect(checkCount(8)).toBe(1);
        expect(checkCount(10)).toBe(2);
        expect(checkCount(14)).toBe(2);
        expect(checkCount(16)).toBe(3);
        expect(checkCount(40)).toBe(3);
        expect(Math.round(narrationMinutes(plan7()))).toBe(6); // 7 x 120 words at 150 a minute
    });
    it('never after the first or last chapter, a generic chapter or a section that is not an idea', () => {
        expect(checkSlots(plan7(), page7)).toEqual(['mental', 'concepts', 'worked', 'myths']);
        // Without the page, the titles still rule out the generic chapters.
        expect(checkSlots(plan7())).toEqual(['mental', 'concepts', 'worked', 'myths']);
    });
    it('a chapter titled "Myths ..." may take a check', () => {
        const plan = plan7();
        plan.chapters[5].title = 'Myths about queues';
        expect(checkSlots(plan, page7)).toContain('myths');
        expect(checkSlots(plan)).toContain('myths');
    });
    it('a hint must not give a key point away', () => {
        const points = [{ text: 'Arrivals faster than service make work wait' }];
        expect(hintGivesAway('Picture the bakery counter at eight in the morning.', points)).toBe(false);
        expect(hintGivesAway('Arrivals faster than service make work wait.', points)).toBe(true);
    });
});

describe('explain-back checks: tidyChecks', () => {
    it('keeps good checks in chapter order with ids cp1.., distinct terms and a must point', () => {
        const { checks, problems } = tidyChecks({ checks: [rawCheck('worked'), rawCheck('mental', { points: [{ text: 'a b c' }, { text: 'd e f' }] })] }, plan7(), page7, 3);
        expect(problems).toEqual([]);
        expect(checks.map((c) => [c.id, c.after])).toEqual([
            ['cp1', 'mental'],
            ['cp2', 'worked'],
        ]);
        expect(checks[0].points).toEqual([
            { id: 'p1', text: 'a b c', must: true },
            { id: 'p2', text: 'd e f', must: false },
        ]);
        expect(checks[1].terms).toEqual(['queue', 'throughput']);
    });
    it('drops checks after a disallowed chapter, two in a row, too many, long questions and too few points', () => {
        const raw = [
            rawCheck('objectives'),
            rawCheck('check'),
            rawCheck('mental'),
            rawCheck('concepts'),
            rawCheck('worked', { question: words(31) }),
            rawCheck('myths', { points: [{ text: 'only one', must: true }] }),
        ];
        const { checks, problems } = tidyChecks(raw, plan7(), page7, 3);
        expect(checks.map((c) => c.after)).toEqual(['mental']);
        expect(problems.length).toBe(5);
        expect(tidyChecks([rawCheck('mental'), rawCheck('worked'), rawCheck('myths')], plan7(), page7, 1).checks).toHaveLength(1);
    });
    it('replaces a hint that gives the answer away, makes the question speakable and caps the model answer', () => {
        const { checks } = tidyChecks(
            [rawCheck('worked', { hint: 'Arrivals faster than service make work wait.', question: 'Why does the *queue* grow?', ideal: 'One. Two. Three. Four.' })],
            plan7(),
            page7,
        );
        expect(checks[0].hint).toBe('Think back to what we just said about Rush hour at the bakery.');
        expect(checks[0].question).toBe('Why does the queue grow?');
        expect(checks[0].ideal).toBe('One. Two. Three.');
    });
    it('survives garbage', () => {
        expect(tidyChecks(null, plan7()).checks).toEqual([]);
        expect(tidyChecks({ checks: [1, 'x', {}] }, plan7()).checks).toEqual([]);
    });
    it('the question is a narration line (kind check); older plans are unchanged', () => {
        const plan = { ...plan7(), explainChecks: tidyChecks([rawCheck('mental')], plan7(), page7).checks };
        const lines = planLines(plan as any);
        expect(lines.filter((l) => l.kind === 'check').map((l) => l.text)).toEqual([plan.explainChecks[0].question]);
        expect(planLines(plan7() as any).map((l) => l.text)).toEqual(lines.filter((l) => l.kind !== 'check').map((l) => l.text));
    });
});

describe('explain-back answers: the outcome ladder', () => {
    const pts = (a: boolean | null, b: boolean | null) => [
        { must: true, covered: a },
        { must: false, covered: b },
    ];
    it('reads skip and "I don\'t know" in English, Hinglish and Indian scripts, only in short answers', () => {
        expect(skipWords('Skip')).toBe('skip');
        expect(skipWords('aage badho')).toBe('skip');
        expect(skipWords('pata nahi')).toBe('dont_know');
        expect(skipWords('Mujhe nahi pata, sorry!')).toBe('dont_know');
        expect(skipWords("I don't know")).toBe('dont_know');
        expect(skipWords('पता नहीं')).toBe('dont_know');
        expect(skipWords('தெரியாது')).toBe('dont_know');
        expect(skipWords('   ')).toBe('dont_know');
        expect(skipWords('A queue grows because work arrives faster than it is done')).toBeNull();
        expect(skipWords("I don't know exactly but I think the arrivals are faster than the service so it grows")).toBeNull();
    });
    it('covered needs every must point and half of all points', () => {
        expect(answerCovers(pts(true, false))).toBe(true);
        expect(answerCovers(pts(false, true))).toBe(false);
        expect(answerCovers([{ must: true, covered: true }, { must: false, covered: false }, { must: false, covered: false }])).toBe(false);
    });
    it('scored: covered, else retry with the hint, then reveal; off topic redirects', () => {
        expect(checkOutcome({ attempt: 1, intent: 'answer', scored: true, points: pts(true, true) })).toBe('covered');
        expect(checkOutcome({ attempt: 1, intent: 'answer', scored: true, points: pts(false, true) })).toBe('retry');
        expect(checkOutcome({ attempt: 2, intent: 'answer', scored: true, points: pts(false, true) })).toBe('reveal');
        expect(checkOutcome({ attempt: 1, intent: 'off_topic', scored: true, points: pts(false, false) })).toBe('redirect');
    });
    it('skip and "I don\'t know": retry first, reveal second, scored or not', () => {
        for (const scored of [true, false]) {
            expect(checkOutcome({ attempt: 1, intent: 'dont_know', scored, points: pts(null, null) })).toBe('retry');
            expect(checkOutcome({ attempt: 2, intent: 'skip', scored, points: pts(null, null) })).toBe('reveal');
        }
    });
    it('lenient when not scored: never a retry or a redirect for the content', () => {
        expect(checkOutcome({ attempt: 1, intent: 'answer', scored: false, points: pts(null, null) })).toBe('covered');
        expect(checkOutcome({ attempt: 1, intent: 'off_topic', scored: false, points: pts(null, null) })).toBe('covered');
    });
    it('reads Prism: covered at 0.6, intent at 0.5, misconception at 0.6', () => {
        const check = { points: [{ id: 'p1', text: 'a', must: true }, { id: 'p2', text: 'b', must: false }] };
        const r = readDecision(check, {
            kp_p1: { type: 'noul', noul: 0.61 },
            kp_p2: { type: 'noul', noul: 0.59 },
            misconception: { type: 'noul', noul: 0.7 },
            intent: { type: 'choice', choice: 'off_topic', confidence: 0.4, probabilities: { off_topic: 0.4, answer: 0.35 } },
        });
        expect(r.points).toEqual([
            { id: 'p1', covered: true, p: 0.61 },
            { id: 'p2', covered: false, p: 0.59 },
        ]);
        expect(r.intent).toBe('answer');
        expect(r.misconception).toBe(true);
        expect(readDecision(check, {}).points[0]).toEqual({ id: 'p1', covered: null, p: null });
    });
    it('two answers per check in 15 minutes', () => {
        expect([attemptOf(0), attemptOf(1), attemptOf(2), attemptOf(5)]).toEqual([1, 2, null, null]);
    });
    it('reply parsing: JSON say/show, plain text, symbols out, at most 45 words', () => {
        expect(parseReply('{"say": "बहुत बढ़िया, queue सही है।", "show": "Bahut badhiya, queue sahi hai."}')).toEqual({ say: 'बहुत बढ़िया, queue सही है।', show: 'Bahut badhiya, queue sahi hai.' });
        expect(parseReply('Nice **work**.')).toEqual({ say: 'Nice work .', show: 'Nice work .' });
        expect(parseReply('')).toBeNull();
        expect(clipWords(words(60)).split(' ')).toHaveLength(45);
        expect(fixedReply('retry', { hint: 'Think of the counter.', ideal: 'x' }, true).show).toBe('Think of the counter. Try once more.');
    });
    it('a typed answer with no language is read by its script', () => {
        expect(typedLanguage('queue लंबी होती है')).toBe('hi-IN');
        expect(typedLanguage('வரிசை')).toBe('ta-IN');
        expect(typedLanguage('queue badhti hai')).toBe('en-IN');
    });
});

describe('explain-back answers: the service', () => {
    const check = { ...tidyChecks([rawCheck('mental')], plan7(), page7).checks[0] };
    const lessonRow = { id: '11111111-1111-4111-8111-111111111111', n: 1, status: 'ready', title: 'Queues', week: 1, tutor: { ...plan7(), explainChecks: [check] } };
    const make = (recent: number, accounts = true) => {
        const inserted: unknown[][] = [];
        const updated: unknown[][] = [];
        const dropped: unknown[][] = [];
        const query = jest.fn(async (sql: string, params: unknown[]) => {
            if (/FROM course_lessons l/.test(sql)) return [lessonRow];
            if (/count\(\*\)::int AS n FROM explain_check_attempts/.test(sql)) return [{ n: recent }];
            if (/INSERT INTO explain_check_attempts/.test(sql)) return inserted.push(params), [{ id: 'row1' }];
            if (/UPDATE explain_check_attempts/.test(sql)) return updated.push(params), [];
            if (/DELETE FROM explain_check_attempts/.test(sql)) return dropped.push(params), [];
            return [];
        });
        const db = { query, transaction: jest.fn(async (fn: (m: any) => Promise<unknown>) => fn({ query })) };
        const access = Object.assign(new OpenAccessPolicy(db as any), { accounts });
        const limits = { take: jest.fn(async () => 'u1'), release: jest.fn(async () => undefined) };
        return { svc: new CourseProgressService(db as any, access as any, limits as any), inserted, updated, dropped, limits, db };
    };
    const who = { id: '22222222-2222-4222-8222-222222222222', account: false };
    const input = { lang: 'en-IN', style: 'teacher' as const };
    it('a skip is recorded without AI and ends the check', async () => {
        const { svc, inserted, limits } = make(0);
        const r: any = await svc.answerCheck(who, lessonRow.id, 'cp1', { ...input, skip: true });
        expect(r.data).toMatchObject({ outcome: 'skipped', done: true, attempt: 1, reply: { text: '', audio: null } });
        expect(inserted[0].slice(3, 6)).toEqual([1, 'skipped', 'skip']);
        expect(limits.take).not.toHaveBeenCalled();
    });
    it('the third answer in 15 minutes is refused (409 done); an unknown check is 404', async () => {
        expect(await make(2).svc.answerCheck(who, lessonRow.id, 'cp1', { ...input, text: 'x' })).toMatchObject({ status: 409, code: 'done' });
        expect(await make(0).svc.answerCheck(who, lessonRow.id, 'cp2', { ...input, text: 'x' })).toMatchObject({ status: 404, code: 'lesson' });
    });
    it('a spoken answer needs an account when accounts exist; an empty answer is 400', async () => {
        const audio = { buffer: Buffer.from('x'), mimetype: 'audio/webm' };
        expect(await make(0).svc.answerCheck(who, lessonRow.id, 'cp1', { ...input, audio })).toMatchObject({ status: 401, code: 'signin' });
        expect(await make(0).svc.answerCheck(who, lessonRow.id, 'cp1', { ...input, text: '  ' })).toMatchObject({ status: 400, code: 'empty' });
    });
});

describe('explain-back answers: the paid path', () => {
    const check = { ...tidyChecks([rawCheck('mental')], plan7(), page7).checks[0] };
    const lessonRow = { id: '11111111-1111-4111-8111-111111111111', n: 1, status: 'ready', title: 'Queues', week: 1, tutor: { ...plan7(), explainChecks: [check] } };
    const who = { id: '22222222-2222-4222-8222-222222222222', account: false };
    const input = { lang: 'en-IN', style: 'teacher' as const, text: 'Work piles up because it comes in faster than the counter can finish it' };
    const make = (accounts = true) => {
        const sqls: string[] = [];
        const inserted: unknown[][] = [];
        const updated: unknown[][] = [];
        const dropped: unknown[][] = [];
        const query = jest.fn(async (sql: string, params: unknown[]) => {
            sqls.push(sql);
            if (/FROM course_lessons l/.test(sql)) return [lessonRow];
            if (/count\(\*\)::int AS n FROM explain_check_attempts/.test(sql)) return [{ n: 0 }];
            if (/INSERT INTO explain_check_attempts/.test(sql)) return inserted.push(params), [{ id: 'row1' }];
            if (/UPDATE explain_check_attempts/.test(sql)) return updated.push(params), [];
            if (/DELETE FROM explain_check_attempts/.test(sql)) return dropped.push(params), [];
            return [];
        });
        const db = { query, transaction: jest.fn(async (fn: (m: any) => Promise<unknown>) => fn({ query })) };
        const access = Object.assign(new OpenAccessPolicy(db as any), { accounts });
        const limits = { take: jest.fn(async () => 'u1'), release: jest.fn(async () => undefined) };
        return { svc: new CourseProgressService(db as any, access as any, limits as any), sqls, inserted, updated, dropped, limits };
    };
    const ok = { text: '{"say": "Thanks.", "show": "Thanks."}', usage: {} as any, model: 'x', finishReason: 'stop' };
    afterEach(() => jest.restoreAllMocks());

    it('claims the attempt under an advisory lock, before counting, inside one transaction', async () => {
        jest.spyOn(ledger, 'ensure').mockResolvedValue(undefined);
        jest.spyOn(sarvam, 'decide').mockRejectedValue(new Error('down'));
        jest.spyOn(sarvam, 'llmGenerate').mockResolvedValue(ok);
        const { svc, sqls, inserted, updated } = make();
        await svc.answerCheck(who, lessonRow.id, 'cp1', input);
        const lock = sqls.findIndex((q) => /pg_advisory_xact_lock/.test(q));
        const count = sqls.findIndex((q) => /count\(\*\)::int AS n FROM explain_check_attempts/.test(q));
        const insert = sqls.findIndex((q) => /INSERT INTO explain_check_attempts/.test(q));
        expect(lock).toBeGreaterThan(-1);
        expect(lock).toBeLessThan(count);
        expect(count).toBeLessThan(insert);
        expect(inserted[0].slice(3, 6)).toEqual([1, 'pending', 'text']);
        expect(updated[0].slice(0, 2)).toEqual(['row1', 'covered']);
    });
    it('checks the budget before taking a daily answer; a budget refusal takes nothing and drops the claim', async () => {
        const order: string[] = [];
        jest.spyOn(ledger, 'ensure').mockImplementation(async () => void order.push('ensure'));
        jest.spyOn(sarvam, 'decide').mockRejectedValue(new Error('down'));
        jest.spyOn(sarvam, 'llmGenerate').mockResolvedValue(ok);
        const a = make();
        a.limits.take.mockImplementation(async () => (order.push('take'), 'u1'));
        await a.svc.answerCheck(who, lessonRow.id, 'cp1', input);
        expect(order).toEqual(['ensure', 'take']);

        jest.spyOn(ledger, 'ensure').mockRejectedValue(new BudgetError('paused', 'coach'));
        const b = make();
        expect(await b.svc.answerCheck(who, lessonRow.id, 'cp1', input)).toMatchObject({ status: 503, code: 'budget' });
        expect(b.limits.take).not.toHaveBeenCalled();
        expect(b.dropped).toEqual([['row1']]);
    });
    it('the daily limit refuses with 429 limit and drops the claim; nothing to give back', async () => {
        jest.spyOn(ledger, 'ensure').mockResolvedValue(undefined);
        const { svc, limits, dropped } = make();
        limits.take.mockRejectedValue(new LimitError('check'));
        expect(await svc.answerCheck(who, lessonRow.id, 'cp1', input)).toMatchObject({ status: 429, code: 'limit' });
        expect(limits.release).not.toHaveBeenCalled();
        expect(dropped).toEqual([['row1']]);
    });
    it('a failed turn gives the daily answer back and drops the claim (503 provider)', async () => {
        jest.spyOn(ledger, 'ensure').mockResolvedValue(undefined);
        jest.spyOn(sarvam, 'transcribe').mockRejectedValue(new Error('asr down'));
        const { svc, limits, dropped, updated } = make();
        const r = await svc.answerCheck({ ...who, account: true }, lessonRow.id, 'cp1', { ...input, text: undefined, audio: { buffer: Buffer.alloc(4000), mimetype: 'audio/webm' } });
        expect(r).toMatchObject({ status: 503, code: 'provider' });
        expect(limits.release).toHaveBeenCalledWith('u1');
        expect(dropped).toEqual([['row1']]);
        expect(updated).toHaveLength(0);
    });
    it('nothing heard gives the daily answer back and is not an attempt (400 empty)', async () => {
        jest.spyOn(ledger, 'ensure').mockResolvedValue(undefined);
        jest.spyOn(sarvam, 'transcribe').mockResolvedValue({ text: '  ', language: 'en-IN' } as any);
        const { svc, limits, dropped } = make();
        const r = await svc.answerCheck({ ...who, account: true }, lessonRow.id, 'cp1', { ...input, text: undefined, audio: { buffer: Buffer.alloc(4000), mimetype: 'audio/webm' } });
        expect(r).toMatchObject({ status: 400, code: 'empty' });
        expect(limits.release).toHaveBeenCalledWith('u1');
        expect(dropped).toEqual([['row1']]);
    });
    it('when the 20 s turn budget runs out: unscored, a neutral reply with the model answer, never praise', async () => {
        jest.spyOn(ledger, 'ensure').mockResolvedValue(undefined);
        jest.spyOn(AbortSignal, 'timeout').mockImplementation(() => AbortSignal.abort(new DOMException('The operation timed out.', 'TimeoutError')));
        const decide = jest.spyOn(sarvam, 'decide').mockImplementation(async (_s, _q, _f, signal) => {
            throw signal?.reason ?? new Error('aborted');
        });
        jest.spyOn(sarvam, 'llmGenerate').mockImplementation(async (o: any) => {
            throw o.signal?.reason ?? new Error('aborted');
        });
        const { svc, limits, updated } = make();
        const r: any = await svc.answerCheck(who, lessonRow.id, 'cp1', input);
        expect(decide).toHaveBeenCalled();
        expect(r.data).toMatchObject({ outcome: 'covered', scored: false, done: true, attempt: 1 });
        expect(r.data.reply.text).toBe(`Thanks. In short: ${check.ideal} Let us carry on.`);
        expect(r.data.reply.text).not.toMatch(/well|great|good|nice/i);
        expect(r.data.points.every((p: any) => p.covered === null)).toBe(true);
        expect(limits.release).not.toHaveBeenCalled();
        expect(updated[0].slice(0, 2)).toEqual(['row1', 'covered']);
    });
    it('an unscored answer is never praised: the reply prompt, the fixed line and no tease', async () => {
        jest.spyOn(ledger, 'ensure').mockResolvedValue(undefined);
        // A non-Prism provider answered: the answer is not scored.
        jest.spyOn(sarvam, 'decide').mockResolvedValue({ answers: { kp_p1: { type: 'noul', noul: 0.9 } } as any, tokens: 1, model: 'gemini-x' });
        const gen = jest.spyOn(sarvam, 'llmGenerate').mockResolvedValue(ok);
        const { svc } = make();
        const r: any = await svc.answerCheck({ ...who, account: true }, lessonRow.id, 'cp1', { ...input, style: 'didi' });
        expect(r.data).toMatchObject({ outcome: 'covered', scored: false });
        const sent: any = gen.mock.calls[0][0];
        expect(sent.system).not.toMatch(/praise one specific/i);
        expect(sent.system).toMatch(/do not praise/i);
        expect(sent.system).toMatch(/no teasing/i);
        expect(sent.user).not.toMatch(/points they made/i);

        for (const pack of [starterPrompts, activePrompts]) {
            const base = { style: 'teacher' as const, outcome: 'covered' as const, language: 'English', script: 'latin' as const, lessonTitle: 'Q', question: 'q', ideal: 'i', hint: 'h', answer: 'a', covered: [], missed: [], misconception: false, tease: false, attempt: 1 };
            expect(pack.check.reply({ ...base, scored: false }).system).not.toMatch(/praise one specific/i);
            expect(pack.check.reply({ ...base, scored: true }).system).toMatch(/praise one specific/i);
        }
        const c = { hint: 'Think of the counter.', ideal: 'Work waits.' };
        expect(fixedReply('covered', c, false).show).toBe('Thanks. In short: Work waits. Let us carry on.');
        expect(fixedReply('covered', c, true).show).toMatch(/well explained/i);
    });
});

describe('weekly ring: distinct activities', () => {
    it('the same check, lesson or practice item twice on one day counts once', () => {
        expect(
            countActivities([
                { d: '2026-12-30', k: 'check:l1:cp1' },
                { d: '2026-12-30', k: 'check:l1:cp1' }, // the retry
                { d: '2026-12-30', k: 'practice:w1:lab:lab' },
                { d: '2026-12-30', k: 'practice:w1:lab:lab' }, // submitted again
                { d: '2026-12-29', k: 'check:l1:cp1' },
                { d: '2026-12-29', k: 'lesson:l2' },
            ]),
        ).toEqual({ '2026-12-30': 2, '2026-12-29': 2 });
        expect(countActivities([])).toEqual({});
    });
    it('a check answered with a retry does not unlock a repair on its own', async () => {
        const query = jest.fn(async (sql: string) => {
            if (/SELECT d::text AS d, k FROM/.test(sql)) {
                expect(sql).toMatch(/item LIKE 'lesson:%'/); // a passed practice item's progress row is not a second activity
                expect(sql).toMatch(/outcome NOT IN \('skipped', 'pending'\)/);
                return [
                    { d: '2026-12-30', k: 'check:l1:cp1' },
                    { d: '2026-12-30', k: 'check:l1:cp1' },
                ];
            }
            if (/FROM learners/.test(sql)) return [{ d: '2026-12-01' }]; // started before this week
            return [];
        });
        const svc = new CourseProgressService({ query } as any, {} as any, {} as any);
        const v = await svc.week('22222222-2222-4222-8222-222222222222', Date.parse('2026-12-30T06:00:00Z'));
        expect(v.todayActivities).toBe(1);
        expect(v.days[0]).toMatchObject({ state: 'missed', repairable: false });
    });
});

describe('weekly ring', () => {
    const view = (activity: Record<string, number>, repairs: string[] = [], lastBefore: string | null = null, today = '2026-12-30') => weekView({ today, activity, repairs, goalDays: 5, lastBefore });
    it('IST days and Monday weeks', () => {
        expect(istDay(Date.parse('2026-12-27T18:29:00Z'))).toBe('2026-12-27');
        expect(istDay(Date.parse('2026-12-27T18:30:00Z'))).toBe('2026-12-28');
        expect(weekStartOf('2026-12-28')).toBe('2026-12-28'); // Monday
        expect(weekStartOf('2027-01-03')).toBe('2026-12-28'); // Sunday
        expect(weekStartOf('2026-12-30')).toBe('2026-12-28');
    });
    it('done, missed, today and future days; repaired days count', () => {
        const v = view({ '2026-12-28': 1 }, ['2026-12-29']);
        expect(v.days.map((d) => d.state)).toEqual(['done', 'repaired', 'today', 'future', 'future', 'future', 'future']);
        expect(v.doneDays).toBe(2);
        expect(v.repairsLeft).toBe(1);
        expect(view({ '2026-12-30': 1 }).days[2].state).toBe('done');
    });
    it('a missed day is repairable only after two activities today, two repairs a week', () => {
        expect(repairRefusal(view({ '2026-12-30': 1 }), '2026-12-28')).toBe('not_yet');
        const ok = view({ '2026-12-30': 2 });
        expect(ok.days[0].repairable).toBe(true);
        expect(repairRefusal(ok, '2026-12-28')).toBeNull();
        expect(repairRefusal(ok, '2026-12-30')).toBe('date'); // today
        expect(repairRefusal(ok, '2026-12-31')).toBe('date'); // future
        expect(repairRefusal(ok, '2026-12-21')).toBe('date'); // last week
        expect(repairRefusal(view({ '2026-12-30': 2, '2026-12-28': 1 }), '2026-12-28')).toBe('date'); // not missed
        const used = view({ '2026-12-30': 3 }, ['2026-12-28', '2026-12-29'], null, '2027-01-01');
        expect(repairRefusal(used, '2026-12-31')).toBe('no_repairs');
        expect(used.days.some((d) => d.repairable)).toBe(false);
    });
    it('welcome back after two or more days away; goal days from the goal', () => {
        expect(view({}, [], '2026-12-28').welcomeBack).toBe(true);
        expect(view({}, [], '2026-12-29').welcomeBack).toBe(false);
        expect(view({}).welcomeBack).toBe(false);
        expect([goalDaysOf('20'), goalDaysOf(15), goalDaysOf('10'), goalDaysOf(null)]).toEqual([5, 5, 4, 5]);
    });
});

describe('explain-back DTOs', () => {
    const errors = (cls: any, body: unknown) => validateSync(plainToInstance(cls, body) as object, { whitelist: true, forbidNonWhitelisted: true });
    it('accepts good input', () => {
        expect(errors(ExplainCheckParams, { lessonId: '11111111-1111-4111-8111-111111111111', checkId: 'cp2' })).toHaveLength(0);
        expect(errors(ExplainAnswerDto, { text: 'because', lang: 'auto', style: 'didi', script: 'latin' })).toHaveLength(0);
        expect(errors(ExplainAnswerDto, { skip: 'true' })).toHaveLength(0);
        expect(errors(ExplainAnswerDto, { skip: true, lang: 'hi-IN' })).toHaveLength(0);
        expect(errors(WeekRepairDto, { date: '2026-12-28' })).toHaveLength(0);
    });
    it('refuses odd ids, long text, unknown styles and languages, and extra fields', () => {
        expect(errors(ExplainCheckParams, { lessonId: 'x', checkId: 'cp1' }).length).toBeGreaterThan(0);
        expect(errors(ExplainCheckParams, { lessonId: '11111111-1111-4111-8111-111111111111', checkId: 'cp5' }).length).toBeGreaterThan(0);
        expect(errors(ExplainAnswerDto, { text: 'x'.repeat(1201) }).length).toBeGreaterThan(0);
        expect(errors(ExplainAnswerDto, { style: 'parent' }).length).toBeGreaterThan(0);
        expect(errors(ExplainAnswerDto, { lang: 'xx-IN' }).length).toBeGreaterThan(0);
        expect(errors(ExplainAnswerDto, { attempt: 2 }).length).toBeGreaterThan(0);
        expect(errors(WeekRepairDto, { date: 'monday' }).length).toBeGreaterThan(0);
    });
});

describe('weekly ring: days before the learner started', () => {
    const { weekView } = require('./course-progress.service');
    it('shows no missed days for a visitor with no learner', () => {
        const v = weekView({ today: '2026-12-29', activity: {}, repairs: [], goalDays: 5, lastBefore: null, startedOn: null });
        expect(v.days[0]).toMatchObject({ date: '2026-12-28', state: 'before', repairable: false });
        expect(v.days.some((d: any) => d.state === 'missed')).toBe(false);
    });
    it('marks days before the first visit as before, later empty days as missed', () => {
        const v = weekView({ today: '2026-12-31', activity: { '2026-12-31': 2 }, repairs: [], goalDays: 5, lastBefore: null, startedOn: '2026-12-29' });
        expect(v.days.slice(0, 4).map((d: any) => d.state)).toEqual(['before', 'missed', 'missed', 'done']);
    });
});

