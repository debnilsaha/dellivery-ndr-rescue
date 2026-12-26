// Section "Backlog": failures that were already old when the pilot started. The desk releases them in batches.
import { guard, refresh } from './console-shared.js';
import { $, ago, api, dateTime, h, icon, LANG, number, REASON, toast } from './ui.js';

let root,
  filters = {},
  page = 1,
  total = 0;
const chosen = new Set();

export const backlog = {
  async open(el) {
    const brands = (await api('/api/ops/brands')).map((b) => [b.brand, b.brand]);
    const choose = (key, label, options) =>
      h(
        'select',
        {
          'aria-label': label,
          onchange: (e) => {
            filters[key] = e.target.value;
            page = 1;
            chosen.clear();
            refresh();
          },
        },
        h('option', { value: '' }, label),
        options.map(([value, text]) => h('option', { value }, text)),
      );
    filters = {};
    page = 1;
    chosen.clear();
    root = h('div', { class: 'panel' });
    el.append(
      h(
        'header',
        { class: 'title' },
        h('h1', {}, 'Backlog'),
        choose('reason', 'Any reason', Object.entries(REASON)),
        choose('brand', 'Any brand', brands),
        h('button', { class: 'primary', id: 'contact', onclick: contact }),
      ),
      h(
        'p',
        { class: 'hint lead' },
        'Failed deliveries nobody has contacted. New failures are contacted within minutes. These were more than an hour old when they reached us, so a person decides.',
      ),
      root,
    );
    await backlog.refresh();
  },
  async refresh() {
    const d = await api(
      `/api/ops/backlog?${new URLSearchParams({ ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)), page })}`,
    );
    total = d.total;
    const all = h('input', {
      type: 'checkbox',
      'aria-label': 'Choose all on this page',
      checked: d.rows.length > 0 && d.rows.every((r) => chosen.has(r.awb)),
      onchange: (e) => {
        for (const r of d.rows) e.target.checked ? chosen.add(r.awb) : chosen.delete(r.awb);
        backlog.refresh();
      },
    });
    root.replaceChildren(
      h(
        'div',
        { class: 'scroll' },
        h(
          'table',
          {},
          h(
            'thead',
            {},
            h(
              'tr',
              {},
              h('th', {}, all),
              ['AWB', 'Customer', 'Brand', 'Reason', 'Place', 'Language', 'Payment', 'Attempt', 'Failed'].map((x) => h('th', {}, x)),
            ),
          ),
          h(
            'tbody',
            {},
            d.rows.map((r) =>
              h(
                'tr',
                {
                  onclick: (e) => {
                    if (e.target.type !== 'checkbox') $('input', e.currentTarget).click();
                  },
                },
                h(
                  'td',
                  {},
                  h('input', {
                    type: 'checkbox',
                    'aria-label': `Choose ${r.awb}`,
                    checked: chosen.has(r.awb),
                    onchange: (e) => {
                      e.target.checked ? chosen.add(r.awb) : chosen.delete(r.awb);
                      label();
                    },
                  }),
                ),
                h('td', { class: 'mono' }, r.awb),
                h('td', {}, r.customer),
                h('td', {}, r.brand),
                h('td', {}, REASON[r.reason] ?? r.reason),
                h('td', {}, r.address),
                h('td', {}, LANG[r.lang] ?? 'not known'),
                h('td', {}, r.payment),
                h('td', {}, r.attempt_no),
                h('td', { title: dateTime(r.attempted_at) }, `${ago(r.attempted_at)} ago`),
              ),
            ),
          ),
        ),
      ),
      d.rows.length
        ? h(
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
            `${number(total)} waiting, page ${page} of ${d.pages}`,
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
          )
        : h('p', { class: 'nothing' }, 'Nobody is waiting.'),
    );
    label();
  },
};
function label() {
  const button = $('#contact');
  button.disabled = !total;
  button.replaceChildren(icon('message'), chosen.size ? `Contact ${chosen.size} chosen` : 'Contact the next 10');
}
const contact = guard(async () => {
  const button = $('#contact');
  button.disabled = true;
  const { started } = await api('/api/ops/backlog/contact', { ...filters, ...(chosen.size ? { awbs: [...chosen] } : { limit: 10 }) });
  chosen.clear();
  toast(`${started} conversations started`);
  await refresh();
});
