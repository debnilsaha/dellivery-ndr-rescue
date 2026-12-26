// A demo that stays alive until the end of the pilot. Simulated customers have real failed parcels of our sandbox account
// and go through the same agent, reminders and TMS updates as everyone else. They are labelled "Simulated" everywhere.
import { readFileSync } from 'node:fs';
import { config } from './config.ts';
import { istNow } from './dates.ts';
import { log } from './mask.ts';
import { type Service, type Source, UserError } from './service.ts';
import { TmsError } from './tms.ts';
import type { Ndr } from './types.ts';

export const REASONS = ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'CUSTOMER_REFUSED', 'COD_NOT_READY', 'FUTURE_DELIVERY_REQUESTED'];
interface Sample {
  reason_code: string;
  language: string;
  customer_turns: string[];
}
export const loadSamples = (): (Sample & Record<string, any>)[] =>
  readFileSync(new URL('../data/sample_conversations.jsonl', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));

const UNTOUCHED = `FROM shipments s WHERE tenant_id = $1 AND reason = $2 AND NOT opted_out AND awb NOT LIKE 'DLVS%' AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.tenant_id = s.tenant_id AND c.awb = s.awb)`;
const MINUTE = 60_000,
  between = (from: number, to: number) => Math.round((from + Math.random() * (to - from)) * MINUTE);

/** A parcel that fails right now in the sandbox, and its conversation. */
export async function newParcel(
  svc: Service,
  tenant: string,
  wish: { reason_code: string; language: string; customer_name: string },
  source: Source,
  silent = false,
) {
  const ndr = await (await svc.tms(tenant, { maxAttempts: 3 })).createSandboxNdr(wish).catch(async (e) => {
    // The sandbox cannot make parcels right now: use a real failed one from the feed that nobody has contacted.
    const [row] =
      e instanceof TmsError ? await svc.db.q(`SELECT ndr ${UNTOUCHED} ORDER BY random() LIMIT 1`, [tenant, wish.reason_code]) : [];
    if (!row) throw e;
    const known = row.ndr as Ndr;
    return { ...known, customer: { ...known.customer, name: wish.customer_name, preferred_language: wish.language } };
  });
  await svc.db.q(`UPDATE shipments SET ndr = $3 WHERE tenant_id = $1 AND awb = $2`, [tenant, ndr.awb, JSON.stringify(ndr)]);
  const { id, chatToken } = await svc.start(tenant, ndr, source, undefined, silent).catch(async (e) => {
    if (!(e instanceof UserError)) throw e; // our own webhook was faster: that conversation is the one
    const [row] = await svc.db.q(
      `UPDATE conversations SET source = $3, fast = $4 WHERE tenant_id = $1 AND awb = $2 RETURNING id, chat_token`,
      [tenant, ndr.awb, source, silent],
    );
    return { id: row!.id as string, chatToken: row!.chat_token as string };
  });
  return { id, chatToken, awb: ndr.awb };
}

/** One round, called every minute or two: answers that are due, new failed deliveries, and the desk's evening clean-up. */
export async function simulate(svc: Service, tenant: string, until = Infinity): Promise<void> {
  const { db } = svc,
    hour = istNow().getUTCHours(),
    left = () => Date.now() < until;
  if ((await db.q(`SELECT 1 FROM writes WHERE tenant_id = $1 AND status = 'pending' LIMIT 1`, [tenant])).length) return; // the TMS has trouble; go on in a later round

  await db.q(`UPDATE conversations SET sim = NULL WHERE sim IS NOT NULL AND status <> 'active'`); // nothing left to say
  for (const { id, sim } of await db.q(`SELECT id, sim FROM conversations WHERE (sim->>'due')::float8 < $1 ORDER BY sim->>'due' LIMIT 20`, [
    Date.now(),
  ])) {
    if (!left()) return;
    const [turn, ...turns] = sim.turns as string[];
    await db.q(`UPDATE conversations SET sim = $2 WHERE id = $1`, [
      id,
      turns.length ? JSON.stringify({ turns, due: Date.now() + between(1, 4) }) : null,
    ]);
    if (turn) await svc.receive(id, turn);
  }

  const [{ n, last }] = (await db.q(
    `SELECT count(*)::int AS n, max(started_at) AS last FROM conversations WHERE source = 'simulated'`,
  )) as [{ n: number; last: Date | null }];
  const filling = n < config.demoSeed,
    daily = config.demoPerDay && hour >= 9 && hour < 21 && Date.now() - +(last ?? 0) > (12 * 60 * MINUTE) / config.demoPerDay;
  const samples = loadSamples();
  // New failures of the sandbox feed were contacted automatically. Nobody would answer there, so these customers get a voice as well.
  const mute = await db.q(
    `SELECT id, reason, lang FROM conversations WHERE tenant_id = $1 AND source = 'pilot' AND status = 'active' AND last_in_at IS NULL
      AND awb NOT LIKE 'DLVS%' AND started_at < now() - interval '2 minutes' LIMIT 20`,
    [tenant],
  );
  for (const [i, c] of mute.entries()) {
    const fitting = samples.filter((s) => s.reason_code === c.reason && s.language === c.lang);
    await db.q(`UPDATE conversations SET source = 'simulated' WHERE id = $1`, [c.id]);
    if (fitting.length) await play(svc, c.id, fitting[Math.floor(Math.random() * fitting.length)]!, n + i);
  }
  for (let i = n + mute.length; i < (filling ? Math.min(n + 4, config.demoSeed) : daily ? n + 1 : n) && left(); i++)
    await newCustomer(svc, tenant, samples[(i * 7) % samples.length]!, i);

  // In a real pilot the desk works through its queue. Here nobody does, so what is two days old is closed and labelled as such.
  for (const c of await db.q(`UPDATE conversations SET status = 'closed', attention = NULL, taken_by = NULL, outcome = COALESCE(outcome, 'no_reply')
      WHERE source <> 'pilot' AND status IN ('needs_ops','human') AND last_out_at < now() - interval '48 hours' RETURNING id, tenant_id, awb`))
    await svc.event(c.tenant_id, c.awb, c.id, 'demo_clean_up');
}

const NAMES: Record<string, string[]> = {
  en: ['Rohan Mehta', 'Nisha Thomas', 'Karan Gill'],
  hi: ['सुनीता वर्मा', 'राजेश यादव', 'मीना गुप्ता'],
  hinglish: ['Pooja Sharma', 'Amit Chauhan', 'Neha Saxena'],
  ta: ['Karthik Raman', 'Lakshmi Narayanan', 'Priya Murugan'],
};
// The sample scripts end while the agent may still ask for a day. A real customer would answer that, too.
const THEN: Record<string, string[]> = {
  en: ['Tomorrow evening please', 'Yes'],
  hi: ['कल शाम को भेज दीजिए', 'हाँ'],
  hinglish: ['kal shaam ko bhej do', 'haan'],
  ta: ['நாளை மாலை அனுப்புங்கள்', 'ஆம்'],
};
async function newCustomer(svc: Service, tenant: string, s: Sample, i: number): Promise<void> {
  try {
    const names = NAMES[s.language] ?? NAMES.en!;
    // Every third one fails right now in the sandbox and arrives by webhook; the others come from the TMS feed, which has more brands.
    const [row] = i % 3 ? await svc.db.q(`SELECT ndr ${UNTOUCHED} ORDER BY attempted_at DESC LIMIT 1`, [tenant, s.reason_code]) : [];
    const ndr = row?.ndr as Ndr | undefined;
    const { id } = ndr
      ? await svc.start(tenant, { ...ndr, customer: { ...ndr.customer, preferred_language: s.language } }, 'simulated')
      : await newParcel(
          svc,
          tenant,
          { reason_code: s.reason_code, language: s.language, customer_name: names[i % names.length]! },
          'simulated',
        );
    await play(svc, id, s, i);
  } catch (e) {
    log('warn', 'demo_customer_failed', { error: e });
  }
}
/** What this customer will say, and when. Of twelve one never answers and goes to the desk, and one answers only after the reminder. */
async function play(svc: Service, id: string, s: Sample, i: number): Promise<void> {
  if (!s.customer_turns.length || i % 12 === 5) return;
  const due = Date.now() + (i % 12 === 11 ? between(config.reminderAfterMin + 5, config.reminderAfterMin + 40) : between(1, 30));
  await svc.db.q(`UPDATE conversations SET sim = $2 WHERE id = $1`, [
    id,
    JSON.stringify({ turns: [...s.customer_turns, ...(THEN[s.language] ?? THEN.en!)], due }),
  ]);
}
