import { MigrationInterface, QueryRunner } from 'typeorm';
/**
 * The goal-based journey (modules/courses/course-journey.ts): the goal interview, the quick check and the plan.
 *
 *   course_goals              one row per learner and course: the goal profile, the check result and the plan.
 *                             learner_id is the id the learner guards put on the request (an anonymous learner or an
 *                             account; both have a learners row); account_id is set when it is an account.
 *   course_goals.plan_key     a hash of what the plan was written from, so the same inputs never pay for a new plan
 *   courses.goal_check        the check's questions, made once per course and language and shared:
 *                             { "<lang key>": { questions: [...], at } }; the English set holds the answers
 *   course_narration.spoken   the exact line the voice said (for captions in languages other than English)
 *
 * Additive and idempotent.
 */
export class CreateCourseGoals1787400000000 implements MigrationInterface {
    name = 'CreateCourseGoals1787400000000';
    public async up(q: QueryRunner): Promise<void> {
        await q.query(`
            CREATE TABLE IF NOT EXISTS "course_goals" (
                "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
                "learner_id" uuid NOT NULL REFERENCES "learners"("id") ON DELETE CASCADE,
                "account_id" uuid,
                "course_id" uuid NOT NULL REFERENCES "courses"("id") ON DELETE CASCADE,
                "profile" jsonb NOT NULL,
                "check_result" jsonb,
                "plan" jsonb,
                "plan_key" varchar(64),
                "created_at" timestamp NOT NULL DEFAULT now(),
                "updated_at" timestamp NOT NULL DEFAULT now(),
                CONSTRAINT "course_goals_learner_course" UNIQUE ("learner_id", "course_id")
            )`);
        await q.query(`CREATE INDEX IF NOT EXISTS "course_goals_course" ON "course_goals" ("course_id")`);
        await q.query(`ALTER TABLE "courses" ADD COLUMN IF NOT EXISTS "goal_check" jsonb`);
        await q.query(`ALTER TABLE "course_narration" ADD COLUMN IF NOT EXISTS "spoken" text`);
    }
    public async down(q: QueryRunner): Promise<void> {
        await q.query(`ALTER TABLE "course_narration" DROP COLUMN IF EXISTS "spoken"`);
        await q.query(`ALTER TABLE "courses" DROP COLUMN IF EXISTS "goal_check"`);
        await q.query(`DROP TABLE IF EXISTS "course_goals"`);
    }
}
