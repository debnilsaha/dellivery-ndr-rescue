// Single messages that an LLM wrote as customers, from known facts, in five kinds of language, casual and formal. What do our own
// rules make of them? Free and without an LLM, so it is also a test (test/nlu.test.ts).
//   npm run eval:messages
// eval/addresses.tsv, answers.tsv, days.tsv, wishes.tsv: "fact <tab> language <tab> message"
import { readFileSync } from 'node:fs';
import { extractAddress, mergeLine1 } from '../src/address.ts';
import { decide } from '../src/agent.ts';
import { type Understanding, understand } from '../src/nlu.ts';
import type { AddressDraft, AddressPart, AgentState, BrandConfig, Ndr, Slot } from '../src/types.ts';

export interface Checked {
  fact: string;
  lang: string;
  text: string;
  read: string;
  wrong: string[];
}
const messages = (file: string) =>
  readFileSync(new URL(file, import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((row) => {
      const [fact, lang, text] = row.split('\t') as [string, string, string];
      return { fact, lang, text: text.replaceAll(' ⏎ ', '\n') };
    });

// ---------- addresses. In the order: 108, Civil Lines, Mumbai, 400021 ----------
const ON_FILE = '108, Civil Lines';
interface Address {
  house: string;
  street: 'civil' | 'tilak';
  landmark?: true; // Ganesh temple
  pincode: string;
}
const ADDRESSES: Record<string, Address> = {
  house: { house: '47', street: 'civil', pincode: '400021' }, // "the house number is 47, and the street and pincode are right"
  street: { house: '108', street: 'tilak', pincode: '400021' },
  pin: { house: '108', street: 'civil', pincode: '411021' },
  landmark: { house: '108', street: 'civil', landmark: true, pincode: '400021' },
  both: { house: '47', street: 'tilak', pincode: '400021' },
  full: { house: '47', street: 'tilak', landmark: true, pincode: '411021' },
  same: { house: '108', street: 'civil', pincode: '400021' }, // "the address in the order is right"
};
const STREET = {
  civil: /civil\s*lines?|सिविल\s*लाइ(?:न्?स?|ंस)|சிவி[லள்]+\s*லை(?:ன்ஸ்|ன்ஸ|ன்)/iu,
  tilak: /tilak\s*nagar|तिलक\s*नगर|(?:திலக்|டிலக்|திலக|தில்லக்)\s*நகர்/iu,
};
const GANESH = /ganesh|ganapath?i|vinayag|pillaiyar|गणेश|गणपति|கணேஷ|கணேச|கணபதி|விநாயக|பிள்ளையார்/iu;
/** Words that may stand beside the number and the street. Anything else in line 1 is a mistake. */
const FORM =
  /^(?:हाउस|house|home|flat|h|no|num|number|nambar|ghar|makaa?n|ka|veedu|vee?t+u|street|road|gali|theru|मकान|घर|का|नं|नंबर|नम्बर|संख्या|गली|मार्ग|வீட்டு|வீடு|மனை|கதவு|எண்|நம்பர்|தெரு|enn?)$/iu;

export function checkAddresses(): Checked[] {
  return messages('./addresses.tsv').map((m) => {
    const want = ADDRESSES[m.fact]!,
      a = extractAddress(m.text, 'address', true, ON_FILE),
      line1 = a?.line1 ? mergeLine1(a.line1, ON_FILE, a.sameHouse) : ON_FILE,
      house = new RegExp(`(?<!\\d)${want.house}(?!\\d)`),
      rest = line1.replace(STREET[want.street], ' ').replace(house, ' ');
    const wrong = [
      !house.test(line1) && 'house number',
      !STREET[want.street].test(line1) && 'street',
      rest.split(/[\s,.:#-]+/).some((w) => w && !FORM.test(w)) && 'something else in line 1',
      // "The address is right, the landmark is the Civil Lines bus stop"
      (want.landmark ? !GANESH.test(a?.landmark ?? '') : a?.landmark && !(m.fact === 'same' && STREET.civil.test(a.landmark))) &&
        'landmark',
      (a?.badPincode || (a?.pincode ?? '400021') !== want.pincode) && 'pincode',
    ];
    return {
      ...m,
      read: `${line1} | ${a?.landmark ?? '-'} | ${a?.pincode ?? 'as in the order'}`,
      wrong: wrong.filter((x) => typeof x === 'string'),
    };
  });
}

// ---------- answers to the agent's questions about one part of a new address, played through the agent's policy ----------
const NOW = Date.parse('2026-12-21T05:00:00Z'); // Monday, 10:30 in India
const language = (lang: string) => (/ta/.test(lang) ? 'ta' : lang === 'en' ? 'en' : lang === 'hinglish' ? 'hinglish' : 'hi');
const TEMPLE =
  /^(?:(?:shri|sri|श्री|ஸ்ரீ)\s)?(?:ganesh?a?r?|ganapath?[iy]|vinayaga?r?|pillaiyaa?r|गणेश|गणपति|கணேஷ்|கணேசர்?|கணேசா|கணபதி|விநாயகர்|பிள்ளையார்)\s?(?:(?:ji|जी)(?: (?:ka|ke|का|के))? )?-?(?:temple|mandir|kovil|koil|koyil|aalayam|मंदिर|मन्दिर|टेंपल|கோவில்|கோயில்|டெம்பிள்|டெம்பில்|ஆலயம்)$/iu;
const HOUSE = 'House 47',
  ROAD = 'Tilak Nagar, 2nd Main Road',
  PIN = '411021';
interface Answer {
  asked: AddressPart;
  before: AddressDraft; // what the customer has told us so far
  right: (a: AddressDraft, s: AgentState) => unknown;
}
const known = (a: AddressDraft) => a.line1 === `${HOUSE}, ${ROAD}` && a.pincode === PIN; // no word of the answer slips into the rest
const landmark = (right: Answer['right']): Answer => ({ asked: 'landmark', before: { line1: `${HOUSE}, ${ROAD}`, pincode: PIN }, right });
const pincode = (right: Answer['right']): Answer => ({ asked: 'pincode', before: { line1: `${HOUSE}, ${ROAD}` }, right });
const ANSWERS: Record<string, Answer> = {
  lm_near: landmark((a) => known(a) && TEMPLE.test(a.landmark ?? '')),
  lm_opposite: landmark((a) => known(a) && TEMPLE.test((a.landmark ?? '').replace(/^Opposite /, ''))),
  lm_none: landmark((a) => known(a) && a.landmark === null),
  lm_unknown: landmark((a, s) => known(a) && !a.landmark && (a.landmark === null || s.awaiting === 'landmark')),
  pin_new: pincode((a) => a.pincode === PIN),
  pin_same: pincode((a) => a.pincode === '400021'),
  pin_unknown: pincode((a, s) => a.pincode === '400021' || (!a.pincode && s.awaiting === 'pincode')),
  house_47: {
    asked: 'house',
    before: { line1: ROAD, pincode: PIN },
    right: (a) => a.pincode === PIN && a.line1?.endsWith(`, ${ROAD}`) && /(?<!\d)47(?!\d)|सैंतालीस|நாற்பத்தேழு/.test(a.line1), // some write "forty-seven"
  },
};
const ORDER: Ndr = {
  ndr_id: 'NDR1',
  awb: 'DLV1',
  brand: 'boAt',
  reason_code: 'ADDRESS_ISSUE',
  courier_remark: '',
  attempt_no: 1,
  attempted_at: '2026-12-21T04:30:00Z',
  payment_mode: 'COD',
  cod_amount: 499,
  customer: { name: 'Kavya Sharma', phone: '9000000000', preferred_language: null },
  address: { line1: ON_FILE, city: 'Mumbai', pincode: '400021' },
  items: [{ sku: 'S1', name: 'Wireless earbuds', qty: 1 }],
};
const BRAND: BrandConfig = {
  brand: 'boAt',
  tone: 'friendly',
  allowed_actions: ['reattempt', 'address_update', 'prepaid', 'rto', 'voice_call'],
  languages: ['en', 'hi', 'hinglish', 'ta'],
};
export async function checkAnswers(): Promise<Checked[]> {
  return Promise.all(
    messages('./answers.tsv').map(async (m) => {
      const { asked, before, right } = ANSWERS[m.fact]!,
        lang = language(m.lang),
        state: AgentState = {
          stage: 'address',
          awaiting: asked,
          asked: { [asked]: 1 },
          draft: { address: { ...before } },
          unknowns: 0,
          bookings: 0,
        },
        u = understand(m.text, lang, BRAND.brand, NOW, asked, true, ON_FILE),
        turn = await decide({
          ndr: ORDER,
          brand: BRAND,
          state,
          u,
          lang,
          now: NOW,
          checkPincode: async () => ({ valid: true, serviceable: true }),
        }),
        a = turn.state.draft.address ?? {};
      return {
        ...m,
        read: `${a.line1} | ${a.landmark === null ? 'no landmark' : (a.landmark ?? '-')} | ${a.pincode ?? '-'}, next question: ${turn.state.awaiting ?? turn.state.stage}`,
        wrong: right(a, turn.state) ? [] : ['not what they answered'],
      };
    }),
  );
}

// ---------- day and time of day ----------
const DAYS: Record<string, [date: string | null, slot: Slot | null]> = {
  tom_eve: ['2026-12-22', 'evening'],
  dat_morn: ['2026-12-23', 'morning'],
  thu_noon: ['2026-12-24', 'afternoon'],
  today_eve: ['2026-12-21', 'evening'],
  wed_clock: ['2026-12-23', 'evening'], // "after 5", "around 6"
  tue_clock: ['2026-12-22', 'morning'], // "before 11"
  not_tom: ['2026-12-23', 'evening'], // "I have work tomorrow, so ..."
  day_only: ['2026-12-23', null],
  time_only: [null, 'evening'],
  wed_at_8: ['2026-12-23', null], // "at 8" could be both, so the agent asks
  tom_at_8: ['2026-12-22', null],
};
const readAlone = (m: { text: string; lang: string }) => understand(m.text, language(m.lang), 'boAt', NOW, undefined, false, ON_FILE);
export function checkDays(): Checked[] {
  return messages('./days.tsv').map((m) => {
    const [date, slot] = DAYS[m.fact]!,
      u = readAlone(m);
    const wrong = [u.date !== date && 'day', u.slot !== slot && 'time of day', u.address && 'an address that is none'];
    return { ...m, read: `${u.date ?? 'no day'}, ${u.slot ?? 'no time'}`, wrong: wrong.filter((x) => typeof x === 'string') };
  });
}

// ---------- what the customer wants ----------
const WISHES: Record<string, (u: Understanding) => unknown> = {
  cash_ready: (u) => !u.prepaid && !u.no, // "I have the cash now"
  pay_online: (u) => u.prepaid,
  discount: (u) => u.promise,
  money_back: (u) => u.question === 'money' || u.moneyBack, // "what would a return cost me?"
  cancel: (u) => u.rto,
  not_ordered: (u) => u.rto === 'not_ordered',
  family: (u) => u.familyOrdered || u.hold, // "my brother ordered it, let me ask"
  received: (u) => u.delivered,
  wrong_number: (u) => u.wrongNumber,
  stop: (u) => u.stop,
  human: (u) => u.human || u.note, // a person, or at least a call before we come
  who: (u) => u.question,
  fake: (u) => u.date === '2026-12-22' && u.slot === 'evening', // "I was at home today, nobody came. Tomorrow evening."
  wait: (u) => (u.hold || u.later) && !u.date, // "I will tell you later"
};
const RETURNS = ['cancel', 'not_ordered'];
export function checkWishes(): Checked[] {
  return messages('./wishes.tsv').map((m) => {
    const u = readAlone(m);
    const wrong = [
      !WISHES[m.fact]!(u) && 'not recognised',
      u.rto && !u.stop && !RETURNS.includes(m.fact) && m.fact !== 'discount' && 'a return that nobody asked for', // STOP comes first
      // "Wrong number, please do not contact me about it again" does ask for it
      u.stop && !u.wrongNumber && m.fact !== 'stop' && 'a STOP that nobody asked for',
    ];
    const seen = Object.entries(u).filter(([k, v]) => v && !['lang', 'langSure'].includes(k));
    return {
      ...m,
      read: seen.map(([k, v]) => (v === true ? k : `${k}: ${JSON.stringify(v)}`)).join(', '),
      wrong: wrong.filter((x) => typeof x === 'string'),
    };
  });
}

if (process.argv[1]?.endsWith('message-check.ts')) {
  const share = (rows: Checked[]) => (rows.length ? `${rows.filter((x) => !x.wrong.length).length} / ${rows.length}` : '');
  let failed = false;
  const kinds = { Addresses: checkAddresses(), Answers: await checkAnswers(), 'Day and time': checkDays(), Wishes: checkWishes() };
  for (const [what, all] of Object.entries(kinds)) {
    for (const x of all.filter((y) => y.wrong.length)) {
      failed = true;
      console.log(`✗ ${x.text}\n  read as: ${x.read}\n  wrong: ${x.wrong.join(', ')}\n`);
    }
    const langs = [...new Set(all.map((x) => x.lang))],
      row = (f: string) => Object.fromEntries(langs.map((l) => [l, share(all.filter((x) => x.fact === f && x.lang === l))]));
    console.log(`${what}: ${share(all)} exactly right`);
    console.table(Object.fromEntries([...new Set(all.map((x) => x.fact))].map((f) => [f, row(f)])));
  }
  process.exit(failed ? 1 : 0);
}
