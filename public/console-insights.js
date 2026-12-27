// Section "Insights": is the pilot working, where are customers lost, and were the safety rules kept?
import { refresh } from './console-shared.js';
import { api, duration, h, icon, LANG, number, REASON, SOURCE } from './ui.js';

let root,
  filters = {},
  last = '';
const share = (n) => (n == null ? '–' : `${n}%`);
const percent = (part, all) => (all ? `${Math.round((100 * part) / all)}%` : '–');

export const insights = {
  async open(el) {
    root = h('div', { class: 'grid' });
    last = '';
    const brands = (await api('/api/ops/brands')).map((b) => [b.brand, b.brand]);
    const choose = (key, label, options) =>
      h(
        'select',
        {
          'aria-label': label,
          value: filters[key] ?? '',
          onchange: (e) => {
            filters[key] = e.target.value;
            refresh();
          },
        },
        h('option', { value: '' }, label),
        options.map(([value, text]) => h('option', { value, selected: filters[key] === value }, text)),
      );
    el.append(
      h(
        'header',
        { class: 'title' },
        h('h1', {}, 'Insights'),
        choose('source', 'All sources', Object.entries(SOURCE)),
        choose('brand', 'All brands', brands),
      ),
      root,
    );
    await insights.refresh();
  },
  async refresh() {
    const d = await api(`/api/ops/insights?${new URLSearchParams(Object.entries(filters).filter(([, v]) => v))}`),
      key = JSON.stringify(d);
    if (key !== last) {
      last = key;
      root.replaceChildren(...draw(d));
    }
  },
};

const card = (title, note, ...content) =>
  h('section', { class: 'panel card' }, h('h2', {}, title), note && h('p', { class: 'hint' }, note), content);
const legend = () =>
  h('p', { class: 'legend' }, h('i', { class: 'rescued' }), 'Rescued', h('i', { class: 'rest' }), 'Contacted, not rescued');

function draw(d) {
  return [
    h(
      'section',
      { class: 'tiles' },
      [
        ['Rescued', share(d.rescued_pct), `${number(d.rescued)} of ${number(d.contacted)} parcels`],
        ['Customers who replied', share(d.reply_pct), 'by phone the desk reaches about 35%'],
        [
          'Contacted within 30 min',
          share(d.in_30_min_pct),
          d.fresh
            ? `of ${number(d.fresh)} new failures, median ${d.median_contact_s < 60 ? 'under a minute' : duration(d.median_contact_s)}`
            : 'no new failures yet',
        ],
        ['Median time to resolve', duration(d.median_resolve_s), 'target: under 2 h'],
        ['Cost per rescue', d.cost_per_rescue_inr == null ? '–' : `₹${d.cost_per_rescue_inr.toFixed(2)}`, 'messages and AI, limit: ₹10'],
        ['Return freight avoided', `₹${number(d.rescued * 150)}`, 'at ₹150 a parcel, once delivered'],
      ].map(([label, value, note]) => h('div', { class: 'panel kpi' }, h('span', {}, label), h('b', {}, value), h('small', {}, note))),
    ),
    h(
      'div',
      {},
      card('From failure to fix', `${number(d.resolved_alone)} of ${number(d.resolved)} were resolved without a person`, funnel(d)),
      card(
        'Follow-up and TMS',
        '',
        h(
          'dl',
          {},
          [
            ['Reminders sent', `${number(d.reminded)}, ${number(d.replied_after_reminder)} answered`],
            ['Voice calls', `${number(d.calls_made)}, ${number(d.calls_answered)} answered`],
            ['TMS updates accepted', number(d.writes_done)],
            ['Waiting for the TMS', number(d.writes_pending)],
            ['Lost answers recovered', `${number(d.lost_responses_recovered)}, without a second booking`],
            ['Slowest tenth to resolve', `more than ${duration(d.p90_resolve_s)}`],
            ['AI readings', number(d.llm_calls)],
          ].map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]),
        ),
      ),
      card(
        'Safety rules',
        'Checked just now against every stored message and update',
        h(
          'ul',
          { class: 'audit' },
          d.audit.map((a) =>
            h(
              'li',
              { class: a.broken ? 'broken' : 'kept' },
              icon(a.broken ? 'alert' : 'shield'),
              h(
                'div',
                {},
                h('b', {}, a.rule),
                h('span', {}, `${a.broken ? `Broken ${number(a.broken)} times` : 'Never broken'} in ${number(a.checked)} ${a.what}`),
              ),
            ),
          ),
        ),
      ),
      card(
        'By language',
        '',
        legend(),
        bars(d.languages, (r) => LANG[r.name] ?? r.name),
      ),
    ),
    h(
      'div',
      {},
      card('Last 14 days', 'Conversations by the day they started', legend(), columns(d.days)),
      card(
        'By reason',
        '',
        legend(),
        bars(d.reasons, (r) => REASON[r.name] ?? r.name),
      ),
      card(
        'By brand',
        '',
        legend(),
        bars(d.brands, (r) => r.name),
      ),
    ),
  ];
}

function funnel(d) {
  const steps = [
    ['Contacted', d.contacted],
    ['Replied', d.replied],
    ['Resolved', d.resolved],
    ['Rescued', d.rescued],
  ];
  return h(
    'div',
    { class: 'bars', role: 'table' },
    steps.map(([label, n]) =>
      h(
        'div',
        { class: 'bar-row', role: 'row' },
        h('span', { role: 'cell' }, label),
        h('span', { class: 'track' }, h('i', { class: 'rescued', css: { width: `${d.contacted ? (100 * n) / d.contacted : 0}%` } })),
        h('span', { class: 'value', role: 'cell' }, h('b', {}, number(n)), ` ${percent(n, d.contacted)}`),
      ),
    ),
  );
}
/** One bar per group: as long as the customers contacted, the blue part rescued. */
function bars(rows, name) {
  const most = Math.max(1, ...rows.map((r) => r.contacted));
  if (!rows.length) return h('p', { class: 'hint' }, 'Nothing yet.');
  return h(
    'div',
    { class: 'bars', role: 'table' },
    rows.map((r) =>
      h(
        'div',
        { class: 'bar-row', role: 'row' },
        h('span', { role: 'cell' }, name(r)),
        h(
          'span',
          { class: 'track' },
          r.rescued > 0 && h('i', { class: 'rescued', css: { width: `${(100 * r.rescued) / most}%` } }),
          r.contacted > r.rescued && h('i', { class: 'rest', css: { width: `${(100 * (r.contacted - r.rescued)) / most}%` } }),
        ),
        h('span', { class: 'value', role: 'cell' }, h('b', {}, percent(r.rescued, r.contacted)), ` ${r.rescued} of ${r.contacted}`),
      ),
    ),
  );
}
function columns(days) {
  const most = Math.max(4, ...days.map((d) => d.contacted)),
    step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000].find((s) => most / s <= 4) ?? 2000,
    top = Math.ceil(most / step) * step;
  const date = (d) => new Date(d.day).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const lines = Array.from({ length: top / step + 1 }, (_, i) => i * step);
  return [
    h(
      'div',
      { class: 'columns' },
      h(
        'div',
        { class: 'gridlines', 'aria-hidden': 'true' },
        lines.map((v) => h('span', { css: { bottom: `${(100 * v) / top}%` } }, String(v))),
      ),
      days.map((d, i) =>
        h(
          'div',
          { class: 'column', tabIndex: 0, 'aria-label': `${date(d)}: ${d.contacted} contacted, ${d.rescued} rescued` },
          h(
            'span',
            { class: 'stack' },
            d.contacted > d.rescued && h('i', { class: 'rest', css: { height: `${(100 * (d.contacted - d.rescued)) / top}%` } }),
            d.rescued > 0 && h('i', { class: 'rescued', css: { height: `${(100 * d.rescued) / top}%` } }),
          ),
          h('small', {}, i % 3 === 1 ? date(d) : ''),
          h('span', { class: 'tip' }, h('b', {}, date(d)), `${d.contacted} contacted`, h('br'), `${d.rescued} rescued`),
        ),
      ),
    ),
    h(
      'details',
      { class: 'hint' },
      h('summary', {}, 'As a table'),
      h(
        'table',
        {},
        h('tr', {}, h('th', {}, 'Day'), h('th', {}, 'Contacted'), h('th', {}, 'Rescued')),
        days.map((d) => h('tr', {}, h('td', {}, date(d)), h('td', {}, d.contacted), h('td', {}, d.rescued))),
      ),
    ),
  ];
}
