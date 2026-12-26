// Customers who stay silent: one reminder, one voice call if their chat is open, then the desk. And never at night.

import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { MONDAY, world } from './helpers.ts';

const { awake } = await import('../src/followup.ts');

const w = await world();
after(() => w.close());
const HOUR = 3_600_000,
  SECOND = 1000;
const ist = (s: string) => Date.parse(`2026-12-21T${s}:00+05:30`);
const events = async (id: string) =>
  (await w.db.q(`SELECT type FROM events WHERE conv_id = $1 ORDER BY id`, [id]))
    .map((e) => e.type as string)
    .filter((t) => /reminder|voice|handed/.test(t));
/** What the open chat page does every few seconds. */
const look = async (id: string) => {
  const { next } = await w.svc.seen(await w.svc.conv(id));
  return next && { step: next.step, in_s: Math.round((next.at - w.clock.now) / SECOND) };
};
const at = (t: number) => {
  w.clock.now = t;
};

test('night: reminders and calls wait until 8:00', () => {
  assert.equal(awake(ist('20:59')), ist('20:59'));
  assert.equal(awake(ist('21:00')), ist('08:00') + 24 * HOUR);
  assert.equal(awake(ist('02:30')), ist('08:00'));
  assert.equal(awake(ist('08:00')), ist('08:00'));
});

test('silent customer with the chat open: reminder, call, desk; each only once', async () => {
  at(MONDAY);
  const c = await w.chat();
  assert.deepEqual(await look(c.id), { step: 'reminder', in_s: 3600 });
  w.clock.now += HOUR;
  await look(c.id);
  assert.deepEqual(await events(c.id), ['reminder_sent']);
  w.clock.now += HOUR;
  await look(c.id);
  assert.equal((await c.row()).call_state, 'ringing');
  await w.svc.chase(); // the scheduler comes by while it rings
  assert.equal((await c.row()).status, 'active');
  w.clock.now += 61 * SECOND;
  await w.svc.chase();
  await w.svc.chase();
  const row = await c.row();
  assert.deepEqual(
    [row.status, row.outcome, row.attention, row.call_state],
    ['needs_ops', 'no_reply', 'No reply to one reminder and one call', null],
  );
  assert.deepEqual(await events(c.id), ['reminder_sent', 'voice_call_ringing', 'voice_call_missed', 'handed_to_ops']);
});

test('the call is answered: the same agent goes on by voice, and nothing else is sent', async () => {
  at(MONDAY);
  const c = await w.chat({ customer: { name: 'Priya Murugan', phone: '9000000001', preferred_language: 'ta' } });
  w.clock.now += HOUR;
  await look(c.id);
  w.clock.now += HOUR;
  await look(c.id);
  const said = await w.svc.callEvent(c.id, 'answer');
  assert.match(said!, /Priya.*எப்போது/s, 'says who is calling and asks the open question, in Tamil');
  assert.match((await w.svc.receive(c.id, 'நாளை மாலை', 'voice'))[0]!.text, /சரியா/);
  await w.svc.receive(c.id, 'ஆம்', 'voice');
  await w.svc.callEvent(c.id, 'end');
  assert.deepEqual(c.tms().next_attempt, { date: '2026-12-22', slot: 'evening' });
  w.clock.now += 5 * HOUR;
  await w.svc.chase();
  assert.deepEqual(await events(c.id), ['reminder_sent', 'voice_call_ringing', 'voice_call_answered', 'voice_call_ended']);
  const spoken = await w.db.q(`SELECT 1 FROM messages WHERE conv_id = $1 AND channel = 'voice'`, [c.id]);
  assert.equal(spoken.length, 5, 'the call is part of the transcript');
});

test('no call when the chat is closed or the brand does not want calls: straight to the desk', async () => {
  at(MONDAY);
  const closed = await w.chat(),
    off = await w.chat({ brand: 'Quiet Co' });
  await w.svc.saveBrand('Quiet Co', { tone: 'friendly', languages: ['en'], allowed_actions: ['reattempt'] });
  w.clock.now += HOUR;
  await w.svc.chase();
  w.clock.now += HOUR;
  await look(off.id);
  await w.svc.chase();
  for (const c of [closed, off]) assert.deepEqual(await events(c.id), ['reminder_sent', 'handed_to_ops']);
  await assert.rejects(w.svc.ring(off.id, 'asha'), /switched off/);
});

test('page closed during a live call: the call ends by itself', async () => {
  at(MONDAY);
  const c = await w.chat();
  await look(c.id);
  await w.svc.ring(c.id, 'asha');
  await w.svc.callEvent(c.id, 'answer');
  w.clock.now += 60 * SECOND;
  await look(c.id);
  await w.svc.chase();
  assert.equal((await c.row()).call_state, 'live', 'still talking');
  w.clock.now += 95 * SECOND;
  await w.svc.chase();
  assert.equal((await c.row()).call_state, null);
});

test('"Try it" with a silent customer: the same steps in seconds, at any hour', async () => {
  at(ist('23:30'));
  const ndr = w.mock.addNdr({ awb: 'DLVFAST' }),
    { id } = await w.svc.start(w.tenant, ndr, 'demo', undefined, true);
  assert.deepEqual(await look(id), { step: 'reminder', in_s: 20 });
  w.clock.now += 20 * SECOND;
  assert.deepEqual(await look(id), { step: 'call', in_s: 20 });
  w.clock.now += 20 * SECOND;
  assert.deepEqual(await look(id), { step: 'call_over', in_s: 25 });
  w.clock.now += 25 * SECOND;
  assert.equal(await look(id), null);
  assert.equal((await w.svc.conv(id)).status, 'needs_ops');
});
