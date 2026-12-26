// Landing page: choose a failed delivery and become its customer.
import { $, api, duration, fillIcons, h, number } from './ui.js';

fillIcons();
const SLIPS = [
  ['CUSTOMER_NOT_REACHABLE', 'Not reachable', 'Phone switched off'],
  ['ADDRESS_ISSUE', 'Address issue', 'House not found'],
  ['COD_NOT_READY', 'Cash not ready', 'No cash at the door'],
  ['CUSTOMER_REFUSED', 'Refused', 'Customer refused to accept'],
  ['FUTURE_DELIVERY_REQUESTED', 'Asked for later', 'Come another day'],
  ['silent', 'Nobody answers', 'Watch reminder, voice call and desk in one minute'],
];
const LANGUAGES = [
  ['en', 'English'],
  ['hinglish', 'Hinglish'],
  ['hi', 'हिन्दी'],
  ['ta', 'தமிழ்'],
];
const IDEAS = [
  ['kal nahi, parso shaam ko aana', 'A day refused and another one named in the same sentence'],
  ['Flat 302, Shanti Apartments, near SBI ATM, 60002', 'A pincode with a digit missing (address issue)'],
  ['Next Sunday evening', 'No delivery on Sundays, so it proposes a day that works'],
  ['நாளைக்கு 5 முதல் 7 மணிக்குள் வந்தால் நல்லது', 'Exact hours in Tamil: booked as evening, passed on to the courier'],
  ['I never ordered this', 'It insists on nothing and arranges the return'],
  ['Give me 20% off and I will take it', 'It never promises money'],
  ['Your boy never came! Bring it tomorrow morning', 'A complaint and a wish: it apologises, notes the dispute and books'],
  ['STOP', 'The last message this customer ever gets'],
];

const form = $('#try'),
  error = $('.err', form);
$('#slips').append(
  ...SLIPS.map(([value, title, remark], i) =>
    h(
      'label',
      { class: 'slip' },
      h('input', { type: 'radio', name: 'reason_code', value, checked: i === 0 }),
      h('b', {}, title),
      h('i', {}, remark),
    ),
  ),
);
$('#languages').append(
  ...LANGUAGES.map(([value, name], i) =>
    h(
      'label',
      { lang: value === 'hinglish' ? 'hi-Latn' : value },
      h('input', { type: 'radio', name: 'language', value, checked: i === 0 }),
      name,
    ),
  ),
);
$('#ideas').append(...IDEAS.map(([say, why]) => h('li', {}, h('q', {}, say), h('span', {}, why))));

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const button = $('button', form),
    label = $('.label', button),
    wish = Object.fromEntries(new FormData(form));
  const silent = wish.reason_code === 'silent';
  button.disabled = true;
  error.textContent = '';
  label.textContent = 'Creating the parcel…';
  try {
    location.href = (
      await api('/api/demo/start', { ...wish, silent, reason_code: silent ? 'CUSTOMER_NOT_REACHABLE' : wish.reason_code })
    ).chat_url;
  } catch (x) {
    error.textContent = x.message;
    button.disabled = false;
    label.textContent = 'Open the chat';
  }
});
// Coming back with the browser's back button shows the page as it was left.
window.addEventListener('pageshow', () => {
  $('button', form).disabled = false;
  $('.label', form).textContent = 'Open the chat';
});

$('#pin').addEventListener('submit', async (e) => {
  e.preventDefault();
  const out = $('#pin-result'),
    pin = e.target.pin.value;
  out.className = '';
  out.textContent = 'Asking the TMS…';
  try {
    const { serviceable, city } = await api(`/api/pincode/${pin}`),
      place = city ? `${pin}, ${city}` : pin;
    out.className = serviceable ? 'good' : 'bad';
    out.textContent = serviceable ? `Yes, we deliver to ${place}.` : `No, ${place} is not served yet.`;
  } catch (x) {
    out.textContent = x.message;
  }
});

api('/api/stats')
  .then((s) => {
    if (!s.contacted) return;
    const figure = (value, label) => h('div', {}, h('dt', {}, label), h('dd', {}, value));
    $('#figures').append(
      ...[
        [number(s.contacted), 'customers contacted'],
        s.rescued_pct != null && [`${s.rescued_pct}%`, 'parcels rescued'],
        s.median_resolve_s != null && [duration(s.median_resolve_s), 'median time to fix'],
        s.cost_per_rescue_inr != null && [`₹${s.cost_per_rescue_inr.toFixed(2)}`, 'cost per rescue'],
      ]
        .filter(Boolean)
        .map(([value, label]) => figure(value, label)),
    );
    $('#figures').hidden = $('#figures-note').hidden = false;
  })
  .catch(() => {});
