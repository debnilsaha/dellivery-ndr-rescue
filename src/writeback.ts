// Transactional outbox for TMS writes. The Idempotency-Key is stored before the first send and reused for every
// retry, in this process or after a restart, so a write whose response got lost is never applied twice.
import { createHash } from 'node:crypto';
import type { Db, Row } from './db.ts';
import { log } from './mask.ts';
import { type Tms, TmsError } from './tms.ts';
import type { Action, Shipment } from './types.ts';

const PATH = { reattempt: 'reattempt', address_update: 'address', prepaid: 'payment-mode', rto: 'rto', opt_out: 'opt-out' } as const;
export type AddEvent = (
  tenantId: string,
  awb: string,
  convId: string | null,
  type: string,
  detail?: Record<string, unknown>,
) => Promise<void>;

export interface WriteResult {
  status: 'done' | 'pending' | 'rejected';
  code?: string;
  shipment?: Shipment;
}

export class Writeback {
  private db: Db;
  private event: AddEvent;
  constructor(db: Db, event: AddEvent) {
    this.db = db;
    this.event = event;
  }

  /** Same conversation, same number of finished writes, same content => same key. A repeated turn cannot create a second write. */
  async enqueue(conv: Row, action: Action, payload: Record<string, unknown>, by = 'agent'): Promise<string> {
    // A newer decision replaces an unsent older one, otherwise the retry worker would undo it later.
    const rivals = action === 'reattempt' || action === 'rto' ? ['reattempt', 'rto'] : [action];
    await this.db.q(
      `UPDATE writes SET status = 'superseded', done_at = now() WHERE conv_id = $1 AND status = 'pending' AND action = ANY($2::text[]) AND NOT (action = $3 AND payload = $4::jsonb)`,
      [conv.id, rivals, action, JSON.stringify(payload)],
    );
    const [{ n }] = (await this.db.q<{ n: number }>(`SELECT count(*)::int AS n FROM writes WHERE conv_id = $1 AND status <> 'pending'`, [
      conv.id,
    ])) as [{ n: number }];
    const hash = createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 12);
    const id = `ndr-${conv.id}-${n}-${action}-${hash}`;
    const fresh = await this.db.q(
      `INSERT INTO writes (id, tenant_id, awb, conv_id, action, payload, requested_by) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (id) DO NOTHING RETURNING id`,
      [id, conv.tenant_id, conv.awb, conv.id, action, JSON.stringify(payload), by],
    );
    if (fresh.length) await this.event(conv.tenant_id, conv.awb, conv.id, 'tms_write_requested', { action, by, key: id });
    return id;
  }

  async send(id: string, tms: Tms): Promise<WriteResult> {
    const [w] = await this.db.q(`SELECT * FROM writes WHERE id = $1`, [id]);
    if (!w) throw new Error('unknown write');
    if (w.status === 'done') return { status: 'done' };
    if (w.status !== 'pending') return { status: 'rejected', code: w.last_error };
    const finish = async (status: 'done' | 'rejected', error: string | null, detail: Record<string, unknown>) => {
      await this.db.q(`UPDATE writes SET status = $2, last_error = $3, attempts = attempts + $4, done_at = now() WHERE id = $1`, [
        id,
        status,
        error,
        Number(detail.attempts ?? 0),
      ]);
      await this.event(w.tenant_id, w.awb, w.conv_id, status === 'done' ? 'tms_write_done' : 'tms_write_rejected', {
        action: w.action,
        ...detail,
      });
    };
    try {
      if (w.action === 'reattempt') {
        // Couriers are penalised for double bookings, so look before writing.
        const now = await tms.getShipment(w.awb);
        const same =
          now.status === 'REATTEMPT_SCHEDULED' && now.next_attempt?.date === w.payload.date && now.next_attempt?.slot === w.payload.slot;
        if (same) {
          await finish('done', null, { skipped: 'already booked in TMS' });
          return { status: 'done', shipment: now };
        }
        if (now.opted_out) {
          await finish('rejected', 'OPTED_OUT', { code: 'OPTED_OUT' });
          return { status: 'rejected', code: 'OPTED_OUT' };
        }
      }
      const { data, attempts, replayed } = await tms.write(w.awb, PATH[w.action as Action], w.payload, w.id);
      await finish('done', null, { attempts, ...(replayed && { recovered_lost_response: true }) });
      return { status: 'done', shipment: data };
    } catch (e) {
      if (!(e instanceof TmsError)) throw e;
      if (e.definite) {
        await finish('rejected', e.code, { code: e.code });
        return { status: 'rejected', code: e.code };
      }
      // Unknown result. Keep the row pending: the outbox worker sends it again with the same key.
      await this.db.q(`UPDATE writes SET last_error = $2, attempts = attempts + 1 WHERE id = $1`, [id, e.code]);
      await this.event(w.tenant_id, w.awb, w.conv_id, 'tms_write_delayed', { action: w.action, code: e.code });
      log('warn', 'tms_write_pending', { action: w.action, code: e.code });
      return { status: 'pending', code: e.code };
    }
  }
}
