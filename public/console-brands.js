// Section "Rules": what the assistant may do for each brand, how it sounds, and in which languages.
import { guard } from './console-shared.js';
import { api, h, LANG, toast } from './ui.js';

const ACTIONS = {
  reattempt: 'Book a new slot',
  address_update: 'Correct the address',
  prepaid: 'Switch to online payment',
  rto: 'Confirm a return',
  voice_call: 'Call customers who stay silent',
};
const TONES = {
  friendly: ['Friendly', 'Hi Asha 👋 This is the automated Dellivery assistant…'],
  formal: ['Formal', 'Hi Asha, this is the automated Dellivery assistant…'],
};

export const brands = {
  async open(root, { me }) {
    root.append(
      h('header', { class: 'title' }, h('h1', {}, 'Rules per brand')),
      h(
        'p',
        { class: 'hint lead' },
        `They count from the next message on, without a deployment. What is not allowed goes to the desk.${me.brand_reset_min ? ` On this public demo, changes go back to the standard after ${me.brand_reset_min} minutes.` : ''}`,
      ),
      h('div', { class: 'cards' }, (await api('/api/ops/brands')).map(card)),
    );
  },
  refresh: async () => {}, // never redraws a form that somebody is filling in
};
function card(b) {
  const save = guard(async (e) => {
    e.preventDefault();
    const form = e.target,
      d = new FormData(form);
    await api(
      `/api/ops/brands/${encodeURIComponent(b.brand)}`,
      { tone: d.get('tone'), allowed_actions: d.getAll('allowed_actions'), languages: d.getAll('languages') },
      'PUT',
    );
    toast(`${b.brand}: saved`);
  });
  const boxes = (name, legend, options, on) =>
    h(
      'fieldset',
      {},
      h('legend', {}, legend),
      Object.entries(options).map(([value, text]) =>
        h('label', {}, h('input', { type: 'checkbox', name, value, checked: on.includes(value) }), text),
      ),
    );
  const example = h('p', { class: 'hint' }, TONES[b.tone][1]);
  return h(
    'form',
    { class: 'panel card', onsubmit: save },
    h('h2', {}, b.brand),
    h(
      'fieldset',
      {},
      h('legend', {}, 'Tone'),
      Object.entries(TONES).map(([value, [text, sample]]) =>
        h(
          'label',
          {},
          h('input', {
            type: 'radio',
            name: 'tone',
            value,
            checked: b.tone === value,
            onchange: () => {
              example.textContent = sample;
            },
          }),
          text,
        ),
      ),
      example,
    ),
    boxes('allowed_actions', 'The assistant may', ACTIONS, b.allowed_actions),
    boxes('languages', 'Languages', LANG, b.languages),
    h('button', {}, 'Save'),
  );
}
