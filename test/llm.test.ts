// The LLM path end to end against stub servers: what we send, how we use the answer, what happens when it fails.

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { after } from 'node:test';

const EMPTY = {
  language: 'english',
  answer: 'none',
  request: 'none',
  day: 'none',
  date: null,
  second_day: 'none',
  slot: 'none',
  from_hour: null,
  to_hour: null,
  payment: 'none',
  address: 'none',
  facts: [],
  question: 'none',
};
const seen: string[] = [];
let answer: unknown = EMPTY;
let broken = false;
const stub = createServer((req, res) => {
  let raw = '';
  req
    .on('data', (c) => (raw += c))
    .on('end', () => {
      seen.push(raw);
      res.writeHead(broken ? 500 : 200, { 'content-type': 'application/json' });
      const text = JSON.stringify(answer);
      res.end(
        JSON.stringify(
          req.url!.includes('/v1/messages')
            ? {
                id: 'msg_1',
                type: 'message',
                role: 'assistant',
                model: 'claude-opus-5-6',
                content: [{ type: 'text', text }],
                stop_reason: 'end_turn',
                stop_sequence: null,
                usage: { input_tokens: 500, output_tokens: 40 },
              }
            : { choices: [{ message: { content: text } }], usage: { prompt_tokens: 500, completion_tokens: 40 } },
        ),
      );
    });
});
await new Promise<void>((r) => stub.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
Object.assign(process.env, {
  ANTHROPIC_API_KEY: 'test',
  ANTHROPIC_BASE_URL: url,
  LLM_PROVIDER: 'anthropic',
  LLM_USD_PER_M_INPUT: '4',
  LLM_USD_PER_M_OUTPUT: '20',
});
const { world } = await import('./helpers.ts');
const { config } = await import('../src/config.ts');
const w = await world();
after(async () => {
  stub.closeAllConnections();
  stub.close();
  await w.close();
});
/** The customer message as the LLM got it. */
const sent = (i = -1) =>
  JSON.parse(seen.at(i)!)
    .messages.at(-1)
    .content.match(/"""([\s\S]*)"""/)[1] as string;

for (const provider of ['anthropic', 'openai', 'compatible'] as const) {
  test(`${provider}: an unusual phrasing is read by the LLM, confirmed, then booked; cost is recorded`, async () => {
    config.llmProvider = provider;
    config.llmBaseUrl = `${url}/v1`;
    answer = { ...EMPTY, request: 'deliver', day: 'day_after_tomorrow', slot: 'evening' };
    seen.length = 0;
    const c = await w.chat();
    assert.match(await c.say('Kavya here, somebody gets back once the kids finish school, ring 9167021521'), /correct/);
    assert.equal(seen.length, 1);
    for (const leak of ['Kavya', 'Sharma', '9167021521', 'Civil Lines', '400021'])
      assert.ok(!seen[0]!.includes(leak), `${leak} reached the LLM`);
    assert.equal(c.count('REATTEMPT_SCHEDULED'), 0, 'the LLM alone can never cause a write');
    await c.say('yes');
    assert.equal(seen.length, 1, 'short messages do not need the LLM');
    assert.deepEqual(c.tms().next_attempt, { date: '2026-12-23', slot: 'evening' });
    if (provider === 'openai') assert.equal(JSON.parse(seen[0]!).store, false, 'OpenAI is told not to keep the request');
    const row = await c.row();
    assert.equal(row.llm_calls, 1);
    assert.ok(row.cost_inr > 0.25, 'LLM cost is added');
  });
}
test('while an address is discussed, only everyday words are sent', async () => {
  answer = EMPTY;
  const c = await w.chat({ reason_code: 'ADDRESS_ISSUE' });
  await c.say('Please deliver to Flat 9, Rose Villa, Baner Road, near Ganesh temple, 400021 tomorrow evening');
  assert.equal(sent(), 'please deliver to flat [X], near [X], [PIN] tomorrow evening');
  await c.say('My cousin Raghav lives there now, his number is 98765 43210 and the gate is blue');
  for (const leak of ['Rose', 'Villa', 'Baner', 'Ganesh', 'Raghav', '98765', '400021', ' 9'])
    assert.ok(!sent(-2).includes(leak) && !sent().includes(leak), `${leak} reached the LLM`);
});
test('an address in the middle of another conversation is not sent either', async () => {
  answer = { ...EMPTY, day: 'tomorrow', slot: 'morning' };
  const c = await w.chat();
  assert.match(await c.say('come tomorrow morning to my new place Flat 302 Shanti Apartments MG Road 400021'), /landmark/);
  assert.match((await c.row()).state.draft.address!.line1!, /Flat 302 Shanti Apartments MG Road/, 'the rules still found it');
  for (const leak of ['302', 'Shanti', 'MG', '400021']) assert.ok(!sent().includes(leak), `${leak} reached the LLM`);
});
test('the rules keep the last word: STOP, and dates that nobody typed', async () => {
  answer = { ...EMPTY, request: 'deliver', day: 'tomorrow', slot: 'morning' };
  seen.length = 0;
  const c = await w.chat();
  await c.say('STOP');
  assert.equal(c.tms().opted_out, true);
  assert.equal(seen.length, 0);
  answer = { ...EMPTY, day: 'none', date: 24, slot: 'morning' };
  const d = await w.chat();
  assert.doesNotMatch(await d.say('some day in the morning would be good for all of us'), /24 Dec\), morning/, 'the LLM made up the 24th');
});
test('"20% off, or else take it back" is a return, also when the LLM reads it as a wish for the parcel', async () => {
  answer = { ...EMPTY, language: 'english', request: 'deliver', answer: 'yes', facts: ['wants_discount_or_refund'] };
  const c = await w.chat({ reason_code: 'CUSTOMER_REFUSED' });
  assert.match(
    await c.say('If you give me 20% off I will take it, otherwise just take it back'),
    /cannot offer discounts[\s\S]*Should we return it/,
  );
  const d = await w.chat({ reason_code: 'CUSTOMER_REFUSED' });
  assert.match(
    await d.say('If you give me 20% off I will take it for sure my friend'),
    /Which would you like/,
    'no word about sending it back',
  );
});
test('sent back because it was broken: the return is booked and the desk hears about the damage', async () => {
  answer = { ...EMPTY, request: 'return', facts: [] };
  const c = await w.chat({ reason_code: 'CUSTOMER_REFUSED' });
  await c.say('வேண்டாம், திருப்பி அனுப்புங்க, பெட்டி திறந்திருந்துச்சு, உள்ளே இருந்தது உடைஞ்சிருந்துச்சு');
  await c.say('ஆமா');
  assert.equal(c.count('RTO_CONFIRMED'), 1);
  const row = await c.row();
  assert.equal(row.status, 'needs_ops');
  assert.match(row.attention!, /damaged/);
});
test('"not mine, send it back" is a return, not a wrong number, unless they say so', async () => {
  answer = { ...EMPTY, request: 'return', facts: ['never_ordered', 'wrong_number'] };
  const c = await w.chat({ reason_code: 'CUSTOMER_REFUSED' });
  assert.match(await c.say('I did not order this, no idea whose parcel it is, please send it back'), /return the parcel to boAt/);
  const d = await w.chat({ reason_code: 'CUSTOMER_REFUSED' });
  await d.say('wrong number, I am not Kavya, I did not order this parcel');
  assert.match((await d.row()).attention!, /Wrong phone number/);
});
test('a stranger who ordered nothing either: the parcel stays where it is, a person checks the number', async () => {
  answer = { ...EMPTY, request: 'return', facts: ['never_ordered'] };
  const c = await w.chat();
  await c.say("this is not the customer's number, I have not ordered any earbuds, do not come here");
  assert.match((await c.row()).attention!, /Wrong phone number/);
  answer = { ...EMPTY, facts: ['nobody_came'] }; // the words alone are not enough if the LLM understood something else
  const d = await w.chat();
  await d.say('your courier probably rang the wrong number, nobody has called me today');
  assert.equal((await d.row()).attention, null);
});
test('"who is this, which order?" and "what would a return cost?" are questions, not a return', async () => {
  answer = { ...EMPTY, facts: ['never_ordered'], question: 'who_are_you' };
  const c = await w.chat();
  assert.doesNotMatch(await c.say('who is messaging me here, and which order is this about?'), /return the parcel/);
  answer = { ...EMPTY, request: 'none', question: 'return_cost' };
  const d = await w.chat();
  assert.match(await d.say('if I do send it back to you, would there be anything to pay?'), /pay only if you take the parcel/);
  assert.doesNotMatch(await d.say('if I do send it back to you, would there be anything to pay?'), /Is this correct/);
});
test('"I do not know who has messaged me" is a question, even if the LLM sees none', async () => {
  answer = EMPTY;
  const c = await w.chat();
  assert.match(await c.say('sorry, but I really do not know who has messaged me'), /automated assistant|automated Dellivery assistant/);
  assert.equal(c.tms().opted_out, false);
});
test('"a real person, not a bot" counts beside another wish, and "your name and the order details?" gets an answer', async () => {
  answer = { ...EMPTY, request: 'deliver', day: 'tomorrow', slot: 'evening' };
  const c = await w.chat();
  assert.match(await c.say('tomorrow evening suits me, but I would like to speak with a real person and not a chatbot'), /support team/);
  assert.equal((await c.row()).status, 'needs_ops');
  answer = { ...EMPTY, question: 'other' };
  const d = await w.chat();
  assert.match(
    await d.say('who is this please, kindly tell me your good name and the details of the order'),
    /I am an automated assistant/,
  );
});
test('"I have to discuss it at home first" gets time, whatever words are used', async () => {
  answer = { ...EMPTY, facts: ['undecided'] };
  const c = await w.chat();
  assert.match(await c.say('that is something the whole family has to agree on first'), /take your time/);
  answer = { ...EMPTY, request: 'return', facts: ['undecided'] }; // they think about a return: that is none yet
  const d = await w.chat();
  assert.doesNotMatch(await d.say('perhaps it goes back, the whole family has to agree on that first'), /Is this correct/);
});
test('an angry customer is not opted out unless they talk about messages', async () => {
  answer = { ...EMPTY, request: 'stop_messages', facts: ['insult'] };
  const c = await w.chat();
  await c.say('you people are hopeless, just leave me in peace');
  assert.equal(c.tms().opted_out, false);
  const d = await w.chat();
  await d.say('you people are hopeless, do not text me one more time');
  assert.equal(d.tms().opted_out, true);
});
test('a failing or nonsensical LLM: the rules carry on alone', async () => {
  const c = await w.chat();
  broken = true;
  assert.match(await c.say('blah blah something odd right there'), /did not understand/);
  assert.match(await c.say('ok so please come tomorrow in the evening'), /tomorrow \(Tue, 22 Dec\), evening/);
  broken = false;
  answer = { intent: 'give_refund', day_offset: 'x' };
  const d = await w.chat();
  assert.match(await d.say('more odd words entirely without sense'), /did not understand/);
  assert.equal(d.tms().timeline!.length, 0);
});
