// Two readers, one result. The rules (nlu.ts) read every message for free and find addresses. For anything longer
// than a few plain words the LLM (llm.ts) reads the meaning as well. It fills in a form; it never writes to the customer.
import { daysUntil, istDate, showDate } from './dates.ts';
import { type LlmResult, llmEnabled, type Reading, readWithLlm, WEEKDAYS } from './llm.ts';
import { everydayOnly, maskForLlm } from './mask.ts';
import { isUnderstood, NOTES, slotAt, type Understanding, understand } from './nlu.ts';
import type { AgentState, Lang, Ndr } from './types.ts';

const SHORT = 4; // words. "kal subah", "haan theek hai", "send upi link": the rules know these for certain
export interface Heard {
  u: Understanding;
  llm?: LlmResult & { prompt: string };
}

export async function read(
  raw: string,
  lang: Lang,
  ndr: Ndr,
  state: AgentState,
  now: number,
  affordable = async () => true,
): Promise<Heard> {
  const addressOpen = Boolean(state.awaiting || state.draft.address || (ndr.reason_code === 'ADDRESS_ISSUE' && !state.addressDone));
  const line1 = state.draft.address?.line1 ?? (state.address ?? ndr.address).line1;
  const u = understand(withoutName(raw, ndr.customer.name), lang, ndr.brand, now, state.awaiting, addressOpen, line1);
  const simple = isUnderstood(u, raw) && (raw.trim().split(/\s+/).length <= SHORT || u.address?.bare);
  if (!llmEnabled() || u.stopSure || simple || !(await affordable())) return { u };
  const prompt = addressOpen || u.address || u.addressTopic ? everydayOnly(raw, ndr.customer.name) : maskForLlm(raw, ndr);
  const llm = { prompt, ...(await readWithLlm(prompt, lastQuestion(state, ndr, now), now)) };
  return { u: llm.reading ? combine(u, llm.reading, raw, now, addressOpen) : u, llm }; // no answer from the LLM: the rules alone
}

/** "Kavya Iyer, House 47, Tilak Nagar": people write their name above their address. It is no part of it. */
function withoutName(raw: string, name: string): string {
  const [first = '', ...rest] = name
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{M}]/gu, ''))
    .filter(Boolean);
  if (first.length < 3) return raw;
  const before = String.raw`^\s*(?:name\s*[:=-]?\s*)?(?:(?:mr|mrs|ms|smt|shri)\.?\s+)?`,
    after = String.raw`\s*(?:[,;:\n-]\s*|\s(?=(?:flat|house|h\.?\s?no|door|plot|room|no|#)?[\s.:#]*\d))`; // "Kavya Flat 302", but not "Kavya Apartments"
  return raw.replace(new RegExp(`${before}${first}(?:\\s+(?:${rest.join('|') || first}))*${after}`, 'iu'), '') || raw;
}

/** What we asked last, in English and without the address. The LLM needs it to understand "yes", "no" or "that one". */
export function lastQuestion(state: AgentState, ndr: Ndr, now: number): string {
  const d = state.draft;
  if (state.stage === 'confirm') {
    const parts = [
      d.rto && 'the parcel goes back to the shop',
      d.address && 'delivery to a corrected address',
      d.sameAddress && 'delivery to the address in the order',
      d.prepaid && 'payment online instead of cash',
      d.date && d.slot && `delivery ${showDate(d.date, 'en', now)}, ${d.slot}`,
    ];
    return `we read back "${parts.filter(Boolean).join('; ')}" and asked: is this correct?`;
  }
  if (state.stage === 'done') return 'none, everything was settled';
  if (state.awaiting)
    return {
      address: 'what is your full address, or is the one in the order right?',
      house: 'what is the house number?',
      landmark: 'is there a landmark nearby?',
      pincode: 'what is the pincode?',
    }[state.awaiting];
  if (state.stage === 'want' || (state.stage === 'open' && ndr.reason_code === 'CUSTOMER_REFUSED'))
    return 'do you still want the parcel, and on which day? If not, it goes back.';
  if (state.stage === 'open' && ndr.reason_code === 'COD_NOT_READY')
    return 'would you like to pay online, or should we come again for the cash? On which day?';
  return 'on which day and at what time of day should we come?';
}

/** The day the LLM named, as a date. A number counts only if the customer really typed it. */
function dateOf(day: Reading['day'], number: number | null, raw: string, now: number): string | null {
  const relative = { today: 0, tomorrow: 1, day_after_tomorrow: 2, next_week_or_later: 7 } as Record<string, number>;
  if (number && new RegExp(`(?<!\\d)${number}(?!\\d)`).test(raw))
    for (let i = 0; i < 45; i++) if (Number(istDate(i, now).slice(8)) === number) return istDate(i, now);
  if (day in relative) return istDate(relative[day]!, now);
  const wanted = WEEKDAYS.indexOf(day as (typeof WEEKDAYS)[number]);
  return wanted < 0 ? null : istDate(daysUntil(wanted, raw, now), now);
}

const LANG: Partial<Record<Reading['language'], Lang>> = { english: 'en', hindi: 'hi', hinglish: 'hinglish', tamil: 'ta' };
const QUESTION = {
  who_are_you: 'who',
  where_or_when: 'status',
  what_is_inside: 'item',
  how_much: 'amount',
  return_cost: 'money',
  other: 'other',
  none: null,
} as const;
const CONTACT = /messag|msg|sms|text|whats ?app|contact|write|call|मैसेज|मेसेज|संदेश|मेसेज|संपर्क|कॉल|மெசேஜ்|செய்தி|தொடர்பு|அனுப்ப/iu;

/** The LLM decides what the customer means. The rules decide what is an address, and an explicit STOP always counts. */
export function combine(u: Understanding, r: Reading, raw: string, now: number, addressOpen = false): Understanding {
  const says = (fact: Reading['facts'][number]) => r.facts.includes(fact);
  // Nobody asked for an address: then both readers must see one, unless it is complete.
  const address =
    u.address && (addressOpen || r.address !== 'none' || (u.address.line1 && (u.address.pincode || u.address.landmark))) ? u.address : null;
  const date = dateOf(r.day, r.date, raw, now),
    otherDate = dateOf(r.second_day, null, raw, now);
  const slot = r.slot === 'none' || r.slot === 'any' ? (r.from_hour === null ? null : slotAt(r.from_hour)) : r.slot;
  const received = says('already_received') && (r.request !== 'return' || u.delivered); // "don't need it, got one already" is no delivery
  // "Not mine, send it back" is a return. "Wrong number, I ordered nothing" is a stranger, who cannot return someone else's parcel.
  const silent = !r.facts.length && r.answer === 'none' && r.request === 'none' && r.question === 'none' && r.day === 'none';
  const stranger = says('wrong_number')
    ? u.wrongNumber || !(says('never_ordered') || r.request === 'return')
    : u.wrongNumber && (says('never_ordered') || silent);
  const elsewhere = stranger || received;
  const promise = says('wants_discount_or_refund') || u.promise;
  // With money in play a return needs the words for it. "Confirm my refund" is none, "20% off, or else take it back" is one.
  const undecided = says('undecided') && r.answer !== 'yes';
  const wantsBack =
    undecided || (r.question === 'return_cost' && r.request !== 'return')
      ? false
      : promise
        ? !date && (u.returnIt || (r.request === 'return' && u.rto === 'refused'))
        : r.request === 'return';
  const whatIsThis = (r.question === 'who_are_you' || r.question === 'what_is_inside') && !u.rto; // "who is this, what order?" asks, it denies nothing
  const notOrdered = says('never_ordered') && r.request !== 'deliver' && !whatIsThis;
  const rto = elsewhere || says('relative_ordered') ? null : notOrdered ? 'not_ordered' : wantsBack ? 'refused' : null;
  const wantsOther = r.request === 'deliver' || r.request === 'return' || r.request === 'person' || Boolean(date);
  // "Don't bother me" from an angry customer ends the chat politely; opting out needs a word about messages or calls.
  const stop = u.stopSure || (r.request === 'stop_messages' ? !says('insult') || CONTACT.test(raw) : u.stop && !wantsOther);
  return {
    ...u,
    lang: u.langSure ? u.lang : (LANG[r.language] ?? u.lang),
    stop,
    yes: r.answer === 'yes' && !u.hold, // both must agree that they are ready
    hold: u.hold || undecided,
    no: r.answer === 'no',
    but: u.but && r.question !== 'none', // "okay, but who are you?"
    abuse: says('insult'),
    promise,
    human: r.request === 'person' || Boolean(u.humanSure), // "a real person, not a bot" counts beside any other wish
    rto,
    familyOrdered: says('relative_ordered'),
    prepaid: r.payment === 'online',
    noPrepaid: r.payment === 'cash',
    paid: r.payment === 'already_paid',
    delivered: received,
    damaged: says('damaged_or_wrong_item') || (u.damaged && r.request === 'return'),
    wrongNumber: stranger,
    date: rto || elsewhere ? null : date,
    otherDate,
    slot: rto || elsewhere ? null : slot,
    anyDay: r.day === 'any' && !u.dateRejected, // "any other day" is a no to the one we named
    anySlot: r.slot === 'any',
    hours: r.from_hour === null && r.to_hour === null ? null : [r.from_hour, r.to_hour],
    dateRejected: !date && u.dateRejected,
    address,
    complaint: says('complaint'),
    addressOk: !address?.line1 && (r.address === 'is_right' || (u.addressOk && r.address !== 'is_wrong')),
    addressTopic: !address && r.address !== 'is_right' && (r.address === 'is_wrong' || u.addressTopic),
    wantsDelivery: !rto && r.request === 'deliver',
    later: u.later && !date,
    noAttempt: says('nobody_came'),
    offtopic: says('off_topic') && !wantsOther,
    question:
      r.question === 'other' && says('off_topic')
        ? null
        : r.question === 'other' && u.question && ['why', 'who', 'item'].includes(u.question)
          ? u.question
          : silent && u.question === 'who' // "I don't know who has messaged me"
            ? 'who'
            : QUESTION[r.question],
    note:
      [
        (says('call_before_coming') || u.note?.includes(NOTES.call)) && NOTES.call,
        says('leave_with_neighbour') ? NOTES.neighbour : says('leave_with_security') && NOTES.security,
      ]
        .filter(Boolean)
        .join('. ') || null,
  };
}
