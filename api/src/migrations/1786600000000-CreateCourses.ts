import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Courses on demand (modules/courses): a learner asks for a topic; a matching course opens at once, otherwise the
 * worker writes it.
 *
 *   courses            one per subject, shared by everyone who asks for it (matched by embedding + judge)
 *   course_weeks       the plan, beginner to advanced; a week's lessons are written when it is generated
 *   course_lessons     one lesson: its sections as JSON (the site renders them; no markdown parsing)
 *   course_requests    every ask, its outcome, and the one generation a learner may have running at a time
 *   course_jobs        the worker's queue (claimed with FOR UPDATE SKIP LOCKED), its progress events and cost
 *   course_spend_days  generation spend per IST day, for the daily alert
 *
 * Idempotent. Courses belong to the catalogue, not to the learner who asked for them.
 */
export class CreateCourses1786600000000 implements MigrationInterface {
    name = 'CreateCourses1786600000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS "courses" (
                "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
                "slug" varchar(120) NOT NULL UNIQUE,
                "title" varchar(200) NOT NULL,
                "summary" text NOT NULL DEFAULT '',
                "audience" text NOT NULL DEFAULT '',
                "stream" varchar(60) NOT NULL,
                "domain" varchar(80) NOT NULL,
                "outcomes" jsonb NOT NULL DEFAULT '[]',
                "weeks_planned" int NOT NULL DEFAULT 0,
                "status" varchar(16) NOT NULL DEFAULT 'generating',
                "advice_banner" varchar(16),
                "embedding" halfvec(768),
                "created_by" uuid REFERENCES "learners"("id") ON DELETE SET NULL,
                "learners" int NOT NULL DEFAULT 0,
                "cost_usd" numeric(10,4) NOT NULL DEFAULT 0,
                "published_at" timestamp,
                "created_at" timestamp NOT NULL DEFAULT now(),
                "updated_at" timestamp NOT NULL DEFAULT now()
            )`);
        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "courses_catalogue" ON "courses" ("status", "stream", "domain")`);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS "course_weeks" (
                "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
                "course_id" uuid NOT NULL REFERENCES "courses"("id") ON DELETE CASCADE,
                "n" int NOT NULL,
                "title" varchar(200) NOT NULL,
                "summary" text NOT NULL DEFAULT '',
                "level" varchar(16) NOT NULL DEFAULT 'beginner',
                "objectives" jsonb NOT NULL DEFAULT '[]',
                "status" varchar(16) NOT NULL DEFAULT 'planned',
                "created_at" timestamp NOT NULL DEFAULT now(),
                "updated_at" timestamp NOT NULL DEFAULT now(),
                UNIQUE ("course_id", "n")
            )`);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS "course_lessons" (
                "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
                "course_id" uuid NOT NULL REFERENCES "courses"("id") ON DELETE CASCADE,
                "week_id" uuid NOT NULL REFERENCES "course_weeks"("id") ON DELETE CASCADE,
                "n" int NOT NULL,
                "slug" varchar(120) NOT NULL,
                "title" varchar(200) NOT NULL,
                "summary" text NOT NULL DEFAULT '',
                "objectives" jsonb NOT NULL DEFAULT '[]',
                "minutes" int NOT NULL DEFAULT 20,
                "sections" jsonb,
                "status" varchar(16) NOT NULL DEFAULT 'planned',
                "review" jsonb,
                "cost_usd" numeric(10,4) NOT NULL DEFAULT 0,
                "created_at" timestamp NOT NULL DEFAULT now(),
                "updated_at" timestamp NOT NULL DEFAULT now(),
                UNIQUE ("week_id", "n"),
                UNIQUE ("week_id", "slug")
            )`);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS "course_requests" (
                "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
                "coach_user_id" uuid NOT NULL REFERENCES "learners"("id") ON DELETE CASCADE,
                "topic" varchar(300) NOT NULL,
                "normalised" jsonb,
                "course_id" uuid REFERENCES "courses"("id") ON DELETE SET NULL,
                "outcome" varchar(16) NOT NULL,
                "reason" text,
                "cost_usd" numeric(10,4) NOT NULL DEFAULT 0,
                "created_at" timestamp NOT NULL DEFAULT now(),
                "updated_at" timestamp NOT NULL DEFAULT now()
            )`);
        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "course_requests_user" ON "course_requests" ("coach_user_id", "created_at")`);
        // One generation at a time per account, enforced by the database rather than a check-then-insert race.
        await queryRunner.query(
            `CREATE UNIQUE INDEX IF NOT EXISTS "course_requests_one_running" ON "course_requests" ("coach_user_id") WHERE "outcome" = 'generating'`,
        );

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS "course_jobs" (
                "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
                "course_id" uuid NOT NULL REFERENCES "courses"("id") ON DELETE CASCADE,
                "week_n" int NOT NULL,
                "request_id" uuid REFERENCES "course_requests"("id") ON DELETE SET NULL,
                "status" varchar(16) NOT NULL DEFAULT 'queued',
                "stage" varchar(32) NOT NULL DEFAULT 'queued',
                "events" jsonb NOT NULL DEFAULT '[]',
                "attempts" int NOT NULL DEFAULT 0,
                "cost_usd" numeric(10,4) NOT NULL DEFAULT 0,
                "error" text,
                "locked_at" timestamp,
                "finished_at" timestamp,
                "created_at" timestamp NOT NULL DEFAULT now(),
                "updated_at" timestamp NOT NULL DEFAULT now()
            )`);
        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "course_jobs_queue" ON "course_jobs" ("status", "created_at")`);
        await queryRunner.query(
            `CREATE UNIQUE INDEX IF NOT EXISTS "course_jobs_one_per_week" ON "course_jobs" ("course_id", "week_n") WHERE "status" IN ('queued', 'running')`,
        );

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS "course_spend_days" (
                "day" date PRIMARY KEY,
                "usd" numeric(10,4) NOT NULL DEFAULT 0,
                "alerted_at" timestamp
            )`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE IF EXISTS "course_spend_days"`);
        await queryRunner.query(`DROP TABLE IF EXISTS "course_jobs"`);
        await queryRunner.query(`DROP TABLE IF EXISTS "course_requests"`);
        await queryRunner.query(`DROP TABLE IF EXISTS "course_lessons"`);
        await queryRunner.query(`DROP TABLE IF EXISTS "course_weeks"`);
        await queryRunner.query(`DROP TABLE IF EXISTS "courses"`);
    }
}
