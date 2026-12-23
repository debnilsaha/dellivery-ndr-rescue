// The agent's policy: given the conversation state and what the customer said, decide what to do.
// No I/O except the injected pincode check, so every rule here is unit-testable.
import { cityForPincode, hasHouseNumber, mergeLine1 } from './address.ts';
import { checkDate, nearestDate, showDate } from './dates.ts';
import { confirmText, lastDate, SLOT_NAME, t, vars, windowText } from './i18n.ts';
import type { Reading } from './llm.ts';
import type { Understanding } from './nlu.ts';
import type { AgentState, BrandConfig, Draft, Lang, Ndr } from './types.ts';

export interface Turn {
  state: AgentState;
  replies: string[];
  /** What the service must do. 'commit' means: the customer confirmed state.draft, write it to the TMS. */
  act: 'none' | 'commit' | 'opt_out' | 'handoff' | 'close';
  attention?: string; // why a person should look at this
  events: { type: string; detail?: Record<string, unknown> }[];
}
export interface TurnInput {
  ndr: Ndr;
  brand: BrandConfig;
  state: AgentState;
  u: Understanding;
  raw: string;
  lang: Lang;
  now: number;
  checkPincode: (pin: string) => Promise<{ valid: boolean; serviceable: boolean } | null>;
}

const OPENINGS = ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'CUSTOMER_REFUSED', 'COD_NOT_READY', 'FUTURE_DELIVERY_REQUESTED'] as const;
export const MAX_BOOKINGS = 2; // first booking + one change of mind; after that a person decides

export function opening(ndr: Ndr, brand: BrandConfig, lang: Lang, now: number): string {
  const reason = OPENINGS.find((r) => r === ndr.reason_code) ?? 'CUSTOMER_NOT_REACHABLE';
  const v = { ...vars(ndr), window: windowText(lang, now) };
  const hint = ndr.customer.preferred_language ? '' : t('any_language', lang);
  return [t(brand.tone === 'friendly' ? 'hello_friendly' : 'hello', lang, v), t(`open_${reason}`, lang, v), [hint, t('stop_hint', lang)].filter(Boolean).join(' ')].join('\n');
}

/** The question that moves this conversation forward from where it is. */
export function prompt(state: AgentState, ndr: Ndr, lang: Lang, now: number): string {
  const d = state.draft;
  if (state.stage === 'confirm') return confirmText(d, ndr, lang, now);
  if (state.stage === 'done') return t('all_set', lang);
  if (state.awaiting === 'pincode') return t('ask_pincode', lang);
  if (state.awaiting === 'landmark') return t('ask_landmark', lang);
  if (state.awaiting === 'house') return t('ask_house', lang);
  if (state.awaiting === 'address') return t('ask_address', lang);
  if (state.stage === 'want') return t('want_or_return', lang);
  if (d.date && !d.slot) return t('ask_slot', lang, { date: showDate(d.date, lang, now) });
  if (d.slot && !d.date) return t('ask_day', lang, { slot: SLOT_NAME[d.slot][lang], window: windowText(lang, now) });
  return t('ask_when', lang, { window: windowText(lang, now) });
}

/** Adds the LLM's reading to what the rules found. Rules win: the LLM only fills gaps. */
export function mergeReading(u: Understanding, r: Reading, dateFor: (offset: number) => string): Understanding {
  const m = { ...u };
  if (r.day_offset !== null && !m.date && !m.dateRejected && r.day_offset >= 0) m.date = dateFor(Math.min(30, Math.round(r.day_offset)));
  if (r.slot && !m.slot) m.slot = r.slot;
  switch (r.intent) {
    case 'reschedule': case 'wants_delivery': m.wantsDelivery = true; m.rto = null; break;
    case 'not_ordered': m.rto = 'not_ordered'; m.date = m.slot = null; break;
    case 'refuse_and_return': m.rto = 'refused'; m.date = m.slot = null; break;
    case 'pay_online': m.prepaid = !m.noPrepaid; break;
    case 'talk_to_human': m.human = true; break;
    case 'abuse': m.abuse = true; break;
    case 'asks_discount_or_refund': m.promise = true; break;
    case 'stop_messages': m.stop = true; break;
    case 'question_about_order': m.question ??= 'status'; break;
    case 'off_topic': m.offtopic = true; break;
    case 'yes': m.yes = !m.no; break;
    case 'no': m.no = !m.yes; break;
  }
  return m;
}

export async function decide(input: TurnInput): Promise<Turn> {
  const { ndr, brand, u, lang, now, raw } = input;
  const state: AgentState = structuredClone(input.state);
  const events: Turn['events'] = [];
  const v = vars(ndr);
  const pre: string[] = []; // sentences that go in front of the next question
  const say = (...text: string[]): Turn => ({ state, replies: [[...pre, ...text].filter(Boolean).join('\n')], act: 'none', events, attention });
  const ask = () => say(prompt(state, ndr, lang, now));
  const handoff = (reason: string, first = ''): Turn => ({ state, replies: [[...pre, first, t('handoff', lang)].filter(Boolean).join('\n')], act: 'handoff', attention: reason, events });
  const allowed = (a: BrandConfig['allowed_actions'][number]) => brand.allowed_actions.includes(a);
  let attention: string | undefined;

  // 1. Legal first: STOP always wins.
  if (u.stop) return { state, replies: [t('stop_ok', lang)], act: 'opt_out', events };
  if (u.unsupportedLang) return handoff('Customer writes in a language the agent does not support');
  if (u.human) return handoff('Customer asked for a person');

  const confirming = state.stage === 'confirm';
  const pending = state.draft;
  const wantsAction = Boolean(u.rto || u.prepaid || u.noPrepaid || u.date || u.slot || u.address || u.dateRejected || u.addressOk || u.addressTopic);

  // 2. Things only a person can sort out.
  if (u.delivered && !wantsAction) return handoff('Customer says the parcel was already delivered');
  if (u.damaged && !u.date && !u.slot && !u.address) return handoff('Customer reports a damaged or wrong item');
  if (u.paid && !state.prepaidDone) {
    attention = 'Customer says they already paid';
    if (!u.date && !u.slot) return handoff(attention);
    u.prepaid = false;
  }

  // 3. Abuse without a request: end politely, write nothing.
  if (u.abuse && !wantsAction && !u.wantsDelivery && !u.noAttempt && !u.promise && !(confirming && u.yes)) {
    state.draft = {};
    state.stage = state.stage === 'done' ? 'done' : 'open';
    state.awaiting = undefined;
    return { state, replies: [t('abuse_close', lang)], act: 'close', events };
  }

  if (u.noAttempt) {
    pre.push(t('sorry_missed', lang));
    events.push({ type: 'customer_disputes_attempt' });
  }

  // 4. Never promise money. Then carry on with whatever else they asked.
  if (u.promise) {
    events.push({ type: 'discount_or_refund_declined' });
    if (!wantsAction) {
      if (confirming) return say(t('no_promise_short', lang), prompt(state, ndr, lang, now));
      if (state.stage !== 'done') state.stage = 'want';
      state.awaiting = undefined;
      return say(state.stage === 'done' ? t('no_promise_short', lang) : t('no_promise', lang));
    }
    pre.push(t('no_promise_short', lang));
  }

  // 5. Answer to "is this correct?"
  if (u.note) state.draft.note = [state.draft.note, u.note].filter((x, i, a) => x && a.indexOf(x) === i).join('. ');
  if (confirming) {
    const changes = Boolean(
      (u.date && u.date !== pending.date) || (u.slot && u.slot !== pending.slot) || u.dateRejected || (u.prepaid && !pending.prepaid) || (u.noPrepaid && pending.prepaid) || (u.addressTopic && !u.yes) ||
      (u.address && (u.address.badPincode || (['line1', 'landmark', 'pincode'] as const).some((k) => u.address![k] && u.address![k] !== pending.address?.[k]))));
    if (pending.rto && u.rto) return { state, replies: [], act: 'commit', events, attention }; // they insist: do not argue
    const wantsItAfterAll = Boolean(pending.rto) && (u.wantsDelivery || u.familyOrdered || changes);
    if (u.yes && !u.rto && !changes && !u.promise && !wantsItAfterAll && (!u.but || u.note)) return { state, replies: [], act: 'commit', events, attention };
    if (wantsItAfterAll || (pending.rto && u.no)) {
      state.draft = { note: pending.note };
      state.stage = wantsItAfterAll ? 'slot' : 'want'; // a bare "no" is ambiguous here, so ask which of the two they want
      if (!changes) return ask();
    } else if (!u.rto && !changes && (u.no || (u.yes && u.but))) {
      state.stage = 'slot';
      return say(t('ask_change', lang));
    }
  }

  // 6. Return to origin: always confirmed before it is written.
  if (u.rto) {
    if (state.rtoDone) return say(t('all_set', lang));
    if (!allowed('rto')) return handoff('Customer wants to return; brand does not allow RTO over chat', t('not_allowed', lang, v));
    state.draft = { rto: u.rto };
    state.stage = 'confirm';
    state.awaiting = undefined;
    return ask();
  }

  // 7. Merge new facts into the draft.
  const d: Draft = state.draft;
  delete d.rto;
  let progressed = false;

  if (u.prepaid && !state.prepaidDone) {
    if (!allowed('prepaid')) return handoff('Customer wants to pay online; brand does not allow it over chat', t('not_allowed', lang, v));
    if (ndr.payment_mode === 'COD') { d.prepaid = true; progressed = true; }
  }
  if (u.noPrepaid) { delete d.prepaid; progressed = true; }

  // Address: from the extractor, or the plain answer to the part we just asked for.
  const plain = raw.trim().replace(/\s+/g, ' ');
  const isPlainAnswer = !u.address && !u.addressOk && !u.noLandmark && !u.date && !u.slot && !u.prepaid && !u.yes && !u.no && !u.question && !u.offtopic && !u.greeting && !u.thanks && !u.later && !u.promise && !u.abuse && plain.length >= 2 && plain.length <= 120;
  let part = u.address ? { line1: u.address.line1, landmark: u.address.landmark as string | null | undefined, pincode: u.address.pincode, city: u.address.city } : null;
  if (state.awaiting === 'landmark' && (u.noLandmark || (u.no && !u.address))) part = { ...part, landmark: null } as typeof part;
  else if (state.awaiting === 'landmark' && isPlainAnswer) part = { landmark: plain } as typeof part;
  else if (state.awaiting === 'house' && (isPlainAnswer || u.address?.badPincode) && /\d/.test(plain)) part = { line1: `${plain.replace(/[.,\s]+$/, '')}, ${d.address?.line1 ?? ndr.address.line1}` } as typeof part;
  else if (state.awaiting === 'address' && isPlainAnswer && plain.split(' ').length >= 3) part = { line1: plain } as typeof part;
  if (u.addressOk && state.awaiting === 'pincode') part = { ...part, pincode: ndr.address.pincode } as typeof part;
  else if (u.addressOk && ndr.reason_code === 'ADDRESS_ISSUE' && !state.addressDone && !d.address) part = { line1: ndr.address.line1, pincode: ndr.address.pincode } as typeof part;

  if (part || u.address?.badPincode) {
    if (!allowed('address_update')) return handoff('Customer wants to change the address; brand does not allow it over chat', t('not_allowed', lang, v));
    progressed = true;
    const a = (d.address ??= {});
    if (part?.line1) a.line1 = mergeLine1(part.line1, ndr.address.line1);
    if (part?.landmark !== undefined) a.landmark = part.landmark;
    if (part?.city) a.city = part.city;
    if (part?.pincode) a.pincode = part.pincode;
    // Only one part was corrected: the rest of the address on file still stands (and is shown for confirmation).
    if (!a.line1 && (a.landmark || a.pincode) && !u.address?.badPincode) {
      a.line1 = ndr.address.line1;
      a.pincode ??= ndr.address.pincode;
      a.landmark ??= ndr.address.landmark ?? null;
    }
    const bad = part?.pincode ? undefined : u.address?.badPincode;
    if (bad && state.awaiting !== 'house') {
      events.push({ type: 'pincode_rejected', detail: { pincode: bad, why: 'not 6 digits' } });
      delete a.pincode;
      state.stage = 'address';
      state.awaiting = 'pincode';
      return say(t('bad_pincode', lang, { pin: bad }));
    }
    if (part?.pincode) {
      const check = await input.checkPincode(part.pincode); // null: TMS is down, the address write will check it again
      events.push({ type: 'pincode_checked', detail: { pincode: part.pincode, serviceable: check?.serviceable ?? null } });
      if (check && !check.serviceable) {
        state.pincodeRejects = (state.pincodeRejects ?? 0) + 1;
        delete a.pincode;
        state.stage = 'address';
        state.awaiting = 'pincode';
        const text = t(check.valid ? 'unserviceable' : 'bad_pincode', lang, { pin: part.pincode });
        return state.pincodeRejects >= 3 ? handoff('Customer lives in a pincode we do not serve', text) : say(text);
      }
      if (!part.city) a.city = cityForPincode(part.pincode) ?? a.city;
    }
    a.city ??= ndr.address.city;
  }

  if (u.addressTopic && !part && !(confirming && u.yes)) {
    delete d.address;
    if (u.date) d.date = u.date;
    if (u.slot) d.slot = u.slot;
    state.stage = 'address';
    state.awaiting = 'address';
    return say(t('ask_address', lang));
  }

  if (u.dateRejected) { delete d.date; pre.push(t('not_that_day', lang)); progressed = true; }
  if (u.date || u.slot) {
    if (!allowed('reattempt')) return handoff('Customer wants a new slot; brand does not allow it over chat', t('not_allowed', lang, v));
    progressed = true;
    // After a booking, "make it evening" changes one thing and keeps the other.
    d.date = u.date ?? d.date ?? state.booked?.date;
    d.slot = u.slot ?? d.slot ?? state.booked?.slot;
    if (d.date) {
      const problem = checkDate(d.date, d.slot, now);
      if (problem) {
        pre.push(t(problem, lang, { to: showDate(lastDate(now), lang, now) }));
        d.date = nearestDate(d.date, d.slot, now); // a proposal; it is confirmed like any other
      }
    }
    if (d.date && d.slot && state.booked?.date === d.date && state.booked.slot === d.slot && !d.address && !d.prepaid) {
      const done = t('already_booked', lang, { date: showDate(d.date, lang, now), slot: SLOT_NAME[d.slot][lang] });
      state.draft = {};
      state.stage = 'done';
      return say(done);
    }
    if (state.bookings >= MAX_BOOKINGS) return handoff('Customer wants to change the slot again');
  }

  // 8. Ask for what is missing, or confirm what is complete.
  if (progressed) {
    state.unknowns = 0;
    const a = d.address;
    const need = !a ? undefined : !a.line1 ? 'address' : !a.pincode ? 'pincode' : !hasHouseNumber(a.line1) && !state.askedHouse ? 'house' : a.landmark === undefined ? 'landmark' : undefined;
    state.awaiting = need;
    if (need) {
      if (need === 'house') state.askedHouse = true;
      state.stage = 'address';
      return ask();
    }
    state.stage = a || d.prepaid || (d.date && d.slot) ? 'confirm' : 'slot';
    return ask();
  }

  // 9. No new facts: answer, or steer back to the open question.
  if (u.question) {
    const answer = u.question === 'status' && state.booked ? t('already_booked', lang, { date: showDate(state.booked.date, lang, now), slot: SLOT_NAME[state.booked.slot][lang] }) : t(u.question === 'status' ? 'status_failed' : u.question, lang, v);
    return state.stage === 'done' ? say(answer) : say(answer, prompt(state, ndr, lang, now));
  }
  if (u.offtopic) return state.stage === 'done' ? say(t('redirect', lang, v)) : say(t('redirect', lang, v), prompt(state, ndr, lang, now));
  if (state.stage === 'done' && !u.later && (u.yes || u.thanks || u.greeting || u.note || u.no)) return say(t('all_set', lang));
  if (u.yes || u.wantsDelivery || u.later || u.noAttempt || u.greeting || u.note || u.thanks || u.addressOk) {
    if (state.stage === 'want' || state.stage === 'done' || (u.later && state.stage === 'open')) state.stage = 'slot';
    if (state.stage === 'open' && ndr.reason_code === 'ADDRESS_ISSUE' && !state.addressDone && !u.addressOk && !u.later) state.awaiting = 'address';
    return ask();
  }
  if (u.no && !state.addressDone && !state.prepaidDone) {
    if (state.stage === 'want' || (state.stage === 'open' && ndr.reason_code === 'CUSTOMER_REFUSED')) {
      state.draft = { rto: 'refused' };
      state.stage = 'confirm';
    } else if (!(state.stage === 'open' && ndr.reason_code === 'COD_NOT_READY')) state.stage = 'want';
    else state.stage = 'slot';
    state.awaiting = undefined;
    return ask();
  }
  state.unknowns++;
  events.push({ type: 'not_understood', detail: { times: state.unknowns } });
  if (state.unknowns >= 3) return handoff('Agent did not understand the customer three times');
  return say(t('clarify', lang), prompt(state, ndr, lang, now));
}
