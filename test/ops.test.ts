import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './helpers.ts';

let w: Awaited<ReturnType<typeof world>>;
before(async () => { w = await world(); });
after(() => w.close());
const HOUR = 3_600_000;

test('no reply: exactly one reminder, then the desk', async () => {
  const c = await w.chat();
  const sent = async () => (await w.db.q(`SELECT 1 FROM messages WHERE conv_id = $1 AND author = 'agent'`, [c.id])).length;
  await w.svc.chase();
  assert.equal(await sent(), 1);
  w.clock.now += HOUR + 1000; await w.svc.chase(); await w.svc.chase();
  assert.equal(await sent(), 2);
  assert.equal((await c.row()).status, 'active');
  w.clock.now += HOUR + 1000; await w.svc.chase();
  w.clock.now += 5 * HOUR; await w.svc.chase();
  assert.equal(await sent(), 2);
  const row = await c.row();
  assert.equal(row.status, 'needs_ops');
  assert.equal(row.outcome, 'no_reply');
});

test('human takeover: agent goes quiet, person writes and books, then hands back', async () => {
  const c = await w.chat();
  await assert.rejects(w.svc.opsMessage(c.id, 'hi', 'asha'), /take over/);
  await w.svc.takeover(c.id, 'asha');
  assert.equal(await c.say('tomorrow morning'), '');
  await w.svc.opsMessage(c.id, 'Hello, Asha here', 'asha');
  await w.svc.opsAction(c.id, 'reattempt', { date: '2026-12-22', slot: 'morning', note: 'desk' }, 'asha');
  assert.equal(c.count('REATTEMPT_SCHEDULED'), 1);
  await assert.rejects(w.svc.opsAction(c.id, 'reattempt', { date: '2026-12-27', slot: 'morning' }, 'asha'), /cannot book/);
  await w.svc.release(c.id, 'asha');
  assert.equal((await c.row()).status, 'resolved');
  assert.match(await c.say('thanks'), /all set/);
});

test('STOP is honoured during a takeover and blocks the desk too', async () => {
  const c = await w.chat();
  await w.svc.takeover(c.id, 'asha');
  await c.say('STOP');
  assert.equal(c.tms().opted_out, true);
  await assert.rejects(w.svc.opsMessage(c.id, 'please', 'asha'), /opted out/);
  await assert.rejects(w.svc.ring(c.id, 'asha'), /opted out/);
  await assert.rejects(w.svc.takeover(c.id, 'asha'), /opted out/);
});

test('polling walks all pages, stores each NDR once, and contacts only fresh ones', async () => {
  const main = await w.svc.tenant('main', 'tms_main');
  const old = new Date(w.clock.now - 48 * HOUR).toISOString();
  for (let i = 0; i < 120; i++) w.mock.addNdr({ awb: `DLVP${i}`, attempted_at: i < 3 ? new Date(w.clock.now).toISOString() : old, customer: { name: 'A B', phone: `90000000${String(i).padStart(2, '0')}`, preferred_language: null } });
  const total = w.mock.ndrs.length;
  assert.equal((await w.svc.poll(main)).fresh, total);
  assert.deepEqual(await w.svc.poll(main), { seen: total, fresh: 0 });
  const before = w.mock.requests.length;
  w.mock.addNdr({ awb: 'DLVNEW', attempted_at: old });
  assert.equal((await w.svc.poll(main, false)).fresh, 1);
  assert.ok(w.mock.requests.length - before <= 3, 'a routine poll reads only the end of the feed');
  const convs = await w.db.q(`SELECT 1 FROM conversations WHERE tenant_id = $1 AND awb LIKE 'DLVP%'`, [main]);
  assert.equal(convs.length, 3);
});

test('on real shipments STOP covers every parcel of that phone number', async () => {
  const main = await w.svc.tenant('main', 'tms_main2');
  const phone = { name: 'Same Person', phone: '9812345678', preferred_language: 'en' };
  const [a, b] = ['DLVQ1', 'DLVQ2'].map((awb) => w.mock.addNdr({ awb, customer: phone }));
  const first = await w.svc.start(main, a!, 'pilot');
  await w.svc.receive(first.id, 'STOP');
  assert.deepEqual((await w.svc.start(main, b!, 'pilot')).messages, []);
});

test('the timeline records every step', async () => {
  const c = await w.chat();
  await c.say('tomorrow evening'); await c.say('yes');
  const types = (await w.db.q(`SELECT type FROM events WHERE awb = $1 ORDER BY id`, [c.awb])).map((e) => e.type);
  assert.deepEqual(types, ['ndr_received', 'conversation_started', 'customer_confirmed', 'tms_write_requested', 'tms_write_done']);
});
