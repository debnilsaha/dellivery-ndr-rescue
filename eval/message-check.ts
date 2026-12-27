// 3,500 single messages that an LLM wrote as customers, from known facts, in five kinds of language. What do our own rules make of
// them? Free and without an LLM, so it is also a test (test/nlu.test.ts).
//   npm run eval:messages
// eval/addresses.tsv, eval/days.tsv, eval/wishes.tsv: "fact <tab> language <tab> message"
import { readFileSync } from 'node:fs';
import { extractAddress, mergeLine1 } from '../src/address.ts';
import { type Understanding, understand } from '../src/nlu.ts';
import type { Slot } from '../src/types.ts';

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
};
const STREET = {
  civil: /civil\s*lines?|सिविल\s*लाइ(?:न्?स?|ंस)|சிவி[லள்]+\s*லை(?:ன்ஸ்|ன்ஸ|ன்)/iu,
  tilak: /tilak\s*nagar|तिलक\s*नगर|(?:திலக்|டிலக்|திலக|தில்லக்)\s*நகர்/iu,
};
const GANESH = /ganesh|गणेश|கணேஷ|கணேச/iu;
/** Words that may stand beside the number and the street. Anything else in line 1 is a mistake. */
const FORM =
  /^(?:house|home|flat|h|no|num|number|nambar|ghar|makaa?n|ka|veedu|vee?t+u|street|road|gali|theru|मकान|घर|का|नं|नंबर|नम्बर|संख्या|गली|मार्ग|வீட்டு|வீடு|மனை|கதவு|எண்|நம்பர்|தெரு|en)$/iu;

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
      (want.landmark ? !GANESH.test(a?.landmark ?? '') : a?.landmark) && 'landmark',
      (a?.badPincode || (a?.pincode ?? '400021') !== want.pincode) && 'pincode',
    ];
    return {
      ...m,
      read: `${line1} | ${a?.landmark ?? '-'} | ${a?.pincode ?? 'as in the order'}`,
      wrong: wrong.filter((x) => typeof x === 'string'),
    };
  });
}

// ---------- day and time of day. Today is Monday, 21 December 2026, 10:30 ----------
const NOW = Date.parse('2026-12-21T05:00:00Z');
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
const readAlone = (m: { text: string; lang: string }) =>
  understand(m.text, /ta/.test(m.lang) ? 'ta' : m.lang === 'en' ? 'en' : 'hi', 'boAt', NOW, undefined, false, ON_FILE);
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
      u.stop && m.fact !== 'stop' && 'a STOP that nobody asked for',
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
  for (const [what, all] of Object.entries({ Addresses: checkAddresses(), 'Day and time': checkDays(), Wishes: checkWishes() })) {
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
