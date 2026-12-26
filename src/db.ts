// Postgres everywhere: a real server when DATABASE_URL is set, embedded Postgres (PGlite) otherwise.
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { attachDatabasePool } from '@vercel/functions';
import { config } from './config.ts';

export type Row = Record<string, any>;
export interface Db {
  q<T extends Row = Row>(sql: string, params?: unknown[]): Promise<T[]>;
  close(): Promise<void>;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, key_hash TEXT UNIQUE NOT NULL, key_enc TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS shipments (
  tenant_id TEXT NOT NULL REFERENCES tenants(id), awb TEXT NOT NULL, ndr_id TEXT NOT NULL, ndr JSONB NOT NULL,
  brand TEXT NOT NULL, reason TEXT NOT NULL, attempted_at TIMESTAMPTZ NOT NULL,
  opted_out BOOLEAN NOT NULL DEFAULT false, optout_key TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, awb));
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, awb TEXT NOT NULL, source TEXT NOT NULL,
  brand TEXT NOT NULL, reason TEXT NOT NULL, lang TEXT NOT NULL, status TEXT NOT NULL, state JSONB NOT NULL,
  outcome TEXT, outcome_detail JSONB, attention TEXT, taken_by TEXT, chat_token TEXT UNIQUE NOT NULL, call_state TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(), first_reply_at TIMESTAMPTZ, last_in_at TIMESTAMPTZ, last_out_at TIMESTAMPTZ,
  reminded_at TIMESTAMPTZ, resolved_at TIMESTAMPTZ, cost_inr DOUBLE PRECISION NOT NULL DEFAULT 0, llm_calls INT NOT NULL DEFAULT 0,
  FOREIGN KEY (tenant_id, awb) REFERENCES shipments(tenant_id, awb));
CREATE INDEX IF NOT EXISTS conversations_awb ON conversations (tenant_id, awb);
CREATE INDEX IF NOT EXISTS conversations_status ON conversations (status, started_at DESC);
CREATE TABLE IF NOT EXISTS messages (
  id BIGSERIAL PRIMARY KEY, conv_id TEXT NOT NULL REFERENCES conversations(id), author TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'chat', text TEXT NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS messages_conv ON messages (conv_id, id);
CREATE TABLE IF NOT EXISTS events (
  id BIGSERIAL PRIMARY KEY, tenant_id TEXT NOT NULL, awb TEXT NOT NULL, conv_id TEXT, type TEXT NOT NULL,
  detail JSONB NOT NULL DEFAULT '{}', at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS events_awb ON events (tenant_id, awb, id);
-- Outbox: every TMS write is stored here with its Idempotency-Key BEFORE it is sent.
CREATE TABLE IF NOT EXISTS writes (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, awb TEXT NOT NULL, conv_id TEXT NOT NULL, action TEXT NOT NULL,
  payload JSONB NOT NULL, status TEXT NOT NULL DEFAULT 'pending', attempts INT NOT NULL DEFAULT 0, last_error TEXT,
  requested_by TEXT NOT NULL DEFAULT 'agent', created_at TIMESTAMPTZ NOT NULL DEFAULT now(), done_at TIMESTAMPTZ);
CREATE INDEX IF NOT EXISTS writes_pending ON writes (status) WHERE status = 'pending';
CREATE TABLE IF NOT EXISTS brands (brand TEXT PRIMARY KEY, config JSONB NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- TMS requests of the last minute per API key, shared by all instances (see budget.ts).
CREATE TABLE IF NOT EXISTS tms_budget (key TEXT PRIMARY KEY, sent TIMESTAMPTZ[] NOT NULL DEFAULT '{}', paused_until TIMESTAMPTZ NOT NULL DEFAULT 'epoch');
-- Leases: who is working on a shipment or a job right now. They expire, so a crashed process blocks nobody for long.
CREATE TABLE IF NOT EXISTS leases (key TEXT PRIMARY KEY, owner TEXT NOT NULL, until TIMESTAMPTZ NOT NULL);
-- Added later:
ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS fast BOOLEAN NOT NULL DEFAULT false,  -- "Try it" with a silent customer: seconds instead of hours
  ADD COLUMN IF NOT EXISTS seen_at TIMESTAMPTZ,                  -- the chat page was open at this time
  ADD COLUMN IF NOT EXISTS called_at TIMESTAMPTZ,                -- the one automatic voice call
  ADD COLUMN IF NOT EXISTS sim JSONB;                            -- what a simulated customer will say, and when
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS heard JSONB,                          -- how a customer message was understood
  ADD COLUMN IF NOT EXISTS en TEXT;                              -- our own message in English, for a desk that reads no Tamil
CREATE INDEX IF NOT EXISTS events_type ON events (type, at);
ALTER TABLE brands ADD COLUMN IF NOT EXISTS saved_at TIMESTAMPTZ NOT NULL DEFAULT now();
-- Supabase serves the public schema through a web API of its own. With this on and no policies, it gives nobody a row.
DO $$ DECLARE t text; BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tableowner = current_user LOOP EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t); END LOOP;
END $$;
`;
const VERSION = createHash('sha256').update(SCHEMA).digest('hex').slice(0, 12);

export async function openDb(target = config.databaseUrl || config.dataDir): Promise<Db> {
  let db: Db, create: () => Promise<unknown>;
  if (/^postgres(ql)?:/.test(target)) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({
      connectionString: target,
      max: 5,
      idleTimeoutMillis: 5000,
      ...(config.databaseCa && { ssl: { ca: config.databaseCa } }),
    });
    attachDatabasePool(pool); // on Vercel: closes idle connections before the process is paused
    pool.on('error', () => {}); // idle connection dropped by the server; the pool reconnects
    db = { q: async (sql, params) => (await pool.query(sql, params as any[])).rows as any, close: () => pool.end() };
    // Two instances starting at once can collide on CREATE TABLE; the second try then finds everything in place.
    create = () => pool.query(SCHEMA).catch(() => pool.query(SCHEMA));
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    if (target !== 'memory://') mkdirSync(target, { recursive: true });
    const lite = new PGlite(target);
    create = () => lite.exec(SCHEMA);
    db = { q: async (sql, params) => (await lite.query(sql, params as any[])).rows as any, close: () => lite.close() };
  }
  // Only when it changed: a server instance that starts for one request should not lock tables.
  const [now] = await db.q(`SELECT value FROM settings WHERE key = 'schema'`).catch(() => []);
  if (now?.value !== VERSION) {
    await create();
    await db.q(`INSERT INTO settings (key, value) VALUES ('schema', $1) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, [VERSION]);
  }
  return db;
}
