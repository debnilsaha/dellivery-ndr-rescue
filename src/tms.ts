// Client for Dellivery's TMS: rate limited, retried with backoff, paginated, idempotent.
import { config } from './config.ts';
import { log } from './mask.ts';
import type { Ndr, Shipment } from './types.ts';

export class TmsError extends Error {
  status: number;
  code: string;
  /** True when the TMS answered and said no. False when we do not know whether a write was applied. */
  definite: boolean;
  constructor(status: number, code: string, message: string) {
    super(`${code}: ${message}`);
    this.status = status;
    this.code = code;
    this.definite = status >= 400 && status < 500 && status !== 429 && status !== 408;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Sliding-window limiter, shared by everyone using the same API key. Customer-facing calls go ahead of background ones. */
class Limiter {
  private sent: number[] = [];
  private queue: { urgent: boolean; go: () => void }[] = [];
  private timer: NodeJS.Timeout | null = null;
  private pausedUntil = 0;
  private perMinute: number;
  constructor(perMinute: number) { this.perMinute = perMinute; }

  acquire(urgent: boolean): Promise<void> {
    return new Promise((go) => {
      const job = { urgent, go };
      const firstBackground = this.queue.findIndex((j) => !j.urgent);
      if (urgent && firstBackground >= 0) this.queue.splice(firstBackground, 0, job);
      else this.queue.push(job);
      this.pump();
    });
  }
  /** The server said 429: everybody waits, not just the caller. */
  pause(ms: number): void { this.pausedUntil = Math.max(this.pausedUntil, Date.now() + ms); }

  private pump(): void {
    if (this.timer) return;
    while (this.queue.length) {
      const now = Date.now();
      this.sent = this.sent.filter((t) => t > now - 60_000);
      // Background work may only use 2/3 of the budget, so a customer never waits behind a poll.
      const cap = this.queue[0]!.urgent ? this.perMinute : Math.ceil(this.perMinute * 0.66);
      let wait = this.pausedUntil - now;
      if (this.sent.length >= cap) wait = Math.max(wait, this.sent[this.sent.length - cap]! + 60_000 - now);
      if (wait > 0) {
        // Re-check at least every second so that an urgent call can overtake a waiting background one.
        this.timer = setTimeout(() => { this.timer = null; this.pump(); }, Math.min(wait + 5, 1000));
        return;
      }
      this.sent.push(now);
      this.queue.shift()!.go();
    }
  }
}
const limiters = new Map<string, Limiter>();
const limiterFor = (key: string) => {
  let l = limiters.get(key);
  if (!l) limiters.set(key, (l = new Limiter(config.tmsRatePerMin)));
  return l;
};

export interface TmsOptions { baseUrl?: string; urgent?: boolean; maxAttempts?: number; baseDelayMs?: number; timeoutMs?: number }

export class Tms {
  private key: string;
  private base: string;
  private urgent: boolean;
  private maxAttempts: number;
  private baseDelay: number;
  private timeout: number;
  constructor(key: string, o: TmsOptions = {}) {
    this.key = key;
    this.base = o.baseUrl ?? config.tmsBaseUrl;
    this.urgent = o.urgent ?? true;
    this.maxAttempts = o.maxAttempts ?? config.tmsMaxAttempts;
    this.baseDelay = o.baseDelayMs ?? 300;
    this.timeout = o.timeoutMs ?? config.tmsTimeoutMs;
  }

  /**
   * Retries 5xx, 429, timeouts, dropped connections and unreadable bodies. That is safe for writes only because
   * every write carries an Idempotency-Key that stays the same across retries (and restarts, see writeback.ts).
   */
  private async request<T>(method: string, path: string, body?: unknown, idempotencyKey?: string): Promise<{ data: T; attempts: number; replayed: boolean }> {
    if (method === 'POST' && !idempotencyKey && !path.startsWith('/v1/sandbox') && path !== '/v1/webhooks') throw new Error('TMS writes need an Idempotency-Key');
    let last = new TmsError(0, 'NETWORK', 'no response');
    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      if (this.key) await limiterFor(this.key).acquire(this.urgent);
      let wait = this.baseDelay * 2 ** (attempt - 1) * (0.75 + Math.random() / 2);
      try {
        const res = await fetch(this.base + path, {
          method,
          headers: { ...(this.key && { authorization: `Bearer ${this.key}` }), ...(body !== undefined && { 'content-type': 'application/json' }), ...(idempotencyKey && { 'idempotency-key': idempotencyKey }) },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(this.timeout),
        });
        const text = await res.text();
        if (res.ok) return { data: JSON.parse(text) as T, attempts: attempt, replayed: res.headers.get('idempotent-replay') === 'true' };
        let err: { code?: string; message?: string } = {};
        try { err = JSON.parse(text).error ?? {}; } catch { /* HTML error page */ }
        last = new TmsError(res.status, err.code ?? `HTTP_${res.status}`, err.message ?? 'request failed');
        if (last.definite) throw last;
        if (res.status === 429) {
          const after = Number(res.headers.get('retry-after'));
          wait = Math.min(Number.isFinite(after) && after > 0 ? after * 1000 + 100 : 2000, 60_000);
          if (this.key) limiterFor(this.key).pause(wait);
        }
      } catch (e) {
        if (e instanceof TmsError && e.definite) throw e;
        if (!(e instanceof TmsError)) last = new TmsError(0, 'NO_RESPONSE', (e as Error).message);
      }
      log('warn', 'tms_retry', { method, attempt, code: last.code });
      if (attempt < this.maxAttempts) await sleep(wait);
    }
    throw last;
  }

  async listNdrPage(page: number, status = 'open', perPage = 50) {
    return (await this.request<{ data: Ndr[]; next_page: number | null; total: number }>('GET', `/v1/ndr?status=${status}&page=${page}&per_page=${perPage}`)).data;
  }
  /** Walks every page. Events can close while we page, so callers must upsert rather than count. */
  async *listNdrs(status = 'open'): AsyncGenerator<Ndr[]> {
    let page: number | null = 1;
    while (page) {
      const res: { data: Ndr[]; next_page: number | null } = await this.listNdrPage(page, status);
      yield res.data;
      page = res.next_page && res.next_page > page ? res.next_page : null;
    }
  }
  async getNdr(awb: string): Promise<Ndr | null> {
    const { data } = await this.request<{ data: Ndr[] }>('GET', `/v1/ndr?awb=${encodeURIComponent(awb)}`);
    return data.data.find((n) => n.awb === awb) ?? null;
  }
  async getShipment(awb: string): Promise<Shipment> {
    return (await this.request<Shipment>('GET', `/v1/shipments/${encodeURIComponent(awb)}`)).data;
  }
  async checkPincode(pincode: string): Promise<{ valid: boolean; serviceable: boolean }> {
    return (await this.request<{ valid: boolean; serviceable: boolean }>('GET', `/v1/pincodes/${encodeURIComponent(pincode)}`)).data;
  }
  write(awb: string, path: 'reattempt' | 'address' | 'payment-mode' | 'rto' | 'opt-out', body: unknown, idempotencyKey: string) {
    return this.request<Shipment>('POST', `/v1/shipments/${encodeURIComponent(awb)}/${path}`, body, idempotencyKey);
  }
  async registerWebhook(url: string): Promise<void> { await this.request('POST', '/v1/webhooks', { url }); }
  async createSandboxNdr(body: { reason_code: string; language: string; customer_name: string }): Promise<Ndr> {
    return (await this.request<Ndr>('POST', '/v1/sandbox/ndr', body)).data;
  }
  static async createTenant(name: string): Promise<{ tenant_id: string; api_key: string }> {
    return (await new Tms('').request<{ tenant_id: string; api_key: string }>('POST', '/v1/sandbox/tenants', { name })).data;
  }
}
