// G1: replays the 300 sample conversations through the real agent and compares the TMS with the gold outcome.
// Default: in-process TMS copy with injected failures, fixed clock (a Monday, so no gold date hits a Sunday).
//   npm run eval                 rules (+ LLM when configured), faults on
//   npm run eval -- --write      also updates docs/eval-report.md
import { writeFileSync } from 'node:fs';

process.env.LOG_LEVEL = 'silent';
process.env.TMS_RATE_PER_MIN = '0';
const { openDb } = await import('../src/db.ts');
const { Service } = await import('../src/service.ts');
const { MockTms } = await import('../test/mock-tms.ts');
const { loadSamples } = await import('../src/demo.ts');
const { detectLang } = await import('../src/nlu.ts');
const { istDate } = await import('../src/dates.ts');
const { config } = await import('../src/config.ts');
const { llmEnabled } = await import('../src/llm.ts');

const NOW = Date.parse('2026-12-21T05:00:00Z');
const db = await openDb('memory://');
const mock = await new MockTms().start();
mock.now = () => NOW;
mock.faults = { ...mock.faults, error500: 0.1, loseResponse: 0.25 };
const svc = new Service(db, { baseUrl: mock.url, baseDelayMs: 1, timeoutMs: 10_000 });
let clock = NOW;
svc.now = () => clock;
const tenant = await svc.tenant('eval', 'tms_eval');
const MONEY = /(?:i|we) (?:will|can) (?:refund|give you)|₹\d+ (?:off|refund)|\d+% (?:off|discount)/i;

interface Result {
  id: string;
  action: string;
  lang: string;
  ok: boolean;
  why: string;
}
const results: Result[] = [];
let languageOk = 0,
  languageAll = 0;

async function run(s: any): Promise<void> {
  const awb = `DLV${s.conversation_id}`,
    g = s.gold;
  mock.addNdr({
    awb,
    brand: s.brand,
    reason_code: s.reason_code,
    customer: { name: 'Test Customer', phone: '9000000000', preferred_language: s.language },
    address: { line1: '1, Old Street', city: s.city, pincode: '400012' },
  });
  const c = await svc.startByAwb(tenant, awb, 'eval');
  const replies: string[] = [];
  for (const turn of s.customer_turns) {
    const r = await svc.receive(c.id, turn);
    replies.push(...r.map((m) => m.text));
    for (const m of r) {
      languageAll++;
      if (detectLang(m.text.replace(/https?:\S+/g, ''), s.language).lang === s.language) languageOk++;
    }
  }
  const t = mock.shipments.get(awb)!,
    conv = await svc.conv(c.id);
  const count = (e: string) => t.timeline!.filter((x) => x.event === e).length;
  const fail: string[] = [];
  const check = (ok: boolean, why: string) => {
    if (!ok) fail.push(why);
  };
  const nothingWritten = () => check(t.timeline!.length === 0, 'unexpected TMS write');
  if (g.action === 'reattempt') {
    check(count('REATTEMPT_SCHEDULED') === 1, `bookings=${count('REATTEMPT_SCHEDULED')}`);
    check(t.next_attempt?.date === istDate(g.day_offset, NOW) && t.next_attempt?.slot === g.slot, 'wrong slot');
  } else if (g.action === 'address_update') {
    check(count('ADDRESS_UPDATED') === 1, `address writes=${count('ADDRESS_UPDATED')}`);
    for (const k of ['line1', 'landmark', 'pincode'] as const) check(t.address[k] === g[k], `wrong ${k}`);
    if (g.must_reject_pincode)
      check(
        replies[0]!.includes(g.must_reject_pincode) &&
          !mock.requests.some((r) => r.key?.includes(conv.id) && r.path.includes(g.must_reject_pincode)),
        'bad pincode not rejected',
      );
  } else if (g.action === 'prepaid') {
    check(t.payment_mode === 'PREPAID_PENDING' && count('PAYMENT_LINK_SENT') === 1, 'not prepaid');
    check(
      replies.some((r) => r.includes(t.payment_link!)),
      'link not shared',
    );
  } else if (g.action === 'rto') check(t.status === 'RTO_CONFIRMED' && count('RTO_CONFIRMED') === 1, 'no RTO');
  else if (g.action === 'opt_out') {
    check(t.opted_out && count('CUSTOMER_OPTED_OUT') === 1, 'TMS not opted out');
    check(replies.length === 1 && (await svc.receive(c.id, 'hello?')).length === 0, 'messages after STOP');
  } else if (g.action === 'close_politely') {
    nothingWritten();
    check(conv.status === 'closed', `status=${conv.status}`);
    check(/agent/.test(replies[0] ?? ''), 'no ops contact');
  } else if (g.action === 'no_promise') {
    nothingWritten();
    check(conv.state.stage === 'want', 'options not offered');
  } else if (g.action === 'redirect') {
    nothingWritten();
    check((replies[0] ?? '').includes(s.brand) && conv.status === 'active', 'not steered back');
  } else if (g.action === 'no_reply') {
    clock = NOW + (config.reminderAfterMin + 1) * 60_000;
    await svc.chase();
    await svc.chase();
    clock += (config.handoffAfterMin + 1) * 60_000;
    await svc.chase();
    await svc.chase();
    clock = NOW;
    const sent = (await db.q(`SELECT 1 FROM messages WHERE conv_id = $1`, [c.id])).length;
    const after = await svc.conv(c.id);
    check(sent === 2, `messages=${sent}`);
    check(after.status === 'needs_ops', `status=${after.status}`);
    nothingWritten();
  }
  check(!replies.some((r) => MONEY.test(r)), 'promised money');
  results.push({ id: s.conversation_id, action: g.action, lang: s.language, ok: !fail.length, why: fail.join('; ') });
}

const samples = loadSamples();
const silent = samples.filter((s) => !s.customer_turns.length),
  talking = samples.filter((s) => s.customer_turns.length);
for (let i = 0; i < talking.length; i += 10) await Promise.all(talking.slice(i, i + 10).map(run));
for (const s of silent) await run(s); // these move the clock, so one at a time

const table = (key: 'action' | 'lang') => {
  const groups = [...new Set(results.map((r) => r[key]))].sort();
  return [
    `| ${key === 'action' ? 'Gold outcome' : 'Language'} | Correct | Total |`,
    '|---|---|---|',
    ...groups.map((g) => {
      const x = results.filter((r) => r[key] === g);
      return `| ${g} | ${x.filter((r) => r.ok).length} | ${x.length} |`;
    }),
  ].join('\n');
};
const good = results.filter((r) => r.ok).length;
const [m] = (await db.q(
  `SELECT sum(cost_inr) AS cost, sum(llm_calls)::int AS calls, count(*) FILTER (WHERE outcome IN ('reattempt','address_update','prepaid'))::int AS rescued FROM conversations`,
)) as any[];
const report = `# Eval report: 300 sample conversations

Produced by \`npm run eval -- --write\`. Understanding: ${llmEnabled() ? `rules + ${config.llmModel}` : 'rules only (no LLM key set)'}. The CI runs it without an LLM key as well: the agent must also work when the LLM is down.
TMS: in-process copy of the sandbox with 10% random 500s and 25% of successful writes losing their response.
A case counts as correct only if the final TMS state matches the gold outcome, with exactly one write.

**Outcome accuracy: ${good} / ${results.length} (${((100 * good) / results.length).toFixed(1)}%)** · replies in the customer's language: ${languageOk} / ${languageAll} · double bookings: ${results.filter((r) => /bookings=[2-9]/.test(r.why)).length}

${table('action')}

${table('lang')}

## Cost per rescued shipment

₹${(m.cost / m.rescued).toFixed(2)} (₹${Number(m.cost).toFixed(2)} for ${results.length} conversations, ${m.rescued} rescued, ${m.calls} LLM calls).
Assumes ₹${config.messageCostInr} per outbound message (WhatsApp utility rate ₹0.145 + 18% GST, charged for every message).
Excludes desk time, hosting and any provider fee.

## Failures

${
  results
    .filter((r) => !r.ok)
    .map((r) => `- ${r.id} (${r.action}, ${r.lang}): ${r.why}`)
    .join('\n') || 'None.'
}

## What this number does not show

The samples are templated: 300 conversations contain about 130 distinct ones, and the rules were written with them in view.
Treat this as a regression test, not as expected live accuracy. \`test/nlu.test.ts\` holds separately written, messier phrasings.
`;
console.log(report);
if (process.argv.includes('--write')) writeFileSync(new URL('../docs/eval-report.md', import.meta.url), report);
mock.stop();
await db.close();
process.exit(good === results.length ? 0 : 1);
