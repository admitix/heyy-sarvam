import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * "Hey Coach" answers on course lessons.
 *
 * 1. coach_clarifications: generated board plans + audio clips, shared between learners of one lesson. `embedding`
 *    is halfvec(768) (EmbeddingGemma 2, 768 values, stored as half precision). Searched per
 *    lesson with `<=>`; rows per lesson stay small, so a btree on (lesson_key, status) is enough for now. Add an HNSW
 *    index when one lesson passes a few thousand rows.
 * 2. coach_lesson_notes: each learner's questions (and typed notes) on a lesson page.
 * 3. coach_clarify_usage: per-account daily counters in India time, so caps are exact across API instances.
 *
 * Needs the vector extension (1786200000000-CreateLearners).
 */
export class CreateCoachClarify1786300000000 implements MigrationInterface {
    name = 'CreateCoachClarify1786300000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS "coach_clarifications" (
                "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
                "lesson_key" varchar(200) NOT NULL,
                "chapter_id" varchar(120) NULL,
                "question" text NOT NULL,
                "embedding" halfvec(768) NULL,
                "board" jsonb NOT NULL,
                "voice" varchar(60) NOT NULL,
                "status" varchar(20) NOT NULL DEFAULT 'published',
                "review" jsonb NULL,
                "cost" jsonb NULL,
                "model" varchar(80) NOT NULL,
                "hit_count" int NOT NULL DEFAULT 0,
                "helpful_up" int NOT NULL DEFAULT 0,
                "helpful_down" int NOT NULL DEFAULT 0,
                "created_by" uuid NULL REFERENCES "learners"("id") ON DELETE SET NULL,
                "created_at" timestamp NOT NULL DEFAULT now(),
                "updated_at" timestamp NOT NULL DEFAULT now()
            )`);
        await queryRunner.query(
            `CREATE INDEX IF NOT EXISTS "idx_coach_clarifications_lesson_status" ON "coach_clarifications" ("lesson_key", "status")`,
        );

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS "coach_lesson_notes" (
                "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
                "coach_user_id" uuid NOT NULL REFERENCES "learners"("id") ON DELETE CASCADE,
                "lesson_key" varchar(200) NOT NULL,
                "chapter_id" varchar(120) NULL,
                "kind" varchar(20) NOT NULL,
                "text" text NOT NULL,
                "clarification_id" uuid NULL REFERENCES "coach_clarifications"("id") ON DELETE SET NULL,
                "reused" boolean NOT NULL DEFAULT false,
                "meta" jsonb NULL,
                "helpful" boolean NULL,
                "created_at" timestamp NOT NULL DEFAULT now(),
                "deleted_at" timestamp NULL
            )`);
        await queryRunner.query(
            `CREATE INDEX IF NOT EXISTS "idx_coach_lesson_notes_user_lesson" ON "coach_lesson_notes" ("coach_user_id", "lesson_key", "created_at")`,
        );

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS "coach_clarify_usage" (
                "coach_user_id" uuid NOT NULL REFERENCES "learners"("id") ON DELETE CASCADE,
                "day" date NOT NULL,
                "asks" int NOT NULL DEFAULT 0,
                "generations" int NOT NULL DEFAULT 0,
                "reuses" int NOT NULL DEFAULT 0,
                "declines" int NOT NULL DEFAULT 0,
                "input_tokens" int NOT NULL DEFAULT 0,
                "output_tokens" int NOT NULL DEFAULT 0,
                "tts_chars" int NOT NULL DEFAULT 0,
                "stt_seconds" real NOT NULL DEFAULT 0,
                "errors" int NOT NULL DEFAULT 0,
                "updated_at" timestamp NOT NULL DEFAULT now(),
                PRIMARY KEY ("coach_user_id", "day")
            )`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE IF EXISTS "coach_clarify_usage"`);
        await queryRunner.query(`DROP TABLE IF EXISTS "coach_lesson_notes"`);
        await queryRunner.query(`DROP TABLE IF EXISTS "coach_clarifications"`);
    }
}
