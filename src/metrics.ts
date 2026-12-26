import type { Db, Row } from './db.ts';

/** Nothing counts as resolved, rescued or returned while the TMS has not accepted the update yet. */
const SETTLED = `NOT EXISTS (SELECT 1 FROM writes w WHERE w.conv_id = c.id AND w.status = 'pending')`;

/** Rescued = a fix the customer confirmed is in the TMS (slot, address or online payment) and the parcel is not going back.
 *  Whether it was then really delivered needs the courier's delivery scan, which the sandbox does not have. */
export async function metrics(db: Db, source?: string, brand?: string): Promise<Row> {
  const where = `WHERE ($1::text IS NULL OR c.source = $1) AND ($2::text IS NULL OR c.brand = $2) AND NOT (c.status = 'closed' AND c.outcome IS NULL)`;
  const args = [source ?? null, brand ?? null];
  const [m] = await db.q(`
    SELECT count(*)::int AS contacted,
      count(first_reply_at)::int AS replied,
      count(resolved_at) FILTER (WHERE ${SETTLED})::int AS resolved,
      count(*) FILTER (WHERE outcome IN ('reattempt','address_update','prepaid') AND ${SETTLED})::int AS rescued,
      count(*) FILTER (WHERE outcome_detail->'booked' ? 'date' AND ${SETTLED})::int AS slot_booked,
      count(*) FILTER (WHERE outcome = 'rto' AND ${SETTLED})::int AS rto,
      count(*) FILTER (WHERE status IN ('needs_ops','human'))::int AS needs_ops,
      count(*) FILTER (WHERE status = 'opted_out')::int AS opted_out,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM resolved_at - started_at)) FILTER (WHERE resolved_at IS NOT NULL AND ${SETTLED}) AS median_resolve_s,
      COALESCE(sum(cost_inr), 0)::float AS cost_inr, COALESCE(sum(llm_calls), 0)::int AS llm_calls
    FROM conversations c ${where}`, args) as [Row];
  const outcomes = await db.q(`SELECT CASE WHEN ${SETTLED} THEN COALESCE(outcome, 'in_progress') ELSE 'awaiting_tms' END AS outcome, count(*)::int AS n FROM conversations c ${where} GROUP BY 1 ORDER BY 2 DESC`, args);
  const reasons = await db.q(`SELECT reason, count(*)::int AS contacted, count(*) FILTER (WHERE outcome IN ('reattempt','address_update','prepaid') AND ${SETTLED})::int AS rescued FROM conversations c ${where} GROUP BY 1 ORDER BY 2 DESC`, args);
  const [w] = await db.q(`SELECT count(*) FILTER (WHERE status = 'pending')::int AS pending, count(*) FILTER (WHERE status = 'done')::int AS done FROM writes`) as [Row];
  const [recovered] = await db.q(`SELECT count(*)::int AS n FROM events WHERE type = 'tms_write_done' AND detail ? 'recovered_lost_response'`) as [Row];
  const pct = (a: number, b: number) => (b ? Math.round((1000 * a) / b) / 10 : null);
  return { ...m, rescued_pct: pct(m.rescued, m.contacted), reply_pct: pct(m.replied, m.contacted), cost_per_rescue_inr: m.rescued ? m.cost_inr / m.rescued : null, outcomes, reasons, writes_pending: w.pending, writes_done: w.done, lost_responses_recovered: recovered.n };
}
