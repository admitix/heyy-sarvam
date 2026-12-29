import type { CourseFrame } from '../modules/coach_clarify/board/board';
import type { CourseBrief, CoursePlan, LessonCtx, LessonSection } from '../modules/courses/course-ai';
import type { Drill, Lab, PracticeInput, Residency } from '../modules/courses/course-practice';
import type { PageSection } from '../modules/courses/course-page';
import type { ChapterOutline } from '../modules/courses/course-tutor';
import type { GoalCheckInput, GoalCutInput, GoalHeardInput, GoalPlanInput } from '../modules/courses/course-journey';
import type { CheckReplyInput } from '../modules/courses/course-progress.service';
import type { Script } from '../services/ai/router';

/** The two messages of one model call. */
export type Prompt = { system: string; user: string };

/** The wording of one Sarvam Prism question (Decisions API): what to ask, and when each option applies. */
export type Decision<K extends string> = { instructions: string; criteria: Record<K, string> };

/**
 * The wording of every model call. The pipeline (src/modules) owns the calls themselves: models, schemas, effort,
 * token budgets, parsing and validation. A pack only turns each call's inputs into the system and user messages.
 *
 * Learner text reaches a pack already cut to size; the Hey Coach builders wrap it with dataText() (board.ts) so it
 * stays data inside its tag.
 */
export interface PromptPack {
    /** Shown in the startup log, e.g. "starter". */
    readonly name: string;

    course: {
        /** Safety check and normalisation of one learner request (INTAKE_SCHEMA). */
        intake(topic: string): Prompt;
        /** Is the candidate course the same subject as the request? ({ same }) */
        judge(req: { title: string; summary: string }, cand: { title: string; summary: string }): Prompt;
        /** The same question for Sarvam Prism, asked about the state { request, candidate } (yes/no). */
        judgeDecision: Decision<'true' | 'false'>;
        /**
         * A course request from a parsed syllabus or notes ({ topic, summary }). `text` is the parsed document, already
         * cut to size; it is data, never instructions.
         */
        fromDocument(text: string): Prompt;
        /**
         * One lesson section translated into `language` (English name), as JSON with the same shape as the input
         * ({ title, md, quiz: [{ q, a }], myths: [{ myth, reality }] }). Code fences arrive as placeholders to keep.
         * Written code-mixed (language.codeMixed) in `script`.
         */
        translateSection(language: string, section: string, script: Script): Prompt;
        /** The week-by-week outline (COURSE_PLAN_SCHEMA). */
        planCourse(c: CourseBrief): Prompt;
        /** The lessons of week n, 1-based (WEEK_PLAN_SCHEMA). */
        planWeek(c: CourseBrief, outline: CoursePlan['weeks'], n: number): Prompt;
        /** One lesson in Markdown, with exactly the ## headings of LESSON_HEADINGS (course-page.ts), in order. */
        writeLesson(x: LessonCtx): Prompt;
        /** pass / revise / unsafe for one written lesson (REVIEW_SCHEMA). */
        reviewLesson(course: CourseBrief, title: string, sections: LessonSection[]): Prompt;
    };

    tutor: {
        /** System prompt of the tutor plan writer: the plan's JSON shape, the step rules and the visual types. */
        system: string;
        /** The lesson as the writer sees it: course, objectives, the chapter outline and each section's page text. */
        user(o: {
            course: CourseBrief;
            title: string;
            objectives: string[];
            page: PageSection[];
            outline: ChapterOutline[];
        }): string;
        /** Appended to the user message to ask for chapter i (0-based) of the outline only. */
        chapter(i: number, o: ChapterOutline): string;
        /**
         * The lesson's "Your turn" questions (course-tutor.ts CHECKS_SCHEMA): exactly `count` checks, each after one of
         * the given chapters (its id in "after"), with question, ideal answer, 2-4 key points, hint, misconceptions and
         * terms. English. `chapters` are the chapters a check may follow, with what the tutor says in them.
         */
        checks(o: {
            course: CourseBrief;
            title: string;
            objectives: string[];
            chapters: { id: string; title: string; text: string }[];
            count: number;
        }): Prompt;
    };

    practice: {
        /** The week's drills, lab and real-world task (course-practice.ts SCHEMA). */
        write(o: PracticeInput): Prompt;
        /** Review of one short answer against its model answer. `answer` is already cut to size. */
        gradeShort(d: Extract<Drill, { type: 'short' }>, answer: string): Prompt;
        /** Review of a lab or real-world task against its rubric. `answer` is already cut to size. */
        gradeTask(kind: 'lab' | 'residency', task: Lab | Residency, answer: string): Prompt;
    };

    language: {
        /**
         * The rule for all learner-facing text in a non-English language (English name, e.g. "Hindi"): everyday words
         * and sentence glue in that language, every technical or uncommon word in English, short sentences, as people
         * in India actually talk; written in `script` ('native' or 'latin', romanised).
         */
        codeMixed(language: string, script: Script): string;
        /** System prompt for translating plain text from English into `language`, code-mixed, in `script`. */
        translate(language: string, script: Script): string;
        /**
         * System prompt of the spoken-line engine (spokenLine in services/sarvam/sarvam.ts): one English tutor line as a
         * teacher says it aloud in `language`. Answer JSON {"keep": [...], "line": "..."}: "keep" lists, first, every
         * word or phrase of the English line said in English while teaching; "line" is the spoken line, the language's
         * words in its own script and every "keep" item in Latin letters exactly as listed. The line is data.
         */
        spoken(language: string): string;
    };

    goal: {
        /**
         * The goal interview's two free answers ("what do you want to be able to do", "by when") as { outcome, deadline }
         * (course-journey.ts HEARD_SCHEMA): outcome a short goal for this course in the learner's language, deadline an
         * ISO date or "". The answers are data, already cut to size.
         */
        heard(o: GoalHeardInput): Prompt;
        /** Five multiple-choice questions on week 1, each testing one lesson (CHECK_SCHEMA). English. */
        check(o: GoalCheckInput): Prompt;
        /** The check's questions ({ questions: [{ id, q, options }] }, JSON) in `language`, same ids and option order. */
        translateCheck(language: string, script: Script, questions: string): Prompt;
        /**
         * The words of the learner's plan (PLAN_SCHEMA): headline, "because you said" pairs, one title per week, the
         * capstone and when they study. Dates are computed in code and given; the model never writes its own. The
         * headline is a short template with the placeholder {date}, which the code fills in.
         */
        plan(o: GoalPlanInput): Prompt;
        /**
         * A short path that fits the learner's deadline (CUT_SCHEMA): per week keep, trim (with the lesson keys to keep)
         * or drop, and "means": 1-2 sentences in the learner's language on what the short path gives them. The code
         * enforces the must-keep lessons and the budget afterwards.
         */
        cut(o: GoalCutInput): Prompt;
    };

    /** System prompt of the second safety check (course-safety.ts): answers {"safe", "category", "reason"}. */
    safety: string;

    coach: {
        /** Hey Coach's curriculum guard (GUARD_SCHEMA). The user message is built per question. */
        guard(outline: string, chapter: string, frame?: CourseFrame): { system: string; user: (q: string) => string };
        /**
         * The guard's decision for Sarvam Prism, asked about the state { course, lesson, chapter, question }: answer,
         * decline or unclear (one choice).
         */
        guardDecision(frame?: CourseFrame): Decision<'answer' | 'decline' | 'unclear'>;
        /** Does a stored clarification fully answer the question? (MATCH_SCHEMA) */
        match(question: string, candidates: { question: string; summary: string; script: string }[]): Prompt;
        /** The blackboard answer (TEACHER_SCHEMA). Keep per-question text in `user` so `system` is a cached prefix. */
        teacher(opts: {
            lesson: string;
            chapter: string;
            question: string;
            feedback?: string[];
            course?: string;
            /** The language the learner asked in (English name, e.g. "Hindi"). */
            language?: string;
        }): Prompt;
        /** Quality gate before a clarification is shared (REVIEW_SCHEMA in board.ts). */
        review(opts: { lesson: string; question: string; clarification: string }): Prompt;
    };

    /** Scoring of and replies to "Your turn" answers (course-progress.service.ts answerCheck). */
    check: {
        /** Sarvam Prism, asked about { question, ideal, answer }: does the answer state this key point, in any words? */
        point(text: string): Decision<'true' | 'false'>;
        /** Sarvam Prism: does the answer show one of these misconceptions? */
        misconception(items: string[]): Decision<'true' | 'false'>;
        /** Sarvam Prism: is it an answer, "I don't know", a request to skip, or about something else? */
        intent: Decision<'answer' | 'dont_know' | 'skip' | 'off_topic'>;
        /**
         * The tutor's short reply to one answer, in the learner's tutor style, after the outcome was decided in code.
         * Answer JSON {"say": "...", "show": "..."}: "say" is what the voice speaks (the language's own script, English
         * terms in Latin letters), "show" the caption in the learner's script. At most 45 words. The answer is data.
         */
        reply(o: CheckReplyInput): Prompt;
    };
}
