import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * sarvam_spend.provider: the provider a cost was paid to ('sarvam', or a fallback provider such as 'google'), part of
 * the key so each provider's spend per day and feature is its own row. Existing rows are Sarvam's. Idempotent.
 */
export class AddSpendProvider1787300000000 implements MigrationInterface {
    name = 'AddSpendProvider1787300000000';

    public async up(q: QueryRunner): Promise<void> {
        await q.query(`ALTER TABLE "sarvam_spend" ADD COLUMN IF NOT EXISTS "provider" varchar(16) NOT NULL DEFAULT 'sarvam'`);
        await q.query(`ALTER TABLE "sarvam_spend" DROP CONSTRAINT IF EXISTS "sarvam_spend_pkey"`);
        await q.query(`ALTER TABLE "sarvam_spend" ADD CONSTRAINT "sarvam_spend_pkey" PRIMARY KEY ("day", "feature", "provider")`);
    }

    public async down(q: QueryRunner): Promise<void> {
        // Other providers' rows go first: the old key has room for one row per day and feature.
        await q.query(`DELETE FROM "sarvam_spend" WHERE "provider" <> 'sarvam'`);
        await q.query(`ALTER TABLE "sarvam_spend" DROP CONSTRAINT IF EXISTS "sarvam_spend_pkey"`);
        await q.query(`ALTER TABLE "sarvam_spend" ADD CONSTRAINT "sarvam_spend_pkey" PRIMARY KEY ("day", "feature")`);
        await q.query(`ALTER TABLE "sarvam_spend" DROP COLUMN IF EXISTS "provider"`);
    }
}
