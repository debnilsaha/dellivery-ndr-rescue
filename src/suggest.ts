// Reply buttons for the chat page, and short labels that tell the desk how a message was understood.
import { checkDate, dayOffset, istDate, showDate } from './dates.ts';
import { hoursText, SLOT_NAME } from './i18n.ts';
import type { Understanding } from './nlu.ts';
import type { AgentState, BrandConfig, Lang, Ndr, Slot } from './types.ts';

const BUTTONS = {
  yes: { en: 'Yes', hinglish: 'Haan', hi: 'हाँ', ta: 'ஆம்' },
  no: { en: 'No', hinglish: 'Nahi', hi: 'नहीं', ta: 'இல்லை' },
  online: { en: 'Pay online', hinglish: 'Online payment karna hai', hi: 'ऑनलाइन भुगतान', ta: 'ஆன்லைனில் பணம் செலுத்துகிறேன்' },
  want: { en: 'I want it', hinglish: 'Mujhe chahiye', hi: 'मुझे चाहिए', ta: 'எனக்கு வேண்டும்' },
  back: { en: 'Send it back', hinglish: 'Wapas bhej do', hi: 'वापस भेज दीजिए', ta: 'திருப்பி அனுப்புங்கள்' },
  same_address: { en: 'The address is correct', hinglish: 'Address sahi hai', hi: 'पता सही है', ta: 'முகவரி சரிதான்' },
  same_pin: { en: 'Same pincode', hinglish: 'Wahi hai', hi: 'वही पिनकोड', ta: 'அதே பின்கோடு' },
  no_landmark: { en: 'No landmark', hinglish: 'No landmark', hi: 'कोई लैंडमार्क नहीं', ta: 'லேண்ட்மார்க் இல்லை' },
  when: { en: 'When will it come?', hinglish: 'Kab aayega?', hi: 'कब आएगा?', ta: 'எப்போது வரும்?' },
  person: { en: 'Talk to a person', hinglish: 'Kisi insaan se baat karni hai', hi: 'किसी व्यक्ति से बात करनी है', ta: 'ஒரு நபருடன் பேச வேண்டும்' },
} satisfies Record<string, Record<Lang, string>>;

const RELATIVE: Record<Lang, string[]> = { en: ['Today', 'Tomorrow'], hinglish: ['Aaj', 'Kal'], hi: ['आज', 'कल'], ta: ['இன்று', 'நாளை'] };
const WEEKDAY: Record<Lang, string> = { en: 'en-IN', hinglish: 'en-IN', hi: 'hi-IN', ta: 'ta-IN' };
const dayName = (date: string, lang: Lang, now: number) =>
  RELATIVE[lang][dayOffset(date, now)] ??
  new Intl.DateTimeFormat(WEEKDAY[lang], { weekday: 'long', timeZone: 'UTC' }).format(new Date(date));
const capital = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/** Up to three answers to the open question. Every one is something the rules understand (tested), so a tap needs no LLM. */
export function quickReplies(state: AgentState, ndr: Ndr, brand: BrandConfig, lang: Lang, now: number): string[] {
  const button = (...keys: (keyof typeof BUTTONS)[]) => keys.map((k) => BUTTONS[k][lang]);
  const can = (a: BrandConfig['allowed_actions'][number]) => brand.allowed_actions.includes(a);
  const days = [0, 1, 2, 3].map((o) => istDate(o, now)),
    slots: Slot[] = ['morning', 'afternoon', 'evening'];
  const d = state.draft;
  if (state.handed) return [];
  if (state.stage === 'confirm') return button('yes', 'no');
  if (state.stage === 'done') return state.booked ? button('when') : [];
  if (state.stage === 'want' || (state.stage === 'open' && ndr.reason_code === 'CUSTOMER_REFUSED'))
    return can('rto') ? button('want', 'back') : button('want');
  if (state.awaiting)
    return {
      address: button('same_address'),
      house: [],
      landmark: button('no_landmark'),
      pincode: state.pincodeRejects ? [] : button('same_pin'),
    }[state.awaiting];
  if (!can('reattempt')) return button('person');
  if (d.date) return slots.filter((s) => !checkDate(d.date!, s, now)).map((s) => capital(SLOT_NAME[s][lang]));
  if (d.slot)
    return days
      .filter((x) => !checkDate(x, d.slot, now))
      .slice(0, 3)
      .map((x) => dayName(x, lang, now));
  const free = days.flatMap((x, i) =>
    (i ? (['morning', 'evening'] as Slot[]) : (['evening'] as Slot[]))
      .filter((s) => !checkDate(x, s, now))
      .map((s) => `${dayName(x, lang, now)} ${SLOT_NAME[s][lang]}`),
  );
  const online = state.stage === 'open' && ndr.reason_code === 'COD_NOT_READY' && can('prepaid') ? button('online') : [];
  return [...online, ...free].slice(0, 3);
}

/** "wants another day · 28 Dec · evening": the desk sees at a glance how the agent read a message, in any language. */
export function describe(u: Understanding, now: number): string[] {
  const a = u.address;
  const labels: [unknown, unknown][] = [
    [u.stop, 'no more messages'],
    [u.unsupportedLang, 'another language'],
    [u.human, 'wants a person'],
    [u.wrongNumber, 'wrong number'],
    [u.rto === 'not_ordered', 'never ordered it'],
    [u.rto === 'refused', 'send it back'],
    [u.familyOrdered, 'a relative ordered it'],
    [u.delivered, 'already received'],
    [u.damaged, 'damaged or wrong item'],
    [u.paid, 'already paid'],
    [u.prepaid, 'pay online'],
    [u.noPrepaid, 'pay cash'],
    [u.yes, 'yes'],
    [u.no, 'no'],
    [u.date, u.date && showDate(u.date, 'en', now)],
    [u.dateRejected, 'not that day'],
    [u.anyDay, 'any day'],
    [u.slot, u.slot],
    [u.anySlot, 'any time'],
    [u.hours, u.hours && hoursText(u.hours, 'en')],
    [a?.line1, 'address'],
    [a?.landmark, 'landmark'],
    [a?.pincode, `pincode ${a?.pincode}`],
    [a?.badPincode, `wrong pincode ${a?.badPincode}`],
    [u.addressOk, 'address on file is right'],
    [u.addressTopic && !a, 'address is wrong'],
    [u.noLandmark, 'no landmark'],
    [u.note, u.note],
    [u.noAttempt, 'nobody came'],
    [u.promise, 'wants a discount or refund'],
    [u.complaint, 'complaint'],
    [u.abuse, 'insult'],
    [
      u.question,
      {
        who: 'who are you?',
        status: 'where is it?',
        item: 'what is it?',
        amount: 'how much?',
        money: 'what does a return cost?',
        why: 'why do you need my address?',
        other: 'another question',
      }[u.question ?? 'other'],
    ],
    [u.wantsDelivery && !u.date && !u.slot, 'wants the parcel'],
    [u.later && !u.date, 'later'],
    [u.offtopic, 'off topic'],
    [u.greeting, 'greeting'],
    [u.thanks, 'thanks'],
  ];
  const on = labels.filter(([is]) => is).map(([, label]) => String(label));
  return on.length ? [...new Set(on)] : ['not understood'];
}
