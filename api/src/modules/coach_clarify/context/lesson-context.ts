/**
 * What Hey Coach may teach from: one lesson of a generated course, read from the database by
 * modules/courses/course-lesson-context.ts. A lesson that is not ready cannot be asked about.
 */
export type LessonSection = { id: string; label: string; heading: string; text: string };
export type LessonChapter = { id: string; title: string; section: string; narration: string };
export type LessonContext = {
    key: string;
    title: string;
    why: string;
    free: boolean;
    /** The lesson title plus its bold and code terms. */
    keyterms: string[];
    objectives: string[];
    sections: LessonSection[];
    chapters: LessonChapter[];
    course?: { title: string };
};

export function chapterOf(lesson: LessonContext, chapterId?: string | null): LessonChapter | null {
    if (!chapterId) return null;
    return lesson.chapters.find((c) => c.id === chapterId) ?? null;
}

/** Short outline: title, objectives and chapter titles. Enough for the curriculum guard. */
export function outline(lesson: LessonContext): string {
    return [
        `Lesson: ${lesson.title}`,
        lesson.why ? `Why it matters: ${lesson.why}` : '',
        'Learning objectives:',
        ...lesson.objectives.map((o) => `- ${o}`),
        'Chapters:',
        ...lesson.chapters.map((c) => `- ${c.title}`),
    ]
        .filter(Boolean)
        .join('\n');
}

/** The chapter the learner is on: its narration and the page section it teaches, capped. */
export function chapterText(lesson: LessonContext, chapter: LessonChapter | null, maxChars = 6000): string {
    if (!chapter) return '';
    const section = lesson.sections.find((s) => s.id === chapter.section);
    const text = [
        `Chapter now playing: ${chapter.title}`,
        `Tutor narration: ${chapter.narration}`,
        section ? `Page section "${section.label}": ${section.text}` : '',
    ]
        .filter(Boolean)
        .join('\n');
    return text.length > maxChars ? text.slice(0, maxChars) + ' …' : text;
}

/** The whole lesson as the reader sees it, for the teacher and reviewer. */
export function fullText(lesson: LessonContext, maxChars = 60000): string {
    const text = lesson.sections.map((s) => `## ${s.label}\n${s.text}`).join('\n\n');
    return text.length > maxChars ? text.slice(0, maxChars) + ' …' : text;
}
