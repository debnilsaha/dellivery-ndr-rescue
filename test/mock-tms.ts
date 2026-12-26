// In-process copy of the TMS sandbox, built from its observed behaviour, with switchable faults.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { istDate, weekday } from '../src/dates.ts';
import type { Ndr, Shipment } from '../src/types.ts';

export interface Faults {
  error500: number;
  loseResponse: number;
  lostAs: '500' | 'drop';
  rateLimit: number;
  down: boolean;
  noSandbox?: boolean;
}
const SERVED = /^(110016|226010|400021|411021|500032|560038|600020|641012|800012)$/;

export class MockTms {
  faults: Faults = { error500: 0, loseResponse: 0, lostAs: 'drop', rateLimit: Infinity, down: false };
  shipments = new Map<string, Shipment>();
  ndrs: Ndr[] = [];
  requests: { method: string; path: string; key?: string }[] = [];
  now: () => number = Date.now;
  private replays = new Map<string, unknown>();
  private window: number[] = [];
  private server!: Server;
  url = '';

  async start(): Promise<this> {
    this.server = createServer((req, res) => {
      let raw = '';
      req
        .on('data', (c) => (raw += c))
        .on('end', () => {
          const path = req.url!,
            key = req.headers['idempotency-key'] as string | undefined;
          this.requests.push({ method: req.method!, path, key });
          const send = (status: number, body: unknown, headers = {}) => {
            res.writeHead(status, { 'content-type': 'application/json', ...headers });
            res.end(JSON.stringify(body));
          };
          const err = (status: number, code: string, headers = {}) => send(status, { error: { code, message: code } }, headers);
          const t = Date.now();
          this.window = this.window.filter((x) => x > t - 1000);
          if (this.window.length >= this.faults.rateLimit) return err(429, 'RATE_LIMITED', { 'retry-after': '1' });
          this.window.push(t);
          if (this.faults.down || Math.random() < this.faults.error500) return err(500, 'INTERNAL');
          const isWrite = req.method === 'POST' && path.startsWith('/v1/shipments/');
          const [status, body, headers] = this.handle(req.method!, path, raw ? JSON.parse(raw) : {}, key);
          // The write has happened; the caller may never hear about it.
          if (isWrite && status < 300 && Math.random() < this.faults.loseResponse)
            return this.faults.lostAs === 'drop' ? void req.socket.destroy() : err(500, 'INTERNAL');
          send(status, body, headers);
        });
    });
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }
  stop() {
    this.server.closeAllConnections();
    this.server.close();
  }

  addNdr(over: Partial<Ndr> & { awb: string }): Ndr {
    const ndr: Ndr = {
      ndr_id: 'NDR' + over.awb,
      brand: 'boAt',
      reason_code: 'CUSTOMER_NOT_REACHABLE',
      courier_remark: 'Phone switched off',
      attempt_no: 1,
      attempted_at: new Date(this.now()).toISOString(),
      payment_mode: 'COD',
      cod_amount: 499,
      customer: { name: 'Kavya Sharma', phone: '9167021521', preferred_language: 'en' },
      address: { line1: '108, Civil Lines', city: 'Mumbai', pincode: '400021' },
      items: [{ sku: 'S1', name: 'Kurta', qty: 1 }],
      ...over,
    };
    this.ndrs.push(ndr);
    this.shipments.set(ndr.awb, {
      awb: ndr.awb,
      status: 'NDR',
      payment_mode: 'COD',
      address: ndr.address,
      next_attempt: null,
      opted_out: false,
      timeline: [],
    });
    return ndr;
  }
  events(awb: string, event: string) {
    return this.shipments.get(awb)!.timeline!.filter((e) => e.event === event);
  }

  private handle(method: string, path: string, body: any, key?: string): [number, unknown, object?] {
    const url = new URL(path, 'http://x');
    const bad = (s: number, code: string): [number, unknown] => [s, { error: { code, message: code } }];
    if (method === 'GET' && url.pathname === '/v1/ndr') {
      const awb = url.searchParams.get('awb');
      const list = awb ? this.ndrs.filter((n) => n.awb === awb) : this.ndrs;
      const page = Number(url.searchParams.get('page') ?? 1),
        per = Number(url.searchParams.get('per_page') ?? 50);
      return [
        200,
        {
          data: list.slice((page - 1) * per, page * per),
          page,
          per_page: per,
          total: list.length,
          next_page: page * per < list.length ? page + 1 : null,
        },
      ];
    }
    if (method === 'POST' && url.pathname === '/v1/sandbox/ndr')
      return this.faults.noSandbox
        ? bad(500, 'INTERNAL')
        : [
            201,
            this.addNdr({
              awb: `DLVS${String(this.ndrs.length).padStart(10, '0')}`,
              brand: 'Wakefit',
              reason_code: body.reason_code,
              customer: { name: body.customer_name, phone: '9000000000', preferred_language: body.language },
            }),
          ];
    const pin = url.pathname.match(/^\/v1\/pincodes\/(.*)$/)?.[1];
    if (pin) return [200, { pincode: pin, valid: /^\d{6}$/.test(pin), serviceable: SERVED.test(pin) }];
    const m = url.pathname.match(/^\/v1\/shipments\/([^/]+)(?:\/(.+))?$/);
    const s = m && this.shipments.get(m[1]!);
    if (!s) return bad(404, 'NOT_FOUND');
    if (method === 'GET') return [200, structuredClone(s)];
    if (key && this.replays.has(key)) return [200, this.replays.get(key), { 'idempotent-replay': 'true' }];
    if (s.opted_out && m[2] !== 'opt-out') return bad(409, 'OPTED_OUT');
    const add = (event: string, detail = '') => s.timeline!.push({ at: new Date().toISOString(), event, detail });
    if (m[2] === 'reattempt') {
      const t = this.now();
      if (body.date < istDate(0, t) || body.date > istDate(3, t) || weekday(body.date) === 0) return bad(422, 'BAD_DATE');
      if (!['morning', 'afternoon', 'evening'].includes(body.slot)) return bad(422, 'BAD_SLOT');
      s.status = 'REATTEMPT_SCHEDULED';
      s.next_attempt = { date: body.date, slot: body.slot };
      add('REATTEMPT_SCHEDULED', `${body.date} ${body.slot}`);
    } else if (m[2] === 'address') {
      if (!/^\d{6}$/.test(body.pincode)) return bad(422, 'BAD_PINCODE');
      if (!SERVED.test(body.pincode)) return bad(422, 'NOT_SERVICEABLE');
      s.address = body;
      add('ADDRESS_UPDATED');
    } else if (m[2] === 'payment-mode') {
      s.payment_mode = 'PREPAID_PENDING';
      s.payment_link = `https://pay.dellivery.example/${s.awb}`;
      add('PAYMENT_LINK_SENT');
    } else if (m[2] === 'rto') {
      s.status = 'RTO_CONFIRMED';
      s.next_attempt = null;
      add('RTO_CONFIRMED', body.reason);
    } else if (m[2] === 'opt-out') {
      s.opted_out = true;
      add('CUSTOMER_OPTED_OUT');
    }
    const { timeline: _, ...out } = structuredClone(s);
    if (key) this.replays.set(key, out);
    return [200, out];
  }
}
