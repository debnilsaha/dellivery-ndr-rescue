// Fills an empty console with simulated customers: they replay sample conversations against real NDRs of our own
// sandbox tenant, through the same agent and TMS write-backs as everyone else. Tagged "simulated" everywhere.
import { readFileSync } from 'node:fs';
import { config } from './config.ts';
import { log } from './mask.ts';
import type { Service } from './service.ts';
import type { Ndr } from './types.ts';

interface Sample { reason_code: string; language: string; customer_turns: string[] }
export const loadSamples = (): (Sample & Record<string, any>)[] =>
  readFileSync(new URL('../data/sample_conversations.jsonl', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

export async function seedDemo(svc: Service, tenantId: string, count = config.demoSeed, until = Infinity): Promise<void> {
  const [{ n }] = await svc.db.q(`SELECT count(*)::int AS n FROM conversations WHERE source = 'simulated'`) as [{ n: number }];
  const samples = loadSamples();
  for (let i = n; i < count && Date.now() < until; i++) {
    if ((await svc.db.q(`SELECT 1 FROM writes WHERE tenant_id = $1 AND status = 'pending' LIMIT 1`, [tenantId])).length) return; // the TMS has trouble; go on in a later round
    const s = samples[i % samples.length]!;
    // Newest matching NDR that nobody has contacted. Older ones stay in the backlog.
    const [row] = await svc.db.q(`SELECT ndr FROM shipments s WHERE tenant_id = $1 AND reason = $2 AND NOT opted_out AND awb NOT LIKE 'DLVS%' AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.tenant_id = s.tenant_id AND c.awb = s.awb) ORDER BY attempted_at DESC LIMIT 1`, [tenantId, s.reason_code]);
    if (!row) return;
    const ndr = row.ndr as Ndr;
    try {
      const c = await svc.start(tenantId, { ...ndr, customer: { ...ndr.customer, preferred_language: s.language } }, 'simulated');
      for (const turn of s.customer_turns) {
        await new Promise((r) => setTimeout(r, 1500)); // leaves TMS budget for real visitors
        await svc.receive(c.id, turn);
      }
    } catch (e) { log('warn', 'demo_seed_failed', { error: e }); }
  }
}
