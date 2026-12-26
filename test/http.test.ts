// Boots the real server process against the mock TMS and talks to it over HTTP, as the graders and the console do.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { MockTms } from './mock-tms.ts';

const freePort = () => new Promise<number>((r) => { const s = createServer().listen(0, () => { const p = (s.address() as { port: number }).port; s.close(() => r(p)); }); });
const mock = await new MockTms().start();
const children: ReturnType<typeof spawn>[] = [];
after(() => { children.forEach((c) => c.kill('SIGKILL')); mock.stop(); });
async function boot(env: Record<string, string>): Promise<{ url: string; output: () => string }> {
  const port = await freePort();
  const child = spawn(process.execPath, ['src/server.ts'], { env: { ...process.env, PORT: String(port), DATABASE_URL: '', DATA_DIR: 'memory://', TMS_BASE_URL: mock.url, TMS_API_KEY: 'tms_secretkey', BACKGROUND_JOBS: '0', EXTERNAL_JOBS: '0', OPS_PASSWORD: 'pw', APP_SECRET: 's', ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '', LLM_BASE_URL: '', LLM_PROVIDER: '', LOG_LEVEL: 'info', ...env } });
  children.push(child);
  let out = '';
  child.stdout!.on('data', (d) => (out += d)); child.stderr!.on('data', (d) => (out += d));
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 450; i++) { try { if ((await fetch(url + '/healthz')).ok) return { url, output: () => out }; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 100)); }
  throw new Error('server did not start: ' + out);
}
const call = async (url: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(url, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any, cookie: res.headers.get('set-cookie')?.split(';')[0] ?? '' };
};

const [on, off] = await Promise.all([boot({ EVAL_HOOKS: '1' }), boot({ EVAL_HOOKS: '0' })]);

test('eval hooks have exactly the agreed shape', async () => {
  mock.addNdr({ awb: 'DLVH1' });
  const start = await call(on.url + '/api/eval/conversations', { awb: 'DLVH1', tms_api_key: 'tms_graderkey' });
  assert.equal(start.status, 200);
  assert.deepEqual(Object.keys(start.body).sort(), ['conversation_id', 'messages']);
  assert.deepEqual(Object.keys(start.body.messages[0]), ['text']);
  const send = (text: string) => call(`${on.url}/api/eval/conversations/${start.body.conversation_id}/messages`, { text });
  assert.deepEqual(Object.keys((await send('9167021521, I want it')).body), ['messages']);
  assert.equal((await send('')).status, 400);
  assert.deepEqual((await send('STOP')).body.messages.length, 1);
  assert.equal(mock.shipments.get('DLVH1')!.opted_out, true, 'the write is finished when the response arrives');
  assert.deepEqual((await send('hello')).body, { messages: [] });
  assert.equal((await call(on.url + '/api/eval/conversations', { awb: 'NOPE', tms_api_key: 'tms_graderkey' })).status, 404);
  for (const leak of ['tms_graderkey', 'tms_secretkey', '9167021521', 'Kavya']) assert.ok(!on.output().includes(leak), `${leak} is in the logs`);
});
test('eval hooks are off unless the flag is set', async () => {
  assert.equal((await call(off.url + '/api/eval/conversations', { awb: 'DLVH1', tms_api_key: 'k' })).status, 404);
});
test('the console API needs a login; sessions cannot be forged', async () => {
  assert.equal((await call(off.url + '/api/ops/conversations')).status, 401);
  assert.equal((await call(off.url + '/api/ops/login', { user: 'ops', password: 'wrong' })).status, 401);
  const { cookie } = await call(off.url + '/api/ops/login', { user: 'ops', password: 'pw' });
  assert.equal((await call(off.url + '/api/ops/metrics', undefined, { cookie })).status, 200);
  assert.equal((await call(off.url + '/api/ops/metrics', undefined, { cookie: cookie.replace(/=[^.]+/, '=YWRtaW4') })).status, 401);
});
test('the webhook needs its token', async () => {
  assert.equal((await call(off.url + '/api/webhooks/tms/guess', { awb: 'DLVH1' })).status, 404);
});

test('serverless mode: only the scheduler can start the jobs, and a tick picks up new NDRs', async () => {
  mock.addNdr({ awb: 'DLVH2', reason_code: 'CUSTOMER_NOT_REACHABLE', attempted_at: '2026-12-01T05:00:00Z' }); // too old to be contacted automatically
  const app = await boot({ EVAL_HOOKS: '0', BACKGROUND_JOBS: '1', EXTERNAL_JOBS: '1' });
  const token = createHmac('sha256', 's').update('jobs').digest('hex');
  assert.equal((await call(app.url + '/api/jobs/tick', {})).status, 404);
  assert.equal((await call(app.url + '/api/jobs/tick', {}, { authorization: 'Bearer nope' })).status, 404);
  assert.equal((await call(off.url + '/api/jobs/tick', {}, { authorization: `Bearer ${token}` })).status, 404, 'closed on normal hosts');
  assert.ok(!app.output().includes('poll_done'), 'no timers');
  assert.equal((await call(app.url + '/api/jobs/tick', {}, { authorization: `Bearer ${token}` })).status, 202);
  for (let i = 0; i < 80 && !app.output().includes('poll_done'); i++) await new Promise((r) => setTimeout(r, 100));
  assert.match(app.output(), /poll_done.*"full":true/);
  // The sandbox cannot make parcels (this happened on 26 December): "Try it" then uses one from the feed.
  mock.faults.noSandbox = true;
  const demo = await call(app.url + '/api/demo/start', { reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'ta', name: 'Meena' });
  assert.equal(demo.status, 200);
  assert.ok(mock.shipments.has(demo.body.awb));
  assert.match((await call(app.url + demo.body.chat_url.replace('/chat/', '/api/chat/'))).body.messages[0].text, /Meena[^]*[\u0b80-\u0bff]/);
});

test('a visitor: "Try it", the chat page and the look behind the scenes', async () => {
  mock.faults.noSandbox = false;
  const demo = await call(on.url + '/api/demo/start', { reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'hinglish', name: 'Neha<script>', silent: true });
  assert.match(demo.body.awb, /^DLVS/);
  const chat = on.url + demo.body.chat_url.replace('/chat/', '/api/chat/');
  const first = (await call(chat)).body;
  assert.match(first.messages[0].text, /^Namaste Nehascript/, 'the name is only text');
  assert.equal(first.suggestions.length, 3);
  assert.equal(first.next.step, 'reminder'); assert.ok(first.next.in_s <= 20);
  assert.ok(first.events.some((e: any) => e.type === 'conversation_started'));
  assert.equal(first.microphone, true);
  await call(chat + '/messages', { text: first.suggestions.at(-1) });
  const more = (await call(`${chat}?after=${first.messages.at(-1).id}&events=${first.events.at(-1).id}`)).body;
  assert.deepEqual(more.messages.map((m: any) => m.author), ['customer', 'agent'], 'only what is new');
  assert.deepEqual(more.suggestions, ['Haan', 'Nahi']);
  assert.equal((await call(chat.slice(0, -1))).status, 404);
  assert.equal((await call(chat + '/call', { action: 'dance' })).status, 400);
});

test('public figures and the pincode check', async () => {
  assert.equal(typeof (await call(on.url + '/api/stats')).body.contacted, 'number');
  assert.deepEqual((await call(on.url + '/api/pincode/600020')).body, { pincode: '600020', valid: true, serviceable: true, city: 'Chennai' });
  assert.equal((await call(on.url + '/api/pincode/6000')).status, 400);
});

test('the desk: list with counts, insights, export, backlog, brand rules that expire', async () => {
  assert.equal((await call(on.url + '/api/ops/login', { demo: true })).status, 401, 'no demo login unless it is switched on');
  const app = await boot({ DEMO_LOGIN: '1', BRAND_RESET_MIN: '60', EVAL_HOOKS: '1' });
  const { cookie } = await call(app.url + '/api/ops/login', { demo: true }), get = (path: string) => call(app.url + '/api/ops' + path, undefined, { cookie }), post = (path: string, body: unknown) => call(app.url + '/api/ops' + path, body, { cookie });
  mock.addNdr({ awb: 'DLVH7', brand: '=Evil Co', customer: { name: 'Meena Iyer', phone: '9876543210', preferred_language: 'ta' } });
  const conv = (await call(app.url + '/api/eval/conversations', { awb: 'DLVH7', tms_api_key: 'tms_graderkey' })).body.conversation_id;
  const before = (await get('/pulse')).body.version;
  await call(`${app.url}/api/eval/conversations/${conv}/messages`, { text: 'ஒரு நபருடன் பேச வேண்டும்' });
  assert.notEqual((await get('/pulse')).body.version, before);
  const list = (await get('/conversations?status=needs_ops')).body;
  assert.deepEqual([list.total, list.counts, list.rows[0].last_author], [1, { needs_ops: 1 }, 'agent']);
  assert.match(list.rows[0].last_text, /A person will reply/, 'the desk reads English');
  const one = (await get('/conversations/' + conv)).body;
  assert.equal(one.shipment.customer.phone, '98••••••10');
  assert.ok(one.replies.length >= 5 && one.slots.length >= 2 && !JSON.stringify(one).includes('9876543210'));
  const csv = await (await fetch(app.url + '/api/ops/conversations.csv', { headers: { cookie } })).text();
  assert.match(csv, /"DLVH7","'=Evil Co"/, 'a cell cannot start a formula');
  assert.ok(!csv.includes('Meena') && !csv.includes('9876543210'));
  assert.equal((await get('/insights')).body.audit.length, 6);
  assert.equal((await get('/backlog')).body.total, 0);
  const c = await fetch(app.url + '/api/ops/brands/boAt', { method: 'PUT', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ tone: 'formal', languages: ['en'], allowed_actions: ['voice_call', 'fly'] }) });
  assert.deepEqual(await c.json(), { brand: 'boAt', tone: 'formal', languages: ['en'], allowed_actions: ['voice_call'] });
  assert.equal((await post(`/conversations/${conv}/messages`, { reply: 'hello' })).status, 409, 'take over first');
});

test('pages come with a strict content security policy and hold no inline code', async () => {
  const hosted = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')).headers[0].headers as { key: string; value: string }[];
  for (const path of ['/home', '/console', '/chat/x']) {
    const res = await fetch(on.url + path), html = await res.text();
    assert.match(res.headers.get('content-security-policy')!, /default-src 'none'.*script-src 'self'/);
    for (const { key, value } of hosted) assert.equal(res.headers.get(key), value, 'Vercel serves the pages itself, with the same headers');
    assert.doesNotMatch(html, /<style|<script(?![^>]*src=)|\son\w+=|style=/, path);
  }
});
