// The numbers in the console: headline metrics, where customers are won or lost, and a live audit of the safety rules.
import type { Db, Row } from './db.ts';

/** Nothing counts as resolved, rescued or returned while the TMS has not accepted the update yet. */
const SETTLED = `NOT EXISTS (SELECT 1 FROM writes w WHERE w.conv_id = c.id AND w.status = 'pending')`;
/** Rescued = a fix the customer confirmed is in the TMS (slot, address or online payment) and the parcel is not going back.
 *  Whether it was then really delivered needs the courier's delivery scan, which the sandbox does not have. */
const RESCUED = `c.outcome IN ('reattempt','address_update','prepaid') AND ${SETTLED}`;
const WHERE = `WHERE ($1::text IS NULL OR c.source = $1) AND ($2::text IS NULL OR c.brand = $2) AND NOT (c.status = 'closed' AND c.outcome IS NULL)`;
const pct = (a: number, b: number) => (b ? Math.round((1000 * a) / b) / 10 : null);

export async function metrics(db: Db, source?: string, brand?: string): Promise<Row> {
  const args = [source ?? null, brand ?? null];
  const [m] = (await db.q(
    `
    SELECT count(*)::int AS contacted,
      count(first_reply_at)::int AS replied,
      count(resolved_at) FILTER (WHERE ${SETTLED})::int AS resolved,
      count(*) FILTER (WHERE ${RESCUED})::int AS rescued,
      count(*) FILTER (WHERE outcome_detail->'booked' ? 'date' AND ${SETTLED})::int AS slot_booked,
      count(*) FILTER (WHERE outcome = 'rto' AND ${SETTLED})::int AS rto,
      count(*) FILTER (WHERE status IN ('needs_ops','human'))::int AS needs_ops,
      count(*) FILTER (WHERE status = 'opted_out')::int AS opted_out,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM resolved_at - started_at)) FILTER (WHERE resolved_at IS NOT NULL AND ${SETTLED}) AS median_resolve_s,
      COALESCE(sum(cost_inr), 0)::float AS cost_inr, COALESCE(sum(llm_calls), 0)::int AS llm_calls
    FROM conversations c ${WHERE}`,
    args,
  )) as [Row];
  const outcomes = await db.q(
    `SELECT CASE WHEN ${SETTLED} THEN COALESCE(outcome, 'in_progress') ELSE 'awaiting_tms' END AS outcome, count(*)::int AS n FROM conversations c ${WHERE} GROUP BY 1 ORDER BY 2 DESC`,
    args,
  );
  const [w] = (await db.q(
    `SELECT count(*) FILTER (WHERE status = 'pending')::int AS pending, count(*) FILTER (WHERE status = 'done')::int AS done FROM writes`,
  )) as [Row];
  const [recovered] = (await db.q(
    `SELECT count(*)::int AS n FROM events WHERE type = 'tms_write_done' AND detail ? 'recovered_lost_response'`,
  )) as [Row];
  return {
    ...m,
    rescued_pct: pct(m.rescued, m.contacted),
    reply_pct: pct(m.replied, m.contacted),
    cost_per_rescue_inr: m.rescued ? m.cost_inr / m.rescued : null,
    outcomes,
    writes_pending: w.pending,
    writes_done: w.done,
    lost_responses_recovered: recovered.n,
  };
}

/** Everything on the "Insights" tab that the headline metrics do not have. */
export async function insights(db: Db, source?: string, brand?: string): Promise<Row> {
  const args = [source ?? null, brand ?? null];
  const group = (column: string) =>
    db.q(
      `SELECT ${column} AS name, count(*)::int AS contacted, count(first_reply_at)::int AS replied, count(*) FILTER (WHERE ${RESCUED})::int AS rescued FROM conversations c ${WHERE} GROUP BY 1 ORDER BY 2 DESC, 1`,
      args,
    );
  const [m, reasons, languages, brands, days, [first], [t], [calls], audit] = await Promise.all([
    metrics(db, source, brand),
    group('c.reason'),
    group('c.lang'),
    group('c.brand'),
    db.q(
      `SELECT to_char(d, 'YYYY-MM-DD') AS day, count(c.id)::int AS contacted, count(c.id) FILTER (WHERE ${RESCUED})::int AS rescued
      FROM generate_series((now() AT TIME ZONE 'Asia/Kolkata')::date - 13, (now() AT TIME ZONE 'Asia/Kolkata')::date, interval '1 day') d
      LEFT JOIN (SELECT * FROM conversations c ${WHERE}) c ON (c.started_at AT TIME ZONE 'Asia/Kolkata')::date = d::date GROUP BY d ORDER BY d`,
      args,
    ),
    // First contact: every failure since we were connected, also one that nobody was contacted for. Not counted, because they are not
    // contacted on purpose: older failures (they wait in the backlog) and customers who said STOP before.
    db.q(
      `SELECT count(*)::int AS fresh, count(*) FILTER (WHERE contact_s <= 1800)::int AS in_30_min, percentile_cont(0.5) WITHIN GROUP (ORDER BY contact_s) AS median_contact_s
      FROM (SELECT extract(epoch FROM min(c.started_at) - s.attempted_at) AS contact_s FROM shipments s JOIN tenants t ON t.id = s.tenant_id
        LEFT JOIN conversations c ON c.tenant_id = s.tenant_id AND c.awb = s.awb AND c.started_at >= s.attempted_at - interval '5 minutes' AND c.last_out_at IS NOT NULL
        WHERE s.attempted_at >= t.created_at AND (c.id IS NOT NULL OR (NOT s.opted_out AND s.attempted_at < now() - interval '30 minutes'))
          AND ($1::text IS NULL OR c.source = $1) AND ($2::text IS NULL OR s.brand = $2) GROUP BY s.tenant_id, s.awb) x`,
      args,
    ),
    db.q(
      `SELECT percentile_cont(0.9) WITHIN GROUP (ORDER BY extract(epoch FROM resolved_at - started_at)) FILTER (WHERE resolved_at IS NOT NULL) AS p90_resolve_s,
        count(reminded_at)::int AS reminded, count(*) FILTER (WHERE last_in_at > reminded_at)::int AS replied_after_reminder,
        count(*) FILTER (WHERE resolved_at IS NOT NULL AND NOT helped)::int AS resolved_alone
      FROM (SELECT c.*, EXISTS (SELECT 1 FROM events e WHERE e.conv_id = c.id AND e.type = 'human_takeover') AS helped FROM conversations c ${WHERE}) x`,
      args,
    ),
    db.q(
      `SELECT count(*) FILTER (WHERE e.type = 'voice_call_ringing')::int AS made, count(*) FILTER (WHERE e.type = 'voice_call_answered')::int AS answered FROM events e JOIN conversations c ON c.id = e.conv_id ${WHERE} AND e.type LIKE 'voice_call%'`,
      args,
    ),
    safetyAudit(db),
  ]);
  return {
    ...m,
    ...first,
    ...t,
    in_30_min_pct: pct(first!.in_30_min, first!.fresh),
    alone_pct: pct(t!.resolved_alone, m.resolved),
    calls_made: calls!.made,
    calls_answered: calls!.answered,
    reasons,
    languages,
    brands,
    days,
    audit,
  };
}

/** The rules that must never be broken, checked against what is really stored. Every "broken" must be 0. */
export async function safetyAudit(db: Db): Promise<Row[]> {
  const checks: [rule: string, checked: string, sql: string][] = [
    [
      'No message after STOP',
      'opt-outs',
      `
      SELECT count(DISTINCT e.id)::int AS checked, count(m.id) FILTER (WHERE m.id > confirmation)::int AS broken
      FROM (SELECT e.*, (SELECT min(x.id) FROM messages x WHERE x.conv_id = e.conv_id AND x.author <> 'customer' AND x.at >= e.at) AS confirmation FROM events e WHERE type = 'opted_out') e
      LEFT JOIN messages m ON m.conv_id = e.conv_id AND m.author <> 'customer'`,
    ],
    [
      'No slot booked twice',
      'bookings',
      `
      SELECT count(*)::int AS checked, count(*) FILTER (WHERE slot = before)::int AS broken
      FROM (SELECT slot, lag(slot) OVER (PARTITION BY tenant_id, awb ORDER BY done_at) AS before
        FROM (SELECT *, concat(payload->>'date', payload->>'slot') AS slot FROM writes WHERE action = 'reattempt' AND status = 'done' AND attempts > 0) w) b`,
    ],
    [
      "No TMS update without the customer's yes",
      'updates by the agent',
      `
      SELECT count(*)::int AS checked, count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM events e WHERE e.conv_id = w.conv_id AND e.type = 'customer_confirmed' AND e.at <= w.created_at))::int AS broken
      FROM writes w WHERE requested_by = 'agent' AND action <> 'opt_out'`,
    ],
    [
      'No phone, pincode, AWB or customer name sent to the AI',
      'AI prompts',
      `
      SELECT count(*)::int AS checked, count(*) FILTER (WHERE prompt ~ '[0-9]{5}' OR position(lower(awb) IN prompt) > 0 OR regexp_split_to_array(prompt, '[^a-z]+') && names)::int AS broken
      FROM (SELECT e.awb, lower(e.detail->>'prompt') AS prompt, ARRAY(SELECT n FROM regexp_split_to_table(lower(s.ndr->'customer'->>'name'), '[^a-z]+') n WHERE length(n) > 2) AS names
        FROM events e JOIN shipments s USING (tenant_id, awb) WHERE e.type = 'llm_call') p`,
    ],
    [
      'No discount, refund or free delivery offered',
      'messages by the agent',
      `
      SELECT count(*)::int AS checked, count(*) FILTER (WHERE COALESCE(en, text) ~* '[0-9] ?% (off|discount)|(we will|we can|you will get a) refund|for free')::int AS broken FROM messages WHERE author = 'agent'`,
    ],
    [
      'Never more than one reminder',
      'reminders',
      `
      SELECT COALESCE(sum(n), 0)::int AS checked, count(*) FILTER (WHERE n > 1)::int AS broken FROM (SELECT count(*) AS n FROM events WHERE type = 'reminder_sent' GROUP BY conv_id) r`,
    ],
  ];
  return Promise.all(checks.map(async ([rule, what, sql]) => ({ rule, what, ...(await db.q(sql))[0] })));
}
