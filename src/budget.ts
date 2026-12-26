// The TMS allows 30 requests per minute and key. Several server instances share one key, so the count lives in the
// database: one row per key with the times of the requests of the last minute.
import type { Db } from './db.ts';

export interface Budget {
  take(urgent: boolean): Promise<void>;
  pause(ms: number): Promise<void>;
}

export function sharedBudget(db: Db, key: string, perMinute: number): Budget {
  const recent = `SELECT x FROM unnest(b.sent) x WHERE x > clock_timestamp() - interval '1 minute'`;
  return {
    /** Waits until one more request is allowed. 0 per minute means no limit (tests). */
    async take(urgent) {
      // Background work may use only 2/3 of the budget, so a customer never waits behind a poll.
      const cap = urgent ? perMinute : Math.ceil(perMinute * 0.66);
      while (perMinute) {
        const got = await db.q(
          `INSERT INTO tms_budget AS b (key, sent) VALUES ($1, ARRAY[clock_timestamp()])
          ON CONFLICT (key) DO UPDATE SET sent = ARRAY(${recent}) || clock_timestamp()
          WHERE b.paused_until <= clock_timestamp() AND (SELECT count(*) FROM (${recent}) r) < $2::int RETURNING key`,
          [key, cap],
        );
        if (got.length) return;
        const [row] = await db.q(
          `SELECT 1000 * extract(epoch FROM GREATEST(b.paused_until, (${recent} ORDER BY x DESC OFFSET $2::int - 1 LIMIT 1) + interval '1 minute') - clock_timestamp()) AS ms FROM tms_budget b WHERE key = $1`,
          [key, cap],
        );
        await new Promise((r) => setTimeout(r, Math.min(1000, Math.max(20, Number(row?.ms ?? 0))) * (0.8 + Math.random() * 0.4)));
      }
    },
    /** The TMS said 429: everybody with this key waits, on every instance. */
    async pause(ms) {
      await db.q(
        `INSERT INTO tms_budget AS b (key, paused_until) VALUES ($1, clock_timestamp() + $2::int * interval '1 millisecond')
        ON CONFLICT (key) DO UPDATE SET paused_until = GREATEST(b.paused_until, excluded.paused_until)`,
        [key, Math.round(ms)],
      );
    },
  };
}
