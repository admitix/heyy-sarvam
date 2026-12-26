import { Injectable } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource } from "typeorm";
import { createContextLogger } from "src/logger/winston.logger";
const log = createContextLogger("CourseSpend");
/**
 * Sarvam spend per IST day (estimates from Sarvam list prices).
 *  - SARVAM_DAILY_BUDGET_USD (default $3): a hard cap. Work a learner asks for that costs money (translating a lesson,
 *    voicing a tutor line) checks `withinBudget()` first and is refused for the rest of the day once it is used up.
 *    Content that already exists keeps working.
 *  - COURSES_DAILY_ALERT_USD (default half the budget): logs one warning that day, which a Cloud Monitoring log-based
 *    alert turns into an email.
 */
@Injectable()
export class CourseSpendService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  static budgetUsd(): number {
    const v = Number(process.env.SARVAM_DAILY_BUDGET_USD);
    return Number.isFinite(v) && v > 0 ? v : 3;
  }

  /** Spend so far today (IST). */
  async today(): Promise<number> {
    const [row] = await this.db.query(
      `SELECT usd::float AS usd FROM course_spend_days WHERE day = (now() AT TIME ZONE 'Asia/Kolkata')::date`,
    );
    return row?.usd ?? 0;
  }

  /** True while today's spend is under the daily budget. */
  async withinBudget(): Promise<boolean> {
    return (await this.today()) < CourseSpendService.budgetUsd();
  }

  async add(usd: number): Promise<void> {
    if (!(usd > 0)) return;
    const limit = Number(
      process.env.COURSES_DAILY_ALERT_USD || CourseSpendService.budgetUsd() / 2,
    );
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
    log.warn("daily course spend passed alert", {
      usd: Number(row.usd.toFixed(2)),
      limit,
    });
  }
}
