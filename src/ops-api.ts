// The NDR desk's side: everything the console needs, behind a login.
import express, { type Request, type Response } from 'express';
import { config } from './config.ts';
import { checkDate, istDate } from './dates.ts';
import { type App, maskPhone, openSession, optional, param, perMinute, same, sessionUser, text } from './http.ts';
import { DESK_REPLIES, showAddress } from './i18n.ts';
import { insights, metrics } from './insights.ts';
import { UserError } from './service.ts';
import type { Action, Ndr } from './types.ts';

const LANGUAGES = ['en', 'hi', 'hinglish', 'ta'] as const,
  ACTIONS = ['reattempt', 'address_update', 'prepaid', 'rto', 'voice_call'] as const;
const PAGE = 50;

export function opsApi({ svc, main }: App): express.Router {
  const router = express.Router(),
    { db } = svc;

  /** What the page asks first: is somebody logged in, and does this server have the open demo? */
  router.get(
    '/login',
    (req, res) => void res.json({ user: sessionUser(req), demo: config.demoLogin, brand_reset_min: config.brandResetMin }),
  );
  router.post('/login', perMinute(10), (req, res) => {
    const { user, password, demo } = req.body ?? {};
    if (!(demo === true && config.demoLogin)) {
      if (!config.opsPassword) throw new UserError(503, 'OPS_PASSWORD is not configured');
      if (!same(String(user), config.opsUser) || !same(String(password), config.opsPassword))
        throw new UserError(401, 'Wrong user name or password');
    }
    openSession(req, res, config.opsUser);
    res.json({ user: config.opsUser });
  });
  router.post('/logout', (_req, res) => {
    res.clearCookie('ops');
    res.json({ ok: true });
  });
  router.use((req, res, next) => {
    const user = sessionUser(req);
    if (!user) return void res.status(401).json({ error: 'log in first' });
    res.locals.user = user;
    next();
  });
  const by = (res: Response) => String(res.locals.user);

  // ---------- overview ----------
  /** The console asks this every few seconds and loads the rest only when something has happened. */
  router.get('/pulse', async (_req, res) => {
    const [r] = await db.q(`SELECT (SELECT max(id) FROM events) AS event, (SELECT max(id) FROM messages) AS message`);
    res.json({ version: `${r!.event}.${r!.message}` });
  });
  router.get('/metrics', async (req, res) => void res.json(await metrics(db, optional(req.query.source), optional(req.query.brand))));
  router.get('/insights', async (req, res) => void res.json(await insights(db, optional(req.query.source), optional(req.query.brand))));

  // ---------- conversations ----------
  /** The filters of the list, as SQL. `except` leaves one out: the tabs count every status. */
  const filtered = (q: Request['query'], except = '') => {
    const args: unknown[] = [],
      where = [`NOT (c.status = 'closed' AND c.outcome IS NULL)`];
    for (const col of ['status', 'reason', 'brand', 'lang', 'source', 'outcome'])
      if (optional(q[col]) && col !== except) where.push(`c.${col} = $${args.push(q[col])}`);
    if (optional(q.q)) {
      const i = args.push(`%${String(q.q).replace(/[%_\\]/g, '\\$&')}%`);
      where.push(`(c.awb ILIKE $${i} OR s.ndr->'customer'->>'name' ILIKE $${i})`);
    }
    return { args, from: `FROM conversations c JOIN shipments s USING (tenant_id, awb) WHERE ${where.join(' AND ')}` };
  };
  router.get('/conversations', async (req, res) => {
    const { args, from } = filtered(req.query),
      every = filtered(req.query, 'status'),
      page = Math.max(1, Number(req.query.page) || 1);
    const [rows, counts] = await Promise.all([
      db.q(
        `SELECT c.id, c.awb, c.source, c.brand, c.reason, c.lang, c.status, c.outcome, c.outcome_detail, c.attention, c.taken_by, c.call_state, c.started_at, c.resolved_at,
          GREATEST(c.last_in_at, c.last_out_at, c.started_at) AS last_at, s.ndr->'customer'->>'name' AS customer, s.ndr->'address'->>'city' AS city,
          EXISTS (SELECT 1 FROM writes w WHERE w.conv_id = c.id AND w.status = 'pending') AS awaiting_tms, m.author AS last_author, left(COALESCE(m.en, m.text), 140) AS last_text
        ${from.replace(' WHERE ', ` LEFT JOIN LATERAL (SELECT author, text, en FROM messages WHERE conv_id = c.id ORDER BY id DESC LIMIT 1) m ON true WHERE `)}
        ORDER BY last_at DESC LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`,
        args,
      ),
      db.q(`SELECT c.status, count(*)::int AS n ${every.from} GROUP BY 1`, every.args),
    ]);
    const count = Object.fromEntries(counts.map((r) => [r.status, r.n])) as Record<string, number>,
      status = optional(req.query.status);
    const total = status ? (count[status] ?? 0) : Object.values(count).reduce((a, b) => a + b, 0);
    res.json({ total, counts: count, page, pages: Math.max(1, Math.ceil(total / PAGE)), rows });
  });
  /** For a spreadsheet. No names, phones or addresses: the AWB is enough to find the rest. */
  router.get('/conversations.csv', async (req, res) => {
    const { args, from } = filtered(req.query);
    const rows = await db.q(
      `SELECT c.awb, c.brand, c.reason, c.lang, c.source, c.status, c.outcome, c.outcome_detail->'booked'->>'date' AS booked_date, c.outcome_detail->'booked'->>'slot' AS booked_slot,
        to_char(c.started_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') AS started, to_char(c.resolved_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') AS resolved,
        round(c.cost_inr::numeric, 2) AS cost_inr, c.llm_calls, c.attention ${from} ORDER BY c.started_at DESC LIMIT 5000`,
      args,
    );
    const cell = (v: unknown) =>
      `"${String(v ?? '')
        .replace(/^[=+\-@]/, "'$&")
        .replace(/"/g, '""')}"`; // a cell must not start a formula
    const head = [
      'awb',
      'brand',
      'reason',
      'lang',
      'source',
      'status',
      'outcome',
      'booked_date',
      'booked_slot',
      'started',
      'resolved',
      'cost_inr',
      'llm_calls',
      'attention',
    ];
    res.set({
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="ndr-conversations-${istDate()}.csv"`,
    });
    res.send([head.join(','), ...rows.map((r) => head.map((k) => cell(r[k])).join(','))].join('\r\n'));
  });
  router.get('/conversations/:id', async (req, res) => {
    const c = await svc.conv(param(req, 'id')),
      ndr = c.ndr as Ndr;
    const [messages, timeline, writes, brand] = await Promise.all([
      db.q(`SELECT id, author, channel, text, en, heard, at FROM messages WHERE conv_id = $1 ORDER BY id`, [c.id]),
      db.q(`SELECT id, conv_id, type, detail, at FROM events WHERE tenant_id = $1 AND awb = $2 ORDER BY id`, [c.tenant_id, c.awb]),
      db.q(
        `SELECT id, action, payload, status, attempts, requested_by, last_error, created_at, done_at FROM writes WHERE tenant_id = $1 AND awb = $2 ORDER BY created_at`,
        [c.tenant_id, c.awb],
      ),
      svc.brand(c.brand),
    ]);
    const { chat_token, tenant_id: _t, ndr: _n, sim: _s, ...conv } = c;
    res.json({
      ...conv,
      chat_url: `/chat/${chat_token}`,
      shipment: { ...ndr, customer: { ...ndr.customer, phone: maskPhone(ndr.customer.phone) } },
      messages,
      timeline,
      writes,
      can_call: brand.allowed_actions.includes('voice_call'),
      replies: Object.keys(DESK_REPLIES).map((id) => ({ id, ...svc.deskReply(id, c) })),
      slots: [0, 1, 2, 3]
        .map((o) => istDate(o))
        .map((date) => ({ date, free: (['morning', 'afternoon', 'evening'] as const).filter((s) => !checkDate(date, s)) }))
        .filter((d) => d.free.length),
    });
  });
  /** Live state and timeline straight from the TMS, to compare with ours. */
  router.get('/conversations/:id/tms', async (req, res) => {
    const c = await svc.conv(param(req, 'id'));
    res.json(await (await svc.tms(c.tenant_id)).getShipment(c.awb));
  });
  router.post('/conversations/:id/takeover', async (req, res) => {
    await svc.takeover(param(req, 'id'), by(res));
    res.json({ ok: true });
  });
  router.post('/conversations/:id/release', async (req, res) => {
    await svc.release(param(req, 'id'), by(res));
    res.json({ ok: true });
  });
  router.post('/conversations/:id/messages', async (req, res) => {
    await svc.opsMessage(
      param(req, 'id'),
      req.body?.reply ? { reply: text(req.body.reply, 'reply', 20) } : { text: text(req.body?.text, 'text') },
      by(res),
    );
    res.json({ ok: true });
  });
  router.post('/conversations/:id/call', async (req, res) => {
    await svc.ring(param(req, 'id'), by(res));
    res.json({ ok: true });
  });
  router.post('/conversations/:id/actions', async (req, res) => {
    const b = req.body ?? {};
    const payloads: Partial<Record<Action, () => Record<string, unknown>>> = {
      reattempt: () => ({ date: text(b.date, 'date', 10), slot: text(b.slot, 'slot', 10), note: 'Booked by NDR desk' }),
      rto: () => ({ reason: text(b.reason || 'Confirmed by NDR desk', 'reason', 200) }),
      prepaid: () => ({ mode: 'prepaid' }),
      address_update: () => ({
        line1: text(b.line1, 'line1', 200),
        landmark: String(b.landmark ?? '').slice(0, 120),
        city: text(b.city, 'city', 60),
        pincode: text(b.pincode, 'pincode', 6),
      }),
    };
    const make = payloads[b.action as Action];
    if (!make) throw new UserError(400, 'unknown action');
    res.json(await svc.opsAction(param(req, 'id'), b.action, make(), by(res)));
  });

  // ---------- failures nobody has contacted yet ----------
  const waiting = `FROM shipments s WHERE tenant_id = $1 AND NOT opted_out AND ($2::text IS NULL OR reason = $2) AND ($3::text IS NULL OR brand = $3)
    AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.tenant_id = s.tenant_id AND c.awb = s.awb)`;
  router.get('/backlog', async (req, res) => {
    const args = [await main(), optional(req.query.reason) ?? null, optional(req.query.brand) ?? null],
      page = Math.max(1, Number(req.query.page) || 1);
    const [[count], rows] = await Promise.all([
      db.q(`SELECT count(*)::int AS n ${waiting}`, args),
      db.q(
        `SELECT awb, brand, reason, attempted_at, ndr ${waiting} ORDER BY attempted_at DESC LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`,
        args,
      ),
    ]);
    res.json({
      total: count!.n,
      page,
      pages: Math.max(1, Math.ceil(count!.n / PAGE)),
      rows: rows.map(({ ndr, ...r }) => ({
        ...r,
        customer: ndr.customer.name,
        lang: ndr.customer.preferred_language,
        address: showAddress({ city: ndr.address.city, pincode: ndr.address.pincode }),
        attempt_no: ndr.attempt_no,
        payment: ndr.payment_mode === 'COD' ? `COD ₹${ndr.cod_amount}` : 'Prepaid',
      })),
    });
  });
  router.post('/backlog/contact', async (req, res) => {
    const tenant = await main(),
      b = req.body ?? {},
      chosen = Array.isArray(b.awbs) ? b.awbs.slice(0, PAGE).map(String) : null;
    const rows = await db.q(`SELECT ndr ${waiting} AND ($4::text[] IS NULL OR awb = ANY($4::text[])) ORDER BY attempted_at DESC LIMIT $5`, [
      tenant,
      optional(b.reason) ?? null,
      optional(b.brand) ?? null,
      chosen,
      chosen?.length ?? Math.max(1, Math.min(PAGE, Number(b.limit) || 10)),
    ]);
    let started = 0;
    for (const r of rows)
      await svc.start(tenant, r.ndr, 'pilot').then(
        () => started++,
        (e) => {
          if (!(e instanceof UserError)) throw e;
        },
      );
    res.json({ started });
  });

  // ---------- rules per brand ----------
  router.get('/brands', async (_req, res) => {
    const names = await db.q(`SELECT DISTINCT brand FROM shipments ORDER BY 1`);
    res.json(await Promise.all(names.map((r) => svc.brand(r.brand))));
  });
  router.put('/brands/:brand', async (req, res) => {
    const pick = <T extends string>(v: unknown, allowed: readonly T[]) => (Array.isArray(v) ? allowed.filter((a) => v.includes(a)) : []);
    const languages = pick(req.body?.languages, LANGUAGES);
    if (!languages.length) throw new UserError(400, 'choose at least one language');
    await svc.saveBrand(param(req, 'brand'), {
      tone: req.body?.tone === 'formal' ? 'formal' : 'friendly',
      allowed_actions: pick(req.body?.allowed_actions, ACTIONS),
      languages,
    });
    res.json(await svc.brand(param(req, 'brand')));
  });
  return router;
}
