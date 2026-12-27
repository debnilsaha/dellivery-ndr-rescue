// The agent's policy: given the conversation state and what the customer said, decide what to do.
// No I/O except the injected pincode check, so every rule here is unit-testable.
import { cityForPincode, hasHouseNumber, mergeLine1, namesStreet, repeats, splitLine } from './address.ts';
import { checkDate, istDate, nearestDate, showDate } from './dates.ts';
import { confirmText, lastDate, SLOT_NAME, t, vars, windowText } from './i18n.ts';
import { slotAt, type Understanding } from './nlu.ts';
import type { AddressDraft, AddressPart, AgentState, BrandConfig, Lang, Ndr, Slot } from './types.ts';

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
  lang: Lang;
  now: number;
  checkPincode: (pin: string) => Promise<{ valid: boolean; serviceable: boolean } | null>;
}

const OPENINGS = ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'CUSTOMER_REFUSED', 'COD_NOT_READY', 'FUTURE_DELIVERY_REQUESTED'] as const;
const SLOTS: Slot[] = ['morning', 'afternoon', 'evening'];
export const MAX_BOOKINGS = 2; // first booking + one change of mind; after that a person decides
const PAID = 'Customer says they already paid';
const QUESTION = 'Customer asked something the agent cannot answer';
const NO_ADDRESS = 'Customer did not give a usable address';

export function opening(ndr: Ndr, brand: BrandConfig, lang: Lang, now: number): string {
  const reason = OPENINGS.find((r) => r === ndr.reason_code) ?? 'CUSTOMER_NOT_REACHABLE';
  const v = { ...vars(ndr), window: windowText(lang, now) };
  const hint = ndr.customer.preferred_language ? '' : t('any_language', lang);
  return [
    t(brand.tone === 'friendly' ? 'hello_friendly' : 'hello', lang, v),
    t(`open_${reason}`, lang, v),
    [hint, t('stop_hint', lang)].filter(Boolean).join(' '),
  ].join('\n');
}

/** The courier has an address that nobody called wrong, or a new one from the customer. */
const addressSettled = (state: AgentState, ndr: Ndr) => state.addressDone || ndr.reason_code !== 'ADDRESS_ISSUE';

/** The question that moves this conversation forward from where it is. */
export function prompt(state: AgentState, ndr: Ndr, lang: Lang, now: number): string {
  const d = state.draft;
  if (state.stage === 'confirm') return confirmText(d, ndr, lang, now);
  if (state.stage === 'done') return t('all_set', lang);
  if (state.awaiting === 'pincode')
    return state.pincodeRejects ? t('ask_other_pincode', lang) : t('ask_pincode', lang, { pin: (state.address ?? ndr.address).pincode });
  if (state.awaiting === 'address' && addressSettled(state, ndr)) return t('ask_address_or_same', lang);
  if (state.awaiting) return t(`ask_${state.awaiting}`, lang);
  if (state.stage === 'want' || (state.stage === 'open' && ndr.reason_code === 'CUSTOMER_REFUSED')) return t('want_or_return', lang);
  if (d.date && !d.slot) return t('ask_slot', lang, { date: showDate(d.date, lang, now) });
  if (d.slot && !d.date) return t('ask_day', lang, { slot: SLOT_NAME[d.slot][lang], window: windowText(lang, now) });
  return t('ask_when', lang, { window: windowText(lang, now) });
}

export async function decide(input: TurnInput): Promise<Turn> {
  const { ndr, brand, lang, now } = input;
  const u = { ...input.u };
  const state: AgentState = structuredClone(input.state);
  const events: Turn['events'] = [];
  const v = vars(ndr);
  const file = state.address ?? ndr.address;
  const pre: string[] = []; // sentences that go in front of the next question
  const allowed = (a: BrandConfig['allowed_actions'][number]) => brand.allowed_actions.includes(a);
  const say = (...text: string[]): Turn => ({
    state,
    replies: [[...pre, ...text].filter(Boolean).join('\n')],
    act: 'none',
    attention: state.flag,
    events,
  });
  const commit = (): Turn => {
    state.readBacks = 0;
    const also = u.question === 'status' ? '' : answer(); // "Yes. How much do I pay?": both count
    return { state, replies: [also].filter(Boolean), act: 'commit', attention: state.flag, events };
  };
  const handoff = (reason: string, first = '', last = t('handoff', lang)): Turn => {
    state.handed = true;
    return { state, replies: [[...pre, first, last].filter(Boolean).join('\n')], act: 'handoff', attention: reason, events };
  };
  const ask = (...first: string[]): Turn => {
    if (state.awaiting && state.stage !== 'confirm')
      state.asked = { ...state.asked, [state.awaiting]: (state.asked?.[state.awaiting] ?? 0) + 1 };
    const text = prompt(state, ndr, lang, now);
    if (!u.question && !u.offtopic) {
      // Never in circles: the same question again and again helps nobody.
      const same = prompt(state, ndr, 'en', now); // whatever language they switch to
      state.shown = { text: same, times: state.shown?.text === same ? state.shown.times + 1 : 1 };
      if (state.stage === 'confirm') state.readBacks = (state.readBacks ?? 0) + 1;
      if (state.stage === 'confirm' && (state.shown.times > 2 || state.readBacks! > 5))
        return handoff('Customer does not agree with what we read back');
      if (state.shown.times > 3) return handoff('Customer did not answer the same question three times');
    }
    return say(...first, text);
  };
  /** For answers that leave the address open: after three of them a person takes over. */
  const askedForAddress = () => {
    const times = state.asked?.address ?? 0;
    state.asked = { ...state.asked, address: times + 1 };
    return times;
  };
  const booked = () =>
    t('already_booked', lang, { date: showDate(state.booked!.date, lang, now), slot: SLOT_NAME[state.booked!.slot][lang] });
  const forDesk = (why: string) => {
    state.flag ??= why;
    events.push({ type: 'question_for_desk' });
  };
  /** The answer to their question. What we cannot answer goes to the desk. */
  const answer = (): string => {
    switch (u.question) {
      case null:
        return '';
      case 'money': // what a return costs, or where their money is. No promise: on cash on delivery nothing was paid
        if (ndr.payment_mode === 'COD') return t('return_cod', lang);
        forDesk('Customer asks about a refund');
        return t('return_prepaid', lang, v);
      case 'other':
        forDesk(QUESTION);
        return t('cannot_answer', lang);
      case 'status':
        return state.booked ? booked() : t('status_failed', lang);
      default:
        return t(u.question, lang, v);
    }
  };
  /** "First book Wednesday evening", but we still need the address: they should see that we heard it. */
  const noted = () => {
    const { date, slot } = state.draft;
    return appointment && date && slot && !checkDate(date, slot, now)
      ? t('noted', lang, { date: showDate(date, lang, now), slot: SLOT_NAME[slot][lang] })
      : '';
  };
  /** Next to a request, only what we really know: "come tomorrow. How much is it?" */
  const known = () => (u.question === 'other' || u.question === 'status' ? '' : answer());

  /** Does this address say anything that we do not have yet? */
  const adds = (a: NonNullable<Understanding['address']>, have: AddressDraft = {}) =>
    Boolean(a.badPincode || (a.pincode && a.pincode !== have.pincode) || (a.landmark === null && have.landmark)) ||
    !repeats(a.landmark, have.landmark) ||
    !repeats(a.line1, have.line1);
  // "Come to house 47 on Civil Lines" is no new address when that is the one on file.
  if (u.address && addressSettled(state, ndr) && !state.draft.address && !adds(u.address, file)) u.address = null;
  // While we ask to confirm a return, "how much?" and "how long?" are about the return, not about the delivery.
  if (state.draft.rto && u.question === 'amount') u.question = 'money';
  if (state.draft.rto && u.question === 'status') u.question = 'other';

  // 1. Legal first: STOP always wins.
  if (u.stop) return { state, replies: [t('stop_ok', lang)], act: 'opt_out', events };
  if (u.unsupportedLang) return handoff('Customer writes in a language the agent does not support');

  // 2. A person has this chat already. Only a clear new wish brings the agent back.
  const appointment = Boolean(u.date || u.slot);
  if (state.flag === PAID) u.prepaid = false; // never send a payment link to somebody who says it is paid
  if (state.handed) {
    if (u.human || u.paid || u.delivered || u.wrongNumber || !(appointment || u.address || u.rto || u.prepaid || u.anyDay || u.anySlot))
      return say(u.question === 'other' ? '' : answer(), t('desk_has_it', lang));
    state.handed = false;
  }

  // 3. Things only a person can sort out.
  if (u.human) return handoff('Customer asked for a person');
  if (u.askSomebody && !u.address?.line1 && !u.addressOk && !appointment)
    return handoff('Customer says somebody else knows the address: please call');
  if (u.wrongNumber) return handoff('Wrong phone number: a stranger answered', t('wrong_number', lang), '');
  if (u.delivered && !appointment && !u.address) return handoff('Customer says the parcel was already delivered');
  if (u.damaged) state.flag = 'Customer reports a damaged or wrong item';
  if (u.paid && !state.prepaidDone) {
    state.flag = PAID;
    u.prepaid = false;
  }
  if ((u.damaged || (u.paid && !state.prepaidDone)) && !appointment && !u.address && !(u.damaged && u.rto)) return handoff(state.flag!);

  // 4. Abuse without a request: end politely, write nothing.
  const confirming = state.stage === 'confirm';
  const wish =
    appointment || Boolean(u.rto || u.prepaid || u.address || u.dateRejected || u.addressOk || u.addressTopic || u.anyDay || u.anySlot);
  if (u.abuse && !wish && !u.noPrepaid && !u.wantsDelivery && !u.noAttempt && !u.promise && !(confirming && u.yes)) {
    state.draft = {};
    state.awaiting = undefined;
    if (state.stage !== 'done') state.stage = 'open';
    return { state, replies: [t('abuse_close', lang)], act: 'close', events };
  }
  if (u.noAttempt && !state.disputed) {
    state.disputed = true;
    pre.push(t('sorry_missed', lang));
    events.push({ type: 'customer_disputes_attempt' });
  }

  if (u.complaint && !u.noAttempt && !u.abuse) pre.push(t('sorry', lang));

  // 5. Never promise money. Then carry on with whatever else they asked.
  if (u.promise) {
    events.push({ type: 'discount_or_refund_declined' });
    if (!wish && !confirming) {
      state.refusedMoney = (state.refusedMoney ?? 0) + 1;
      if (state.refusedMoney > 3) return handoff('Customer insists on a discount or refund', t('no_promise_short', lang));
      if (state.stage === 'done') return say(t('no_promise_short', lang));
      state.stage = 'want';
      state.awaiting = undefined;
      return say(t('no_promise', lang));
    }
    pre.push(t('no_promise_short', lang));
    if (u.moneyBack && (u.rto || state.draft.rto)) u.question = 'money';
  }

  const d = state.draft;
  if (u.note)
    d.note = [
      ...new Set(
        `${/hand over/.test(u.note) ? (d.note ?? '').replace(/(?:\. )?If customer is out[^.]*/, '') : (d.note ?? '')}. ${u.note}`
          .split('. ')
          .filter(Boolean),
      ),
    ].join('. ');

  // 6. Answer to "is this correct?"
  if (confirming) {
    const newAddress =
      u.address &&
      (adds(u.address, d.address) ||
        (u.no && (['line1', 'landmark'] as const).some((k) => u.address![k] && u.address![k] !== d.address?.[k])));
    const changes = Boolean(
      (u.date && u.date !== d.date) ||
        (u.slot && u.slot !== d.slot) ||
        u.dateRejected ||
        (u.prepaid && !d.prepaid) ||
        (u.noPrepaid && d.prepaid) ||
        (u.addressTopic && !u.yes) ||
        newAddress,
    );
    // "Okay, but who are you?", "First tell me when I get my money": answer, then ask again. Only a yes is a yes.
    const doubt = Boolean(u.question && (!u.yes || u.but || u.question === 'who'));
    if (d.rto) {
      const keep = !u.rto && (u.wantsDelivery || u.familyOrdered || u.anyDay || u.anySlot || (changes && !u.dateRejected));
      if (!keep && u.promise && !(u.yes && u.rto)) return ask(answer());
      if (!keep && ((u.rto && u.yes) || (!doubt && (u.yes || (u.rto && !u.hold && !u.asks))))) return commit(); // they insist: do not argue
      if (!keep && (u.rto || !u.no)) return smallTalk();
      state.draft = { note: d.note };
      state.stage = keep ? 'slot' : 'want'; // a bare "no" is ambiguous here, so ask which of the two they want
      if (!changes) return ask(answer());
    } else if (!u.rto && !changes) {
      if (u.hours && slotAt(u.hours[0] ?? u.hours[1]!) === d.slot) d.hours = u.hours;
      const sameAddress = !d.slot && u.address?.line1 && repeats(d.address?.line1, u.address.line1); // all of it, once more
      const sameAgain = Boolean((u.date && u.slot) || sameAddress);
      const anything = Boolean(d.date && d.slot && (u.anyDay || u.anySlot) && !u.date && !u.slot); // "no preference, you choose" fits our proposal
      if (u.promise) return ask();
      if (doubt) return smallTalk();
      if (u.no && sameAgain) return ask(); // "No, I said ..." and we understand the same thing again: never act against a no
      const cash = u.noPrepaid && !d.prepaid; // "Yes, but cash only": that is what we have agreed
      if ((u.yes && (!u.but || u.note || u.hours || cash)) || sameAgain || anything) return commit();
      if (u.no || (u.yes && u.but)) {
        state.stage = 'slot';
        return say(answer(), t('ask_change', lang));
      }
    }
  }

  // 7. Return to origin: always confirmed before it is written.
  if (u.rto) {
    if (state.rtoDone) return say(t('all_set', lang));
    if (!allowed('rto')) return handoff('Customer wants to return; brand does not allow RTO over chat', t('not_allowed', lang, v));
    state.draft = { rto: u.rto, ...(u.promise && !u.moneyBack && { noDiscount: true }) };
    state.stage = 'confirm';
    state.awaiting = undefined;
    return ask(known());
  }
  return moveOn();

  /** 8. Merge new facts into the draft, then ask for what is missing or read everything back. */
  async function moveOn(): Promise<Turn> {
    const d = state.draft;
    let progress = false;

    if (u.prepaid && state.prepaidDone) return say(t('done_prepaid', lang, { ...v, link: state.link ?? '' }));
    if (u.prepaid && ndr.payment_mode === 'COD') {
      if (!allowed('prepaid')) return handoff('Customer wants to pay online; brand does not allow it over chat', t('not_allowed', lang, v));
      d.prepaid = progress = true;
    }
    if (u.noPrepaid) {
      delete d.prepaid;
      progress = true;
    }

    const stopped = await mergeAddress();
    if (stopped === true) progress = true;
    else if (stopped) return stopped;

    if (u.dateRejected) {
      delete d.date;
      pre.push(t('not_that_day', lang));
      progress = true;
    }
    if (appointment || u.anyDay || u.anySlot) {
      if (!allowed('reattempt')) return handoff('Customer wants a new slot; brand does not allow it over chat', t('not_allowed', lang, v));
      progress = true;
      // After a booking, "make it evening" changes one thing and keeps the other.
      d.slot = u.slot ?? d.slot ?? state.booked?.slot;
      d.date = u.date ?? d.date ?? (u.anyDay || u.anySlot ? nearestDate(istDate(d.slot ? 0 : 1, now), d.slot, now) : state.booked?.date);
      if (u.anySlot && d.date) d.slot ??= SLOTS.find((s) => !checkDate(d.date!, s, now));
      if (u.hours && slotAt(u.hours[0] ?? u.hours[1]!) === d.slot) d.hours = u.hours;
      else if (u.slot) delete d.hours;
      const problem = d.date && checkDate(d.date, d.slot, now);
      if (problem) {
        pre.push(t(problem, lang, { to: showDate(lastDate(now), lang, now) }));
        // A proposal, confirmed like any other: the second day they named, or the nearest one we can offer.
        d.date = u.otherDate && !checkDate(u.otherDate, d.slot, now) ? u.otherDate : nearestDate(d.date!, d.slot, now);
      }
      if (d.date && d.slot && state.booked?.date === d.date && state.booked.slot === d.slot && !d.address && !d.prepaid) {
        state.draft = {};
        state.stage = 'done';
        return say(booked());
      }
      if (state.bookings >= MAX_BOOKINGS) return handoff('Customer wants to change the slot again');
    }

    const chat = u.question || u.offtopic;
    if (progress) {
      state.unknowns = 0;
      pre.push(known());
      return nextQuestion();
    }
    if (state.awaiting && !chat && !u.later && !u.hold) return noAnswer();
    return smallTalk();
  }

  /** Returns true when something was added, or a finished turn when we have to stop here. */
  async function mergeAddress(): Promise<Turn | boolean> {
    const d = state.draft;
    let part: (AddressDraft & { badPincode?: string }) | null = u.address && {
      line1: u.address.line1,
      landmark: u.address.landmark,
      pincode: u.address.pincode,
      city: u.address.city,
      badPincode: u.address.badPincode,
    };
    if (state.awaiting === 'landmark' && !part?.landmark && (u.noLandmark || u.no)) part = { ...part, landmark: null };
    if (state.awaiting === 'pincode' && !part?.pincode && !part?.badPincode && !state.pincodeRejects && (u.addressOk || u.yes))
      part = { ...part, pincode: file.pincode };
    else if (state.awaiting === 'house' && u.addressOk && splitLine(file.line1)[0])
      part = { ...part, line1: splitLine(file.line1)[0] }; // "same number"
    else if (u.addressOk && !addressSettled(state, ndr) && !d.address)
      part = { ...part, line1: file.line1, pincode: part?.pincode ?? file.pincode };

    // "No landmark" is no answer to "what is your full address?". We only remember not to ask for one.
    if (state.awaiting === 'address' && part && part.landmark === null && !part.line1 && !part.pincode && !part.badPincode) {
      state.asked = { ...state.asked, landmark: 2 };
      part = null;
      u.addressTopic = !u.addressOk;
    }

    if (!part) {
      if (state.awaiting === 'address' && u.dontKnow && !u.addressOk && !appointment) {
        if (askedForAddress() >= 3) return handoff(NO_ADDRESS);
        state.asked = { ...state.asked, pincode: 1, landmark: 2 };
        return say(t('ask_house_street', lang));
      }
      if (state.awaiting === 'address' && addressSettled(state, ndr) && (u.addressOk || appointment)) {
        d.sameAddress = true; // "It is in the order", "first book Wednesday": we name it when we read everything back
        return true;
      }
      if (!u.addressTopic || (confirming && u.yes) || (state.awaiting && (u.later || u.hold))) return false;
      if ((state.asked?.address ?? 0) >= 3) return handoff(NO_ADDRESS);
      if (u.date) d.date = u.date;
      if (u.slot) d.slot = u.slot;
      delete d.address;
      delete d.sameAddress;
      state.stage = 'address';
      state.awaiting = 'address';
      return ask(known(), noted());
    }
    if (!allowed('address_update'))
      return handoff('Customer wants to change the address; brand does not allow it over chat', t('not_allowed', lang, v));
    const a = (d.address ??= {});
    delete d.sameAddress;
    if (part.line1) {
      // We had the street and asked for the house number: the answer goes in front of the street, however it is worded.
      const inFront = state.awaiting === 'house' && a.line1 && !namesStreet(part.line1) && !hasHouseNumber(a.line1);
      a.line1 = inFront ? `${part.line1}, ${a.line1}` : mergeLine1(part.line1, a.line1 ?? file.line1, u.address?.sameHouse);
      // Only the house or only the street was wrong, or the line was right all along: the pincode on file stays.
      if (a.line1 !== part.line1 || u.address?.samePin || repeats(part.line1, file.line1)) a.pincode ??= file.pincode;
    }
    if (part.landmark !== undefined) a.landmark = part.landmark;
    if (part.city) a.city = part.city;
    // Only one part was corrected: the rest of the address on file still stands (and is read back).
    if (!a.line1 && !part.badPincode) {
      a.line1 = file.line1;
      a.pincode ??= file.pincode;
      a.landmark ??= file.landmark ?? null;
    }
    if (part.pincode) {
      const check = await input.checkPincode(part.pincode); // null: the TMS is down, the address write will check it again
      events.push({ type: 'pincode_checked', detail: { pincode: part.pincode, serviceable: check?.serviceable ?? null } });
      if (!check || check.serviceable) {
        a.pincode = part.pincode;
        a.city = part.city ?? cityForPincode(part.pincode) ?? a.city;
        state.pincodeRejects = 0;
      } else {
        state.pincodeRejects = (state.pincodeRejects ?? 0) + 1;
        return refusePincode(part.pincode, check.valid, state.pincodeRejects >= 3);
      }
    } else if (part.badPincode && state.awaiting !== 'house') {
      events.push({ type: 'pincode_rejected', detail: { pincode: part.badPincode, why: 'not 6 digits' } });
      return refusePincode(part.badPincode, false, false);
    }
    a.city ??= file.city;
    return true;
  }
  function refusePincode(pin: string, valid: boolean, giveUp: boolean): Turn {
    delete state.draft.address!.pincode;
    if (u.date) state.draft.date = u.date;
    if (u.slot) state.draft.slot = u.slot;
    state.stage = 'address';
    state.awaiting = 'pincode';
    const text = t(valid ? 'unserviceable' : 'bad_pincode', lang, { pin });
    return giveUp ? handoff('Customer lives in a pincode we do not serve', text) : say(text);
  }

  /** The next address part we need. Each one is asked for twice at most; then we go on with what is on file. */
  function missing(): AddressPart | undefined {
    const a = state.draft.address,
      asked = (part: AddressPart) => state.asked?.[part] ?? 0;
    if (!a)
      return !d.sameAddress && (state.awaiting === 'address' || !addressSettled(state, ndr)) && asked('address') < 3
        ? 'address'
        : undefined;
    if (!a.line1) return 'address';
    if (!a.pincode && asked('pincode') >= 2 && !state.pincodeRejects) a.pincode = file.pincode;
    if (!a.pincode) return 'pincode';
    if (!hasHouseNumber(a.line1) && !asked('house')) return 'house';
    if (a.landmark === undefined && asked('landmark') >= 2) a.landmark = null;
    return a.landmark === undefined ? 'landmark' : undefined;
  }
  function nextQuestion(): Turn {
    const d = state.draft;
    state.awaiting = missing();
    if (state.awaiting) pre.push(noted());
    if (!state.awaiting && !d.address && !addressSettled(state, ndr)) state.flag ??= 'Address could not be confirmed with the customer';
    state.stage = state.awaiting ? 'address' : d.address || d.prepaid || (d.date && d.slot) ? 'confirm' : 'slot';
    return ask();
  }
  /** We asked for a part of the address and got something else. */
  function noAnswer(): Turn {
    if (state.awaiting === 'pincode' && state.pincodeRejects) return handoff('Customer lives in a pincode we do not serve');
    if (state.awaiting === 'address' && (state.asked?.address ?? 0) >= 3) return handoff(NO_ADDRESS);
    if (state.awaiting === 'pincode' && u.dontKnow)
      state.draft.address!.pincode = file.pincode; // they see it when we read the address back
    else if (state.awaiting !== 'house' && !u.yes && !u.greeting && !u.wantsDelivery) pre.push(t('clarify', lang)); // a house may have no number
    return nextQuestion();
  }

  /** 9. No new facts: answer, or steer back to the open question. */
  function smallTalk(): Turn {
    const done = state.stage === 'done';
    if (u.question === 'other' && state.flag === QUESTION) return handoff(QUESTION); // asked again: they need a real answer
    if (u.question) return done ? say(answer()) : ask(answer());
    if (u.offtopic) return done ? say(t('redirect', lang, v)) : ask(t('redirect', lang, v));
    if (done && (u.note || u.hours)) {
      state.flag = `After the booking: ${u.note ?? 'customer named a time'}`;
      return say(t('passed_on', lang));
    }
    if (done && (u.no || u.hold) && !u.thanks) return say(t('ask_change', lang));
    if (done && !u.later && (u.yes || u.thanks || u.greeting || u.wantsDelivery || u.noPrepaid)) return say(t('all_set', lang));
    if (u.hold || (u.later && state.awaiting)) {
      if (state.awaiting && askedForAddress() >= 3) return handoff(NO_ADDRESS);
      return say(t('take_your_time', lang)); // "I will send the address later"
    }
    if (
      u.yes ||
      u.rto ||
      u.wantsDelivery ||
      u.later ||
      u.noAttempt ||
      u.greeting ||
      u.note ||
      u.thanks ||
      u.addressOk ||
      u.familyOrdered ||
      u.complaint
    ) {
      if (state.stage === 'want' || done || (u.later && state.stage === 'open')) state.stage = 'slot';
      return ask();
    }
    if (u.no && !state.addressDone && !state.prepaidDone) {
      if (state.stage === 'want' || (state.stage === 'open' && ndr.reason_code === 'CUSTOMER_REFUSED')) {
        state.draft = { rto: 'refused' };
        state.stage = 'confirm';
      } else state.stage = state.stage === 'open' && ndr.reason_code === 'COD_NOT_READY' ? 'slot' : 'want';
      state.awaiting = undefined;
      return ask();
    }
    state.unknowns++;
    events.push({ type: 'not_understood', detail: { times: state.unknowns } });
    if (state.unknowns >= 3) return handoff('Agent did not understand the customer three times');
    return ask(t('clarify', lang));
  }
}
