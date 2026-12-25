import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Extensions every table needs, and anonymous learners: one row per browser that has kept something (a course
 * request, progress, a Hey Coach note). No personal data. Every learner-owned row references learners(id).
 */
export class CreateLearners1786200000000 implements MigrationInterface {
    name = 'CreateLearners1786200000000';

    public async up(q: QueryRunner): Promise<void> {
        await q.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
        await q.query(`CREATE EXTENSION IF NOT EXISTS vector`);
        await q.query(`
            CREATE TABLE IF NOT EXISTS "learners" (
                "id" uuid PRIMARY KEY,
                "created_at" timestamp NOT NULL DEFAULT now()
            )`);
    }

    public async down(q: QueryRunner): Promise<void> {
        await q.query(`DROP TABLE IF EXISTS "learners"`);
    }
}
