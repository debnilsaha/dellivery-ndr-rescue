// Starts a conversation, restarts the app, and finishes the conversation.
//   node eval/restart-check.ts <url> <restart command...>
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { Tms } from '../src/tms.ts';

const [url, cmd, ...args] = process.argv.slice(2) as [string, string, ...string[]];

const post = async (path: string, body: unknown) => {
  const res = await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status} ${await res.text()}`);
  return res.json() as Promise<any>;
};
const { api_key } = await Tms.createTenant('restart-check');
const tms = new Tms(api_key);
const { awb } = await tms.createSandboxNdr({ reason_code: 'CUSTOMER_REFUSED', language: 'en', customer_name: 'Restart Test' });
const { conversation_id } = await post('/api/eval/conversations', { awb, tms_api_key: api_key });
await post(`/api/eval/conversations/${conversation_id}/messages`, { text: 'I never ordered this' });

execFileSync(cmd, args, { stdio: 'inherit' });
for (let i = 0; ; i++) {
  if (
    await fetch(url + '/healthz').then(
      (r) => r.ok,
      () => false,
    )
  )
    break;
  if (i === 40) throw new Error('did not come back');
  await sleep(1000);
}
await post(`/api/eval/conversations/${conversation_id}/messages`, { text: 'yes' });
const { status } = await tms.getShipment(awb);
console.log(status === 'RTO_CONFIRMED' ? 'PASS' : 'FAIL', 'status after restart:', status);
process.exit(status === 'RTO_CONFIRMED' ? 0 : 1);
