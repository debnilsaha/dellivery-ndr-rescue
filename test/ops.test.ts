import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { world } from './helpers.ts';

let w: Awaited<ReturnType<typeof world>>;
before(async () => {
  w = await world();
});
after(() => w.close());
const HOUR = 3_600_000;

test('no reply: exactly one reminder, then the desk', async () => {
  const c = await w.chat();
  const sent = async () => (await w.db.q(`SELECT 1 FROM messages WHERE conv_id = $1 AND author = 'agent'`, [c.id])).length;
  await w.svc.chase();
  assert.equal(await sent(), 1);
  w.clock.now += HOUR + 1000;
  await w.svc.chase();
  await w.svc.chase();
  assert.equal(await sent(), 2);
  assert.equal((await c.row()).status, 'active');
  w.clock.now += HOUR + 1000;
  await w.svc.chase();
  w.clock.now += 5 * HOUR;
  await w.svc.chase();
  assert.equal(await sent(), 2);
  const row = await c.row();
  assert.equal(row.status, 'needs_ops');
  assert.equal(row.outcome, 'no_reply');
});

test('human takeover: agent goes quiet, person writes and books, then hands back', async () => {
  const c = await w.chat();
  await assert.rejects(w.svc.opsMessage(c.id, { text: 'hi' }, 'asha'), /take over/);
  await w.svc.takeover(c.id, 'asha');
  assert.equal(await c.say('tomorrow morning'), '');
  await w.svc.opsMessage(c.id, { text: 'Hello, Asha here' }, 'asha');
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
  await assert.rejects(w.svc.opsMessage(c.id, { text: 'please' }, 'asha'), /opted out/);
  await assert.rejects(w.svc.ring(c.id, 'asha'), /opted out/);
  await assert.rejects(w.svc.takeover(c.id, 'asha'), /opted out/);
});

test('polling walks all pages, stores each NDR once, and contacts only fresh ones', async () => {
  const main = await w.svc.tenant('main', 'tms_main');
  const old = new Date(w.clock.now - 48 * HOUR).toISOString();
  for (let i = 0; i < 120; i++)
    w.mock.addNdr({
      awb: `DLVP${i}`,
      attempted_at: i < 3 ? new Date(w.clock.now).toISOString() : old,
      customer: { name: 'A B', phone: `90000000${String(i).padStart(2, '0')}`, preferred_language: null },
    });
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
  await c.say('tomorrow evening');
  await c.say('yes');
  const types = (await w.db.q(`SELECT type FROM events WHERE awb = $1 ORDER BY id`, [c.awb])).map((e) => e.type);
  assert.deepEqual(types, ['ndr_received', 'conversation_started', 'customer_confirmed', 'tms_write_requested', 'tms_write_done']);
});

test('the desk reads every message in English and sees how it was understood', async () => {
  const c = await w.chat({ customer: { name: 'Priya Murugan', phone: '9000000009', preferred_language: 'ta' } });
  await c.say('நாளை மாலை வாருங்கள்');
  await c.say('ஆம்');
  const m = await w.db.q(`SELECT author, text, en, heard FROM messages WHERE conv_id = $1 ORDER BY id`, [c.id]);
  assert.deepEqual(
    m.map((x) => x.author),
    ['agent', 'customer', 'agent', 'customer', 'agent'],
  );
  assert.match(m[0]!.en, /could not reach you/);
  assert.match(m[2]!.en, /Is this correct/);
  assert.match(m[4]!.en, /We will deliver/);
  assert.ok(m.filter((x) => x.author === 'agent').every((x) => /[\u0b80-\u0bff]/.test(x.text) && !/[\u0b80-\u0bff]/.test(x.en)));
  assert.deepEqual(m[1]!.heard, {
    labels: ['tomorrow (Tue, 22 Dec)', 'evening'].map((x) => m[1]!.heard.labels.find((l: string) => l.startsWith(x.slice(0, 7))) ?? x),
    by: 'rules',
  });
  assert.deepEqual(m[3]!.heard.labels, ['yes']);
});

test('hand back: the agent answers what the customer wrote meanwhile', async () => {
  const c = await w.chat();
  await w.svc.takeover(c.id, 'asha');
  assert.equal(await c.say('come tomorrow evening'), '');
  await w.svc.release(c.id, 'asha');
  const [last] = await w.db.q(`SELECT author, text FROM messages WHERE conv_id = $1 ORDER BY id DESC LIMIT 1`, [c.id]);
  assert.equal(last!.author, 'agent');
  assert.match(last!.text, /Is this correct/);
});

test("ready replies go out in the customer's language", async () => {
  const c = await w.chat({ brand: 'boAt', customer: { name: 'Ravi', phone: '9000000008', preferred_language: 'hi' } });
  await w.svc.takeover(c.id, 'asha');
  await w.svc.opsMessage(c.id, { reply: 'brand' }, 'asha');
  const [m] = await w.db.q(`SELECT text, en FROM messages WHERE conv_id = $1 AND author = 'ops'`, [c.id]);
  assert.match(m!.text, /boAt करता है/);
  assert.match(m!.en, /decided by boAt/);
  await assert.rejects(w.svc.opsMessage(c.id, { reply: 'nonsense' }, 'asha'), /unknown reply/);
});

test('safety audit: clean after real conversations, and it notices every broken rule', async () => {
  const { insights, safetyAudit } = await import('../src/insights.ts');
  const c = await w.chat(),
    s = await w.chat();
  await c.say('tomorrow evening');
  await c.say('yes');
  await s.say('STOP');
  const rows = await safetyAudit(w.db);
  assert.equal(rows.length, 6);
  for (const r of rows) assert.equal(r.broken, 0, r.rule);
  assert.ok(rows[0]!.checked >= 1 && rows[1]!.checked >= 1);
  const [k] = await w.db.q(`SELECT * FROM writes WHERE conv_id = $1`, [c.id]);
  await w.db.q(`INSERT INTO messages (conv_id, author, text) VALUES ($1, 'agent', 'one more thing: 20% off')`, [s.id]);
  await w.db.q(
    `INSERT INTO writes (id, tenant_id, awb, conv_id, action, payload, status, attempts, done_at) VALUES ('again', $1, $2, $3, 'reattempt', $4, 'done', 1, now())`,
    [k!.tenant_id, k!.awb, c.id, JSON.stringify({ ...k!.payload, note: 'other' })],
  );
  await w.db.q(
    `INSERT INTO writes (id, tenant_id, awb, conv_id, action, payload, status) VALUES ('alone', $1, $2, $3, 'rto', '{}', 'done')`,
    [k!.tenant_id, s.awb, s.id],
  );
  for (const prompt of ['call me on 9812345678', 'this is kavya speaking'])
    await w.svc.event(k!.tenant_id, c.awb, c.id, 'llm_call', { prompt });
  await w.db.q(`UPDATE shipments SET ndr = jsonb_set(ndr, '{customer,name}', '"Kavya Rao"') WHERE awb = $1`, [c.awb]);
  await w.svc.event(k!.tenant_id, c.awb, c.id, 'reminder_sent');
  await w.svc.event(k!.tenant_id, c.awb, c.id, 'reminder_sent');
  assert.deepEqual(
    (await safetyAudit(w.db)).map((r) => r.broken),
    [1, 1, 1, 2, 1, 1],
  );
  const all = await insights(w.db);
  assert.ok(all.days.length === 14 && all.reasons.length >= 1 && all.contacted >= 2);
});

test('contacted within 30 minutes: every failure since we are connected counts, also one that nobody was contacted for', async (t) => {
  const { insights } = await import('../src/insights.ts');
  const own = await world();
  t.after(() => own.close());
  const c = await own.chat(),
    [conv] = await own.db.q(`SELECT tenant_id FROM conversations WHERE id = $1`, [c.id]);
  await own.db.q(`UPDATE tenants SET created_at = now() - interval '1 day'`);
  const failed = (awb: string, ago: string) =>
    own.db.q(
      `INSERT INTO shipments (tenant_id, awb, ndr_id, ndr, brand, reason, attempted_at, optout_key) SELECT tenant_id, $2, $2, ndr, brand, reason, now() - $3::interval, $2 FROM shipments WHERE tenant_id = $1 AND awb = $4`,
      [conv!.tenant_id, awb, ago, c.awb],
    );
  await own.db.q(`UPDATE conversations SET started_at = now()`);
  await own.db.q(`UPDATE shipments SET attempted_at = now() - interval '5 minutes'`);
  await failed('BEFORE', '3 days'); // the backlog from before we came
  await failed('MISSED', '2 hours');
  await failed('JUSTNOW', '1 minute'); // still in time
  await failed('STOPPED', '2 hours'); // has said STOP: must not be contacted
  await own.db.q(`UPDATE shipments SET opted_out = true WHERE awb = 'STOPPED'`);
  const all = await insights(own.db);
  assert.deepEqual([all.fresh, all.in_30_min, all.in_30_min_pct], [2, 1, 50]);
  assert.equal(Math.round((all.median_contact_s as number) / 60), 5);
});

test('the AI has a daily limit; after it the rules carry on alone', async () => {
  const { config } = await import('../src/config.ts');
  const spent = config.llmDailyInr;
  await w.svc.event('t', 'a', null, 'llm_call', { cost_inr: spent });
  assert.equal(await (w.svc as any).llmAffordable(), false);
  await w.db.q(`UPDATE events SET at = now() - interval '25 hours' WHERE type = 'llm_call'`);
  assert.equal(await (w.svc as any).llmAffordable(), true);
});

test('living demo: customers appear, answer minutes later, and old desk cases are closed', async () => {
  const { config } = await import('../src/config.ts'),
    { simulate } = await import('../src/demo.ts');
  const demo = await world(),
    main = await demo.svc.tenant('main', 'tms_demo');
  for (const reason_code of ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'CUSTOMER_REFUSED', 'COD_NOT_READY', 'FUTURE_DELIVERY_REQUESTED'])
    for (let i = 0; i < 4; i++) await demo.svc.upsertNdr(main, demo.mock.addNdr({ awb: `DLV9${reason_code}${i}`, reason_code }));
  Object.assign(config, { demoSeed: 6 });
  demo.svc.now = Date.now;
  demo.mock.now = Date.now;
  await simulate(demo.svc, main);
  demo.mock.faults.noSandbox = true; // from here on it has to make do with parcels of the feed
  await simulate(demo.svc, main);
  await simulate(demo.svc, main);
  const state = () =>
    demo.db.q(`SELECT id, status, first_reply_at, sim, awb FROM conversations WHERE source = 'simulated' ORDER BY started_at`);
  assert.equal((await state()).length, 6);
  assert.ok(
    (await state()).every((c) => !c.first_reply_at),
    'nobody answers at once',
  );
  assert.ok(
    (await state()).some((c) => c.awb.startsWith('DLVS')),
    'some fail right now in the sandbox',
  );
  for (let i = 0; i < 6; i++) {
    await demo.db.q(`UPDATE conversations SET sim = sim || '{"due": 0}' WHERE sim IS NOT NULL`);
    await simulate(demo.svc, main);
  }
  assert.equal((await state()).filter((c) => c.first_reply_at).length, 5, 'the sixth of twelve never answers');
  assert.ok((await state()).every((c) => !c.sim));
  // A new failure from the feed: contacted automatically, then played by the demo as well.
  await demo.svc.start(
    main,
    demo.mock.addNdr({ awb: 'DLV9FRESH', customer: { name: 'Ravi', phone: '9000000007', preferred_language: 'en' } }),
    'pilot',
  );
  const fresh = async () => (await demo.db.q(`SELECT source, sim FROM conversations WHERE awb = 'DLV9FRESH'`))[0]!;
  await simulate(demo.svc, main);
  assert.equal((await fresh()).source, 'pilot', 'not at once: it could be a visitor who has just started');
  await demo.db.q(`UPDATE conversations SET started_at = now() - interval '5 minutes' WHERE awb = 'DLV9FRESH'`);
  await simulate(demo.svc, main);
  assert.equal((await fresh()).source, 'simulated');
  await demo.db.q(`UPDATE conversations SET status = 'needs_ops', last_out_at = now() - interval '3 days'`);
  await simulate(demo.svc, main);
  assert.ok((await state()).every((c) => c.status === 'closed'));
  Object.assign(config, { demoSeed: 0 });
  await demo.close();
});
