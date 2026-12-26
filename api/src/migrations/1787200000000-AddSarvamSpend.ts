import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Credit controls and on-demand lessons.
 *
 *   sarvam_spend         ₹ spent on Sarvam per IST day and feature, written after every call (services/sarvam/budget.ts)
 *   sarvam_spend_alerts  the 50% and 80% warnings already logged today, so each is logged once across processes
 *   account_usage        one row per limited action of an account (new course, translation, clip, grading, ...),
 *                        counted per hour and per IST day (modules/access/usage-limits.ts)
 *   course_jobs.lesson_n the one lesson a job writes (NULL: the first lesson of the week that is not written yet)
 *   course_weeks.practice_wanted_at  set when an account first opens the week's practice; the worker writes it then
 *
 * Idempotent. course_spend_days is left in place (no longer written).
 */
export class AddSarvamSpend1787200000000 implements MigrationInterface {
    name = 'AddSarvamSpend1787200000000';

    public async up(q: QueryRunner): Promise<void> {
        await q.query(`
            CREATE TABLE IF NOT EXISTS "sarvam_spend" (
                "day" date NOT NULL,
                "feature" varchar(24) NOT NULL,
                "inr" numeric(12,4) NOT NULL DEFAULT 0,
                "calls" int NOT NULL DEFAULT 0,
                PRIMARY KEY ("day", "feature")
            )`);
        await q.query(`
            CREATE TABLE IF NOT EXISTS "sarvam_spend_alerts" (
                "day" date NOT NULL,
                "level" int NOT NULL,
                "at" timestamptz NOT NULL DEFAULT now(),
                PRIMARY KEY ("day", "level")
            )`);
        await q.query(`
            CREATE TABLE IF NOT EXISTS "account_usage" (
                "id" bigserial PRIMARY KEY,
                "account_id" uuid NOT NULL REFERENCES "learners"("id") ON DELETE CASCADE,
                "kind" varchar(24) NOT NULL,
                "at" timestamptz NOT NULL DEFAULT now()
            )`);
        await q.query(`CREATE INDEX IF NOT EXISTS "account_usage_kind" ON "account_usage" ("kind", "at")`);
        await q.query(`CREATE INDEX IF NOT EXISTS "account_usage_account" ON "account_usage" ("account_id", "kind", "at")`);

        await q.query(`ALTER TABLE "course_jobs" ADD COLUMN IF NOT EXISTS "lesson_n" int`);
        await q.query(`DROP INDEX IF EXISTS "course_jobs_one_per_week"`);
        await q.query(
            `CREATE UNIQUE INDEX IF NOT EXISTS "course_jobs_one_per_lesson" ON "course_jobs" ("course_id", "week_n", COALESCE("lesson_n", 0)) WHERE "status" IN ('queued', 'running')`,
        );
        await q.query(`ALTER TABLE "course_weeks" ADD COLUMN IF NOT EXISTS "practice_wanted_at" timestamp`);
    }

    public async down(q: QueryRunner): Promise<void> {
        await q.query(`ALTER TABLE "course_weeks" DROP COLUMN IF EXISTS "practice_wanted_at"`);
        await q.query(`DROP INDEX IF EXISTS "course_jobs_one_per_lesson"`);
        await q.query(
            `CREATE UNIQUE INDEX IF NOT EXISTS "course_jobs_one_per_week" ON "course_jobs" ("course_id", "week_n") WHERE "status" IN ('queued', 'running')`,
        );
        await q.query(`ALTER TABLE "course_jobs" DROP COLUMN IF EXISTS "lesson_n"`);
        await q.query(`DROP TABLE IF EXISTS "account_usage"`);
        await q.query(`DROP TABLE IF EXISTS "sarvam_spend_alerts"`);
        await q.query(`DROP TABLE IF EXISTS "sarvam_spend"`);
    }
}
