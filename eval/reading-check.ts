// How well single customer messages are understood: the rules alone, and the rules with the LLM (the real provider).
//   npm run eval:reading              prints the result (needs OPENAI_API_KEY or ANTHROPIC_API_KEY)
//   npm run eval:reading -- --write   also updates docs/reading-check.md
import { writeFileSync } from 'node:fs';

process.env.LOG_LEVEL = 'silent';
const { config } = await import('../src/config.ts');
const { dayOffset, istDate } = await import('../src/dates.ts');
const { llmEnabled } = await import('../src/llm.ts');
const { understand } = await import('../src/nlu.ts');
const { read } = await import('../src/reader.ts');
const { TUNED, UNSEEN } = await import('./readings.ts');

import type { Understanding } from '../src/nlu.ts';
import type { AgentState, Ndr } from '../src/types.ts';
import type { Example, Stage, Want } from './readings.ts';

if (!llmEnabled()) throw new Error('set OPENAI_API_KEY or ANTHROPIC_API_KEY');

const NOW = Date.parse('2026-12-21T05:00:00Z'); // Monday, 10:30 in India
const ndr = {
  awb: 'DLV1',
  brand: 'boAt',
  reason_code: 'CUSTOMER_NOT_REACHABLE',
  payment_mode: 'COD',
  customer: { name: 'Kavya Sharma', phone: '9000000000' },
  address: { line1: '108, Civil Lines', city: 'Mumbai', pincode: '400021' },
} as Ndr;
const PENDING = { day: 1, slot: 'evening' } as const;
const stateAt = (stage: Stage): AgentState => ({
  stage,
  draft: stage === 'confirm' ? { date: istDate(PENDING.day, NOW), slot: PENDING.slot } : {},
  unknowns: 0,
  bookings: 0,
});

/** What the agent would act on, in the form of the labels. */
function meaning(u: Understanding, stage: Stage): Want {
  const got: Record<string, unknown> = {
    slot: u.slot,
    rto: u.rto,
    prepaid: u.prepaid,
    paid: u.paid,
    stop: u.stop,
    human: u.human,
    promise: u.promise,
    delivered: u.delivered,
    damaged: u.damaged,
    wrongNumber: u.wrongNumber,
  };
  if (u.date) got.day = dayOffset(u.date, NOW);
  if (stage === 'confirm') Object.assign(got, { yes: u.yes, no: u.no });
  if (stage === 'confirm' && got.day === PENDING.day) delete got.day; // only repeats what we read back
  if (stage === 'confirm' && got.slot === PENDING.slot) delete got.slot;
  if (u.question && !Object.values(got).some((x) => x || x === 0)) got.question = u.question; // a question next to a request does not change the action
  return Object.fromEntries(Object.entries(got).filter(([, x]) => x || x === 0));
}
function same(want: Want, u: Understanding, stage: Stage): boolean {
  const { noPrepaid: _, deliver: __, abuse: ___, offtopic: ____, ...w } = want,
    got = meaning(u, stage);
  if (stage === 'confirm' && w.day === PENDING.day) delete w.day;
  if (stage === 'confirm' && w.slot === PENDING.slot) delete w.slot;
  if (Object.keys(w).length > 1 || !w.question) delete w.question;
  if (!w.question) delete got.question;
  return JSON.stringify(Object.entries(w).sort()) === JSON.stringify(Object.entries(got).sort());
}

const ms: number[] = [];
let cost = 0,
  calls = 0,
  failed = 0;
async function run(set: Example[]) {
  const jobs = set.entries(),
    wrong: string[] = [];
  let rules = 0,
    both = 0;
  await Promise.all(
    Array.from({ length: 14 }, async () => {
      for (const [, [text, want, stage = 'open']] of jobs) {
        if (same(want, understand(text, 'en', '', NOW), stage)) rules++;
        const t = Date.now(),
          { u, llm } = await read(text, 'en', ndr, stateAt(stage), NOW);
        if (llm) {
          ms.push(Date.now() - t);
          calls++;
          cost += llm.costInr;
          failed += llm.reading ? 0 : 1;
        }
        if (same(want, u, stage)) both++;
        else
          wrong.push(
            `- "${text}": expected ${JSON.stringify(want)}, got ${JSON.stringify(meaning(u, stage))}${llm ? '' : ' (rules only)'}`,
          );
      }
    }),
  );
  return { n: set.length, rules, both, wrong };
}
const unseen = await run(UNSEEN),
  tuned = await run(TUNED);
ms.sort((a, b) => a - b);
const at = (q: number) => ((ms[Math.min(ms.length - 1, Math.floor(ms.length * q))] ?? 0) / 1000).toFixed(1);
const report = `# Reading check: ${config.llmModel}, real calls

Produced by \`npm run eval:reading -- --write\`. Single messages in English, Hinglish, Hindi, Tamil and Tamil in Latin letters. Correct means everything the agent acts on is right (wish, day, slot, yes or no), and nothing was added.

| Set | Rules only | Rules + LLM |
|---|---|---|
| Unseen: written after the reader was finished, first run | 36 / 46 | **42 / 46** |
| The same set now, after its misses were looked at | ${unseen.rules} / ${unseen.n} | ${unseen.both} / ${unseen.n} |
| Tuned: used while building it | ${tuned.rules} / ${tuned.n} | ${tuned.both} / ${tuned.n} |

- LLM calls: ${calls} for ${unseen.n + tuned.n} messages, failed: ${failed}. Median ${at(0.5)} s, 95th percentile ${at(0.95)} s, ₹${(cost / Math.max(1, calls)).toFixed(4)} per call.
- A wrong reading is not yet a wrong booking: everything except STOP is read back and written only after a yes.

## Wrong readings

Unseen:
${unseen.wrong.join('\n') || '- none'}

Tuned:
${tuned.wrong.join('\n') || '- none'}
`;
console.log(report);
if (process.argv.includes('--write')) writeFileSync(new URL('../docs/reading-check.md', import.meta.url), report);
