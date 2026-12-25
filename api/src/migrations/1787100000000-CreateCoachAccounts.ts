import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Accounts and Pro billing.
 *  - coach_users: email and password accounts (bcrypt hashes; email and reset tokens stored as sha256). The id is
 *    also a learners id, so an account owns everything its learner kept. Unique on lower(email).
 *  - coach_entitlements: what each account has paid for or been given (Pro subscriptions, passes, grants).
 *  - coach_enrollments: paid cohort enrolments (each includes a year of Pro).
 * Replaces the `accounts` table of 1787000000000, which is dropped.
 */
export class CreateCoachAccounts1787100000000 implements MigrationInterface {
    name = 'CreateCoachAccounts1787100000000';

    public async up(q: QueryRunner): Promise<void> {
        await q.query(`
            CREATE TABLE IF NOT EXISTS "coach_users" (
                "id" uuid PRIMARY KEY REFERENCES "learners"("id") ON DELETE CASCADE,
                "name" character varying NOT NULL DEFAULT '',
                "email" character varying NOT NULL,
                "password" character varying NOT NULL,
                "account_type" character varying NOT NULL DEFAULT 'professional',
                "referred_by_code" character varying NULL,
                "is_email_verified" boolean NOT NULL DEFAULT false,
                "verification_token" character varying NULL,
                "verification_token_expires" timestamp NULL,
                "reset_token" character varying NULL,
                "reset_token_expires" timestamp NULL,
                "stripe_customer_id" character varying NULL,
                "marketing_consent" boolean NOT NULL DEFAULT false,
                "marketing_consent_at" timestamp NULL,
                "marketing_consent_source" varchar(40) NULL,
                "unsubscribed_at" timestamp NULL,
                "unsubscribe_source" varchar(40) NULL,
                "email_suppressed_at" timestamp NULL,
                "email_suppressed_reason" varchar(40) NULL,
                "created_at" timestamp NOT NULL DEFAULT now(),
                "updated_at" timestamp NOT NULL DEFAULT now(),
                "session_version" integer NOT NULL DEFAULT 0
            )`);
        await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_coach_users_email" ON "coach_users" (lower("email"))`);
        await q.query(
            `CREATE INDEX IF NOT EXISTS "IDX_coach_users_verification_token" ON "coach_users" ("verification_token")`,
        );
        await q.query(`CREATE INDEX IF NOT EXISTS "IDX_coach_users_reset_token" ON "coach_users" ("reset_token")`);
        await q.query(
            `CREATE INDEX IF NOT EXISTS "IDX_coach_users_referred_by_code" ON "coach_users" ("referred_by_code")`,
        );
        await q.query(
            `CREATE INDEX IF NOT EXISTS "IDX_coach_users_stripe_customer_id" ON "coach_users" ("stripe_customer_id")`,
        );
        await q.query(`
            CREATE INDEX IF NOT EXISTS "IDX_coach_users_marketing_audience" ON "coach_users" ("marketing_consent")
            WHERE "unsubscribed_at" IS NULL AND "email_suppressed_at" IS NULL`);

        await q.query(`
            CREATE TABLE IF NOT EXISTS "coach_entitlements" (
                "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
                "coach_user_id" uuid NOT NULL REFERENCES "coach_users"("id") ON DELETE CASCADE,
                "product" character varying(32) NOT NULL,
                "source" character varying(32) NOT NULL,
                "status" character varying(32) NOT NULL,
                "offer" character varying(48) NULL,
                "currency" character varying(3) NULL,
                "interval" character varying(8) NULL,
                "amount" integer NOT NULL DEFAULT 0,
                "current_period_start" timestamp NULL,
                "current_period_end" timestamp NULL,
                "cancel_at_period_end" boolean NOT NULL DEFAULT false,
                "billing_country" character varying(2) NULL,
                "stripe_customer_id" character varying NULL,
                "stripe_subscription_id" character varying NULL,
                "stripe_checkout_session_id" character varying NULL,
                "stripe_payment_intent" character varying NULL,
                "note" character varying(255) NULL,
                "created_at" timestamp NOT NULL DEFAULT now(),
                "updated_at" timestamp NOT NULL DEFAULT now(),
                "club_tier" varchar(8) NULL
            )`);
        await q.query(
            `CREATE INDEX IF NOT EXISTS "IDX_coach_entitlements_user" ON "coach_entitlements" ("coach_user_id")`,
        );
        await q.query(
            `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_coach_entitlements_subscription" ON "coach_entitlements" ("stripe_subscription_id")`,
        );
        await q.query(
            `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_coach_entitlements_session" ON "coach_entitlements" ("stripe_checkout_session_id")`,
        );
        await q.query(
            `CREATE INDEX IF NOT EXISTS "IDX_coach_entitlements_payment_intent" ON "coach_entitlements" ("stripe_payment_intent")`,
        );
        await q.query(
            `CREATE INDEX IF NOT EXISTS "IDX_coach_entitlements_club_tier" ON "coach_entitlements" ("club_tier", "status") WHERE "club_tier" IS NOT NULL`,
        );

        await q.query(`
            CREATE TABLE IF NOT EXISTS "coach_enrollments" (
                "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
                "email" character varying NOT NULL,
                "name" character varying NOT NULL DEFAULT '',
                "modules" text NOT NULL,
                "plan_label" character varying NOT NULL DEFAULT '',
                "amount" integer NOT NULL DEFAULT 0,
                "currency" character varying NOT NULL DEFAULT 'usd',
                "stripe_session_id" character varying NOT NULL,
                "stripe_payment_intent" character varying NULL,
                "referral_code" character varying NULL,
                "status" character varying NOT NULL DEFAULT 'paid',
                "created_at" timestamp NOT NULL DEFAULT now(),
                "updated_at" timestamp NOT NULL DEFAULT now()
            )`);
        await q.query(`CREATE INDEX IF NOT EXISTS "IDX_coach_enrollments_email" ON "coach_enrollments" ("email")`);
        await q.query(
            `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_coach_enrollments_session" ON "coach_enrollments" ("stripe_session_id")`,
        );
        await q.query(
            `CREATE INDEX IF NOT EXISTS "IDX_coach_enrollments_referral_code" ON "coach_enrollments" ("referral_code")`,
        );

        await q.query(`DROP TABLE IF EXISTS "accounts"`);
    }

    public async down(q: QueryRunner): Promise<void> {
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
        await q.query(`DROP TABLE IF EXISTS "coach_enrollments"`);
        await q.query(`DROP TABLE IF EXISTS "coach_entitlements"`);
        await q.query(`DROP TABLE IF EXISTS "coach_users"`);
    }
}
