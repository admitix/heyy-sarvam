import type { LessonSection as GenSection } from './course-ai';

/** Lesson section kinds a generated lesson may use, in page order. The site renders each kind (sections.json). */
export const LESSON_KINDS = [
    'objectives',
    'short',
    'mental',
    'concepts',
    'worked',
    'field',
    'myths',
    'exercise',
    'check',
] as const;
export type LessonKind = (typeof LESSON_KINDS)[number];

/**
 * The fixed headings of a lesson, in page order. The lesson writer answers in Markdown with exactly these H2s and
 * parseLessonMarkdown() maps them back to section kinds, so every prompt pack asks for these headings.
 */
export const LESSON_HEADINGS: [LessonKind, string][] = [
    ['objectives', "What you'll be able to do"],
    ['short', 'The short version'],
    ['mental', 'Mental model'],
    ['concepts', 'Core concepts'],
    ['worked', 'Worked example'],
    ['field', 'In the real world'],
    ['myths', 'Common misconceptions'],
    ['exercise', 'Try it yourself'],
    ['check', 'Check yourself'],
];


/**
 * A generated lesson as the page renders it (web/src/components/courses/lesson-view.tsx): each section's
 * DOM id and the text a reader (and the tutor's pen) can find in it, split into the separate elements it renders as.
 * The tutor plan's targets are checked against exactly this, so a phrase the plan points at is a phrase on the page.
 *
 * Keep in step with lesson-view.tsx: sectionId() is the same function, and blocks follow its markup (Markdown
 * paragraphs, list items, headings, table cells and code blocks; myth and reality cards; quiz questions, whose answers
 * stay hidden until the learner opens them).
 */

/** Same as sectionId() in lesson-view.tsx. */
export function sectionId(s: { title: string; kind: string }): string {
    return (
        s.title
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '') || s.kind
    );
}

export type PageSection = {
    id: string;
    kind: string;
    title: string;
    /** Visible text, one string per page element (whitespace collapsed). The tutor's phrases must sit inside one. */
    blocks: string[];
    /** Text that is on the page but hidden until the learner opens it (quiz answers): spoken, never targeted. */
    hidden: string[];
    /** H3 headings, for chapter splitting. */
    h3: string[];
};

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Inline markdown to the text it renders (react-markdown + remark-gfm, no raw HTML). */
export function inlineText(md: string): string {
    return collapse(
        md
            .replace(/!\[[^\]]*\]\([^)]*\)/g, '') // images render nothing we can mark
            .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // links: their text
            .replace(/`([^`]+)`/g, '$1')
            .replace(/(\*\*|__)(.+?)\1/g, '$2')
            .replace(/(^|[^\w*])\*(?!\s)([^*]+?)\*(?!\w)/g, '$1$2')
            .replace(/(^|\W)_(?!\s)([^_]+?)_(?!\w)/g, '$1$2')
            .replace(/~~(.+?)~~/g, '$1')
            .replace(/<\/?[^>]+>/g, ''),
    );
}

/** Markdown to page elements: paragraphs, list items, headings, table cells, code blocks. */
export function markdownBlocks(md: string): { blocks: string[]; h3: string[] } {
    const blocks: string[] = [];
    const h3: string[] = [];
    const lines = md.replace(/\r/g, '').split('\n');
    let para: string[] = [];
    const flush = () => {
        if (para.length) blocks.push(inlineText(para.join(' ')));
        para = [];
    };
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const fence = line.match(/^\s*(```|~~~)/);
        if (fence) {
            flush();
            const code: string[] = [];
            for (i++; i < lines.length && !lines[i].trim().startsWith(fence[1]); i++) code.push(lines[i]);
            const text = collapse(code.join('\n'));
            if (text) blocks.push(text);
            continue;
        }
        if (!line.trim()) {
            flush();
            continue;
        }
        const h = line.match(/^#{1,6}\s+(.*)$/);
        if (h) {
            flush();
            const t = inlineText(h[1]);
            blocks.push(t);
            if (/^###\s/.test(line)) h3.push(t);
            continue;
        }
        if (/^\s*\|/.test(line)) {
            flush();
            if (/^[\s|:-]+$/.test(line)) continue; // the |---|---| separator row
            for (const cell of line
                .trim()
                .replace(/^\||\|$/g, '')
                .split('|')) {
                const t = inlineText(cell);
                if (t) blocks.push(t);
            }
            continue;
        }
        const li = line.match(/^\s*(?:[-*+]|\d+[.)])\s+(.*)$/);
        if (li) {
            flush();
            para = [li[1]];
            // A list item may continue on indented lines.
            while (
                i + 1 < lines.length &&
                /^\s{2,}\S/.test(lines[i + 1]) &&
                !/^\s*(?:[-*+]|\d+[.)])\s/.test(lines[i + 1])
            )
                para.push(lines[++i]);
            flush();
            continue;
        }
        if (/^\s*>/.test(line)) {
            para.push(line.replace(/^\s*>\s?/, ''));
            continue;
        }
        para.push(line);
    }
    flush();
    return { blocks: blocks.filter(Boolean), h3 };
}

export function pageSections(sections: GenSection[]): PageSection[] {
    return sections.map((s) => {
        const id = sectionId(s);
        const { blocks, h3 } = markdownBlocks(s.md ?? '');
        const hidden: string[] = [];
        for (const m of s.myths ?? []) {
            blocks.push(inlineText(m.myth));
            blocks.push(...markdownBlocks(m.reality).blocks);
        }
        for (const q of s.quiz ?? []) {
            blocks.push(...markdownBlocks(q.q).blocks);
            hidden.push(...markdownBlocks(q.a).blocks);
        }
        return { id, kind: s.kind, title: s.title, blocks, hidden, h3 };
    });
}

/** Straight quotes, so "it’s" on the page and "it's" in a plan compare equal (the tutor's matcher does the same). */
export const normQuotes = (s: string) => s.replace(/[\u201c\u201d]/g, '"').replace(/[\u2018\u2019]/g, "'");

/** Is `phrase` inside one element of the section, the way the tutor's pen finds it (exact case first, then any)? */
export function phraseIn(sec: PageSection, phrase: string): 'exact' | 'case' | null {
    const p = normQuotes(collapse(phrase));
    if (!p) return null;
    if (sec.blocks.some((b) => normQuotes(b).includes(p))) return 'exact';
    const low = p.toLowerCase();
    return sec.blocks.some((b) => normQuotes(b).toLowerCase().includes(low)) ? 'case' : null;
}

/**
 * The page's exact words for a phrase the model paraphrased slightly (case, punctuation, quotes), when the same words
 * occur in one element. Null when there is no such span.
 */
export function snapPhrase(sec: PageSection, phrase: string): string | null {
    const needle = phrase
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
    if (needle.length < 4) return null;
    for (const b of sec.blocks) {
        let flat = '';
        const map: number[] = [];
        for (let i = 0; i < b.length; i++) {
            const c = b[i].toLowerCase();
            if (/[\p{L}\p{N}]/u.test(c)) {
                flat += c;
                map.push(i);
            } else if (flat && !flat.endsWith(' ')) {
                flat += ' ';
                map.push(i);
            }
        }
        const at = flat.indexOf(needle);
        if (at >= 0) return b.slice(map[at], map[at + needle.length - 1] + 1);
    }
    return null;
}

/** The section as plain text for prompts: elements separated by " ¦ ". */
export const sectionText = (s: PageSection) => s.blocks.join(' ¦ ');
