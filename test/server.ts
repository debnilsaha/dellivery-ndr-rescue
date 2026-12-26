// Starts the real server process against the mock TMS. Used by the HTTP tests and the browser tests.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { after } from 'node:test';
import { MockTms } from './mock-tms.ts';

const freePort = () =>
  new Promise<number>((r) => {
    const s = createServer().listen(0, () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => r(p));
    });
  });
export const mock = await new MockTms().start();
const children: ReturnType<typeof spawn>[] = [];
const stop = () => {
  for (const c of children) c.kill('SIGKILL');
};
after(() => {
  stop();
  mock.stop();
});
process.on('exit', stop); // also when the test runner ends early
export async function boot(env: Record<string, string>): Promise<{ url: string; output: () => string }> {
  const port = await freePort();
  const child = spawn(process.execPath, ['src/server.ts'], {
    env: {
      ...process.env,
      PORT: String(port),
      DATABASE_URL: '',
      DATA_DIR: 'memory://',
      TMS_BASE_URL: mock.url,
      TMS_API_KEY: 'tms_secretkey',
      BACKGROUND_JOBS: '0',
      EXTERNAL_JOBS: '0',
      OPS_PASSWORD: 'pw',
      APP_SECRET: 's',
      ANTHROPIC_API_KEY: '',
      OPENAI_API_KEY: '',
      LLM_BASE_URL: '',
      LLM_PROVIDER: '',
      LOG_LEVEL: 'info',
      ...env,
    },
  });
  children.push(child);
  let out = '';
  child.stdout!.on('data', (d) => (out += d));
  child.stderr!.on('data', (d) => (out += d));
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 450; i++) {
    try {
      if ((await fetch(url + '/healthz')).ok) return { url, output: () => out };
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start: ' + out);
}
export const call = async (url: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any, cookie: res.headers.get('set-cookie')?.split(';')[0] ?? '' };
};
