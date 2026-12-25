import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { DataSource } from 'typeorm';
import { createContextLogger } from '../../logger/winston.logger';

const log = createContextLogger('Account');
/** Compared against when no account has the email, so a wrong email costs the same time as a wrong password. */
const DUMMY_HASH = '$2b$10$..i44TDWYz0/wDz3/ZScXeDPswcxDoz8zqAqoEQQVXwB02rdH8R6y';

export type AccountView = { email: string; name: string | null };

@Injectable()
export class AccountService {
    constructor(@InjectDataSource() private readonly db: DataSource) {}

    /** The learner id for a correct email and password, or null. */
    async login(email: string, password: string): Promise<{ learnerId: string; account: AccountView } | null> {
        const [row] = await this.db.query(
            `SELECT learner_id, email, name, password_hash FROM accounts WHERE lower(email) = lower($1)`,
            [email.trim()],
        );
        const ok = await bcrypt.compare(password, row?.password_hash ?? DUMMY_HASH);
        if (!row || !ok) {
            log.warn('login failed');
            return null;
        }
        await this.db.query(`UPDATE accounts SET last_login_at = now() WHERE learner_id = $1`, [row.learner_id]);
        return { learnerId: row.learner_id, account: { email: row.email, name: row.name } };
    }

    async byLearner(learnerId: string): Promise<AccountView | null> {
        const [row] = await this.db.query(`SELECT email, name FROM accounts WHERE learner_id = $1`, [learnerId]);
        return row ? { email: row.email, name: row.name } : null;
    }
}
