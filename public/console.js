import { api, dateTime, h, LANG, REASON, time } from '/static/ui.js';
const $ = (s) => document.querySelector(s);
const STATUS = { active: 'Waiting for customer', needs_ops: 'Needs desk', human: 'Desk handling', resolved: 'Resolved', closed: 'Closed', opted_out: 'Opted out' };
const OUTCOME = { reattempt: 'Re-attempt booked', address_update: 'Address fixed', prepaid: 'Switched to online', rto: 'Return confirmed', no_reply: 'No reply', opt_out: 'Opted out', close_politely: 'Closed politely', in_progress: 'In progress', awaiting_tms: 'Waiting for TMS' };
const SOURCE = { pilot: 'Live NDR', demo: 'Try-it visitor', eval: 'Test hook', simulated: 'Simulated' };
const EVENT = { ndr_received: 'Delivery failed (NDR received)', webhook_received: 'NDR arrived by webhook', conversation_started: 'Conversation started', not_contacted_opted_out: 'Not contacted: customer opted out', customer_confirmed: 'Customer confirmed', tms_write_requested: 'TMS update requested', tms_write_done: 'TMS updated', tms_write_delayed: 'TMS did not answer, will retry', tms_write_rejected: 'TMS rejected the update', reminder_sent: 'Reminder sent', handed_to_ops: 'Handed to desk', human_takeover: 'Desk took over', returned_to_agent: 'Handed back to agent', ops_message: 'Desk wrote to customer', customer_message_for_ops: 'Customer wrote to desk', opted_out: 'Customer opted out (STOP)', closed_politely: 'Closed politely', discount_or_refund_declined: 'Discount or refund declined', pincode_checked: 'Pincode checked', pincode_rejected: 'Pincode rejected', customer_disputes_attempt: 'Customer says nobody came', not_understood: 'Message not understood', llm_call: 'LLM asked (masked text only)', voice_call_ringing: 'Voice call started', voice_call_answered: 'Voice call answered', voice_call_declined: 'Voice call declined', voice_call_ended: 'Voice call ended' };
const filters = {}; let page = 1, open = null, stamp = '', draftText = '', tmsPanel = h('div');

function toast(text) { const t = $('#toast'); t.textContent = text; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 4500); }
const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { if (e.status === 401) showLogin(); else toast(e.message); } };
const act = (path, body = {}) => guard(async () => { await api(`/api/ops/conversations/${open}${path}`, body); stamp = ''; await Promise.all([loadChat(), loadList()]); })();

// ---- login ----
function showLogin() { $('#app').hidden = true; $('#login').hidden = false; }
$('#login').onsubmit = async (e) => { e.preventDefault(); const f = e.target; try { await api('/api/ops/login', { user: f.user.value, password: f.password.value }); f.querySelector('.err').textContent = ''; f.password.value = ''; start(); } catch (x) { f.querySelector('.err').textContent = x.message; } };
$('#logout').onclick = guard(async () => { await api('/api/ops/logout', {}); showLogin(); });

// ---- filters ----
function buildFilters(brands) {
  const pick = (key, label, options) => h('select', { 'aria-label': label, onchange: (e) => { filters[key] = e.target.value; page = 1; refresh(); } }, h('option', { value: '' }, label), Object.entries(options).map(([value, t]) => h('option', { value }, t)));
  let wait;
  $('#filters').replaceChildren(
    h('input', { type: 'search', placeholder: 'Search AWB or name', 'aria-label': 'Search', oninput: (e) => { clearTimeout(wait); wait = setTimeout(() => { filters.q = e.target.value; page = 1; refresh(); }, 300); } }),
    pick('status', 'Any status', STATUS), pick('outcome', 'Any outcome', OUTCOME_FILTER), pick('reason', 'Any reason', REASON), pick('lang', 'Any language', LANG), pick('brand', 'Any brand', Object.fromEntries(brands.map((b) => [b.brand, b.brand]))), pick('source', 'All sources', SOURCE));
}
const { in_progress: _, awaiting_tms: _w, ...OUTCOME_FILTER } = OUTCOME;
const query = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v)).toString();

// ---- metrics ----
const duration = (s) => (s == null ? '–' : s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);
const pct = (n) => (n == null ? '–' : `${n}%`);
async function loadMetrics() {
  const m = await api('/api/ops/metrics?' + query({ source: filters.source, brand: filters.brand }));
  const kpi = (label, value, note = '') => h('div', { class: 'kpi' }, h('span', {}, label), h('b', {}, String(value)), h('small', {}, note));
  $('#kpis').replaceChildren(
    kpi('Contacted', m.contacted, `${pct(m.reply_pct)} replied`), kpi('Resolved', m.resolved, `${m.rto} confirmed returns`),
    kpi('Rescued', pct(m.rescued_pct), `${m.rescued} parcels, ${m.slot_booked} with a slot`), kpi('Median time to resolve', duration(m.median_resolve_s), 'from first message'),
    kpi('Needs desk', m.needs_ops, `${m.opted_out} opted out`), kpi('Cost per rescue', m.cost_per_rescue_inr == null ? '–' : `₹${m.cost_per_rescue_inr.toFixed(2)}`, `messages + ${m.llm_calls} LLM calls`),
    kpi('TMS updates', m.writes_done, `${m.writes_pending} waiting, ${m.lost_responses_recovered} recovered`));
  const bar = (label, n, of, right) => h('div', { class: 'bar', title: `${label}: ${n} of ${of}` }, h('span', {}, label), h('i', { style: `--w:${of ? (100 * n) / of : 0}%` }), h('span', {}, right));
  const most = Math.max(1, ...m.outcomes.map((o) => o.n));
  $('#breakdown').replaceChildren(
    h('div', {}, h('h3', {}, 'Conversations by outcome'), m.outcomes.map((o) => bar(OUTCOME[o.outcome] ?? o.outcome, o.n, most, String(o.n)))),
    h('div', {}, h('h3', {}, 'Rescued share by failure reason'), m.reasons.map((r) => bar(REASON[r.reason] ?? r.reason, r.rescued, r.contacted, `${r.rescued} of ${r.contacted}`))));
  const { waiting } = await api('/api/ops/backlog');
  $('#backlog').replaceChildren(`${waiting.toLocaleString('en-IN')} older NDRs not contacted`, h('button', { disabled: !waiting, onclick: guard(async () => { const r = await api('/api/ops/backlog/contact', { limit: 10 }); toast(`Started ${r.started} conversations`); refresh(); }) }, 'Contact next 10'));
}

// ---- list ----
async function loadList() {
  const d = await api('/api/ops/conversations?' + query({ ...filters, page }));
  $('#list').replaceChildren(...(d.rows.length ? d.rows.map((c) => h('button', { class: 'item' + (c.id === open ? ' on' : ''), onclick: () => { open = c.id; stamp = ''; draftText = ''; tmsPanel = h('div'); guard(loadChat)(); loadList(); } },
    h('div', { class: 'top' }, h('b', {}, c.customer), h('small', {}, dateTime(c.last_at).replace(/:\d\d(?= |$)/, ''))),
    h('p', {}, c.last_text ?? ''),
    c.awaiting_tms && c.status === 'resolved' ? '' : h('span', { class: 'tag ' + c.status }, STATUS[c.status]), c.awaiting_tms ? h('span', { class: 'tag pending' }, 'Waiting for TMS') : c.outcome && h('span', { class: 'tag' }, OUTCOME[c.outcome] ?? c.outcome), h('span', { class: 'tag' }, REASON[c.reason] ?? c.reason), h('span', { class: 'tag' }, LANG[c.lang]), h('span', { class: 'tag' }, SOURCE[c.source]))) : [h('div', { class: 'empty' }, 'No conversations match these filters.')]),
    h('div', { class: 'pager' }, h('button', { disabled: page <= 1, onclick: () => { page--; guard(loadList)(); } }, '‹ Newer'), `${d.total} total · page ${d.page} of ${d.pages}`, h('button', { disabled: page >= d.pages, onclick: () => { page++; guard(loadList)(); } }, 'Older ›')));
}

// ---- one conversation ----
async function loadChat() {
  if (!open) return;
  const c = await api('/api/ops/conversations/' + open);
  const next = JSON.stringify([c.id, c.status, c.attention, c.call_state, c.messages.length, c.timeline.length, c.writes.map((w) => w.status)]);
  if (next === stamp) return; // nothing new: do not disturb what the operator is typing
  stamp = next;
  const s = c.shipment, mine = c.status === 'human', out = c.status === 'opted_out';
  const log = h('div', { class: 'log' }, c.messages.map((m) => h('div', { class: 'm ' + m.author }, m.text, h('small', {}, `${{ customer: 'Customer', agent: 'Agent', ops: 'Desk' }[m.author]}${m.channel === 'voice' ? ' · voice' : ''} · ${time(m.at)}`))));
  $('#chat').replaceChildren(
    h('div', { class: 'head' }, h('div', {}, h('b', {}, s.customer.name), h('small', {}, `${s.brand} · ${REASON[c.reason] ?? c.reason}`)),
      h('a', { href: c.chat_url, target: '_blank', rel: 'noopener' }, 'Customer view'),
      !out && h('button', { onclick: () => act('/call'), disabled: Boolean(c.call_state) }, c.call_state ? 'Calling…' : '📞 Call'),
      mine ? h('button', { onclick: () => act('/release') }, 'Hand back to agent') : !out && h('button', { class: 'primary', onclick: () => act('/takeover') }, 'Take over')),
    c.attention && !out ? h('div', { class: 'alert' }, c.attention) : '', log, compose(c, mine, out));
  log.scrollTop = log.scrollHeight;
  $('#side').replaceChildren(
    h('h3', {}, 'Shipment'), h('dl', {}, pair('AWB', c.awb), pair('Phone', s.customer.phone), pair('Item', s.items.map((i) => i.name).join(', ')), pair('Payment', `${s.payment_mode} ₹${s.cod_amount}`), pair('Address at failure', `${s.address.line1}, ${s.address.city} ${s.address.pincode}`), pair('Courier note', `${s.courier_remark} (attempt ${s.attempt_no})`), pair('Outcome', c.writes.some((w) => w.status === 'pending') ? 'Waiting for TMS' : c.outcome ? OUTCOME[c.outcome] ?? c.outcome : 'In progress'), c.outcome_detail?.booked ? pair('Slot', `${c.outcome_detail.booked.date} ${c.outcome_detail.booked.slot}`) : '', pair('Chat cost', `₹${c.cost_inr.toFixed(2)}`)),
    h('h3', {}, 'TMS updates'), c.writes.length ? h('dl', {}, c.writes.map((w) => [h('dt', {}, w.action.replace('_', ' ')), h('dd', {}, h('span', { class: 'tag ' + w.status }, w.status), `${w.attempts} ${w.attempts === 1 ? 'try' : 'tries'}, by ${w.requested_by}`)]).flat()) : h('div', { class: 'hint' }, 'None yet.'),
    h('button', { style: 'margin-top:10px', onclick: guard(showTms) }, 'Compare with live TMS'), tmsPanel,
    h('h3', {}, 'Timeline'), h('ul', { class: 'tl' }, c.timeline.slice().reverse().map((e) => h('li', {}, EVENT[e.type] ?? e.type, h('small', {}, dateTime(e.at)), Object.keys(e.detail).length ? h('small', {}, Object.entries(e.detail).filter(([, v]) => v !== null && v !== false && v !== '').map(([k, v]) => `${k.replaceAll('_', ' ')}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ')) : ''))));
}
const pair = (k, v) => [h('dt', {}, k), h('dd', {}, v)];
async function showTms() {
  const panel = tmsPanel; // survives re-renders; replaced when another conversation is opened
  panel.textContent = 'Asking the TMS…';
  const t = await api(`/api/ops/conversations/${open}/tms`).catch((e) => { panel.textContent = ''; throw e; });
  panel.replaceChildren(h('dl', { style: 'margin-top:8px' }, ...pair('Status', t.status), ...pair('Next attempt', t.next_attempt ? `${t.next_attempt.date} ${t.next_attempt.slot}` : 'none'), ...pair('Payment', t.payment_mode), ...pair('Address', [t.address.line1, t.address.landmark, t.address.city, t.address.pincode].filter(Boolean).join(', '))),
    h('ul', { class: 'tl', style: 'margin-top:8px' }, t.timeline.map((e) => h('li', {}, e.event, h('small', {}, `${dateTime(e.at)} · ${e.detail}`)))));
}
function compose(c, mine, out) {
  if (out) return h('div', { class: 'compose hint' }, 'This customer said STOP. Nobody can message them.');
  if (!mine) return h('div', { class: 'compose hint' }, 'The agent is answering. Take over to write or to book something yourself.');
  const days = [0, 1, 2, 3].map((n) => new Date(Date.now() + 5.5 * 36e5 + n * 864e5)).filter((d) => d.getUTCDay() !== 0);
  const a = c.shipment.address;
  return h('div', { class: 'compose' },
    h('form', { onsubmit: (e) => { e.preventDefault(); const text = e.target.text.value.trim(); if (text) { draftText = ''; act('/messages', { text }); } } }, h('input', { name: 'text', placeholder: 'Write to the customer', 'aria-label': 'Message', autocomplete: 'off', value: draftText, oninput: (e) => (draftText = e.target.value) }), h('button', { class: 'primary' }, 'Send')),
    h('form', { onsubmit: (e) => { e.preventDefault(); act('/actions', { action: 'reattempt', date: e.target.date.value, slot: e.target.slot.value }); } },
      h('select', { name: 'date', 'aria-label': 'Date' }, days.map((d) => h('option', { value: d.toISOString().slice(0, 10), selected: d === (days.find((x) => x.getTime() - Date.now() > 20 * 36e5) ?? days[0]) }, d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })))), h('select', { name: 'slot', 'aria-label': 'Slot' }, ['morning', 'afternoon', 'evening'].map((x) => h('option', {}, x))), h('button', {}, 'Book re-attempt'),
      h('button', { type: 'button', onclick: () => act('/actions', { action: 'prepaid' }) }, 'Send payment link'), h('button', { type: 'button', class: 'danger', onclick: () => confirm('Return this parcel to the brand?') && act('/actions', { action: 'rto' }) }, 'Confirm return')),
    h('details', {}, h('summary', { class: 'hint' }, 'Correct the address'), h('form', { style: 'margin-top:8px', onsubmit: (e) => { e.preventDefault(); act('/actions', { action: 'address_update', ...Object.fromEntries(new FormData(e.target)) }); } }, h('input', { name: 'line1', value: a.line1, 'aria-label': 'Address line' }), h('input', { name: 'landmark', placeholder: 'Landmark', 'aria-label': 'Landmark' }), h('input', { name: 'city', value: a.city, 'aria-label': 'City' }), h('input', { name: 'pincode', value: a.pincode, 'aria-label': 'Pincode' }), h('button', {}, 'Save'))));
}

// ---- brand rules ----
async function loadBrands() {
  const brands = await api('/api/ops/brands');
  const ACTIONS = { reattempt: 'Book slot', address_update: 'Fix address', prepaid: 'Switch to online', rto: 'Confirm return' };
  const boxes = (name, legend, options, on) => h('fieldset', {}, h('legend', {}, legend), Object.entries(options).map(([value, t]) => h('label', {}, h('input', { type: 'checkbox', name, value, checked: on.includes(value) }), t)));
  $('#tab-brands').replaceChildren(...brands.map((b) => h('form', { class: 'brand', onsubmit: (e) => { e.preventDefault(); const d = new FormData(e.target); guard(async () => { await api('/api/ops/brands/' + encodeURIComponent(b.brand), { tone: d.get('tone'), allowed_actions: d.getAll('allowed_actions'), languages: d.getAll('languages') }, 'PUT'); toast(`Saved ${b.brand}`); })(); } },
    h('h3', {}, b.brand), h('fieldset', {}, h('legend', {}, 'Tone'), ['friendly', 'formal'].map((t) => h('label', {}, h('input', { type: 'radio', name: 'tone', value: t, checked: b.tone === t }), t))),
    boxes('allowed_actions', 'The agent may', ACTIONS, b.allowed_actions), boxes('languages', 'Languages', LANG, b.languages), h('button', {}, 'Save'))));
  return brands;
}
document.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { document.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x === b)); $('#tab-inbox').hidden = b.dataset.tab !== 'inbox'; $('#tab-brands').hidden = b.dataset.tab !== 'brands'; }));

const refresh = guard(async () => { await Promise.all([loadList(), loadMetrics(), loadChat()]); });
let timer;
const start = guard(async () => {
  await api('/api/ops/me');
  $('#login').hidden = true; $('#app').hidden = false;
  buildFilters(await loadBrands());
  await refresh();
  clearInterval(timer); timer = setInterval(() => { if (!$('#app').hidden && !document.hidden) refresh(); }, 4000);
});
start();
