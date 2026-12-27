import { MigrationInterface, QueryRunner } from 'typeorm';
/**
 * person_spend: one person's Sarvam spend (₹) per IST day, for the temporary per-person cap (PERSON_SARVAM_CAP_INR,
 * services/sarvam/budget.ts). A person is an account id or an anonymous learner id. Idempotent.
 */
export class CreatePersonSpend1787500000000 implements MigrationInterface {
    name = 'CreatePersonSpend1787500000000';
    public async up(q: QueryRunner): Promise<void> {
        await q.query(`
            CREATE TABLE IF NOT EXISTS "person_spend" (
                "day" date NOT NULL,
                "person" varchar(64) NOT NULL,
                "inr" numeric(12,4) NOT NULL DEFAULT 0,
                PRIMARY KEY ("day", "person")
            )`);
    }
    public async down(q: QueryRunner): Promise<void> {
        await q.query(`DROP TABLE IF EXISTS "person_spend"`);
    }
}
