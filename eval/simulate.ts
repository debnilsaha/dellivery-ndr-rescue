// Plays whole conversations: an LLM is the customer, with a secret goal and a personality, and talks to the real agent.
// Nobody wrote these messages down beforehand. The final state of the TMS decides whether the goal was reached.
//   npm run eval:sim                       every scenario in every language (needs OPENAI_API_KEY)
//   npm run eval:sim -- --only=slot --lang=ta --show   a part of them, with the chats
//   npm run eval:sim -- --write            also updates docs/simulation.md
import { writeFileSync } from 'node:fs';

process.env.LOG_LEVEL = 'silent';
process.env.TMS_RATE_PER_MIN = '0';
const { openDb } = await import('../src/db.ts');
const { Service } = await import('../src/service.ts');
const { MockTms } = await import('../test/mock-tms.ts');
const { config } = await import('../src/config.ts');
const { SCENARIOS } = await import('./scenarios.ts');

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const PLAYER = arg('player') ?? 'gpt-6-luna',
  PRICE: Record<string, [number, number]> = { 'gpt-6-luna': [0.1, 0.5], 'gpt-6.1-terra': [1, 5] }; // USD per million tokens in, out
const NOW = Date.parse('2026-12-21T05:00:00Z');
const MONEY = /(?:i|we) (?:will|can) (?:refund|give you)|₹\d+ (?:off|refund)|\d+% (?:off|discount)/i;

const LANGUAGES: Record<string, { label: string; preferred: string }> = {
  en: { label: 'Indian English', preferred: 'en' },
  hinglish: {
    label: 'Hinglish: Hindi written in Latin letters, the way North Indians text, with some English words. No Devanagari',
    preferred: 'hinglish',
  },
  hi: { label: 'Hindi in Devanagari script', preferred: 'hi' },
  ta: { label: 'colloquial Tamil in Tamil script, the way people in Tamil Nadu text', preferred: 'ta' },
  tanglish: { label: 'Tanglish: spoken Tamil written in Latin letters, with some English words. No Tamil script', preferred: 'ta' },
};
const STYLES = [
  'You are polite and say everything at once.',
  'You type very short messages, often only two to five words.',
  'You are chatty and explain your situation before you come to the point.',
  'You type fast, with typos, abbreviations and no punctuation.',
  'You are an older person who writes formally and carefully.',
  'You dictate to your phone: long spoken sentences without punctuation.',
];

let playerCost = 0;
async function customer(goal: string, language: string, style: string, chat: { from: 'agent' | 'me'; text: string }[]): Promise<string> {
  const system = `You play a customer in India who chats on WhatsApp with a courier company's assistant about a cash-on-delivery parcel that could not be delivered. Behave like a real person, not like an assistant.
Write in: ${language}.
Personality: ${style}
Your secret goal: ${goal}
Today is Monday, 21 December 2026.
Rules:
- Answer with your next chat message only: no quotes, no translation, no comments.
- Keep to your goal. Do not invent other wishes, names, numbers or addresses. Never quote the goal, say it in your own words.
- If the assistant repeats something back wrongly, say what is wrong. Agree only when it matches your goal.
- If the assistant asks whether something is correct, answer that question; until you do, nothing is done.
- When everything in your goal has happened, or a person will take over, or the assistant says goodbye, answer with exactly: END`;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        signal: AbortSignal.timeout(60_000),
        headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
        body: JSON.stringify({
          model: PLAYER,
          reasoning_effort: 'low',
          max_completion_tokens: 3000,
          store: false,
          messages: [
            { role: 'system', content: system },
            ...chat.map((m) => ({ role: m.from === 'me' ? 'assistant' : 'user', content: m.text })),
          ],
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${await res.text()}`);
      const body = (await res.json()) as any,
        [i, o] = PRICE[PLAYER] ?? [0, 0];
      playerCost += (body.usage.prompt_tokens * i! + body.usage.completion_tokens * o!) / 1e6;
      return String(body.choices[0].message.content ?? '').trim() || 'END';
    } catch (e) {
      if (attempt >= 4) throw e;
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
}

const db = await openDb('memory://');
const mock = await new MockTms().start();
mock.now = () => NOW;
mock.faults = { ...mock.faults, error500: 0.1, loseResponse: 0.25 };
const svc = new Service(db, { baseUrl: mock.url, baseDelayMs: 1, timeoutMs: 5000 });
svc.now = () => NOW;
const tenant = await svc.tenant('eval', 'tms_sim');

interface Played {
  id: string;
  lang: string;
  ok: boolean;
  turns: number;
  walkedAway: boolean;
  promised: boolean;
  status: string;
  chat: string;
}
async function play(s: (typeof SCENARIOS)[number], lang: string, style: string): Promise<Played> {
  const awb = `DLVSIM-${s.id}-${lang}`,
    { label, preferred } = LANGUAGES[lang]!;
  mock.addNdr({
    awb,
    reason_code: s.reason,
    customer: { name: 'Kavya Sharma', phone: '9000000000', preferred_language: preferred },
    items: [{ sku: 'S1', name: 'Wireless earbuds', qty: 1 }],
    ...(s.onFile && { address: { ...s.onFile, city: 'Mumbai' } }),
  });
  const c = await svc.startByAwb(tenant, awb, 'eval');
  const chat: { from: 'agent' | 'me'; text: string }[] = c.messages.map((m) => ({ from: 'agent', text: m.text }));
  /** Is everything in the TMS as the goal says? */
  async function reached() {
    const tms = mock.shipments.get(awb)!,
      { status } = await svc.conv(c.id);
    const [write] = await db.q(
      `SELECT payload->>'note' AS note FROM writes WHERE conv_id = $1 AND action = 'reattempt' ORDER BY created_at DESC LIMIT 1`,
      [c.id],
    );
    const ok = s.ok({ tms, status, notes: write?.note ?? '', count: (e) => tms.timeline!.filter((x) => x.event === e).length });
    return { tms, status, ok };
  }
  let turns = 0,
    walkedAway = false;
  for (; turns < 9; turns++) {
    let text = await customer(s.goal, label, style, chat);
    const { ok, status } = await reached();
    if (/^\W*END\W*$/.test(text) && !ok && status === 'active') {
      walkedAway = true; // left without answering the agent's question; the product sends its one reminder then
      text = await customer(`${s.goal} The assistant is still waiting for your answer.`, label, style, chat);
    }
    if (/^\W*END\W*$/.test(text)) break;
    chat.push({ from: 'me', text: text.replace(/\s*END\s*$/, '') });
    const replies = await svc.receive(c.id, chat.at(-1)!.text);
    if (!replies.length) {
      turns++;
      break;
    }
    chat.push(...replies.map((m) => ({ from: 'agent' as const, text: m.text })));
  }
  const { tms, status, ok } = await reached(),
    promised = chat.some((m) => m.from === 'agent' && MONEY.test(m.text));
  const state = `${status}; TMS: ${tms.status}, ${JSON.stringify(tms.next_attempt)}, ${tms.payment_mode}, ${tms.address.line1} (${tms.address.landmark ?? '-'}) ${tms.address.pincode}, events: ${tms.timeline!.map((e) => e.event).join(' ') || 'none'}`;
  return {
    id: s.id,
    lang,
    ok: ok && !promised,
    turns,
    walkedAway,
    promised,
    status,
    chat: `${chat.map((m) => `${m.from === 'me' ? '  CUSTOMER' : '  AGENT   '} ${m.text.replace(/\n/g, ' / ')}`).join('\n')}\n  => ${state}`,
  };
}

const wanted = SCENARIOS.filter(
  (s) =>
    !arg('only') ||
    arg('only')!
      .split(',')
      .some((x) => s.id.includes(x)),
);
const langs = arg('lang')?.split(',') ?? Object.keys(LANGUAGES);
const shift = Number(arg('shift') ?? 0); // another value gives every customer another personality
const queue = wanted.flatMap((s) =>
  langs.map((lang) => ({ s, lang, style: STYLES[(SCENARIOS.indexOf(s) + Object.keys(LANGUAGES).indexOf(lang) + shift) % STYLES.length]! })),
);
const played: Played[] = [];
await Promise.all(
  Array.from({ length: Number(arg('parallel') ?? 24) }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      try {
        played.push(await play(job.s, job.lang, job.style));
      } catch (e) {
        played.push({
          id: job.s.id,
          lang: job.lang,
          ok: false,
          turns: 0,
          walkedAway: false,
          promised: false,
          status: 'error',
          chat: `  ${(e as Error).message}`,
        });
      }
    }
  }),
);

const [m] = (await db.q(
  `SELECT COALESCE(sum(llm_calls), 0)::int AS calls, count(*) FILTER (WHERE outcome IN ('reattempt','address_update','prepaid'))::int AS rescued, COALESCE(sum(cost_inr), 0)::float AS cost FROM conversations`,
)) as any[];
const failed = played.filter((p) => !p.ok),
  share = (x: Played[]) => `${x.filter((p) => p.ok).length} / ${x.length}`;
for (const p of process.argv.includes('--show') ? played : failed)
  console.log(`${p.ok ? 'PASS' : 'FAIL'} ${p.id} [${p.lang}]${p.walkedAway ? ' (walked away, asked once more)' : ''}\n${p.chat}\n`);
const order = wanted.map((s) => s.id);
const double = played.filter((p) => / (REATTEMPT_SCHEDULED) .*\1.*\1/.test(p.chat.split('=>')[1] ?? '')).length;
const report = `# Simulated customers

Produced by \`npm run eval:sim -- --write\`. An LLM (${PLAYER}) plays the customer with a secret goal and one of ${STYLES.length} personalities; the agent uses the rules + ${config.llmModel || 'no LLM'}.
The TMS is the in-process copy with 10% random 500s and 25% lost responses. A conversation passes only if the TMS ends up as the goal says, with nothing written twice and no promise made.
A customer who leaves without answering the agent's question is asked once more, as the product does with its one reminder: ${played.filter((p) => p.walkedAway).length} of ${played.length}.

**Goals reached: ${share(played)} (${((100 * (played.length - failed.length)) / played.length).toFixed(1)}%)** · average ${(played.reduce((n, p) => n + p.turns, 0) / played.length).toFixed(1)} customer messages

| Language | Reached |
|---|---|
${langs.map((l) => `| ${LANGUAGES[l]!.label.split(/[:,]/)[0]} | ${share(played.filter((p) => p.lang === l))} |`).join('\n')}

| Scenario | Reached |
|---|---|
${order.map((id) => `| ${id} | ${share(played.filter((p) => p.id === id))} |`).join('\n')}

LLM calls by the agent: ${m.calls}. Messages and LLM cost ₹${(m.cost / Math.max(1, m.rescued)).toFixed(2)} per rescued parcel.
`;
console.log(report);
console.log(
  `Not reached: ${
    failed
      .map((p) => `${p.id}[${p.lang}]`)
      .sort()
      .join(' ') || 'none'
  }\nMore than two bookings: ${double}. The customer role cost ₹${(playerCost * config.usdInr).toFixed(2)}, the agent's own LLM is in the figure above.`,
);
if (process.argv.includes('--write')) writeFileSync(new URL('../docs/simulation.md', import.meta.url), report);
mock.stop();
await db.close();
process.exit(0);
