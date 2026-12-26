import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { waitUntil } from '@vercel/functions';
import express, { type NextFunction, type Request, type Response } from 'express';
import { config } from './config.ts';
import { openDb } from './db.ts';
import { seedDemo } from './demo.ts';
import { llmEnabled } from './llm.ts';
import { log } from './mask.ts';
import { metrics } from './metrics.ts';
import { jobsToken, webhookToken } from './secrets.ts';
import { Service, UserError } from './service.ts';
import { Tms, TmsError } from './tms.ts';
import type { Ndr } from './types.ts';

const db = await openDb();
const svc = new Service(db);
let mainTenant: string | null = null; // the pilot's own TMS key; set by boot()
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((_req, res, next) => { res.set({ 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY' }); next(); });
app.use(express.json({ limit: '64kb' }));

const text = (v: unknown, name: string, max = 2000): string => {
  if (typeof v !== 'string' || !v.trim()) throw new UserError(400, `"${name}" must be a non-empty string`);
  return v.slice(0, max);
};
const param = (req: Request, name: string) => String(req.params[name]);
/** Just after a cold start the TMS connection may still be coming up: wait a little before giving up. */
const main = async (): Promise<string> => {
  for (let i = 0; i < 60 && !mainTenant; i++) await new Promise((r) => setTimeout(r, 250));
  if (!mainTenant) throw new UserError(503, 'still connecting to the TMS, try again in a few seconds');
  return mainTenant;
};

/** Work that goes on after the response. A serverless host is asked to stay awake until it is finished. */
const later = (name: string, job: () => Promise<unknown>) => waitUntil(job().catch((e) => log('warn', `${name}_failed`, { error: e })));

app.get('/healthz', async (_req, res) => {
  await db.q('SELECT 1');
  res.json({ ok: true, tms_connected: Boolean(mainTenant), eval_hooks: config.evalHooks, llm: llmEnabled() ? config.llmModel : 'off (rules only)' });
});

// ---------- test hooks (EVAL_HOOKS=1) ----------
const evalOnly = (_req: Request, res: Response, next: NextFunction) => (config.evalHooks ? next() : void res.status(404).json({ error: 'not found' }));
app.post('/api/eval/conversations', evalOnly, async (req, res) => {
  const awb = text(req.body?.awb, 'awb', 64).trim(), key = text(req.body?.tms_api_key, 'tms_api_key', 200).trim();
  const c = await svc.startByAwb(await svc.tenant('eval', key), awb, 'eval');
  res.json({ conversation_id: c.id, messages: c.messages });
});
app.post('/api/eval/conversations/:id/messages', evalOnly, async (req, res) => {
  res.json({ messages: await svc.receive(param(req, 'id'), text(req.body?.text, 'text')) });
});

// ---------- TMS webhook ----------
// The payload is only a hint: anyone could post here, so we re-read the NDR from the TMS with our own key.
app.post('/api/webhooks/tms/:token', async (req, res) => {
  if (!same(param(req, 'token'), webhookToken)) throw new UserError(404, 'not found');
  const b = req.body ?? {};
  const awb = b.awb ?? b.data?.awb ?? b.ndr?.awb ?? b.event?.awb;
  res.status(202).json({ ok: true }); // answer fast, work afterwards; the poller covers anything we miss
  if (typeof awb === 'string') later('webhook', async () => {
    const tenant = await main();
    const ndr = await (await svc.tms(tenant, { urgent: false })).getNdr(awb);
    if (ndr && await svc.upsertNdr(tenant, ndr)) { await svc.event(tenant, awb, null, 'webhook_received'); await svc.autoContact(tenant, ndr); }
  });
});

// ---------- scheduled jobs (serverless hosts only, see EXTERNAL_JOBS) ----------
app.post('/api/jobs/tick', async (req, res) => {
  if (!config.externalJobs || !same(req.get('authorization') ?? '', `Bearer ${jobsToken()}`)) throw new UserError(404, 'not found');
  res.status(202).json({ ok: true });
  // One tick at a time: a long full sync or seeding run makes the next ticks skip.
  later('tick', () => svc.lease('jobs', async () => {
    const until = Date.now() + 200_000; // the host stops us after 300 s
    const step = (name: string, job: () => Promise<void>) => job().catch((e) => log('warn', `${name}_failed`, { error: e }));
    await step('outbox', () => svc.drainOutbox());
    await step('chase', () => svc.chase());
    const tenant = await main(); // last: the steps above must run even while our own tenant cannot connect
    await step('webhook', registerWebhook);
    await step('poll', () => svc.sync(tenant));
    if (config.demoSeed) await step('demo_seed', () => seedDemo(svc, tenant, config.demoSeed, until));
  }, false));
});

// ---------- customer chat ----------
const hits = new Map<string, number[]>();
const perMinute = (max: number) => (req: Request, res: Response, next: NextFunction) => {
  const now = Date.now(), key = `${req.path.split('/')[2]}:${req.ip}`;
  const recent = (hits.get(key) ?? []).filter((t) => t > now - 60_000);
  if (recent.length >= max) return void res.status(429).json({ error: 'Too many requests. Please wait a minute.' });
  hits.set(key, [...recent, now]);
  if (hits.size > 5000) hits.clear();
  next();
};
const byToken = async (req: Request) => {
  const [row] = await db.q(`SELECT id FROM conversations WHERE chat_token = $1`, [param(req, 'token')]);
  if (!row) throw new UserError(404, 'chat not found');
  return svc.conv(row.id);
};
app.get('/api/chat/:token', async (req, res) => {
  const c = await byToken(req);
  const messages = await db.q(`SELECT id, author, channel, text, at FROM messages WHERE conv_id = $1 ORDER BY id`, [c.id]);
  res.json({ brand: c.brand, lang: c.lang, opted_out: c.status === 'opted_out', call: c.call_state, messages });
});
app.post('/api/chat/:token/messages', perMinute(40), async (req, res) => {
  const c = await byToken(req);
  res.json({ messages: await svc.receive(c.id, text(req.body?.text, 'text'), req.body?.channel === 'voice' ? 'voice' : 'chat') });
});
app.post('/api/chat/:token/call', async (req, res) => {
  const action = req.body?.action;
  if (!['answer', 'decline', 'end'].includes(action)) throw new UserError(400, 'bad action');
  res.json({ speak: await svc.callEvent((await byToken(req)).id, action) });
});
/** "Try it" on the landing page: a fresh NDR in the sandbox, then the normal flow. */
app.post('/api/demo/start', perMinute(6), async (req, res) => {
  const reasons = ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'CUSTOMER_REFUSED', 'COD_NOT_READY', 'FUTURE_DELIVERY_REQUESTED'];
  const reason_code = reasons.find((r) => r === req.body?.reason_code) ?? reasons[0]!;
  const language = ['en', 'hi', 'hinglish', 'ta'].find((l) => l === req.body?.language) ?? 'en';
  const customer_name = String(req.body?.name || 'Asha Rao').replace(/[^\p{L}\p{M} .]/gu, '').slice(0, 40) || 'Asha Rao';
  const tenant = await main();
  const ndr = await (await svc.tms(tenant, { maxAttempts: 3 })).createSandboxNdr({ reason_code, language, customer_name }).catch(async (e) => {
    // The sandbox cannot make parcels right now: use a real failed one from the feed that nobody has contacted.
    const [row] = e instanceof TmsError ? await db.q(`SELECT ndr FROM shipments s WHERE tenant_id = $1 AND reason = $2 AND NOT opted_out AND awb NOT LIKE 'DLVS%' AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.tenant_id = s.tenant_id AND c.awb = s.awb) ORDER BY random() LIMIT 1`, [tenant, reason_code]) : [];
    if (!row) throw e;
    const known = row.ndr as Ndr, ndr = { ...known, customer: { ...known.customer, name: customer_name, preferred_language: language } } as Ndr;
    await db.q(`UPDATE shipments SET ndr = $3 WHERE tenant_id = $1 AND awb = $2`, [tenant, ndr.awb, JSON.stringify(ndr)]);
    return ndr;
  });
  // Our own webhook may have been faster than this line.
  const c = await svc.start(tenant, ndr, 'demo').catch(async (e) => {
    if (!(e instanceof UserError)) throw e;
    const [row] = await db.q(`UPDATE conversations SET source = 'demo' WHERE tenant_id = $1 AND awb = $2 RETURNING chat_token`, [tenant, ndr.awb]);
    return { chatToken: row!.chat_token as string };
  });
  res.json({ awb: ndr.awb, chat_url: `/chat/${c.chatToken}` });
});

// ---------- ops console ----------
const sha = (s: string) => createHash('sha256').update(s).digest();
function same(a: string, b: string): boolean { return timingSafeEqual(sha(a), sha(b)); }
const sign = (s: string) => createHmac('sha256', config.appSecret).update(s).digest('base64url');
const sessionUser = (req: Request): string | null => {
  const [user, exp, sig] = (/(?:^|; )ops=([^;]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '').split('.');
  if (!user || !exp || !sig || Number(exp) < Date.now() || !same(sig, sign(`${user}.${exp}`))) return null;
  return Buffer.from(user, 'base64url').toString();
};
app.post('/api/ops/login', perMinute(10), (req, res) => {
  const { user, password } = req.body ?? {};
  if (!config.opsPassword) throw new UserError(503, 'OPS_PASSWORD is not configured');
  if (!same(String(user), config.opsUser) || !same(String(password), config.opsPassword)) throw new UserError(401, 'Wrong user name or password');
  const body = `${Buffer.from(String(user)).toString('base64url')}.${Date.now() + 12 * 3_600_000}`;
  // SameSite=Strict also protects the POST routes below from cross-site requests.
  res.cookie('ops', `${body}.${sign(body)}`, { httpOnly: true, sameSite: 'strict', secure: req.secure, maxAge: 12 * 3_600_000 });
  res.json({ user });
});
app.post('/api/ops/logout', (_req, res) => { res.clearCookie('ops'); res.json({ ok: true }); });

const ops = express.Router();
ops.use((req, res, next) => {
  const user = sessionUser(req);
  if (!user) return void res.status(401).json({ error: 'log in first' });
  res.locals.user = user;
  next();
});
const maskPhone = (p: string) => p.replace(/^(\d{2})\d+(\d{2})$/, '$1••••••$2');

ops.get('/me', (_req, res) => void res.json({ user: res.locals.user }));
ops.get('/metrics', async (req, res) => void res.json(await metrics(db, str(req.query.source), str(req.query.brand))));
const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

ops.get('/conversations', async (req, res) => {
  const q = req.query, args: unknown[] = [], where: string[] = [`NOT (c.status = 'closed' AND c.outcome IS NULL)`];
  for (const col of ['status', 'reason', 'brand', 'lang', 'source', 'outcome']) if (str(q[col])) where.push(`c.${col} = $${args.push(q[col])}`);
  if (str(q.q)) { const i = args.push(`%${String(q.q).replace(/[%_\\]/g, '\\$&')}%`); where.push(`(c.awb ILIKE $${i} OR s.ndr->'customer'->>'name' ILIKE $${i})`); }
  const size = 50, page = Math.max(1, Number(q.page) || 1);
  const from = `FROM conversations c JOIN shipments s USING (tenant_id, awb) WHERE ${where.join(' AND ')}`;
  const [{ n }] = await db.q(`SELECT count(*)::int AS n ${from}`, args) as [{ n: number }];
  const rows = await db.q(`SELECT c.id, c.awb, c.source, c.brand, c.reason, c.lang, c.status, c.outcome, c.outcome_detail, c.attention, c.taken_by, c.started_at, c.resolved_at,
      GREATEST(c.last_in_at, c.last_out_at, c.started_at) AS last_at, s.ndr->'customer'->>'name' AS customer, s.ndr->'address'->>'city' AS city,
      EXISTS (SELECT 1 FROM writes w WHERE w.conv_id = c.id AND w.status = 'pending') AS awaiting_tms,
      (SELECT left(m.text, 120) FROM messages m WHERE m.conv_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_text
    ${from} ORDER BY (c.status IN ('needs_ops','human')) DESC, last_at DESC LIMIT ${size} OFFSET ${(page - 1) * size}`, args);
  res.json({ total: n, page, pages: Math.max(1, Math.ceil(n / size)), rows });
});
ops.get('/conversations/:id', async (req, res) => {
  const c = await svc.conv(param(req, 'id'));
  const ndr = c.ndr as Ndr;
  const messages = await db.q(`SELECT id, author, channel, text, at FROM messages WHERE conv_id = $1 ORDER BY id`, [c.id]);
  const timeline = await db.q(`SELECT id, conv_id, type, detail, at FROM events WHERE tenant_id = $1 AND awb = $2 ORDER BY id`, [c.tenant_id, c.awb]);
  const writes = await db.q(`SELECT id, action, status, attempts, requested_by, last_error, created_at, done_at FROM writes WHERE tenant_id = $1 AND awb = $2 ORDER BY created_at`, [c.tenant_id, c.awb]);
  const { chat_token, tenant_id: _t, ndr: _n, ...conv } = c;
  res.json({ ...conv, chat_url: `/chat/${chat_token}`, shipment: { ...ndr, customer: { ...ndr.customer, phone: maskPhone(ndr.customer.phone) } }, messages, timeline, writes });
});
/** Live state and timeline straight from the TMS, to compare with ours. */
ops.get('/conversations/:id/tms', async (req, res) => {
  const c = await svc.conv(param(req, 'id'));
  res.json(await (await svc.tms(c.tenant_id)).getShipment(c.awb));
});
const by = (res: Response) => String(res.locals.user);
ops.post('/conversations/:id/takeover', async (req, res) => { await svc.takeover(param(req, 'id'), by(res)); res.json({ ok: true }); });
ops.post('/conversations/:id/release', async (req, res) => { await svc.release(param(req, 'id'), by(res)); res.json({ ok: true }); });
ops.post('/conversations/:id/messages', async (req, res) => { await svc.opsMessage(param(req, 'id'), text(req.body?.text, 'text'), by(res)); res.json({ ok: true }); });
ops.post('/conversations/:id/call', async (req, res) => { await svc.ring(param(req, 'id'), by(res)); res.json({ ok: true }); });
ops.post('/conversations/:id/actions', async (req, res) => {
  const b = req.body ?? {}, id = param(req, 'id');
  const payloads: Record<string, () => Record<string, unknown>> = {
    reattempt: () => ({ date: text(b.date, 'date', 10), slot: text(b.slot, 'slot', 10), note: 'Booked by NDR desk' }),
    rto: () => ({ reason: text(b.reason || 'Confirmed by NDR desk', 'reason', 200) }),
    prepaid: () => ({ mode: 'prepaid' }),
    address_update: () => ({ line1: text(b.line1, 'line1', 200), landmark: String(b.landmark ?? '').slice(0, 120), city: text(b.city, 'city', 60), pincode: text(b.pincode, 'pincode', 6) }),
  };
  const make = payloads[b.action];
  if (!make) throw new UserError(400, 'unknown action');
  res.json(await svc.opsAction(id, b.action, make(), by(res)));
});
ops.get('/backlog', async (_req, res) => {
  const tenant = await main().catch(() => null);
  const [row] = tenant ? await db.q(`SELECT count(*)::int AS n FROM shipments s WHERE tenant_id = $1 AND NOT opted_out AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.tenant_id = s.tenant_id AND c.awb = s.awb)`, [tenant]) : [{ n: 0 }];
  res.json({ waiting: row!.n });
});
ops.post('/backlog/contact', async (req, res) => {
  const tenant = await main(), limit = Math.max(1, Math.min(50, Number(req.body?.limit) || 10));
  const rows = await db.q(`SELECT ndr FROM shipments s WHERE tenant_id = $1 AND NOT opted_out AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.tenant_id = s.tenant_id AND c.awb = s.awb) ORDER BY attempted_at DESC LIMIT $2`, [tenant, limit]);
  let started = 0;
  for (const r of rows) await svc.start(tenant, r.ndr, 'pilot').then(() => started++, (e) => { if (!(e instanceof UserError)) throw e; });
  res.json({ started });
});
ops.get('/brands', async (_req, res) => {
  const names = await db.q(`SELECT DISTINCT brand FROM shipments ORDER BY 1`);
  res.json(await Promise.all(names.map((r) => svc.brand(r.brand))));
});
ops.put('/brands/:brand', async (req, res) => {
  const pick = <T extends string>(v: unknown, allowed: readonly T[]) => (Array.isArray(v) ? allowed.filter((a) => v.includes(a)) : []);
  const languages = pick(req.body?.languages, ['en', 'hi', 'hinglish', 'ta'] as const);
  if (!languages.length) throw new UserError(400, 'choose at least one language');
  await svc.saveBrand(param(req, 'brand'), { tone: req.body?.tone === 'formal' ? 'formal' : 'friendly', allowed_actions: pick(req.body?.allowed_actions, ['reattempt', 'address_update', 'prepaid', 'rto'] as const), languages });
  res.json(await svc.brand(param(req, 'brand')));
});
app.use('/api/ops', ops);

// ---------- pages ----------
const page = (file: string) => (_req: Request, res: Response) => res.sendFile(fileURLToPath(new URL(`../public/${file}`, import.meta.url)));
app.get(['/', '/home'], page('home.html'));
app.get('/console', page('console.html'));
app.get('/chat/:token', page('chat.html'));
app.use('/static', express.static(fileURLToPath(new URL('../public', import.meta.url)), { maxAge: '5m' }));
app.use('/api', (_req, res) => void res.status(404).json({ error: 'not found' }));

app.use((e: any, _req: Request, res: Response, _next: NextFunction) => {
  if (res.headersSent) return;
  if (e instanceof UserError) return void res.status(e.status).json({ error: e.message });
  if (e instanceof TmsError) return void res.status(e.status === 401 || e.status === 404 ? e.status : 502).json({ error: `TMS: ${e.message}` });
  if (e?.type === 'entity.parse.failed' || e?.type === 'entity.too.large') return void res.status(400).json({ error: 'invalid JSON body' });
  log('error', 'unhandled', { error: e });
  res.status(500).json({ error: 'internal error' });
});

// ---------- boot ----------
/**
 * Connects to the TMS with the configured key, or makes its own sandbox tenant once and remembers it.
 * Only making one needs the lease: a fresh server instance must be able to answer at once, without waiting for others.
 */
async function connect(): Promise<string> {
  if (config.tmsApiKey) return svc.tenant('main', config.tmsApiKey);
  const known = async () => {
    const [saved] = await db.q(`SELECT t.id FROM settings s JOIN tenants t ON t.id = s.value WHERE s.key = 'main_tenant'`);
    if (!saved || !config.appSecretIsSet) return null;
    await svc.tms(saved.id); // throws when APP_SECRET no longer fits the stored key
    return saved.id as string;
  };
  return await known() ?? (await svc.lease('boot', async () => {
    const other = await known(); // another instance may have been faster
    if (other) return other;
    const id = await svc.tenant('main', (await Tms.createTenant('dellivery-ndr-rescue')).api_key);
    await svc.setting('main_tenant', id);
    return id;
  }))!;
}
async function boot(): Promise<void> {
  const tenant = mainTenant = await connect();
  if (!config.background || config.externalJobs) return; // the scheduler does the rest, see /api/jobs/tick
  void registerWebhook().catch((e) => log('warn', 'webhook_registration_failed', { error: e }));
  loop('poll', config.pollIntervalMs, () => svc.sync(tenant));
  if (config.demoSeed) void waitForNdrs().then(() => seedDemo(svc, tenant)).catch((e) => log('warn', 'demo_seed_failed', { error: e }));
}
/** Once per address and TMS key, not on every start. */
async function registerWebhook(): Promise<void> {
  if (!config.publicUrl) return;
  const url = `${config.publicUrl}/api/webhooks/tms/${webhookToken}`, mark = createHash('sha256').update(mainTenant + url).digest('hex');
  const [known] = await db.q(`SELECT value FROM settings WHERE key = 'webhook'`);
  if (known?.value === mark) return;
  await (await svc.tms(mainTenant!, { urgent: false, maxAttempts: 2 })).registerWebhook(url);
  await svc.setting('webhook', mark);
}
async function waitForNdrs() {
  for (let i = 0; i < 60; i++) {
    const [{ n }] = await db.q(`SELECT count(DISTINCT reason)::int AS n FROM shipments WHERE tenant_id = $1`, [mainTenant]) as [{ n: number }];
    if (n >= 5) return;
    await new Promise((r) => setTimeout(r, 2000));
  }
}
/** Runs a job, waits, runs it again. Never overlaps itself; an error only skips one round. */
function loop(name: string, ms: number, job: () => Promise<void>): void {
  void (async () => {
    for (;;) {
      await job().catch((e) => log('warn', `${name}_failed`, { error: e }));
      await new Promise((r) => setTimeout(r, ms));
    }
  })();
}
if (config.background && !config.externalJobs) {
  loop('outbox', 5000, () => svc.drainOutbox());
  loop('chase', 15_000, () => svc.chase());
}
const server = process.env.VERCEL ? null : app.listen(config.port, () => log('info', 'listening', { port: config.port, eval_hooks: config.evalHooks, llm: llmEnabled() ? config.llmModel : 'off' }));
void (async () => {
  for (let wait = 2000; ; wait = Math.min(wait * 2, 60_000)) {
    try { return void (await boot()); } catch (e) { log('warn', 'tms_boot_failed', { error: e }); await new Promise((r) => setTimeout(r, wait)); }
  }
})();
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => { server?.close(); setTimeout(() => void db.close().finally(() => process.exit(0)), 1500); });

export default app; // Vercel calls the app itself instead of listening on a port
