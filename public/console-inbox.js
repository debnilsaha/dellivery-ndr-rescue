// Section "Chats": the live list, one conversation, and its shipment with the full timeline.
import { go, guard, refresh } from './console-shared.js';
import { $, ACTION, ago, api, dateTime, day, duration, h, icon, LANG, number, REASON, SOURCE, time, timelineItem } from './ui.js';

const STATUS = {
  needs_ops: 'Needs desk',
  human: 'With the desk',
  active: 'Waiting for customer',
  resolved: 'Resolved',
  closed: 'Closed',
  opted_out: 'Opted out',
};
const OUTCOME = {
  reattempt: 'New slot booked',
  address_update: 'Address fixed',
  prepaid: 'Paying online',
  rto: 'Return confirmed',
  no_reply: 'No reply',
  opt_out: 'Opted out',
  close_politely: 'Closed politely',
};
const query = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v)).toString();
/** Redraws a part of the page only when its data changed: nobody loses a click or a half-written message. */
function paint(el, data, draw) {
  const key = JSON.stringify(data);
  if (el.key === key) return false;
  el.key = key;
  el.replaceChildren(...draw().flat(2).filter(Boolean));
  return true;
}

let el = {},
  filters = {},
  page = 1,
  open = null,
  english = true,
  draft = { text: '', reply: null },
  live = null;

export const inbox = {
  async open(root, { c, awb }) {
    const part = (cls, props = {}) => h('section', { class: cls, ...props });
    el = {
      kpis: part('kpis', { 'aria-label': 'Key figures' }),
      tabs: part('tabs', { 'aria-label': 'Status' }),
      list: part('list panel'),
      head: h('header'),
      alert: h('div'),
      log: h('div', { role: 'log' }),
      compose: h('div', { class: 'compose' }),
      side: h('aside', { class: 'side panel' }),
    };
    el.chat = h('section', { class: 'chat panel' }, el.head, el.alert, h('div', { class: 'scroll' }, el.log), el.compose);
    filters = awb ? { q: awb } : {};
    page = 1;
    open = c ?? null;
    live = null;
    root.append(
      el.kpis,
      h('div', { class: 'bar' }, el.tabs, tools(await brandNames())),
      h('div', { class: 'split' }, el.list, el.chat, el.side),
    );
    empty();
    await inbox.refresh();
    if (awb) {
      const first = $('.item', el.list);
      if (first) first.click();
    }
  },
  refresh: () => Promise.all([loadKpis(), loadList(), loadChat()]),
};
const brandNames = async () => (await api('/api/ops/brands')).map((b) => b.brand);

function tools(brands) {
  let wait;
  const choose = (key, label, options) =>
    h(
      'select',
      {
        'aria-label': label,
        onchange: (e) => {
          filters[key] = e.target.value;
          page = 1;
          refresh();
        },
      },
      h('option', { value: '' }, label),
      Object.entries(options).map(([value, text]) => h('option', { value }, text)),
    );
  return h(
    'div',
    { class: 'tools' },
    h(
      'label',
      { class: 'search' },
      icon('search'),
      h('input', {
        type: 'search',
        placeholder: 'AWB or name',
        'aria-label': 'Search',
        value: filters.q ?? '',
        oninput: (e) => {
          clearTimeout(wait);
          wait = setTimeout(() => {
            filters.q = e.target.value;
            page = 1;
            refresh();
          }, 300);
        },
      }),
    ),
    choose('reason', 'Any reason', REASON),
    choose('lang', 'Any language', LANG),
    choose('brand', 'Any brand', Object.fromEntries(brands.map((b) => [b, b]))),
    choose('outcome', 'Any outcome', OUTCOME),
    choose('source', 'All sources', SOURCE),
    h(
      'button',
      {
        title: 'Download this list as CSV',
        onclick: () => {
          location.href = `/api/ops/conversations.csv?${query(filters)}`;
        },
      },
      icon('download'),
      'Export',
    ),
  );
}

// ---------- key figures ----------
async function loadKpis() {
  const m = await api(`/api/ops/metrics?${query({ source: filters.source, brand: filters.brand })}`);
  const percent = (n) => (n == null ? '–' : `${n}%`);
  paint(el.kpis, m, () =>
    [
      ['Contacted', number(m.contacted), `${percent(m.reply_pct)} replied`],
      ['Resolved', number(m.resolved), `${m.rto} of them returns`],
      ['Rescued', percent(m.rescued_pct), `${m.rescued} parcels, ${m.slot_booked} with a slot`],
      ['Median time to resolve', duration(m.median_resolve_s), 'from the first message'],
      ['Needs desk', number(m.needs_ops), `${m.opted_out} opted out`],
      ['Cost per rescue', m.cost_per_rescue_inr == null ? '–' : `₹${m.cost_per_rescue_inr.toFixed(2)}`, 'messages and AI'],
    ].map(([label, value, note]) => h('div', { class: 'kpi' }, h('span', {}, label), h('b', {}, value), h('small', {}, note))),
  );
}

// ---------- list ----------
async function loadList() {
  const d = await api(`/api/ops/conversations?${query({ ...filters, page })}`);
  const all = Object.values(d.counts).reduce((a, b) => a + b, 0);
  const tab = (status, label, n) =>
    h(
      'button',
      {
        class: `quiet ${status || 'all'}`,
        'aria-pressed': String((filters.status ?? '') === status),
        onclick: () => {
          filters.status = status;
          page = 1;
          refresh();
        },
      },
      label,
      h('span', {}, number(n)),
    );
  paint(el.tabs, [d.counts, filters.status], () => [
    tab('', 'All', all),
    ...Object.entries(STATUS).map(([s, label]) => tab(s, label, d.counts[s] ?? 0)),
  ]);
  paint(el.list, [d.rows, open, page, Math.floor(Date.now() / 60_000)], () => [
    d.rows.map(item),
    !d.rows.length && h('p', { class: 'nothing' }, 'No conversations match.'),
    d.pages > 1 &&
      h(
        'div',
        { class: 'pager' },
        h(
          'button',
          {
            disabled: page <= 1,
            onclick: () => {
              page--;
              refresh();
            },
          },
          'Newer',
        ),
        `${page} of ${d.pages}`,
        h(
          'button',
          {
            disabled: page >= d.pages,
            onclick: () => {
              page++;
              refresh();
            },
          },
          'Older',
        ),
      ),
  ]);
}
function item(c) {
  const urgent = c.status === 'needs_ops';
  return h(
    'button',
    { class: 'item', 'aria-pressed': String(c.id === open), onclick: () => select(c.id) },
    h('span', { class: 'line' }, h('b', {}, c.customer), h('time', { title: dateTime(c.last_at) }, ago(c.last_at))),
    h(
      'span',
      { class: urgent ? 'last why' : 'last' },
      urgent ? c.attention : `${{ customer: '', agent: 'Assistant: ', ops: 'Desk: ' }[c.last_author] ?? ''}${c.last_text ?? ''}`,
    ),
    h(
      'span',
      { class: 'tags' },
      c.call_state && h('span', { class: 'tag info' }, icon('phone'), 'On the phone'),
      h('span', { class: `tag ${c.status}` }, STATUS[c.status]),
      c.awaiting_tms
        ? h('span', { class: 'tag pending' }, 'Waiting for TMS')
        : c.outcome && !['no_reply', 'opt_out'].includes(c.outcome) && h('span', { class: 'tag' }, OUTCOME[c.outcome]),
      h('small', {}, `${REASON[c.reason] ?? c.reason} · ${LANG[c.lang]} · ${c.brand}`),
    ),
  );
}
function select(id) {
  open = id;
  live = null;
  draft = { text: '', reply: null };
  go({ c: id });
  el.log.key = null;
  el.log.parentElement.scrollTop = 0;
  document.body.classList.add('reading'); // on a phone the conversation covers the list
  refresh();
}
function empty() {
  paint(el.log, 'none', () => [h('p', { class: 'nothing' }, 'Choose a conversation.')]);
}

// ---------- one conversation ----------
const act = (path, body = {}) =>
  guard(async () => {
    await api(`/api/ops/conversations/${open}${path}`, body);
    await refresh();
  })();
async function loadChat() {
  if (!open) return;
  const c = await api(`/api/ops/conversations/${open}`);
  if (c.id !== open) return; // another one was chosen meanwhile
  const mine = c.status === 'human',
    out = c.status === 'opted_out',
    { shipment: s } = c;
  paint(el.head, [c.id, c.status, c.call_state, c.lang, english], () => [
    h(
      'button',
      { class: 'quiet close', 'aria-label': 'Back to the list', onclick: () => document.body.classList.remove('reading') },
      icon('back'),
    ),
    h(
      'div',
      { class: 'who' },
      h('b', {}, s.customer.name),
      h('small', {}, `${REASON[c.reason] ?? c.reason} · ${LANG[c.lang]} · ${SOURCE[c.source]}`),
    ),
    c.lang !== 'en' &&
      h(
        'label',
        { class: 'switch' },
        h('input', {
          type: 'checkbox',
          checked: english,
          onchange: (e) => {
            english = e.target.checked;
            el.log.key = null;
            loadChat();
          },
        }),
        'English',
      ),
    h('a', { class: 'button quiet', href: c.chat_url, target: '_blank', rel: 'noopener', title: 'What the customer sees' }, icon('eye')),
    !out &&
      c.can_call &&
      h(
        'button',
        { disabled: Boolean(c.call_state), title: "Rings in the customer's open chat", onclick: () => act('/call') },
        icon('phone'),
        { ringing: 'Ringing…', live: 'On the phone' }[c.call_state] ?? 'Call',
      ),
    mine
      ? h('button', { onclick: () => act('/release') }, icon('back'), 'Hand back')
      : !out && h('button', { class: 'primary', onclick: () => act('/takeover') }, icon('user'), 'Take over'),
  ]);
  paint(el.alert, [c.attention, out], () => [c.attention && !out && h('p', { class: 'attention' }, icon('alert'), c.attention)]);
  paint(el.log, [c.id, english, c.messages], () => bubbles(c.messages));
  paint(el.compose, [c.id, mine, out, c.slots, s.address], () => compose(c, mine, out));
  paint(el.side, [c.id, c.status, c.outcome, c.writes, c.timeline.length, live], () => side(c));
}
function bubbles(messages) {
  let last = '';
  return messages.map((m) => [
    day(m.at) !== last && h('p', { class: 'day' }, (last = day(m.at))),
    h(
      'div',
      { class: `bubble ${m.author}` },
      h('p', {}, m.text),
      english && m.en && h('p', { class: 'english' }, m.en),
      h(
        'footer',
        {},
        m.heard &&
          h(
            'span',
            { class: 'heard', title: `Read by ${m.heard.by}` },
            icon(m.heard.by === 'rules' ? 'check' : 'spark'),
            m.heard.labels.join(' · '),
          ),
        h(
          'span',
          {},
          m.channel === 'voice' && icon('phone'),
          `${{ customer: '', agent: 'Assistant, ', ops: 'Desk, ' }[m.author]}${time(m.at)}`,
        ),
      ),
    ),
  ]);
}

function compose(c, mine, out) {
  if (out) return [h('p', { class: 'hint' }, icon('shield'), 'This customer said STOP. Nobody can message or call them.')];
  if (!mine) return [h('p', { class: 'hint' }, 'The assistant answers here. Take over to write or to book something yourself.')];
  const a = c.shipment.address,
    meaning = h('p', { class: 'hint' });
  const input = h('input', {
    name: 'text',
    placeholder: 'Write to the customer',
    'aria-label': 'Message',
    autocomplete: 'off',
    maxlength: 2000,
    value: draft.text,
    oninput: (e) => {
      draft = { text: e.target.value, reply: null };
      meaning.textContent = '';
    },
  });
  const ready = h(
    'select',
    {
      'aria-label': `Ready reply in ${LANG[c.lang]}`,
      onchange: (e) => {
        const r = c.replies.find((x) => x.id === e.target.value);
        draft = { text: r.text, reply: r.id };
        input.value = r.text;
        meaning.textContent = r.text === r.en ? '' : `Means: ${r.en}`;
        input.focus();
        e.target.value = '';
      },
    },
    h('option', { value: '' }, 'Ready replies'),
    c.replies.map((r) => h('option', { value: r.id }, r.en)),
  );
  const send = (e) => {
    e.preventDefault();
    const { text, reply } = draft;
    if (!text.trim()) return;
    draft = { text: '', reply: null };
    input.value = '';
    meaning.textContent = '';
    act('/messages', reply ? { reply } : { text });
  };
  const slots = c.slots.flatMap((d) => d.free.map((slot) => [`${d.date} ${slot}`, `${day(d.date)}, ${slot}`]));
  const address = h(
    'form',
    {
      class: 'address',
      hidden: true,
      onsubmit: (e) => {
        e.preventDefault();
        act('/actions', { action: 'address_update', ...Object.fromEntries(new FormData(e.target)) });
      },
    },
    [
      ['line1', 'House, street', a.line1],
      ['landmark', 'Landmark', a.landmark],
      ['city', 'City', a.city],
      ['pincode', 'Pincode', a.pincode],
    ].map(([name, label, value]) => h('label', {}, label, h('input', { name, value: value ?? '' }))),
    h('button', {}, 'Save address'),
  );
  return [
    h('form', { onsubmit: send }, input, ready, h('button', { class: 'primary' }, icon('send'), 'Send')),
    meaning,
    h(
      'div',
      { class: 'actions' },
      h(
        'form',
        {
          onsubmit: (e) => {
            e.preventDefault();
            const [date, slot] = e.target.slot.value.split(' ');
            act('/actions', { action: 'reattempt', date, slot });
          },
        },
        h(
          'select',
          { name: 'slot', 'aria-label': 'Slot' },
          slots.map(([value, label]) => h('option', { value }, label)),
        ),
        h('button', {}, icon('calendar'), 'Book slot'),
      ),
      h('button', { onclick: () => (address.hidden = !address.hidden) }, icon('pin'), 'Address'),
      h('button', { onclick: () => act('/actions', { action: 'prepaid' }) }, icon('card'), 'Payment link'),
      h(
        'button',
        { class: 'danger', onclick: () => confirm('Return this parcel to the brand?') && act('/actions', { action: 'rto' }) },
        icon('back'),
        'Return',
      ),
    ),
    address,
  ];
}

// ---------- shipment, updates and timeline ----------
const facts = (rows) =>
  h(
    'dl',
    {},
    rows.filter(Boolean).map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]),
  );
const plain = (code) => code.replaceAll('_', ' ').toLowerCase().replace('cod', 'COD');
const place = (a) =>
  [a.line1, a.landmark && (/^(near|opposite|behind|next to)\b/i.test(a.landmark) ? a.landmark : `near ${a.landmark}`), a.city, a.pincode]
    .filter(Boolean)
    .join(', ');
function side(c) {
  const s = c.shipment,
    booked = c.outcome_detail?.booked,
    waiting = c.writes.some((w) => w.status === 'pending');
  const moved = c.writes.findLast((w) => w.action === 'address_update' && w.status === 'done')?.payload;
  return [
    h('h3', {}, 'Shipment'),
    facts([
      ['AWB', h('span', { class: 'mono' }, c.awb)],
      ['Phone', s.customer.phone],
      ['Item', s.items.map((i) => i.name).join(', ')],
      ['Payment', s.payment_mode === 'COD' ? `Cash on delivery, ₹${number(s.cod_amount)}` : 'Prepaid'],
      [moved ? 'Old address' : 'Address', place(s.address)],
      moved && ['New address', place(moved)],
      ['Courier says', `${s.courier_remark} (attempt ${s.attempt_no})`],
      ['Outcome', waiting ? 'Waiting for the TMS' : (OUTCOME[c.outcome] ?? 'Open')],
      booked && ['Slot', `${day(booked.date)}, ${booked.slot}`],
      ['Cost so far', `₹${c.cost_inr.toFixed(2)}`],
    ]),
    h('h3', {}, 'TMS updates'),
    c.writes.length
      ? h(
          'ul',
          { class: 'writes' },
          c.writes.map((w) =>
            h(
              'li',
              {},
              h('span', { class: `tag ${w.status}` }, { done: 'accepted', pending: 'sending again' }[w.status] ?? w.status),
              ` ${ACTION[w.action]}`,
              h(
                'small',
                {},
                `${w.attempts} ${w.attempts === 1 ? 'try' : 'tries'}, by ${w.requested_by}${w.last_error ? `, ${w.last_error}` : ''}`,
              ),
            ),
          ),
        )
      : h('p', { class: 'hint' }, 'None yet.'),
    h('button', { class: 'wide', onclick: guard(compare) }, icon('eye'), 'Compare with the live TMS'),
    live &&
      (live.asking
        ? h('p', { class: 'hint' }, 'Asking the TMS…')
        : h(
            'div',
            { class: 'live' },
            facts([
              ['Status', plain(live.status)],
              ['Next attempt', live.next_attempt ? `${day(live.next_attempt.date)}, ${live.next_attempt.slot}` : 'none'],
              ['Payment', plain(live.payment_mode)],
              ['Address', place(live.address)],
            ]),
            h(
              'ol',
              {},
              live.timeline.map((e) => h('li', {}, plain(e.event), h('small', {}, `${dateTime(e.at)} ${e.detail}`))),
            ),
          )),
    h('h3', {}, 'Timeline'),
    h('ul', { class: 'timeline' }, c.timeline.slice().reverse().map(timelineItem)),
  ];
}
async function compare() {
  const id = open;
  live = { asking: true };
  await loadChat();
  try {
    const answer = await api(`/api/ops/conversations/${id}/tms`);
    if (id === open) live = answer;
  } catch (e) {
    live = null;
    throw e;
  } finally {
    await loadChat();
  }
}
