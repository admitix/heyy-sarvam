import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Weekly practice and learner progress:
 *   course_weeks.practice               drills, a lab and a real-world task, written after the week's lessons
 *   course_progress                     what each learner finished (lessons, drills, lab, task), per week
 *   course_submissions                  each answer and its AI review
 *   courses.cover_url / course_lessons.art_url  reserved for course and lesson images (unused)
 *   coach_clarify_usage.live_sessions / live_seconds  reserved for live voice sessions (unused)
 */
export class AddCoursePracticeMediaLive1786800000000 implements MigrationInterface {
    name = 'AddCoursePracticeMediaLive1786800000000';

    public async up(q: QueryRunner): Promise<void> {
        await q.query(`ALTER TABLE "courses" ADD COLUMN IF NOT EXISTS "cover_url" text`);
        await q.query(`ALTER TABLE "courses" ADD COLUMN IF NOT EXISTS "cover_attempts" int NOT NULL DEFAULT 0`);
        await q.query(`ALTER TABLE "course_lessons" ADD COLUMN IF NOT EXISTS "art_url" text`);
        await q.query(`ALTER TABLE "course_lessons" ADD COLUMN IF NOT EXISTS "art_attempts" int NOT NULL DEFAULT 0`);
        await q.query(`ALTER TABLE "course_weeks" ADD COLUMN IF NOT EXISTS "practice" jsonb`);
        await q.query(`ALTER TABLE "course_weeks" ADD COLUMN IF NOT EXISTS "practice_attempts" int NOT NULL DEFAULT 0`);
        await q.query(`ALTER TABLE "course_weeks" ADD COLUMN IF NOT EXISTS "practice_locked_at" timestamp`);
        await q.query(`
            CREATE TABLE IF NOT EXISTS "course_progress" (
                "coach_user_id" uuid NOT NULL REFERENCES "learners"("id") ON DELETE CASCADE,
                "course_id" uuid NOT NULL REFERENCES "courses"("id") ON DELETE CASCADE,
                "week_n" int NOT NULL,
                "item" varchar(80) NOT NULL,
                "score" int,
                "done_at" timestamp NOT NULL DEFAULT now(),
                PRIMARY KEY ("coach_user_id", "course_id", "item")
            )`);
        await q.query(`CREATE INDEX IF NOT EXISTS "course_progress_week" ON "course_progress" ("coach_user_id", "course_id", "week_n")`);
        await q.query(`
            CREATE TABLE IF NOT EXISTS "course_submissions" (
                "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
                "coach_user_id" uuid NOT NULL REFERENCES "learners"("id") ON DELETE CASCADE,
                "week_id" uuid NOT NULL REFERENCES "course_weeks"("id") ON DELETE CASCADE,
                "kind" varchar(16) NOT NULL,
                "item" varchar(40) NOT NULL,
                "answer" text NOT NULL,
                "score" int,
                "passed" boolean NOT NULL DEFAULT false,
                "feedback" jsonb,
                "cost_usd" numeric(10,5) NOT NULL DEFAULT 0,
                "created_at" timestamp NOT NULL DEFAULT now()
            )`);
        await q.query(`CREATE INDEX IF NOT EXISTS "course_submissions_user" ON "course_submissions" ("coach_user_id", "week_id", "kind", "item", "created_at")`);
        await q.query(`ALTER TABLE "coach_clarify_usage" ADD COLUMN IF NOT EXISTS "live_sessions" int NOT NULL DEFAULT 0`);
        await q.query(`ALTER TABLE "coach_clarify_usage" ADD COLUMN IF NOT EXISTS "live_seconds" int NOT NULL DEFAULT 0`);
    }

    public async down(q: QueryRunner): Promise<void> {
        await q.query(`ALTER TABLE "coach_clarify_usage" DROP COLUMN IF EXISTS "live_seconds"`);
        await q.query(`ALTER TABLE "coach_clarify_usage" DROP COLUMN IF EXISTS "live_sessions"`);
        await q.query(`DROP TABLE IF EXISTS "course_submissions"`);
        await q.query(`DROP TABLE IF EXISTS "course_progress"`);
        for (const [t, c] of [
            ['course_weeks', 'practice_locked_at'],
            ['course_weeks', 'practice_attempts'],
            ['course_weeks', 'practice'],
            ['course_lessons', 'art_attempts'],
            ['course_lessons', 'art_url'],
            ['courses', 'cover_attempts'],
            ['courses', 'cover_url'],
        ])
            await q.query(`ALTER TABLE "${t}" DROP COLUMN IF EXISTS "${c}"`);
    }
}
