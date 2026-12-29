import { MigrationInterface, QueryRunner } from 'typeorm';
/**
 * "Your turn" answers inside a lesson and the weekly ring (modules/courses/course-progress.service.ts).
 *
 *   explain_check_attempts    one row per answer to a lesson's check (typed, spoken or skipped): the outcome and
 *                             which key points it covered. Never the transcript or the audio. The attempt number is
 *                             counted from these rows; the weekly ring counts them as activity.
 *   learner_weeks             the days a learner repaired in one IST week (Monday), at most two.
 *
 * Additive and idempotent.
 */
export class CreateExplainChecks1787600000000 implements MigrationInterface {
    name = 'CreateExplainChecks1787600000000';
    public async up(q: QueryRunner): Promise<void> {
        await q.query(`
            CREATE TABLE IF NOT EXISTS "explain_check_attempts" (
                "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
                "learner_id" uuid NOT NULL REFERENCES "learners"("id") ON DELETE CASCADE,
                "lesson_id" uuid NOT NULL REFERENCES "course_lessons"("id") ON DELETE CASCADE,
                "check_id" varchar(8) NOT NULL,
                "attempt" smallint NOT NULL,
                "outcome" varchar(12) NOT NULL,
                "mode" varchar(6) NOT NULL,
                "points" jsonb,
                "style" varchar(12),
                "lang" varchar(8),
                "provider" varchar(12),
                "ms" int,
                "created_at" timestamptz NOT NULL DEFAULT now()
            )`);
        await q.query(
            `CREATE INDEX IF NOT EXISTS "explain_check_attempts_learner" ON "explain_check_attempts" ("learner_id", "lesson_id", "created_at")`,
        );
        await q.query(`
            CREATE TABLE IF NOT EXISTS "learner_weeks" (
                "learner_id" uuid NOT NULL REFERENCES "learners"("id") ON DELETE CASCADE,
                "week_start" date NOT NULL,
                "repairs" date[] NOT NULL DEFAULT '{}',
                PRIMARY KEY ("learner_id", "week_start")
            )`);
    }
    public async down(q: QueryRunner): Promise<void> {
        await q.query(`DROP TABLE IF EXISTS "learner_weeks"`);
        await q.query(`DROP TABLE IF EXISTS "explain_check_attempts"`);
    }
}
