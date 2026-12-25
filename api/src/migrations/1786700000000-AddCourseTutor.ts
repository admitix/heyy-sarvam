import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Teach with AI on generated lessons (modules/courses/course-tutor.ts). Every ready lesson gets a tutor plan written
 * by the worker; its narration is recorded the first time a learner plays it, per voice (course-narration.service.ts).
 *
 *   course_lessons.tutor            the plan (TutorPlan JSON, without audio; the API attaches clip URLs)
 *   course_lessons.tutor_attempts   tries so far (the worker gives up after 3)
 *   course_lessons.tutor_locked_at  claimed by a worker (stale after 10 minutes)
 *   course_lessons.tutor_error      last failure, for the log
 *   course_narration                one row per recorded clip: which lesson, voice and line, its length and cost
 *
 * Additive and idempotent.
 */
export class AddCourseTutor1786700000000 implements MigrationInterface {
    name = 'AddCourseTutor1786700000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "course_lessons" ADD COLUMN IF NOT EXISTS "tutor" jsonb`);
        await queryRunner.query(`ALTER TABLE "course_lessons" ADD COLUMN IF NOT EXISTS "tutor_attempts" int NOT NULL DEFAULT 0`);
        await queryRunner.query(`ALTER TABLE "course_lessons" ADD COLUMN IF NOT EXISTS "tutor_locked_at" timestamp`);
        await queryRunner.query(`ALTER TABLE "course_lessons" ADD COLUMN IF NOT EXISTS "tutor_error" text`);
        await queryRunner.query(
            `CREATE INDEX IF NOT EXISTS "course_lessons_tutor_todo" ON "course_lessons" ("updated_at") WHERE "status" = 'ready' AND "tutor" IS NULL`,
        );
        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS "course_narration" (
                "lesson_id" uuid NOT NULL REFERENCES "course_lessons"("id") ON DELETE CASCADE,
                "voice" varchar(8) NOT NULL,
                "clip" varchar(16) NOT NULL,
                "ms" int NOT NULL,
                "chars" int NOT NULL,
                "cost_usd" numeric(10,5) NOT NULL DEFAULT 0,
                "created_at" timestamp NOT NULL DEFAULT now(),
                PRIMARY KEY ("lesson_id", "voice", "clip")
            )`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE IF EXISTS "course_narration"`);
        await queryRunner.query(`DROP INDEX IF EXISTS "course_lessons_tutor_todo"`);
        for (const c of ['tutor', 'tutor_attempts', 'tutor_locked_at', 'tutor_error'])
            await queryRunner.query(`ALTER TABLE "course_lessons" DROP COLUMN IF EXISTS "${c}"`);
    }
}
