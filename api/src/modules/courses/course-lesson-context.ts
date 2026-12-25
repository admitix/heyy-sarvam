import type { DataSource } from 'typeorm';
import type { LessonContext } from '../coach_clarify/context/lesson-context';
import type { LessonSection as GenSection } from '../../core/courses/course-ai';
import { inlineText, markdownBlocks, sectionId } from './course-page';
import type { TutorPlan } from '../../core/courses/course-tutor';

/**
 * Hey Coach on generated lessons: a LessonContext built from a
 * course lesson in the database (its page sections and its tutor plan's chapters). Keys look like
 * "c-<course-slug>/w<week>-<lesson-slug>" (courseLessonKey in course-tutor.ts).
 * the same rule as the lesson page.
 */
export const COURSE_KEY = /^c-([a-z0-9-]{1,88})\/w(\d{1,2})-([a-z0-9-]{1,84})$/;

const cache = new Map<string, { at: number; ctx: LessonContext | null }>();
const TTL_MS = 60_000;

function sectionText(s: GenSection): string {
    const parts = [markdownBlocks(s.md ?? '').blocks.join('\n')];
    for (const m of s.myths ?? []) parts.push(`Myth: ${inlineText(m.myth)}\nReality: ${markdownBlocks(m.reality).blocks.join(' ')}`);
    for (const [i, q] of (s.quiz ?? []).entries())
        parts.push(`${i + 1}. ${markdownBlocks(q.q).blocks.join(' ')}\nAnswer: ${markdownBlocks(q.a).blocks.join(' ')}`);
    return parts.filter(Boolean).join('\n');
}

/** Bold terms and inline code from the lesson: speech-recognition hints for questions about it. */
function keyterms(sections: GenSection[], title: string): string[] {
    const out = new Set<string>();
    const add = (t: string) => {
        const v = t.replace(/\s+/g, ' ').trim();
        if (v.length >= 3 && v.length <= 40 && !/[.!?]$/.test(v)) out.add(v);
    };
    for (const s of sections) {
        const md = [s.md, ...(s.myths ?? []).map((m) => `${m.myth} ${m.reality}`), ...(s.quiz ?? []).map((q) => `${q.q} ${q.a}`)].join('\n');
        for (const m of md.matchAll(/\*\*([^*\n]{3,40})\*\*/g)) add(m[1]);
        for (const m of md.matchAll(/`([^`\n]{3,40})`/g)) add(m[1]);
    }
    return [title, ...out].slice(0, 30);
}

export async function courseLessonContext(db: DataSource, key: string): Promise<LessonContext | null> {
    const m = key.match(COURSE_KEY);
    if (!m) return null;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.ctx;
    const [row] = await db.query(
        `SELECT c.title AS course_title, c.summary AS course_summary, w.n AS week, l.title, l.summary, l.objectives, l.sections, l.tutor
         FROM course_lessons l JOIN course_weeks w ON w.id = l.week_id JOIN courses c ON c.id = l.course_id
         WHERE c.slug = $1 AND w.n = $2 AND l.slug = $3 AND l.status = 'ready' AND c.status <> 'hidden'`,
        [m[1], Number(m[2]), m[3]],
    );
    let ctx: LessonContext | null = null;
    if (row?.sections) {
        const sections: GenSection[] = row.sections;
        const plan: TutorPlan | null = row.tutor;
        const pageSections = sections.map((s) => ({ id: sectionId(s), label: s.title, heading: s.title, text: sectionText(s) }));
        const chapters = plan
            ? plan.chapters.map((c) => ({
                  id: c.id,
                  title: c.title,
                  section: c.section,
                  narration: c.steps.map((s) => [s.say, s.noteSay, s.boardSay].filter(Boolean).join(' ')).join(' '),
              }))
            : pageSections.map((s) => ({ id: s.id, title: s.label, section: s.id, narration: '' }));
        ctx = {
            key,
            title: row.title,
            why: `${row.summary} Part of the course "${row.course_title}": ${row.course_summary}`,
            free: true,
            keyterms: keyterms(sections, row.title),
            objectives: row.objectives ?? [],
            sections: pageSections,
            chapters,
            course: { title: row.course_title },
        } as LessonContext;
    }
    cache.set(key, { at: Date.now(), ctx });
    return ctx;
}
