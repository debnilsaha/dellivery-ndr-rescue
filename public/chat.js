// The customer's chat. The page asks the server for what is new every few seconds. That question also tells the
// server that the chat is open, so a due reminder or voice call happens at that moment.
import { $, api, day, fillIcons, h, icon, keepFresh, time, timelineItem } from './ui.js';

const base = `/api/chat/${location.pathname.split('/')[2]}`;
const log = $('#log'),
  form = $('#composer'),
  callBox = $('#call'),
  trace = $('#trace');
const last = { message: 0, event: 0, day: '' };
let chat = {},
  call = null,
  silence = null;
let busy = 0,
  turn = 0; // what the server said before the customer did something is out of date
const begin = () => {
    busy++;
    turn++;
  },
  done = () => {
    busy--;
    refresh();
  };

fillIcons();
const refresh = keepFresh(load, 2500);

async function load() {
  if (busy) return;
  const asked = turn;
  let news;
  try {
    news = await api(`${base}?after=${last.message}&events=${last.event}`);
  } catch (e) {
    if (e.status === 404) {
      log.replaceChildren(note('This chat does not exist.'));
      form.hidden = true;
    }
    return;
  }
  if (asked !== turn) return;
  chat = news;
  $('#title').textContent = `Dellivery · ${chat.brand}`;
  $('#presence').textContent = chat.status === 'human' ? 'Support team' : 'Automated assistant';
  for (const m of chat.messages) add(m);
  if (chat.opted_out && !$('#out')) log.append(h('div', { class: 'note', id: 'out' }, 'You opted out. No more messages will be sent.'));
  showSuggestions();
  showSilence();
  showTrace();
  showCall();
  return chat.next ? Math.max(800, chat.next.in_s * 1000 + 400) : undefined;
}

// ---------- messages ----------
const note = (text) => h('div', { class: 'note' }, text);
/** A payment link of the sandbox leads nowhere, so it only looks like one. */
const withLinks = (text) =>
  text.split(/(https?:\/\/\S+)/).map((part, i) => (i % 2 ? h('span', { class: 'link', title: 'Sandbox link' }, part) : part));
const bubble = (m) =>
  h(
    'div',
    { class: `bubble ${m.author}` },
    m.author === 'ops' && h('span', { class: 'who' }, 'Support team'),
    withLinks(m.text),
    h('footer', {}, m.channel === 'voice' && icon('phone'), time(m.at), m.author === 'customer' && icon('check')),
  );
function add(m) {
  last.message = m.id;
  if (day(m.at) !== last.day) log.append(note((last.day = day(m.at))));
  log.append(bubble(m));
  if (call === 'live' && m.author !== 'customer') say(m.text);
}

async function send(text, channel = 'chat') {
  if (busy || !text.trim()) return;
  begin();
  const mine = bubble({ author: 'customer', text, at: new Date(), channel }),
    typing = h('div', { class: 'bubble typing', 'aria-label': 'typing' }, h('i'), h('i'), h('i'));
  $('#suggestions').replaceChildren();
  $('#silence').hidden = true;
  log.append(mine, ...(chat.status === 'human' || chat.opted_out ? [] : [typing]));
  log.parentElement.scrollTop = 0; // the lower end, see .scroll
  const slow = setTimeout(() => typing.replaceChildren('Checking with the delivery system…'), 7000);
  try {
    await api(`${base}/messages`, { text, channel });
    mine.remove(); // the server's copy comes back with the answer
  } catch (e) {
    mine.classList.add('failed');
    mine.append(h('small', {}, `Not sent: ${e.message}`));
    form.text.value ||= text;
  } finally {
    clearTimeout(slow);
    typing.remove();
    done();
  }
}
form.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = form.text.value;
  form.text.value = '';
  send(text);
});

/** Draws only when something changed, so that a button never disappears under the finger. */
const drawn = {};
function changed(what, ...state) {
  const now = JSON.stringify(state),
    is = drawn[what] !== now;
  drawn[what] = now;
  return is;
}
function showSuggestions() {
  const texts = call ? [] : chat.suggestions;
  if (changed('suggestions', texts, last.message))
    $('#suggestions').replaceChildren(...texts.map((text) => h('button', { type: 'button', onclick: () => send(text) }, text)));
}

// ---------- the silent customer: count down to what happens next ----------
const NEXT = {
  reminder: 'You do not answer. The reminder comes',
  call: 'Still no answer. The assistant calls you',
  desk: 'No reply. The desk takes over',
  call_over: 'It rings. The desk takes over',
};
function showSilence() {
  clearInterval(silence);
  const el = $('#silence'),
    next = chat.next;
  const at = Date.now() + (next?.in_s ?? 0) * 1000;
  const desk = chat.events && chat.status === 'needs_ops'; // a demo customer may see where the chat is now
  el.hidden = Boolean(call) || !(desk || next?.in_s <= 120);
  if (desk) {
    el.textContent = 'The NDR desk has this chat now';
    return;
  }
  const tick = () => {
    el.textContent = `${NEXT[next.step]} in ${Math.max(0, Math.round((at - Date.now()) / 1000))} s`;
  };
  if (!el.hidden) {
    tick();
    silence = setInterval(tick, 1000);
  }
}

// ---------- behind the scenes (demo customers only) ----------
function showTrace() {
  if (!chat.events) return;
  if (trace.hidden) {
    trace.hidden = false;
    trace.classList.add('closed');
    $('#show-trace').hidden = false;
    $('#desk-link').href = `/console#awb=${chat.awb}`;
  }
  for (const e of chat.events) {
    last.event = e.id;
    $('.timeline', trace).append(timelineItem(e));
  }
  if (chat.events.length) trace.scrollTop = trace.scrollHeight;
  const at = chat.next && time(Math.round((Date.now() + chat.next.in_s * 1000) / 60_000) * 60_000);
  $('#upcoming').textContent = !at
    ? ''
    : ({
        reminder: `If you stay silent: one reminder at ${at}, then a voice call if this page is open, then the desk.`,
        call: `If you stay silent: a voice call at ${at}, then the desk.`,
      }[chat.next.step] ?? 'If you stay silent, the desk takes over.');
}
$('#show-trace').addEventListener('click', (e) => {
  trace.classList.remove('closed');
  e.currentTarget.setAttribute('aria-expanded', 'true');
});
if (matchMedia('(max-width: 899px)').matches)
  $('h2', trace).after(h('button', { onclick: () => trace.classList.add('closed') }, icon('close'), 'Back to the chat'));

// ---------- voice call: spoken by the browser, answered by voice or with the buttons; the same agent behind it ----------
const VOICE = { en: 'en-IN', hinglish: 'hi-IN', hi: 'hi-IN', ta: 'ta-IN' };
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const synth = window.speechSynthesis;
let words = '',
  heard = '';

function showCall() {
  if (chat.call === 'ringing' && call !== 'ringing') {
    call = 'ringing';
    document.title = '📞 Dellivery is calling';
    drawCall();
  } else if (chat.call === 'live' && call !== 'live') {
    call = 'live';
    drawCall();
  } else if (!chat.call && call) closeCall();
  else if (call === 'live') drawCall();
}
function drawCall() {
  if (!changed('call', call, words, heard, chat.suggestions, chat.microphone)) return;
  const button = (name, label, onclick, props = {}) => h('button', { ...props, onclick }, icon(name), label);
  callBox.hidden = false;
  callBox.className = call;
  if (call === 'ringing') {
    callBox.replaceChildren(
      h(
        'div',
        {},
        h('div', { class: 'ring' }, icon('phone')),
        h('h2', {}, 'Dellivery is calling'),
        h('p', { class: 'state' }, `About your ${chat.brand} parcel`),
      ),
      h(
        'div',
        { class: 'row' },
        button('close', 'Decline', () => callAction('decline'), { class: 'hang-up' }),
        button('phone', 'Answer', () => callAction('answer'), { class: 'answer' }),
      ),
    );
    return;
  }
  const canSpeak = Recognition && chat.microphone;
  const silentVoice = synth?.getVoices().length && !synth.getVoices().some((v) => v.lang.slice(0, 2) === VOICE[chat.lang].slice(0, 2));
  callBox.replaceChildren(
    h(
      'div',
      {},
      h('div', { class: 'ring' }, icon('phone')),
      h('h2', {}, 'Dellivery'),
      h(
        'p',
        { class: 'state', id: 'call-state' },
        heard || (silentVoice ? 'This browser has no voice for your language. Please read along.' : 'On the phone'),
      ),
    ),
    h('p', { class: 'words', 'aria-live': 'polite' }, words),
    h(
      'div',
      { class: 'keys' },
      chat.suggestions.map((text, i) => h('button', { onclick: () => answer(text) }, h('kbd', {}, String(i + 1)), text)),
      !chat.microphone && h('p', { class: 'state' }, 'Please type your address in the chat after the call.'),
    ),
    h(
      'div',
      { class: 'row' },
      canSpeak && button('mic', 'Speak', listen),
      button('phone', 'Hang up', () => callAction('end'), { class: 'hang-up' }),
    ),
  );
}
async function callAction(action) {
  if (action === 'answer') {
    call = 'live';
    words = '';
    heard = 'Connecting…';
    drawCall();
    synth?.speak(new SpeechSynthesisUtterance(''));
  } // the click allows sound from here on
  else closeCall();
  begin();
  await api(`${base}/call`, { action }).catch(() => {});
  heard = '';
  done();
}
function closeCall() {
  synth?.cancel();
  call = null;
  words = heard = drawn.call = '';
  callBox.hidden = true;
  document.title = 'Dellivery chat';
  showSuggestions();
}
function say(text) {
  words = text;
  if (!synth) return;
  const u = new SpeechSynthesisUtterance(text.replace(/https?:\S+/g, '').replace(/[^\p{L}\p{M}\p{N}\s.,?!₹:/-]/gu, ' '));
  u.lang = VOICE[chat.lang];
  u.voice = synth.getVoices().find((v) => v.lang.replace('_', '-') === u.lang) ?? null;
  synth.speak(u);
}
function answer(text) {
  synth?.cancel();
  heard = `You: ${text}`;
  words = '';
  drawCall();
  send(text, 'voice').then(() => {
    heard = '';
  });
}
function listen() {
  synth?.cancel();
  const r = new Recognition(),
    state = $('#call-state');
  r.lang = VOICE[chat.lang];
  state.textContent = 'Listening…';
  r.onresult = (e) => answer(e.results[0][0].transcript);
  r.onerror = () => {
    state.textContent = 'I could not hear you. Use the buttons, or try again.';
  };
  r.start();
}
