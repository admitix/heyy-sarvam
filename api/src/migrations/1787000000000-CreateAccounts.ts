import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Optional accounts: an email and password that bring a learner's progress to any browser. An account is a learner
 * (same id), so everything the learner kept stays theirs. Passwords are bcrypt hashes, never stored in clear.
 */
export class CreateAccounts1787000000000 implements MigrationInterface {
    name = 'CreateAccounts1787000000000';

    public async up(q: QueryRunner): Promise<void> {
        await q.query(`
            CREATE TABLE IF NOT EXISTS "accounts" (
                "learner_id" uuid PRIMARY KEY REFERENCES "learners"("id") ON DELETE CASCADE,
                "email" varchar(320) NOT NULL,
                "name" varchar(200) NULL,
                "password_hash" varchar(100) NOT NULL,
                "created_at" timestamp NOT NULL DEFAULT now(),
                "last_login_at" timestamp NULL
            )`);
        await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "accounts_email" ON "accounts" (lower("email"))`);
    }

    public async down(q: QueryRunner): Promise<void> {
        await q.query(`DROP TABLE IF EXISTS "accounts"`);
    }
}
