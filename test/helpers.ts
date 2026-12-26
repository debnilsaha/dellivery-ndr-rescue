import { after } from 'node:test';
process.env.LOG_LEVEL = 'silent';
process.env.TMS_RATE_PER_MIN = '0';
const { openDb } = await import('../src/db.ts');
const { Service } = await import('../src/service.ts');
const { MockTms } = await import('./mock-tms.ts');
import type { Db } from '../src/db.ts';
import type { Ndr } from '../src/types.ts';

export const MONDAY = Date.parse('2026-12-21T05:00:00Z'); // Mon 10:30 IST: +1, +2, +3 are all bookable
/** Starting a database takes a second, so the tests of one file share one. It is emptied after each test. */
const free: Db[] = [];
async function empty(db: Db) {
  const tables = await db.q(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'settings'`);
  await db.q(`TRUNCATE ${tables.map((t) => t.tablename).join(', ')}`);
  await db.q(`DELETE FROM settings WHERE key <> 'schema'`);
  free.push(db);
}
after(() => Promise.all(free.splice(0).map((db) => db.close())));
/** Embedded Postgres by default; set TEST_DATABASE_URL (a server where we may create databases) to test the pg driver. */
async function testDb() {
  const server = process.env.TEST_DATABASE_URL;
  if (free.length) return free.pop()!;
  if (!server) return openDb('memory://');
  const { default: pg } = await import('pg');
  const name = `ndr_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
  const admin = new pg.Client(server);
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  return openDb(Object.assign(new URL(server), { pathname: '/' + name }).href);
}
export async function world(now = MONDAY) {
  const db = await testDb();
  const mock = await new MockTms().start();
  const svc = new Service(db, { baseUrl: mock.url, baseDelayMs: 2, timeoutMs: 2000 });
  const clock = { now };
  svc.now = mock.now = () => clock.now;
  const tenant = await svc.tenant('eval', 'tms_test');
  let n = 0;
  return {
    db, mock, svc, clock, tenant,
    async chat(over: Partial<Ndr> = {}) {
      const awb = over.awb ?? `DLV${++n}`;
      mock.addNdr({ ...over, awb });
      const c = await svc.startByAwb(tenant, awb, 'eval');
      const all: string[] = c.messages.map((m) => m.text);
      return {
        id: c.id, awb, opening: all[0] ?? '',
        say: async (text: string) => { const r = (await svc.receive(c.id, text)).map((m) => m.text).join('\n'); all.push(r); return r; },
        tms: () => mock.shipments.get(awb)!,
        count: (event: string) => mock.events(awb, event).length,
        row: async () => svc.conv(c.id),
      };
    },
    close: async () => { mock.stop(); await empty(db); },
  };
}
