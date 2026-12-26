// Shared by all pages: building elements, calling the API, dates, icons and plain words for every event.
export const $ = (selector, root = document) => root.querySelector(selector);

/** h('p', { class: 'x', onclick }, 'text', child). Text always goes in as text nodes, never as HTML. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (key === 'css') for (const [name, v] of Object.entries(value)) el.style.setProperty(name, v);
    else if (key === 'data') Object.assign(el.dataset, value);
    else if (key in el && key !== 'list') el[key] = value;
    else el.setAttribute(key, value);
  }
  el.append(...children.flat(2).filter((child) => child != null && child !== false && child !== ''));
  return el;
}

// Icon shapes: Feather (MIT licence)
const circle = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
const ICONS = {
  alert: 'M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01',
  back: 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  bell: 'M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',
  calendar: 'M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM16 2v4M8 2v4M3 10h18',
  card: 'M3 5h18a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM1 10h22',
  chart: 'M18 20V10M12 20V4M6 20v-6',
  check: 'M20 6 9 17l-5-5',
  clock: `${circle(12, 12, 10)}M12 6v6l4 2`,
  close: 'M18 6 6 18M6 6l12 12',
  desk: 'M3 18v-6a9 9 0 0 1 18 0v6M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z',
  download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3',
  external: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3',
  eye: `M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12z${circle(12, 12, 3)}`,
  globe: `${circle(12, 12, 10)}M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z`,
  inbox: 'M22 12h-6l-2 3h-4l-2-3H2M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1z',
  layers: 'M12 2 2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  message:
    'M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5z',
  mic: 'M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3zM19 10v2a7 7 0 0 1-14 0v-2M12 19v4M8 23h8',
  parcel:
    'm16.5 9.4-9-5.2M21 16V8a2 2 0 0 0-1-1.7l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.7l7 4a2 2 0 0 0 2 0l7-4a2 2 0 0 0 1-1.7zM3.3 7 12 12l8.7-5M12 22.1V12',
  phone:
    'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6 19.8 19.8 0 0 1-3.1-8.7A2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z',
  pin: `M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z${circle(12, 10, 3)}`,
  search: `${circle(11, 11, 8)}M21 21l-4.3-4.3`,
  send: 'M22 2 11 13M22 2l-7 20-4-9-9-4 20-7z',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  sliders: 'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6',
  spark: 'M12 2l2.4 7.2L22 12l-7.6 2.8L12 22l-2.4-7.2L2 12l7.6-2.8L12 2z',
  user: `M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2${circle(12, 7, 4)}`,
};
const SVG = 'http://www.w3.org/2000/svg';
export function svg(tag, attributes = {}, ...children) {
  const el = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) if (value != null) el.setAttribute(key, value);
  el.append(...children.flat().filter((child) => child != null));
  return el;
}
export const icon = (name) => svg('svg', { viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true' }, svg('path', { d: ICONS[name] }));
/** <span data-icon="phone"> in the HTML becomes the icon. */
export const fillIcons = (root = document) =>
  root.querySelectorAll('[data-icon]').forEach((el) => {
    el.replaceChildren(icon(el.dataset.icon));
  });

export async function api(path, body, method = body === undefined ? 'GET' : 'POST') {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status });
  return data;
}

const INDIA = { timeZone: 'Asia/Kolkata' };
export const time = (at) => new Date(at).toLocaleTimeString('en-IN', { ...INDIA, hour: '2-digit', minute: '2-digit' });
export const day = (at) => new Date(at).toLocaleDateString('en-IN', { ...INDIA, weekday: 'short', day: 'numeric', month: 'short' });
export const dateTime = (at) =>
  new Date(at).toLocaleString('en-IN', { ...INDIA, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });
export function ago(at) {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(at)) / 60_000));
  return minutes < 1
    ? 'now'
    : minutes < 60
      ? `${minutes} min`
      : minutes < 48 * 60
        ? `${Math.round(minutes / 60)} h`
        : `${Math.round(minutes / 1440)} d`;
}
export const duration = (s) =>
  s == null ? '–' : s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`;
export const number = (n) => Number(n).toLocaleString('en-IN');

export const REASON = {
  CUSTOMER_NOT_REACHABLE: 'Not reachable',
  ADDRESS_ISSUE: 'Address issue',
  CUSTOMER_REFUSED: 'Refused',
  COD_NOT_READY: 'Cash not ready',
  FUTURE_DELIVERY_REQUESTED: 'Asked for later',
};
export const SOURCE = { pilot: 'Live', demo: 'Try-it visitor', eval: 'Test hook', simulated: 'Simulated' };
export const LANG = { en: 'English', hinglish: 'Hinglish', hi: 'Hindi', ta: 'Tamil' };
export const ACTION = { reattempt: 'new slot', address_update: 'new address', prepaid: 'payment link', rto: 'return', opt_out: 'opt-out' };

/** What the AI answered, without the fields it left empty. */
const readingText = (r) =>
  r
    ? Object.entries(r)
        .filter(([, v]) => v != null && v !== 'none' && !(Array.isArray(v) && !v.length))
        .map(([k, v]) => `${k.replaceAll('_', ' ')}: ${String(v).replaceAll('_', ' ')}`)
        .join(', ')
    : 'no answer, the rules decided alone';
/** Every event: [icon, title, detail]. Used by the desk's timeline and by the look behind the scenes. */
const EVENTS = {
  ndr_received: ['parcel', 'Delivery failed', (d) => `${REASON[d.reason] ?? d.reason}, attempt ${d.attempt_no}`],
  webhook_received: ['bell', 'Reported by the TMS webhook'],
  conversation_started: ['message', 'First message sent', (d) => `in ${LANG[d.lang]}`],
  not_contacted_opted_out: ['shield', 'Not contacted', () => 'This customer had said STOP before'],
  llm_call: ['spark', 'Read by the AI as well', (d) => `It saw “${d.prompt}” and filled in: ${readingText(d.reading)}`],
  pincode_checked: [
    'pin',
    'Pincode checked in the TMS',
    (d) => `${d.pincode}: ${d.serviceable == null ? 'no answer yet' : d.serviceable ? 'we deliver there' : 'not served'}`,
  ],
  pincode_rejected: ['pin', 'Pincode rejected', (d) => `${d.pincode} is ${d.why}`],
  customer_confirmed: [
    'check',
    'Customer said yes',
    (d) =>
      [d.rto && 'return', d.address && 'new address', d.prepaid && 'online payment', d.date && `${d.date} ${d.slot ?? ''}`]
        .filter(Boolean)
        .join(', '),
  ],
  tms_write_requested: ['clock', 'Update stored, then sent', (d) => `${ACTION[d.action]}, by ${d.by}, key ${d.key}`],
  tms_write_done: [
    'check',
    'TMS updated',
    (d) =>
      [
        ACTION[d.action],
        d.skipped ?? `${d.attempts} ${d.attempts === 1 ? 'try' : 'tries'}`,
        d.recovered_lost_response && 'the first answer was lost, the key prevented a second booking',
      ]
        .filter(Boolean)
        .join(', '),
  ],
  tms_write_delayed: ['alert', 'TMS did not answer', (d) => `${ACTION[d.action]}: will be sent again with the same key`],
  tms_write_rejected: ['alert', 'TMS refused the update', (d) => `${ACTION[d.action]}: ${d.code}`],
  reminder_sent: ['bell', 'Reminder sent', () => 'the only one'],
  voice_call_ringing: ['phone', 'Voice call started', (d) => `by ${d.by}`],
  voice_call_answered: ['phone', 'Voice call answered'],
  voice_call_declined: ['phone', 'Voice call declined'],
  voice_call_missed: ['phone', 'Voice call not answered'],
  voice_call_ended: ['phone', 'Voice call ended'],
  handed_to_ops: ['desk', 'Handed to the desk', (d) => d.reason],
  human_takeover: ['user', 'Desk took over', (d) => `by ${d.by}`],
  returned_to_agent: ['back', 'Handed back to the assistant', (d) => `by ${d.by}`],
  ops_message: ['user', 'Desk wrote to the customer', (d) => `by ${d.by}`],
  customer_message_for_ops: ['message', 'Customer wrote to the desk'],
  opted_out: ['shield', 'Customer said STOP', () => 'Nobody can message them any more'],
  closed_politely: ['close', 'Closed politely'],
  discount_or_refund_declined: ['shield', 'Asked for money off', () => 'No promise made'],
  customer_disputes_attempt: ['alert', 'Customer says nobody came'],
  not_understood: ['alert', 'Message not understood', (d) => `${d.times} of 3 before the desk gets it`],
  question_for_desk: ['desk', 'Question passed to the desk'],
  demo_clean_up: ['close', 'Closed by the demo', () => 'Two days old, and nobody works this queue'],
};
function describeEvent({ type, detail }) {
  const [name, title, text] = EVENTS[type] ?? ['clock', type.replaceAll('_', ' ')];
  return { icon: name, title, text: text?.(detail) ?? '' };
}

export function timelineItem(event) {
  const { icon: name, title, text } = describeEvent(event);
  return h(
    'li',
    { class: name },
    h('span', { class: 'dot' }, icon(name)),
    h('div', {}, h('b', {}, title), h('time', { title: dateTime(event.at) }, time(event.at)), text && h('p', {}, text)),
  );
}

let hide;
export function toast(text) {
  const el = $('#toast') ?? document.body.appendChild(h('div', { id: 'toast', role: 'status' }));
  el.textContent = text;
  el.hidden = false;
  clearTimeout(hide);
  hide = setTimeout(() => (el.hidden = true), 4500);
}

/**
 * Calls job() again and again: fast while the page is used, slower when nothing happens, not at all in a hidden tab or
 * after half an hour. An open tab that nobody looks at would otherwise use up a free server.
 */
export function keepFresh(job, fastMs, onPause = () => {}) {
  let used = Date.now(),
    timer,
    running = false,
    again = false;
  const run = async () => {
    clearTimeout(timer);
    if (running) {
      again = true;
      return;
    }
    running = true;
    const hint = await job().catch(() => null); // a job may say "again in N ms"
    running = false;
    if (again) {
      again = false;
      return run();
    }
    const idle = Date.now() - used,
      paused = document.hidden || idle > 30 * 60_000;
    onPause(paused && !document.hidden);
    if (!paused) timer = setTimeout(run, Math.min(hint || Infinity, idle < 3 * 60_000 ? fastMs : 5 * fastMs));
  };
  const wake = () => {
    const slept = Date.now() - used > 3 * 60_000;
    used = Date.now();
    if (slept) run();
  };
  for (const event of ['pointerdown', 'keydown', 'focus']) window.addEventListener(event, wake);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      used = Date.now();
      run();
    }
  });
  run();
  return run;
}
