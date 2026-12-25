import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { createContextLogger } from 'src/logger/winston.logger';

const log = createContextLogger('CourseSpend');

/**
 * Generation spend per IST day (estimates from Sarvam list prices). Crossing COURSES_DAILY_ALERT_USD (default $50) logs
 * one warning that day, which a Cloud Monitoring log-based alert turns into an email. It is an alert, not a cap.
 */
@Injectable()
export class CourseSpendService {
    constructor(@InjectDataSource() private readonly db: DataSource) {}

    async add(usd: number): Promise<void> {
        if (!(usd > 0)) return;
        const limit = Number(process.env.COURSES_DAILY_ALERT_USD || 50);
        const [row] = await this.db.query(
            `INSERT INTO course_spend_days (day, usd) VALUES ((now() AT TIME ZONE 'Asia/Kolkata')::date, $1)
             ON CONFLICT (day) DO UPDATE SET usd = course_spend_days.usd + EXCLUDED.usd
             RETURNING day, usd::float AS usd, alerted_at`,
            [usd],
        );
        if (!row || row.alerted_at || row.usd < limit) return;
        // Claim the alert so concurrent jobs send it once.
        const claimed = await this.db.query(
            `UPDATE course_spend_days SET alerted_at = now() WHERE day = $1 AND alerted_at IS NULL RETURNING day`,
            [row.day],
        );
        if (!claimed.length) return;
        // A log-based alert in Cloud Monitoring matches this exact message.
        log.warn('daily course spend passed alert', { usd: Number(row.usd.toFixed(2)), limit });
    }
}
