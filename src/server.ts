// The app: test hooks, TMS webhook, scheduled jobs, pages and boot. The customer's and the desk's routes are in chat-api.ts and ops-api.ts.
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { chatApi } from './chat-api.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';
import { simulate } from './demo.ts';
import { later, param, same, text } from './http.ts';
import { llmEnabled } from './llm.ts';
import { log } from './mask.ts';
import { opsApi } from './ops-api.ts';
import { jobsToken, webhookToken } from './secrets.ts';
import { Service, UserError } from './service.ts';
import { Tms, TmsError } from './tms.ts';

const db = await openDb();
const svc = new Service(db);
let mainTenant: string | null = null; // the pilot's own TMS key; set by boot()
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
// Scripts, styles and requests only from our own address: injected markup could not run or phone home.
const HEADERS = {
  'content-security-policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
};
app.use((_req, res, next) => {
  res.set(HEADERS);
  next();
});
app.use(express.json({ limit: '64kb' }));

/** Just after a cold start the TMS connection may still be coming up: wait a little before giving up. */
const main = async (): Promise<string> => {
  for (let i = 0; i < 60 && !mainTenant; i++) await new Promise((r) => setTimeout(r, 250));
  if (!mainTenant) throw new UserError(503, 'still connecting to the TMS, try again in a few seconds');
  return mainTenant;
};

app.get('/healthz', async (_req, res) => {
  const [poll] = await db.q(`SELECT value FROM settings WHERE key = 'last_poll'`);
  res.json({
    ok: true,
    tms_connected: Boolean(mainTenant),
    last_poll_s: poll ? Math.round((Date.now() - Number(poll.value)) / 1000) : null,
    eval_hooks: config.evalHooks,
    llm: llmEnabled() ? config.llmModel : 'off (rules only)',
  });
});

// ---------- test hooks (EVAL_HOOKS=1) ----------
const evalOnly = (_req: Request, res: Response, next: NextFunction) =>
  config.evalHooks ? next() : void res.status(404).json({ error: 'not found' });
app.post('/api/eval/conversations', evalOnly, async (req, res) => {
  const awb = text(req.body?.awb, 'awb', 64).trim(),
    key = text(req.body?.tms_api_key, 'tms_api_key', 200).trim();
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
  if (typeof awb === 'string')
    later('webhook', async () => {
      const tenant = await main();
      const ndr = await (await svc.tms(tenant, { urgent: false })).getNdr(awb);
      if (ndr && (await svc.upsertNdr(tenant, ndr))) {
        await svc.event(tenant, awb, null, 'webhook_received');
        await svc.autoContact(tenant, ndr);
      }
    });
});

// ---------- scheduled jobs (serverless hosts only, see EXTERNAL_JOBS) ----------
app.post('/api/jobs/tick', async (req, res) => {
  if (!config.externalJobs || !same(req.get('authorization') ?? '', `Bearer ${jobsToken()}`)) throw new UserError(404, 'not found');
  res.status(202).json({ ok: true });
  // One tick at a time: a long full sync or seeding run makes the next ticks skip.
  later('tick', () =>
    svc.lease(
      'jobs',
      async () => {
        const until = Date.now() + 200_000; // the host stops us after 300 s
        const step = (name: string, job: () => Promise<void>) => job().catch((e) => log('warn', `${name}_failed`, { error: e }));
        await step('outbox', () => svc.drainOutbox());
        await step('chase', () => svc.chase());
        const tenant = await main(); // last: the steps above must run even while our own tenant cannot connect
        await step('webhook', registerWebhook);
        await step('poll', () => svc.sync(tenant));
        if (config.demoSeed) await step('demo', () => simulate(svc, tenant, until));
      },
      false,
    ),
  );
});

// ---------- customers and desk ----------
app.use('/api/ops', opsApi({ svc, main }));
app.use('/api', chatApi({ svc, main }));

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
  if (e instanceof TmsError)
    return void res.status(e.status === 401 || e.status === 404 ? e.status : 502).json({ error: `TMS: ${e.message}` });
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
  return (
    (await known()) ??
    (await svc.lease('boot', async () => {
      const other = await known(); // another instance may have been faster
      if (other) return other;
      const id = await svc.tenant('main', (await Tms.createTenant('dellivery-ndr-rescue')).api_key);
      await svc.setting('main_tenant', id);
      return id;
    }))!
  );
}
async function boot(): Promise<void> {
  const tenant = (mainTenant = await connect());
  if (!config.background || config.externalJobs) return; // the scheduler does the rest, see /api/jobs/tick
  void registerWebhook().catch((e) => log('warn', 'webhook_registration_failed', { error: e }));
  loop('poll', config.pollIntervalMs, () => svc.sync(tenant));
  if (config.demoSeed) loop('demo', 60_000, () => simulate(svc, tenant));
}
/** Once per address and TMS key, not on every start. */
async function registerWebhook(): Promise<void> {
  if (!config.publicUrl) return;
  const url = `${config.publicUrl}/api/webhooks/tms/${webhookToken}`,
    mark = createHash('sha256')
      .update(mainTenant + url)
      .digest('hex');
  const [known] = await db.q(`SELECT value FROM settings WHERE key = 'webhook'`);
  if (known?.value === mark) return;
  await (await svc.tms(mainTenant!, { urgent: false, maxAttempts: 2 })).registerWebhook(url);
  await svc.setting('webhook', mark);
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
const server = process.env.VERCEL
  ? null
  : app.listen(config.port, () =>
      log('info', 'listening', { port: config.port, eval_hooks: config.evalHooks, llm: llmEnabled() ? config.llmModel : 'off' }),
    );
void (async () => {
  for (let wait = 2000; ; wait = Math.min(wait * 2, 60_000)) {
    try {
      return void (await boot());
    } catch (e) {
      log('warn', 'tms_boot_failed', { error: e });
      await new Promise((r) => setTimeout(r, wait));
    }
  }
})();
for (const sig of ['SIGTERM', 'SIGINT'] as const)
  process.on(sig, () => {
    server?.close();
    setTimeout(() => void db.close().finally(() => process.exit(0)), 1500);
  });

export default app; // Vercel calls the app itself instead of listening on a port
