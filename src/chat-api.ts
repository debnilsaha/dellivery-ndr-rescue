// The customer's side: the web chat behind a secret link, the voice call inside it, and "Try it" on the landing page.
import express, { type Request } from 'express';
import { cityForPincode } from './address.ts';
import { newParcel, REASONS } from './demo.ts';
import { type App, param, perMinute, text } from './http.ts';
import { metrics } from './insights.ts';
import { UserError } from './service.ts';
import { quickReplies } from './suggest.ts';

export function chatApi({ svc, main }: App): express.Router {
  const router = express.Router(),
    { db } = svc;
  const byToken = async (req: Request) => {
    const [row] = await db.q(`SELECT id FROM conversations WHERE chat_token = $1`, [param(req, 'token')]);
    if (!row) throw new UserError(404, 'chat not found');
    return svc.conv(row.id);
  };

  /** The open page asks every few seconds: only what is new since its last question goes over the wire. */
  router.get('/chat/:token', async (req, res) => {
    const { c, next } = await svc.seen(await byToken(req)),
      state = c.state; // may send the reminder or start the call that is due
    const messages = await db.q(`SELECT id, author, channel, text, at FROM messages WHERE conv_id = $1 AND id > $2 ORDER BY id`, [
      c.id,
      Number(req.query.after) || 0,
    ]);
    const show = ['demo', 'simulated'].includes(c.source); // the look behind the scenes is for made-up customers only
    const events = show
      ? await db.q(`SELECT id, type, detail, at FROM events WHERE tenant_id = $1 AND awb = $2 AND id > $3 ORDER BY id`, [
          c.tenant_id,
          c.awb,
          Number(req.query.events) || 0,
        ])
      : undefined;
    const open = c.status === 'active' || c.status === 'resolved';
    res.json({
      brand: c.brand,
      lang: c.lang,
      awb: c.awb,
      status: c.status,
      opted_out: c.status === 'opted_out' || c.opted_out,
      call: c.call_state,
      messages,
      events,
      suggestions: open ? quickReplies(state, c.ndr, await svc.brand(c.brand), c.lang, svc.now()) : [],
      next: show && next ? { step: next.step, in_s: Math.max(0, Math.round((next.at - svc.now()) / 1000)) } : null,
      // Browsers send speech to their maker's servers. An address must not go there, so it has to be typed.
      microphone: !(state.awaiting || state.draft.address || (c.reason === 'ADDRESS_ISSUE' && !state.addressDone)),
    });
  });
  router.post('/chat/:token/messages', perMinute(40), async (req, res) => {
    const c = await byToken(req);
    res.json({ messages: await svc.receive(c.id, text(req.body?.text, 'text'), req.body?.channel === 'voice' ? 'voice' : 'chat') });
  });
  router.post('/chat/:token/call', async (req, res) => {
    const action = req.body?.action;
    if (!['answer', 'decline', 'end'].includes(action)) throw new UserError(400, 'bad action');
    await svc.callEvent((await byToken(req)).id, action);
    res.json({ ok: true });
  });

  /** "Try it": a fresh failed delivery in the sandbox, then the normal flow. `silent` shows what happens when nobody answers. */
  router.post('/demo/start', perMinute(6), async (req, res) => {
    const wish = {
      reason_code: REASONS.find((r) => r === req.body?.reason_code) ?? REASONS[0]!,
      language: ['en', 'hi', 'hinglish', 'ta'].find((l) => l === req.body?.language) ?? 'en',
      customer_name:
        String(req.body?.name || 'Asha Rao')
          .replace(/[^\p{L}\p{M} .]/gu, '')
          .slice(0, 40) || 'Asha Rao',
    };
    const c = await newParcel(svc, await main(), wish, 'demo', req.body?.silent === true);
    res.json({ awb: c.awb, chat_url: `/chat/${c.chatToken}` });
  });

  // ---------- public figures for the landing page ----------
  let stats = { at: 0, body: {} };
  router.get('/stats', async (_req, res) => {
    if (Date.now() - stats.at > 60_000) {
      const m = await metrics(db);
      stats = {
        at: Date.now(),
        body: {
          contacted: m.contacted,
          resolved: m.resolved,
          rescued_pct: m.rescued_pct,
          cost_per_rescue_inr: m.cost_per_rescue_inr,
          median_resolve_s: m.median_resolve_s,
          tms_updates: m.writes_done,
          lost_responses_recovered: m.lost_responses_recovered,
        },
      };
    }
    res.json(stats.body);
  });
  const pins = new Map<string, unknown>();
  router.get('/pincode/:pin', perMinute(10), async (req, res) => {
    const pin = param(req, 'pin');
    if (!/^\d{6}$/.test(pin)) throw new UserError(400, 'A pincode has 6 digits');
    if (!pins.has(pin)) {
      if (pins.size > 2000) pins.clear();
      pins.set(pin, {
        ...(await (await svc.tms(await main(), { urgent: false, maxAttempts: 3 })).checkPincode(pin)),
        city: cityForPincode(pin) ?? null,
      });
    }
    res.json(pins.get(pin));
  });
  return router;
}
