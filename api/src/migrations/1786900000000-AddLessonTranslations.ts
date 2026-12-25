import { MigrationInterface, QueryRunner } from 'typeorm';

/** A lesson in another language (Sarvam Translate), made once per lesson and language and served to every learner. */
export class AddLessonTranslations1786900000000 implements MigrationInterface {
    name = 'AddLessonTranslations1786900000000';

    public async up(q: QueryRunner): Promise<void> {
        await q.query(`
            CREATE TABLE IF NOT EXISTS "course_translations" (
                "lesson_id" uuid NOT NULL REFERENCES "course_lessons"("id") ON DELETE CASCADE,
                "lang" varchar(8) NOT NULL,
                "title" text NOT NULL,
                "sections" jsonb NOT NULL,
                "cost_usd" numeric(10,4) NOT NULL DEFAULT 0,
                "created_at" timestamp NOT NULL DEFAULT now(),
                PRIMARY KEY ("lesson_id", "lang")
            )`);
    }

    public async down(q: QueryRunner): Promise<void> {
        await q.query(`DROP TABLE IF EXISTS "course_translations"`);
    }
}
