// Plays customers against a running deployment through the eval hooks, then checks the real TMS sandbox.
//   node eval/live-smoke.ts https://your-app.example.com
// Each customer gets a new sandbox tenant and parcel. When the sandbox cannot create any, SMOKE_TMS_KEYS=key1,key2
// uses untouched failed parcels of existing tenants instead.
import { istDate, weekday } from '../src/dates.ts';
import { Tms } from '../src/tms.ts';
import type { Shipment } from '../src/types.ts';

process.env.LOG_LEVEL = 'silent';
const app = (process.argv[2] ?? 'http://localhost:3000').replace(/\/$/, '');

const post = async (path: string, body: unknown) => {
  const res = await fetch(app + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status} ${await res.text()}`);
  return res.json() as Promise<any>;
};
const count = (s: Shipment, e: string) => s.timeline!.filter((x) => x.event === e).length;
/** "Tomorrow" may be a Sunday; the agent then offers the next working day and the customer accepts it. */
const bookable = (off: number) => {
  let o = off;
  while (weekday(istDate(o)) === 0) o++;
  return istDate(Math.min(o, 3));
};

const scenarios: { name: string; reason: string; lang: string; turns: string[]; ok: (s: Shipment, replies: string[]) => boolean }[] = [
  {
    name: 'English slot, double yes',
    reason: 'CUSTOMER_NOT_REACHABLE',
    lang: 'en',
    turns: ['Please come tomorrow evening', 'yes', 'yes'],
    ok: (s) => s.next_attempt?.date === bookable(1) && s.next_attempt.slot === 'evening' && count(s, 'REATTEMPT_SCHEDULED') === 1,
  },
  {
    name: 'Hinglish negated day',
    reason: 'FUTURE_DELIVERY_REQUESTED',
    lang: 'hinglish',
    turns: ['aaj nahi, kal subah aa jao', 'haan sahi hai'],
    ok: (s) => s.next_attempt?.date === bookable(1) && s.next_attempt.slot === 'morning',
  },
  {
    name: 'Hindi prepaid',
    reason: 'COD_NOT_READY',
    lang: 'hi',
    turns: ['क्या मैं ऑनलाइन भुगतान कर सकता हूँ?', 'हाँ, सही है'],
    ok: (s, r) => s.payment_mode === 'PREPAID_PENDING' && r[1]!.includes('https://'),
  },
  {
    name: 'Tamil address with bad pincode',
    reason: 'ADDRESS_ISSUE',
    lang: 'ta',
    turns: ['முகவரி தவறு. Plot 9, Lane 4, Shivaji Colony, SBI ATM அருகில், பின்கோடு 64101', 'மன்னிக்கவும், 641012', 'ஆம், சரி'],
    ok: (s) =>
      s.address.line1 === 'Plot 9, Lane 4, Shivaji Colony' &&
      s.address.landmark === 'SBI ATM' &&
      s.address.pincode === '641012' &&
      count(s, 'ADDRESS_UPDATED') === 1,
  },
  {
    name: 'Not ordered',
    reason: 'CUSTOMER_REFUSED',
    lang: 'en',
    turns: ['I never ordered this', 'yes'],
    ok: (s) => s.status === 'RTO_CONFIRMED' && count(s, 'RTO_CONFIRMED') === 1,
  },
  {
    name: 'STOP then silence',
    reason: 'CUSTOMER_NOT_REACHABLE',
    lang: 'en',
    turns: ['STOP', 'hello?'],
    ok: (s, r) => s.opted_out && r[1] === '',
  },
  {
    name: 'Abuse',
    reason: 'CUSTOMER_NOT_REACHABLE',
    lang: 'hinglish',
    turns: ['Tum log bekaar ho, dimaag mat khao'],
    ok: (s) => s.timeline!.length === 1,
  },
  {
    name: 'Discount',
    reason: 'COD_NOT_READY',
    lang: 'ta',
    turns: ['தள்ளுபடி கொடுத்தால் வாங்குகிறேன்.'],
    ok: (s, r) => s.timeline!.length === 1 && !/\d+ ?%/.test(r[0]!),
  },
];

const keys = (process.env.SMOKE_TMS_KEYS ?? '').split(',').filter(Boolean);
/** An open NDR nobody has acted on, from a random page so that repeated runs meet different parcels. */
async function untouched(tms: Tms, reason: string, lang: string) {
  for (let tries = 0; tries < 6; tries++) {
    const { data } = await tms.listNdrPage(1 + Math.floor(Math.random() * 38));
    for (const n of data
      .filter((x) => x.reason_code === reason && x.customer.preferred_language === lang && !x.awb.startsWith('DLVS'))
      .slice(0, 2)) {
      const s = await tms.getShipment(n.awb);
      if (s.status === 'NDR' && !s.opted_out && s.timeline!.length === 1) return n;
    }
  }
  throw new Error(`no untouched ${reason} parcel found`);
}
const results = await Promise.all(
  scenarios.map(async (sc, i) => {
    try {
      const api_key = keys.length ? keys[i % keys.length]! : (await Tms.createTenant('live-smoke')).api_key;
      const tms = new Tms(api_key);
      const ndr = keys.length
        ? await untouched(tms, sc.reason, sc.lang === 'hinglish' ? 'hi' : sc.lang)
        : await tms.createSandboxNdr({ reason_code: sc.reason, language: sc.lang, customer_name: 'Smoke Test' });
      const conv = await post('/api/eval/conversations', { awb: ndr.awb, tms_api_key: api_key });
      const replies: string[] = [];
      let slowest = 0;
      for (const text of sc.turns) {
        const t = Date.now();
        replies.push(
          (await post(`/api/eval/conversations/${conv.conversation_id}/messages`, { text })).messages.map((m: any) => m.text).join('\n'),
        );
        slowest = Math.max(slowest, Date.now() - t);
      }
      const ok = conv.messages.length === 1 && sc.ok(await tms.getShipment(ndr.awb), replies);
      return {
        ok,
        line: `${ok ? 'PASS' : 'FAIL'}  ${sc.name} (slowest reply ${(slowest / 1000).toFixed(1)} s)${ok ? '' : '\n' + replies.join('\n--\n')}`,
      };
    } catch (e) {
      return { ok: false, line: `FAIL  ${sc.name}: ${(e as Error).message}` };
    }
  }),
);
console.log(results.map((r) => r.line).join('\n'));
process.exit(results.every((r) => r.ok) ? 0 : 1);
