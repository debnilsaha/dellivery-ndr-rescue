// The orchestrator: ties conversations, agent, LLM, TMS and database together.
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { decide, opening, prompt, type Turn } from './agent.ts';
import { sharedBudget } from './budget.ts';
import { config } from './config.ts';
import { checkDate, showDate } from './dates.ts';
import type { Db, Row } from './db.ts';
import { nextStep, PAGE_OPEN_MS, type Step } from './followup.ts';
import { DESK_REPLIES, hoursText, lastDate, SLOT_NAME, t, vars } from './i18n.ts';
import { log } from './mask.ts';
import { type Understanding, understand } from './nlu.ts';
import { read } from './reader.ts';
import { describe } from './suggest.ts';
import { Tms, type TmsOptions } from './tms.ts';
import type { Action, AgentState, BrandConfig, Lang, Ndr, Shipment, Slot } from './types.ts';
import { Writeback, type WriteResult } from './writeback.ts';

export type Source = 'pilot' | 'demo' | 'eval' | 'simulated';
/** What we send, and the same in English for the desk. */
interface Line {
  text: string;
  en?: string;
}
export class UserError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const LANGS: Lang[] = ['en', 'hi', 'hinglish', 'ta'];
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const secretKey = createHash('sha256')
  .update('tms-key:' + config.appSecret)
  .digest();
function encrypt(plain: string): string {
  const iv = randomBytes(12),
    c = createCipheriv('aes-256-gcm', secretKey, iv);
  return Buffer.concat([iv, c.update(plain, 'utf8'), c.final(), c.getAuthTag()]).toString('base64');
}
function decrypt(enc: string): string {
  const b = Buffer.from(enc, 'base64'),
    d = createDecipheriv('aes-256-gcm', secretKey, b.subarray(0, 12));
  d.setAuthTag(b.subarray(-16));
  return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString('utf8');
}

const TMS_DOWN = 'TMS has not accepted an update yet; still retrying';
export class Service {
  readonly db: Db;
  readonly writeback: Writeback;
  private tmsOptions: TmsOptions;
  private locks = new Map<string, Promise<unknown>>();
  private brandFile: { default: Omit<BrandConfig, 'brand'>; brands: Record<string, Partial<BrandConfig>> };
  now: () => number = Date.now; // replaced in tests

  constructor(db: Db, tmsOptions: TmsOptions = {}) {
    this.db = db;
    this.tmsOptions = tmsOptions;
    this.writeback = new Writeback(db, this.event.bind(this));
    this.brandFile = JSON.parse(readFileSync(new URL('../config/brands.json', import.meta.url), 'utf8'));
  }

  // ---------- small helpers ----------
  async event(tenantId: string, awb: string, convId: string | null, type: string, detail: Record<string, unknown> = {}): Promise<void> {
    await this.db.q(`INSERT INTO events (tenant_id, awb, conv_id, type, detail) VALUES ($1,$2,$3,$4,$5)`, [
      tenantId,
      awb,
      convId,
      type,
      JSON.stringify(detail),
    ]);
  }
  /** One turn at a time per shipment: a double-tapped "yes" is handled after, not alongside, the first one. */
  private async lock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const before = this.locks.get(key) ?? Promise.resolve();
    const job = () => this.lease(key, fn) as Promise<T>;
    const run = before.then(job, job);
    const tail = run.catch(() => {});
    this.locks.set(key, tail);
    try {
      return await run;
    } finally {
      if (this.locks.get(key) === tail) this.locks.delete(key);
    }
  }
  /** The same guarantee across several instances: a row in the database that expires unless its owner keeps renewing it. */
  async lease<T>(key: string, fn: () => Promise<T>, wait = true): Promise<T | null> {
    const owner = randomUUID();
    const take = () =>
      this.db.q(
        `INSERT INTO leases (key, owner, until) VALUES ($1, $2, now() + interval '30 seconds')
      ON CONFLICT (key) DO UPDATE SET owner = excluded.owner, until = excluded.until WHERE leases.until < now() RETURNING key`,
        [key, owner],
      );
    while (!(await take()).length) {
      if (!wait) return null;
      await new Promise((r) => setTimeout(r, 100));
    }
    const renew = setInterval(
      () =>
        void this.db
          .q(`UPDATE leases SET until = now() + interval '30 seconds' WHERE key = $1 AND owner = $2`, [key, owner])
          .catch(() => {}),
      10_000,
    );
    try {
      return await fn();
    } finally {
      clearInterval(renew);
      await this.db.q(`DELETE FROM leases WHERE key = $1 AND owner = $2`, [key, owner]).catch(() => {});
    }
  }
  async tenant(kind: 'main' | 'eval', apiKey: string): Promise<string> {
    const id = hash('tenant:' + apiKey).slice(0, 16);
    await this.db.q(
      `INSERT INTO tenants (id, kind, key_hash, key_enc) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO UPDATE SET key_enc = excluded.key_enc`,
      [id, kind, hash(apiKey), encrypt(apiKey)],
    );
    return id;
  }
  async tms(tenantId: string, options: TmsOptions = {}): Promise<Tms> {
    const [row] = await this.db.q(`SELECT key_enc FROM tenants WHERE id = $1`, [tenantId]);
    if (!row) throw new Error('unknown tenant');
    return new Tms(decrypt(row.key_enc), { budget: sharedBudget(this.db, tenantId, config.tmsRatePerMin), ...this.tmsOptions, ...options });
  }
  async brand(name: string): Promise<BrandConfig> {
    const [row] = await this.db.q(
      `SELECT config FROM brands WHERE brand = $1 AND ($2::int = 0 OR saved_at > now() - $2::int * interval '1 minute')`,
      [name, config.brandResetMin],
    );
    return { ...this.brandFile.default, ...this.brandFile.brands[name], ...row?.config, brand: name };
  }
  async saveBrand(name: string, c: Omit<BrandConfig, 'brand'>): Promise<void> {
    await this.db.q(
      `INSERT INTO brands (brand, config) VALUES ($1,$2) ON CONFLICT (brand) DO UPDATE SET config = excluded.config, saved_at = now()`,
      [name, JSON.stringify(c)],
    );
  }
  async conv(id: string): Promise<Row> {
    const [row] = await this.db.q(
      `SELECT c.*, s.ndr, s.opted_out FROM conversations c JOIN shipments s USING (tenant_id, awb) WHERE c.id = $1`,
      [id],
    );
    if (!row) throw new UserError(404, 'conversation not found');
    return row;
  }
  private async say(conv: Row, lines: Line[], author = 'agent', channel = 'chat'): Promise<{ text: string }[]> {
    const out = lines.filter((l) => l.text);
    for (const { text, en } of out)
      await this.db.q(`INSERT INTO messages (conv_id, author, text, en, channel) VALUES ($1,$2,$3,$4,$5)`, [
        conv.id,
        author,
        text,
        en === text ? null : (en ?? null),
        channel,
      ]);
    if (out.length)
      await this.db.q(`UPDATE conversations SET last_out_at = $2, cost_inr = cost_inr + $3 WHERE id = $1`, [
        conv.id,
        new Date(this.now()),
        channel === 'chat' ? out.length * config.messageCostInr : 0,
      ]);
    return out.map(({ text }) => ({ text }));
  }
  private llmAffordable = async (): Promise<boolean> => {
    const [r] = await this.db.q(
      `SELECT COALESCE(sum((detail->>'cost_inr')::float), 0)::float AS spent FROM events WHERE type = 'llm_call' AND at > now() - interval '1 day'`,
    );
    return r!.spent < config.llmDailyInr;
  };

  // ---------- NDR intake ----------
  /** Idempotent: the webhook and the poller may both deliver the same event. Returns true when it is new. */
  async upsertNdr(tenantId: string, ndr: Ndr): Promise<boolean> {
    const [tenant] = await this.db.q(`SELECT kind FROM tenants WHERE id = $1`, [tenantId]);
    // STOP is about the person, so it covers all their shipments. Sandbox-made NDRs all share one fake phone number,
    // so there (and for eval keys) the opt-out is kept per shipment.
    const synthetic = tenant?.kind === 'eval' || /^DLVS/.test(ndr.awb);
    const optoutKey = hash(synthetic ? `awb:${ndr.awb}` : `phone:${ndr.customer.phone}`);
    const rows = await this.db.q(
      `INSERT INTO shipments (tenant_id, awb, ndr_id, ndr, brand, reason, attempted_at, optout_key, opted_out)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8, EXISTS (SELECT 1 FROM shipments WHERE tenant_id = $1 AND optout_key = $8 AND opted_out))
       ON CONFLICT (tenant_id, awb) DO UPDATE SET ndr = excluded.ndr, ndr_id = excluded.ndr_id, reason = excluded.reason, attempted_at = excluded.attempted_at
       WHERE shipments.ndr_id <> excluded.ndr_id RETURNING awb`,
      [tenantId, ndr.awb, ndr.ndr_id, JSON.stringify(ndr), ndr.brand, ndr.reason_code, ndr.attempted_at, optoutKey],
    );
    if (rows.length)
      await this.event(tenantId, ndr.awb, null, 'ndr_received', {
        reason: ndr.reason_code,
        attempt_no: ndr.attempt_no,
        attempted_at: ndr.attempted_at,
      });
    return rows.length > 0;
  }

  // ---------- conversation ----------
  async start(
    tenantId: string,
    ndr: Ndr,
    source: Source,
    shipment?: Shipment,
    fast = false,
  ): Promise<{ id: string; chatToken: string; messages: { text: string }[] }> {
    return this.lock(`${tenantId}:${ndr.awb}`, async () => {
      await this.upsertNdr(tenantId, ndr);
      const open = await this.db.q(
        `SELECT id, chat_token, status FROM conversations WHERE tenant_id = $1 AND awb = $2 AND status IN ('active','needs_ops','human')`,
        [tenantId, ndr.awb],
      );
      if (open.length && source !== 'eval') throw new UserError(409, 'a conversation is already open for this shipment');
      if (open.length)
        await this.db.q(`UPDATE conversations SET status = 'closed', attention = NULL WHERE id = ANY($1::text[])`, [open.map((o) => o.id)]);

      const brand = await this.brand(ndr.brand);
      const wish = LANGS.find((l) => l === ndr.customer.preferred_language) ?? 'en';
      const lang = brand.languages.includes(wish) ? wish : brand.languages[0]!;
      const booked = shipment?.status === 'REATTEMPT_SCHEDULED' ? shipment.next_attempt : null;
      const state: AgentState = { stage: 'open', draft: {}, unknowns: 0, bookings: 0, booked };
      if (ndr.reason_code === 'ADDRESS_ISSUE') {
        state.awaiting = 'address';
        state.asked = { address: 1 };
      }
      const [ship] = await this.db.q(`SELECT opted_out FROM shipments WHERE tenant_id = $1 AND awb = $2`, [tenantId, ndr.awb]);
      const optedOut = Boolean(ship?.opted_out || shipment?.opted_out);
      if (shipment?.opted_out && !ship?.opted_out)
        await this.db.q(`UPDATE shipments SET opted_out = true WHERE tenant_id = $1 AND awb = $2`, [tenantId, ndr.awb]);

      const id = randomUUID().slice(0, 13).replace('-', ''),
        chatToken = randomBytes(18).toString('base64url');
      await this.db.q(
        `INSERT INTO conversations (id, tenant_id, awb, source, brand, reason, lang, status, state, chat_token, started_at, fast) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          id,
          tenantId,
          ndr.awb,
          source,
          ndr.brand,
          ndr.reason_code,
          lang,
          optedOut ? 'opted_out' : 'active',
          JSON.stringify(state),
          chatToken,
          new Date(this.now()),
          fast,
        ],
      );
      if (optedOut) {
        await this.event(tenantId, ndr.awb, id, 'not_contacted_opted_out');
        return { id, chatToken, messages: [] };
      }
      await this.event(tenantId, ndr.awb, id, 'conversation_started', { reason: ndr.reason_code, lang, source });
      return {
        id,
        chatToken,
        messages: await this.say({ id }, [{ text: opening(ndr, brand, lang, this.now()), en: opening(ndr, brand, 'en', this.now()) }]),
      };
    });
  }

  /** Eval hook and webhook path: read the NDR from the TMS first. */
  async startByAwb(tenantId: string, awb: string, source: Source) {
    const tms = await this.tms(tenantId);
    const [ndr, shipment] = await Promise.all([tms.getNdr(awb), tms.getShipment(awb)]);
    if (!ndr) throw new UserError(404, 'no NDR for this AWB');
    return this.start(tenantId, ndr, source, shipment);
  }

  /** One customer message in, the agent's replies out, after every TMS write it caused has finished. */
  async receive(convId: string, text: string, channel = 'chat'): Promise<{ text: string }[]> {
    const { tenant_id, awb } = await this.conv(convId);
    return this.lock(`${tenant_id}:${awb}`, async () => {
      const conv = await this.conv(convId),
        raw = text.slice(0, 2000);
      const [message] = await this.db.q(`INSERT INTO messages (conv_id, author, text, channel) VALUES ($1,'customer',$2,$3) RETURNING id`, [
        convId,
        raw,
        channel,
      ]);
      await this.db.q(`UPDATE conversations SET last_in_at = $2, first_reply_at = COALESCE(first_reply_at, $2) WHERE id = $1`, [
        convId,
        new Date(this.now()),
      ]);
      return this.respond(conv, message!.id, raw, channel);
    });
  }
  private async respond(conv: Row, messageId: number, raw: string, channel: string): Promise<{ text: string }[]> {
    const { id: convId, tenant_id, awb } = conv,
      ndr = conv.ndr as Ndr,
      state = conv.state as AgentState,
      now = this.now();
    if (conv.status === 'opted_out' || conv.opted_out) return []; // STOP is final, whatever comes next
    const understood = (u: Understanding, by: 'rules' | 'rules and AI') =>
      this.db.q(`UPDATE messages SET heard = $2 WHERE id = $1`, [messageId, JSON.stringify({ labels: describe(u, now), by })]);

    if (conv.status === 'human') {
      // A person is handling this chat. The agent stays quiet, except that STOP is always honoured.
      const u = understand(raw, conv.lang, conv.brand, now);
      await understood(u, 'rules');
      if (!u.stop) {
        await this.event(tenant_id, awb, convId, 'customer_message_for_ops');
        return [];
      }
    }
    const brand = await this.brand(conv.brand);
    const { u, llm } = await read(raw, conv.lang, ndr, state, now, this.llmAffordable);
    await understood(u, llm?.reading ? 'rules and AI' : 'rules');
    if (llm) {
      // what was sent is masked, and stored so that anyone can check it
      await this.db.q(`UPDATE conversations SET cost_inr = cost_inr + $2, llm_calls = llm_calls + 1 WHERE id = $1`, [convId, llm.costInr]);
      await this.event(tenant_id, awb, convId, 'llm_call', {
        prompt: llm.prompt,
        reading: llm.reading,
        model: llm.model,
        tokens_in: llm.tokensIn,
        tokens_out: llm.tokensOut,
        cost_inr: Number(llm.costInr.toFixed(4)),
      });
    }
    const lang: Lang = brand.languages.includes(u.lang) ? u.lang : conv.lang;

    const alreadyClosed = conv.status === 'closed' && conv.outcome === 'close_politely';
    const pins = new Map<string, Promise<{ valid: boolean; serviceable: boolean } | null>>();
    const lookUp = async (pin: string) =>
      (await this.tms(tenant_id)).checkPincode(pin).catch((e) => {
        log('warn', 'pincode_check_failed', { error: e });
        return null;
      });
    const input = { ndr, brand, state, u, lang, now, checkPincode: (pin: string) => pins.get(pin) ?? pins.set(pin, lookUp(pin)).get(pin)! };
    const turn = await decide(input);
    const english = lang === 'en' ? turn : await decide({ ...input, lang: 'en' }); // the same decision, worded for the desk
    for (const e of turn.events) await this.event(tenant_id, awb, convId, e.type, e.detail);
    conv.lang = lang;
    if (turn.act === 'close' && alreadyClosed) return []; // we said we would not bother them again

    let lines: Line[] = turn.replies.map((text, i) => ({ text, en: english.replies[i] }));
    const patch: Row = {
      lang,
      status: ['closed', 'resolved'].includes(conv.status) && turn.state.stage !== 'done' ? 'active' : conv.status,
      attention: turn.attention ?? conv.attention,
    };
    if (turn.act === 'opt_out') {
      // Local flag first: even if the TMS is down, no further message can go out.
      await this.db.q(
        `UPDATE shipments SET opted_out = true WHERE tenant_id = $1 AND optout_key = (SELECT optout_key FROM shipments WHERE tenant_id = $1 AND awb = $2)`,
        [tenant_id, awb],
      );
      await this.db.q(
        `UPDATE conversations SET status = 'opted_out', attention = NULL, taken_by = NULL, call_state = NULL WHERE tenant_id = $1 AND awb IN (SELECT awb FROM shipments WHERE tenant_id = $1 AND opted_out) AND status <> 'closed'`,
        [tenant_id],
      );
      await this.db.q(`UPDATE writes SET status = 'superseded', done_at = now() WHERE conv_id = $1 AND status = 'pending'`, [convId]);
      await this.event(tenant_id, awb, convId, 'opted_out');
      patch.status = 'opted_out';
      patch.attention = null;
      patch.outcome = conv.outcome ?? 'opt_out';
      await this.writeback.send(await this.writeback.enqueue(conv, 'opt_out', {}), await this.tms(tenant_id));
    } else if (turn.act === 'close') {
      patch.status = 'closed';
      patch.outcome = conv.outcome ?? 'close_politely';
      await this.event(tenant_id, awb, convId, 'closed_politely');
    } else if (turn.act === 'handoff') {
      patch.status = 'needs_ops';
      await this.event(tenant_id, awb, convId, 'handed_to_ops', { reason: turn.attention });
    } else if (turn.act === 'commit') {
      const [also] = lines,
        done = await this.commit(conv, turn, patch);
      lines = also && done[0] ? [{ text: `${also.text}\n${done[0].text}`, en: `${also.en}\n${done[0].en}` }] : done;
    }
    await this.save(convId, turn.state, patch);
    return this.say(conv, lines, 'agent', channel);
  }

  private async save(convId: string, state: AgentState, p: Row): Promise<void> {
    await this.db.q(
      `UPDATE conversations SET state = $2, lang = $3, status = $4, attention = $5, outcome = COALESCE($6, outcome), outcome_detail = COALESCE($7, outcome_detail), resolved_at = COALESCE(resolved_at, $8) WHERE id = $1`,
      [
        convId,
        JSON.stringify(state),
        p.lang,
        p.status,
        p.attention ?? null,
        p.outcome ?? null,
        p.outcome_detail ? JSON.stringify(p.outcome_detail) : null,
        p.resolved_at ?? null,
      ],
    );
  }

  /** The customer confirmed: turn the draft into TMS writes and word the answer from what the TMS really said. */
  private async commit(conv: Row, turn: Turn, patch: Row): Promise<Line[]> {
    const { state } = turn;
    const d = state.draft;
    const ndr = conv.ndr as Ndr;
    const lang = conv.lang as Lang;
    const now = this.now();
    const lines: Line[] = [];
    const add = (text: (l: Lang) => string) => lines.push({ text: text(lang), en: text('en') });
    const oneMessage = (): Line[] => [{ text: lines.map((l) => l.text).join('\n'), en: lines.map((l) => l.en).join('\n') }];
    const tms = await this.tms(conv.tenant_id);
    await this.event(conv.tenant_id, conv.awb, conv.id, 'customer_confirmed', {
      rto: d.rto ?? null,
      prepaid: d.prepaid ?? false,
      address: Boolean(d.address),
      date: d.date ?? null,
      slot: d.slot ?? null,
    });

    // Time may have passed since we proposed the slot.
    const problem = d.date && d.slot ? checkDate(d.date, d.slot, now) : null;
    if (problem) {
      add((l) => t(problem, l, { to: showDate(lastDate(now), l, now) }));
      delete d.date;
      delete d.slot;
    }
    const jobs: [Action, Record<string, unknown>][] = [];
    if (d.rto) jobs.push(['rto', { reason: d.rto === 'not_ordered' ? 'Customer says not ordered' : 'Customer refused' }]);
    // "The address is right": nothing to update.
    const file = state.address ?? ndr.address;
    const same =
      d.address &&
      d.address.line1 === file.line1 &&
      d.address.pincode === file.pincode &&
      (d.address.landmark ?? '') === (file.landmark ?? '');
    if (same) {
      state.addressDone = true;
      delete d.address;
    }
    if (d.address)
      jobs.push([
        'address_update',
        { line1: d.address.line1, landmark: d.address.landmark ?? '', city: d.address.city, pincode: d.address.pincode },
      ]);
    if (d.prepaid) jobs.push(['prepaid', { mode: 'prepaid' }]);
    if (d.date && d.slot)
      jobs.push([
        'reattempt',
        {
          date: d.date,
          slot: d.slot,
          note:
            [d.hours && `Customer is available ${hoursText(d.hours, 'en')}`, d.note].filter(Boolean).join('. ') ||
            'Confirmed by customer on chat',
        },
      ]);

    let slow = false;
    const leftover: AgentState['draft'] = d.date && !d.slot ? { date: d.date } : {};
    if (d.note && !(d.date && d.slot)) leftover.note = d.note;
    for (const [action, payload] of jobs) {
      const result = await this.writeback.send(await this.writeback.enqueue(conv, action, payload), tms);
      if (result.status === 'rejected') {
        if (result.code === 'OPTED_OUT') {
          patch.status = 'opted_out';
          return [];
        }
        if (result.code === 'NOT_SERVICEABLE' || result.code === 'BAD_PINCODE') {
          // Do not send a courier to an address the TMS refused: keep the rest and ask again.
          Object.assign(leftover, { ...d, address: { ...d.address, pincode: undefined } });
          state.draft = leftover;
          state.stage = 'address';
          state.awaiting = 'pincode';
          lines.length = 0;
          add((l) => t(result.code === 'BAD_PINCODE' ? 'bad_pincode' : 'unserviceable', l, { pin: String(payload.pincode) }));
          return lines;
        }
        if (result.code === 'BAD_DATE' || result.code === 'BAD_SLOT') {
          add((l) => t('range', l, { to: showDate(lastDate(now), l, now) }));
          continue;
        }
        patch.status = 'needs_ops';
        patch.attention = `TMS rejected ${action}: ${result.code}`;
        state.draft = {};
        state.stage = 'slot';
        add((l) => t('handoff', l));
        return oneMessage();
      }
      if (result.status === 'pending') slow = true;
      this.applied(state, patch, action, payload, now);
      if (action === 'prepaid') state.link = result.shipment?.payment_link ?? undefined;
      if (result.status === 'done') add((l) => this.doneText(action, payload, ndr, l, now, result));
    }
    state.draft = leftover;
    state.awaiting = undefined;
    state.unknowns = 0;
    const finished = Boolean(state.rtoDone || state.booked);
    state.stage = finished ? 'done' : 'slot';
    patch.status = state.flag ? 'needs_ops' : finished ? 'resolved' : 'active'; // a flag means that a person still has something to do
    patch.attention = state.flag ?? null;
    if (slow) add((l) => t('pending', l));
    // The address or payment is fixed, but the parcel only moves once a slot is booked.
    if (!finished) add((l) => prompt(state, ndr, l, now));
    return oneMessage();
  }

  private applied(state: AgentState, patch: Row, action: Action, payload: Row, now: number): void {
    if (action === 'rto') {
      state.rtoDone = true;
      state.booked = null;
    }
    if (action === 'address_update') Object.assign(state, { addressDone: true, address: payload });
    if (action === 'prepaid') state.prepaidDone = true;
    if (action === 'reattempt') {
      state.booked = { date: payload.date, slot: payload.slot };
      state.bookings++;
      state.rtoDone = false;
    }
    patch.outcome = state.rtoDone ? 'rto' : state.addressDone ? 'address_update' : state.prepaidDone ? 'prepaid' : 'reattempt';
    patch.outcome_detail = {
      address: state.addressDone ?? false,
      prepaid: state.prepaidDone ?? false,
      booked: state.booked ?? null,
      rto: state.rtoDone ?? false,
    };
    patch.resolved_at = new Date(now);
  }
  private doneText(action: Action, p: Row, ndr: Ndr, lang: Lang, now: number, r: WriteResult): string {
    const v = vars(ndr);
    if (action === 'reattempt') return t('done_slot', lang, { date: showDate(p.date, lang, now), slot: SLOT_NAME[p.slot as Slot][lang] });
    if (action === 'prepaid') return t('done_prepaid', lang, { ...v, link: r.shipment?.payment_link ?? '' });
    return t(action === 'rto' ? 'done_rto' : 'done_address', lang, v);
  }

  private doneLine(c: Row, action: Action, payload: Row, r: WriteResult): Line {
    const word = (l: Lang) => this.doneText(action, payload, c.ndr, l, this.now(), r);
    return { text: word(c.lang), en: word('en') };
  }

  // ---------- human takeover ----------
  async takeover(convId: string, by: string): Promise<void> {
    const c = await this.conv(convId);
    if (c.status === 'opted_out') throw new UserError(409, 'customer opted out: no more messages');
    await this.db.q(`UPDATE conversations SET status = 'human', taken_by = $2 WHERE id = $1`, [convId, by]);
    await this.event(c.tenant_id, c.awb, convId, 'human_takeover', { by });
  }
  async release(convId: string, by: string): Promise<void> {
    const { tenant_id, awb } = await this.conv(convId);
    await this.lock(`${tenant_id}:${awb}`, async () => {
      const c = await this.conv(convId);
      if (c.status !== 'human') throw new UserError(409, 'nobody has taken over this conversation');
      const { handed: _, flag: __, ...state } = c.state as AgentState; // the desk has dealt with it
      await this.db.q(`UPDATE conversations SET status = $2, state = $3, taken_by = NULL, attention = NULL WHERE id = $1`, [
        convId,
        state.stage === 'done' ? 'resolved' : 'active',
        JSON.stringify(state),
      ]);
      await this.event(tenant_id, awb, convId, 'returned_to_agent', { by });
      // The customer may have written something that nobody answered: that is the agent's now.
      const [last] = await this.db.q(`SELECT id, author, text, channel FROM messages WHERE conv_id = $1 ORDER BY id DESC LIMIT 1`, [
        convId,
      ]);
      if (last?.author === 'customer') await this.respond(await this.conv(convId), last.id, last.text, last.channel);
    });
  }
  /** Own words, or one of the ready replies in the customer's language. */
  async opsMessage(convId: string, message: { text: string } | { reply: string }, by: string): Promise<void> {
    const c = await this.conv(convId);
    if (c.opted_out || c.status === 'opted_out') throw new UserError(409, 'customer opted out: no more messages');
    if (c.status !== 'human') throw new UserError(409, 'take over the conversation first');
    await this.say(c, ['reply' in message ? this.deskReply(message.reply, c) : { text: message.text.slice(0, 2000) }], 'ops');
    await this.event(c.tenant_id, c.awb, convId, 'ops_message', { by });
  }
  deskReply(id: string, c: Row): Required<Line> {
    const reply = DESK_REPLIES[id];
    if (!reply) throw new UserError(400, 'unknown reply');
    const fill = (l: Lang) => reply[l].replace('{brand}', c.brand);
    return { text: fill(c.lang), en: fill('en') };
  }
  /** The desk uses the same outbox and the same checks as the agent. */
  async opsAction(convId: string, action: Action, payload: Row, by: string): Promise<WriteResult> {
    const { tenant_id, awb } = await this.conv(convId);
    return this.lock(`${tenant_id}:${awb}`, async () => {
      const c = await this.conv(convId);
      if (c.status !== 'human') throw new UserError(409, 'take over the conversation first');
      const tms = await this.tms(tenant_id);
      if (action === 'reattempt') {
        const problem = checkDate(String(payload.date), payload.slot, this.now());
        if (problem || !(payload.slot in SLOT_NAME)) throw new UserError(422, `cannot book this slot (${problem ?? 'bad slot'})`);
      }
      const r = await this.writeback.send(await this.writeback.enqueue(c, action, payload, by), tms);
      if (r.status === 'rejected') throw new UserError(422, `TMS rejected this: ${r.code}`);
      const state = c.state as AgentState;
      const patch: Row = { lang: c.lang, status: 'human', attention: null };
      this.applied(state, patch, action, payload, this.now());
      state.draft = {};
      state.awaiting = undefined;
      state.stage = state.booked || state.rtoDone ? 'done' : 'slot';
      await this.save(convId, state, patch);
      if (!c.opted_out && r.status === 'done') await this.say(c, [this.doneLine(c, action, payload, r)]);
      return r;
    });
  }

  // ---------- voice (rings inside the customer's web chat) ----------
  async ring(convId: string, by: string): Promise<void> {
    const c = await this.conv(convId);
    if (c.opted_out || c.status === 'opted_out') throw new UserError(409, 'customer opted out: no more calls');
    if (!(await this.brand(c.brand)).allowed_actions.includes('voice_call'))
      throw new UserError(409, `voice calls are switched off for ${c.brand}`);
    await this.db.q(`UPDATE conversations SET call_state = 'ringing', called_at = $2 WHERE id = $1`, [convId, new Date(this.now())]);
    await this.event(c.tenant_id, c.awb, convId, 'voice_call_ringing', { by });
  }
  /** Returns what to say when the customer picks up. It is part of the conversation like any other message. */
  async callEvent(convId: string, action: 'answer' | 'decline' | 'end'): Promise<string | null> {
    const c = await this.conv(convId);
    if (!c.call_state) return null;
    await this.db.q(`UPDATE conversations SET call_state = $2 WHERE id = $1`, [convId, action === 'answer' ? 'live' : null]);
    await this.event(
      c.tenant_id,
      c.awb,
      convId,
      { answer: 'voice_call_answered', decline: 'voice_call_declined', end: 'voice_call_ended' }[action],
    );
    if (action !== 'answer') return null;
    if (c.status === 'human') return (await this.say(c, [this.deskReply('hello', c)], 'ops', 'voice'))[0]!.text;
    const brand = await this.brand(c.brand),
      state = c.state as AgentState;
    const greeting = (l: Lang) => {
      const [hello, question] = opening(c.ndr, brand, l, this.now()).split('\n');
      return `${hello} ${state.stage === 'open' && !state.unknowns ? question : prompt(state, c.ndr, l, this.now())}`;
    };
    const [said] = await this.say(c, [{ text: greeting(c.lang), en: greeting('en') }], 'agent', 'voice');
    return said!.text;
  }

  // ---------- customers who stay silent (see followup.ts) ----------
  private async next(c: Row): Promise<Step | null> {
    return nextStep(c, (await this.brand(c.brand)).allowed_actions.includes('voice_call'));
  }
  /** Does what is due: for every conversation when the scheduler asks, for one when its chat page is open. */
  async chase(only?: string): Promise<void> {
    const due = async (c: Row) => {
      const next = await this.next(c);
      return next && next.at <= this.now() ? next.step : null;
    };
    const rows = await this.db.q(
      `SELECT c.*, s.opted_out FROM conversations c JOIN shipments s USING (tenant_id, awb)
      WHERE ${only ? 'c.id = $1' : `c.call_state IS NOT NULL OR (c.status = 'active' AND (c.last_in_at IS NULL OR c.last_in_at <= c.last_out_at) AND c.last_out_at < $1)`} ORDER BY c.last_out_at LIMIT 200`,
      [only ?? new Date(this.now() - 15_000)],
    );
    for (const row of rows) {
      if (await due(row))
        await this.lock(`${row.tenant_id}:${row.awb}`, async () => {
          for (;;) {
            // read it again under the lock: the customer may have answered just now
            const c = await this.conv(row.id),
              step = await due(c);
            if (!step) return;
            await this.follow(c, step);
          }
        });
    }
  }
  private async follow(c: Row, step: Step['step']): Promise<void> {
    const now = new Date(this.now()),
      event = (type: string, detail = {}) => this.event(c.tenant_id, c.awb, c.id, type, detail);
    if (step === 'reminder') {
      await this.db.q(`UPDATE conversations SET reminded_at = $2 WHERE id = $1`, [c.id, now]);
      await event('reminder_sent');
      const word = (l: Lang) => `${t('one_reminder', l, vars(c.ndr))}\n${prompt(c.state, c.ndr, l, this.now())}\n${t('stop_hint', l)}`;
      await this.say(c, [{ text: word(c.lang), en: word('en') }]);
    } else if (step === 'call' && +c.seen_at > this.now() - PAGE_OPEN_MS) {
      await this.ring(c.id, 'agent');
    } else if (step === 'call_over') {
      await this.db.q(`UPDATE conversations SET call_state = NULL WHERE id = $1`, [c.id]);
      await event(c.call_state === 'ringing' ? 'voice_call_missed' : 'voice_call_ended');
    } else {
      // nothing left to try, or a call would not reach them because the chat is closed
      const reason = c.called_at ? 'No reply to one reminder and one call' : 'No reply after one reminder';
      await this.db.q(
        `UPDATE conversations SET status = 'needs_ops', attention = $2, outcome = COALESCE(outcome, 'no_reply') WHERE id = $1`,
        [c.id, reason],
      );
      await event('handed_to_ops', { reason });
    }
  }
  /** The customer's chat page is open: remember that and do what is due. Returns the conversation as it is then, and what comes next. */
  async seen(c: Row): Promise<{ c: Row; next: Step | null }> {
    if (this.now() - +c.seen_at > 15_000)
      await this.db.q(`UPDATE conversations SET seen_at = $2 WHERE id = $1`, [c.id, (c.seen_at = new Date(this.now()))]);
    const next = await this.next(c);
    if (!next || next.at > this.now()) return { c, next };
    await this.chase(c.id);
    const after = await this.conv(c.id);
    return { c: after, next: await this.next(after) };
  }

  // ---------- background ----------
  /**
   * Re-sends writes whose result is unknown, with their original key, and tells the customer once it is through.
   * It never gives up: after 10 failures it alerts the desk and goes on trying every 10 minutes.
   */
  async drainOutbox(): Promise<void> {
    for (const w of await this.db.q(
      `SELECT w.id, w.conv_id, w.tenant_id, w.awb, w.action, w.payload FROM writes w WHERE w.status = 'pending' AND w.created_at < now() - interval '1 second' * CASE WHEN w.attempts < 10 THEN 5 ELSE (w.attempts - 9) * 600 END ORDER BY w.attempts, w.created_at LIMIT 10`,
    )) {
      await this.lock(`${w.tenant_id}:${w.awb}`, async () => {
        const r = await this.writeback.send(w.id, await this.tms(w.tenant_id, { urgent: false, maxAttempts: 2 })); // few tries per round, so an outage does not hold up the other jobs
        const c = await this.conv(w.conv_id);
        if (r.status === 'pending')
          await this.db.q(
            `UPDATE conversations SET status = 'needs_ops', attention = $2 WHERE id = $1 AND status IN ('active','resolved') AND EXISTS (SELECT 1 FROM writes WHERE id = $3 AND attempts >= 10)`,
            [c.id, TMS_DOWN, w.id],
          );
        if (r.status === 'done')
          await this.db.q(`UPDATE conversations SET resolved_at = $2 WHERE id = $1 AND resolved_at IS NOT NULL`, [
            c.id,
            new Date(this.now()),
          ]); // it counts from when the TMS accepted it
        if (r.status === 'done')
          await this.db.q(
            `UPDATE conversations SET attention = NULL, status = CASE WHEN status <> 'needs_ops' THEN status WHEN state->>'stage' = 'done' THEN 'resolved' ELSE 'active' END WHERE id = $1 AND attention = $2`,
            [c.id, TMS_DOWN],
          );
        if (r.status === 'done' && w.action !== 'opt_out' && !c.opted_out) await this.say(c, [this.doneLine(c, w.action, w.payload, r)]);
        if (r.status === 'rejected')
          await this.db.q(
            `UPDATE conversations SET status = CASE WHEN status IN ('human','opted_out') THEN status ELSE 'needs_ops' END, attention = $2 WHERE id = $1`,
            [c.id, `TMS rejected ${w.action}: ${r.code}`],
          );
      });
    }
  }

  /** A normal poll, or a full walk when the last one is too old. */
  async sync(tenantId: string): Promise<void> {
    const [last] = await this.db.q(`SELECT value FROM settings WHERE key = 'last_full_sync'`);
    const full = !(Date.now() - Number(last?.value ?? 0) < config.fullSyncEveryMin * 60_000);
    log('info', 'poll_done', { full, ...(await this.poll(tenantId, full)) });
    await this.setting('last_poll', String(Date.now())); // shown by /healthz: is the scheduler alive?
    if (full) await this.setting('last_full_sync', String(Date.now()));
  }
  async setting(key: string, value: string): Promise<void> {
    await this.db.q(`INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, [
      key,
      value,
    ]);
  }
  /**
   * Reads open NDRs. The TMS appends new events at the end of the feed, so a normal poll walks back from the last page
   * until a page holds nothing new (2-3 requests). A full walk (about 40 requests) runs at boot and then now and again.
   * New events younger than the window are contacted at once; older backlog waits for the desk.
   */
  async poll(tenantId: string, full = true): Promise<{ seen: number; fresh: number }> {
    const tms = await this.tms(tenantId, { urgent: false });
    let seen = 0,
      fresh = 0;
    const take = async (page: Ndr[]) => {
      let added = 0;
      for (const ndr of page)
        if (await this.upsertNdr(tenantId, ndr)) {
          added++;
          await this.autoContact(tenantId, ndr);
        }
      seen += page.length;
      fresh += added;
      return added;
    };
    if (full) for await (const page of tms.listNdrs('open')) await take(page);
    else {
      const { total } = await tms.listNdrPage(1);
      for (let page = Math.ceil(total / 50); page >= 1; page--) if (!(await take((await tms.listNdrPage(page)).data))) break;
    }
    return { seen, fresh };
  }
  async autoContact(tenantId: string, ndr: Ndr): Promise<void> {
    if (this.now() - Date.parse(ndr.attempted_at) > config.autoContactMaxAgeMin * 60_000) return;
    await this.start(tenantId, ndr, 'pilot').catch((e) => {
      if (!(e instanceof UserError)) throw e;
    });
  }
}
