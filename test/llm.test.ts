// The LLM path end to end against stub servers: what we send, how we use the answer, what happens when it fails.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

const seen: string[] = [];
let answer: unknown = {};
let broken = false;
const stub = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c)).on('end', () => {
    seen.push(raw);
    res.writeHead(broken ? 500 : 200, { 'content-type': 'application/json' });
    const text = JSON.stringify(answer);
    res.end(JSON.stringify(req.url!.includes('/v1/messages')
      ? { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 500, output_tokens: 40 } }
      : { choices: [{ message: { content: text } }], usage: { prompt_tokens: 500, completion_tokens: 40 } }));
  });
});
await new Promise<void>((r) => stub.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
Object.assign(process.env, { ANTHROPIC_API_KEY: 'test', ANTHROPIC_BASE_URL: url, LLM_PROVIDER: 'anthropic', LLM_USD_PER_M_INPUT: '4', LLM_USD_PER_M_OUTPUT: '20' });
const { world } = await import('./helpers.ts');
const { config } = await import('../src/config.ts');
const w = await world();
after(async () => { stub.closeAllConnections(); stub.close(); await w.close(); });

for (const provider of ['anthropic', 'openai', 'compatible'] as const) {
  test(`${provider}: an unusual phrasing is read by the LLM, confirmed, then booked; cost is recorded`, async () => {
    config.llmProvider = provider;
    config.llmBaseUrl = `${url}/v1`;
    answer = { intent: 'reschedule', day_offset: 2, slot: 'evening' };
    seen.length = 0;
    const c = await w.chat();
    assert.match(await c.say('Kavya here, somebody gets back once the kids finish school, ring 9167021521'), /correct/);
    assert.equal(seen.length, 1);
    for (const leak of ['Kavya', 'Sharma', '9167021521', 'Civil Lines', '400021']) assert.ok(!seen[0]!.includes(leak), `${leak} reached the LLM`);
    assert.equal(c.count('REATTEMPT_SCHEDULED'), 0, 'the LLM alone can never cause a write');
    await c.say('yes');
    assert.deepEqual(c.tms().next_attempt, { date: '2026-12-23', slot: 'evening' });
    if (provider === 'openai') assert.equal(JSON.parse(seen[0]!).store, false, 'OpenAI is told not to keep the request');
    const row = await c.row();
    assert.equal(row.llm_calls, 1);
    assert.ok(row.cost_inr > 0.25, 'LLM cost is added');
  });
}
test('address text is never sent, whatever the state', async () => {
  seen.length = 0;
  const c = await w.chat({ reason_code: 'ADDRESS_ISSUE' });
  for (const text of ['Blue gate beside the old well', 'behind Ganesh temple', 'Flat 9, Rose Villa, 400021', 'qwerty zxcv']) await c.say(text);
  assert.equal(seen.length, 0);
});
test('a failing or nonsensical LLM falls back to asking again', async () => {
  const c = await w.chat();
  broken = true;
  assert.match(await c.say('blah blah something odd'), /did not understand/);
  broken = false;
  answer = { intent: 'give_refund', day_offset: 'x' };
  assert.match(await c.say('more odd words entirely'), /did not understand/);
  assert.equal(c.tms().timeline!.length, 0);
});
