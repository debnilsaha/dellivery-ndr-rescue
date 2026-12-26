import './env.ts';
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { sharedBudget } from '../src/budget.ts';
import { metrics } from '../src/insights.ts';
import { Service } from '../src/service.ts';
import { Tms, TmsError } from '../src/tms.ts';
import { world } from './helpers.ts';

let w: Awaited<ReturnType<typeof world>>;
before(async () => {
  w = await world();
});
after(() => w.close());
const reset = () => {
  w.mock.faults = { error500: 0, loseResponse: 0, lostAs: 'drop', rateLimit: Infinity, down: false };
};

for (const lostAs of ['drop', '500'] as const) {
  test(`lost responses (${lostAs}) plus random 500s never double-book, over 40 shipments`, async () => {
    const chats = await Promise.all(Array.from({ length: 40 }, () => w.chat()));
    w.mock.faults = { error500: 0.15, loseResponse: 0.4, lostAs, rateLimit: Infinity, down: false };
    await Promise.all(
      chats.map(async (c) => {
        await c.say('tomorrow evening');
        await c.say('yes');
      }),
    );
    reset();
    await w.db.q(`UPDATE writes SET created_at = now() - interval '1 minute' WHERE status = 'pending'`);
    for (let i = 0; i < 4; i++) await w.svc.drainOutbox();
    for (const c of chats) assert.equal(c.count('REATTEMPT_SCHEDULED'), 1, c.awb);
  });
}

test('TMS down at confirmation: customer is told the truth, the outbox finishes the job with the same key', async () => {
  const c = await w.chat();
  await c.say('tomorrow evening');
  w.mock.faults.down = true;
  const r = await c.say('yes');
  assert.match(r, /system is slow/);
  assert.doesNotMatch(r, /Done/);
  assert.equal(c.count('REATTEMPT_SCHEDULED'), 0);
  const before = await metrics(w.db);
  assert.ok(
    before.outcomes.some((o: any) => o.outcome === 'awaiting_tms'),
    'not shown as booked yet',
  );
  reset();
  await w.db.q(`UPDATE writes SET created_at = now() - interval '1 minute' WHERE status = 'pending'`);
  await w.svc.drainOutbox();
  await w.svc.drainOutbox();
  assert.equal(c.count('REATTEMPT_SCHEDULED'), 1);
  const after = await metrics(w.db);
  assert.equal(after.rescued, before.rescued + 1, 'counts as rescued only once the TMS has it');
  assert.equal(after.resolved, before.resolved + 1);
  const last = (await w.db.q(`SELECT text FROM messages WHERE conv_id = $1 ORDER BY id DESC LIMIT 1`, [c.id]))[0]!;
  assert.match(last.text, /We will deliver/);
});

test('a long outage: the desk is alerted, retries slow down but never stop, and the alert clears by itself', async () => {
  const c = await w.chat();
  await c.say('tomorrow evening');
  w.mock.faults.down = true;
  await c.say('yes');
  const age = (minutes: number, attempts: number) =>
    w.db.q(`UPDATE writes SET created_at = now() - $2 * interval '1 minute', attempts = $3 WHERE conv_id = $1`, [c.id, minutes, attempts]);
  const attempts = async () => (await w.db.q(`SELECT attempts FROM writes WHERE conv_id = $1`, [c.id]))[0]!.attempts;
  await age(9, 9);
  await w.svc.drainOutbox();
  assert.equal(await attempts(), 10);
  assert.equal((await c.row()).status, 'needs_ops');
  assert.match((await c.row()).attention, /still retrying/);
  await w.svc.drainOutbox();
  assert.equal(await attempts(), 10, 'waits 10 minutes between later tries');
  await age(24 * 60, 60);
  reset();
  await w.svc.drainOutbox();
  assert.equal(c.count('REATTEMPT_SCHEDULED'), 1, 'still delivered after a day');
  assert.equal((await c.row()).attention, null);
  assert.equal((await c.row()).status, 'resolved');
});

test('an unsent booking is dropped when the customer decides otherwise', async () => {
  const c = await w.chat();
  await c.say('tomorrow evening');
  w.mock.faults.down = true;
  await c.say('yes');
  reset();
  await c.say('I do not want it any more, return it');
  await c.say('yes');
  await w.db.q(`UPDATE writes SET created_at = now() - interval '1 minute' WHERE status = 'pending'`);
  await w.svc.drainOutbox();
  assert.equal(c.tms().status, 'RTO_CONFIRMED');
  assert.equal(c.count('REATTEMPT_SCHEDULED'), 0);
});

test('STOP works while the TMS is down, and reaches the TMS later', async () => {
  const c = await w.chat();
  w.mock.faults.down = true;
  assert.match(await c.say('STOP'), /will not message/);
  assert.equal(await c.say('hi'), '');
  reset();
  await w.db.q(`UPDATE writes SET created_at = now() - interval '1 minute' WHERE status = 'pending'`);
  await w.svc.drainOutbox();
  assert.equal(c.tms().opted_out, true);
});

test('429 is waited out using Retry-After; 4xx is not retried', async () => {
  const awb = w.mock.addNdr({ awb: 'DLVRATE' }).awb;
  const tms = new Tms('tms_rate', { baseUrl: w.mock.url, baseDelayMs: 2 });
  w.mock.faults.rateLimit = 5;
  const results = await Promise.all(Array.from({ length: 8 }, () => tms.getShipment(awb)));
  assert.equal(results.length, 8);
  reset();
  const before = w.mock.requests.length;
  await assert.rejects(tms.getShipment('NOPE'), (e) => e instanceof TmsError && e.status === 404 && e.definite);
  assert.equal(w.mock.requests.length, before + 1);
});

test('the request budget is shared by all instances, and background work leaves room for customers', async () => {
  const a = sharedBudget(w.db, 'k', 6),
    b = sharedBudget(w.db, 'k', 6);
  const taken: string[] = [];
  const take = (who: string, budget: typeof a, urgent: boolean) => void budget.take(urgent).then(() => taken.push(who));
  for (let i = 0; i < 5; i++) {
    take('poll', a, false);
    take('poll', b, false);
  }
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(taken.length, 4, 'background work gets 2/3 of 6');
  for (let i = 0; i < 3; i++) take('customer', i % 2 ? a : b, true);
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(taken.slice(4), ['customer', 'customer'], 'six in total, whichever instance asked');
  await sharedBudget(w.db, 'other', 6).take(true); // another key is not affected
  // After a minute there is room again; a 429 stops everybody.
  await w.db.q(`UPDATE tms_budget SET sent = ARRAY(SELECT x - interval '1 minute' FROM unnest(sent) x) WHERE key = 'k'`);
  await b.pause(60_000);
  await new Promise((r) => setTimeout(r, 1300));
  assert.equal(taken.length, 6);
  await w.db.q(`UPDATE tms_budget SET paused_until = now() WHERE key = 'k'`);
  await new Promise((r) => setTimeout(r, 1300));
  assert.ok(taken.filter((x) => x === 'customer').length === 3, 'the waiting customer goes');
  while (taken.length < 13) {
    await w.db.q(`DELETE FROM tms_budget WHERE key = 'k'`);
    await new Promise((r) => setTimeout(r, 200));
  } // let the others finish
});
test('errors may cost a customer only so much time, then the outbox takes over', async () => {
  w.mock.faults.down = true;
  const before = w.mock.requests.length;
  await assert.rejects(new Tms('k', { baseUrl: w.mock.url, baseDelayMs: 30, patienceMs: 50, maxAttempts: 6 }).getShipment('X'));
  assert.ok(w.mock.requests.length - before <= 3);
  reset();
});
test('every TMS write carries an idempotency key', async () => {
  const c = await w.chat();
  await c.say('tomorrow evening');
  await c.say('yes');
  assert.ok(w.mock.requests.filter((r) => r.method === 'POST').every((r) => r.key));
});

test('two app instances on one database: a double "yes" still books once', async () => {
  const w = await world();
  const other = new Service(w.db, { baseUrl: w.mock.url, baseDelayMs: 2, timeoutMs: 2000 });
  other.now = w.svc.now;
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      const c = await w.chat({ reason_code: 'CUSTOMER_NOT_REACHABLE' });
      await c.say('tomorrow evening');
      const [a, b] = await Promise.all([w.svc.receive(c.id, 'yes'), other.receive(c.id, 'yes')]);
      assert.equal(c.count('REATTEMPT_SCHEDULED'), 1);
      assert.ok(a.length + b.length >= 1);
      assert.equal((await w.db.q(`SELECT 1 FROM writes WHERE conv_id = $1`, [c.id])).length, 1);
    }),
  );
  assert.equal((await w.db.q('SELECT 1 FROM leases')).length, 0, 'every lease is given back');
  await w.close();
});
test('a lease left by a crashed instance expires; a held one is respected', async () => {
  const w = await world();
  await w.db.q(`INSERT INTO leases VALUES ('dead', 'x', now() - interval '1 second'), ('held', 'x', now() + interval '1 minute')`);
  assert.equal(await w.svc.lease('dead', async () => 'ran', false), 'ran');
  assert.equal(await w.svc.lease('held', async () => 'ran', false), null);
  await w.close();
});
