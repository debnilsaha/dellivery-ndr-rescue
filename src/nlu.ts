// Deterministic understanding of customer messages in English, Hindi, Hinglish and Tamil.
// Free, instant and good at short messages. Longer ones are read by the LLM as well, and reader.ts combines the two.

import { type ExtractedAddress, extractAddress } from './address.ts';
import { daysUntil, istDate, MONTHS } from './dates.ts';
import { toAsciiDigits } from './mask.ts';
import type { AgentState, Hours, Lang, Slot } from './types.ts';
import { isTanglish } from './words.ts';

export interface Understanding {
  lang: Lang;
  langSure?: boolean; // from the script or an explicit wish
  unsupportedLang?: boolean;
  stop: boolean;
  stopSure?: boolean; // the word STOP itself, or "remove my number"
  yes: boolean;
  no: boolean;
  but: boolean;
  hold: boolean; // "ok wait", "let me ask first": not ready to say yes
  asks: boolean; // ends with a question mark
  abuse: boolean;
  promise: boolean; // asks for a discount, refund, free delivery...
  moneyBack: boolean; // of these: a refund
  human: boolean;
  rto: 'not_ordered' | 'refused' | null;
  returnIt: boolean; // "send it back" in so many words, not only "I don't want it"
  familyOrdered: boolean;
  prepaid: boolean;
  noPrepaid: boolean;
  paid: boolean;
  delivered: boolean;
  damaged: boolean;
  wrongNumber: boolean; // we reached a stranger
  date: string | null;
  dateRejected: boolean; // "not tomorrow" without an alternative
  slot: Slot | null;
  otherDate?: string | null; // "Monday, or else Thursday"
  anyDay?: boolean;
  anySlot?: boolean;
  hours?: Hours | null; // "between 5 and 7 pm"
  address: ExtractedAddress | null;
  addressOk: boolean;
  addressTopic: boolean; // talks about the address without giving one
  noLandmark: boolean;
  wantsDelivery: boolean;
  later: boolean;
  noAttempt: boolean;
  question: 'who' | 'status' | 'item' | 'amount' | 'money' | 'other' | null; // money: what does a return cost me, when do I get it back?
  offtopic: boolean;
  greeting: boolean;
  thanks: boolean;
  note: string | null;
  complaint?: boolean; // unhappy with the service, without an insult
}

// ---------- text helpers ----------
export const normalise = (s: string) =>
  toAsciiDigits(s)
    .normalize('NFC')
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/\u200b|\u200c|\u200d|\ufe0f/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Latin and Devanagari terms match whole words. Tamil is agglutinative, so only the start is anchored. */
function rx(latin: string, hindi = '', tamil = ''): RegExp {
  const parts: string[] = [];
  if (latin) parts.push(`(?<![a-z0-9])(?:${latin})(?![a-z0-9])`);
  if (hindi) parts.push(`(?<![\\p{L}\\p{M}])(?:${hindi})(?![\\p{L}\\p{M}])`);
  if (tamil) parts.push(`(?<![\\p{L}\\p{M}])(?:${tamil})`);
  return new RegExp(parts.join('|').normalize('NFC'), 'u');
}
const all = (re: RegExp, s: string) => [...s.matchAll(new RegExp(re.source, 'gu'))];

// ---------- language ----------
const HINGLISH = rx(
  'hai|hain|nahi|nahin|nhi|nai|kya|kab|kal|parso|parson|aaj|mera|meri|mere|mujhe|main|mein|maine|haan|haa|han|ji|theek|thik|sahi|karo|kar|kardo|do|dena|de|bhej|bhejo|bhejna|chahiye|chaiye|aap|tum|hum|ko|ke|ki|ka|se|tha|thi|toh|bhaiya|bhai|wapas|vapas|subah|shaam|dopahar|dopeher|raat|ghar|paisa|paise|nakad|galat|pata|abhi|baad|kitna|kitne|kaun|kahan|kyun|kyu|ek|aur|lekin|ho|hoga|raha|rahe|rha|gaya|gya|aana|aao|aa jao|lo|lena|matlab|band|mat|bilkul|accha|acha|namaste|yaar|bekaar|bekar|pagal|chalega|wala|koi|kuch|sirf|naya|purana|batao|bolo|sakta|sakte|pehle|phir|fir|lunga|lungi|dunga|dungi|jao|jaiye|kijiye|bhejiye|rakhna|milega|aayega|ayega|sab|yeh|ye|woh|wo|agar|isko|usko|liye|pe|par|nakli|bahut|jaldi|thoda|paas|hota|hoti|karna|karta|karti|deta|denge|lenge',
);
const HINGLISH_WEAK = new Set(['do', 'main', 'to', 'lo', 'ho', 'de', 'band', 'mat', 'ki', 'ka', 'se', 'ko', 'han']);
const TANGLISH = rx(
  'naalai\\w*|nalai\\w*|naalaiku|nalaiku|nalaikku|kaalai\\w*|maalai\\w*|madhiyam|mathiyam|venum|vendum|vendam|venam|vaanga|vanga|varunga|anuppunga|anupunga|illa|illai|enakku|ennoda|aama|aamaa|aamam|seri|sari|panna|pannunga|pannala|pannalai|innaiku|indha|eppo|enga|yaaru|vanakkam|nandri|thirumba|iruken|irukken|veetla|arugil',
);

export function detectLang(text: string, current: Lang): { lang: Lang; unsupported?: boolean; sure?: boolean } {
  const s = normalise(text);
  if (rx('(in |speak |talk |reply )?(in )?hindi( me| mein| please| pls)?( baat| bolo| bol)?.*').test(s) && /hindi/.test(s) && s.length < 40)
    return { lang: 'hi', sure: true };
  if (/\btamil\b/.test(s) && s.length < 40) return { lang: 'ta', sure: true };
  if (/\benglish\b/.test(s) && s.length < 40) return { lang: 'en', sure: true };
  const count = (re: RegExp) => (s.match(re) ?? []).length;
  const ta = count(/[\u0b80-\u0bff]/g),
    hi = count(/[\u0900-\u097f]/g),
    latin = count(/[a-z]/g);
  const other = count(/[\u0980-\u0b7f\u0c00-\u0dff\u0600-\u06ff\u4e00-\u9fff]/g);
  if (other > ta + hi && other > latin) return { lang: current, unsupported: true };
  if (ta >= 2 && ta >= hi) return { lang: 'ta', sure: true };
  if (hi >= 2) return { lang: 'hi', sure: true };
  if (latin < 2) return { lang: current };
  const words = s.match(/[a-z']+/g) ?? [];
  const strong = all(HINGLISH, s).filter((m) => !HINGLISH_WEAK.has(m[0])).length;
  const weak = all(HINGLISH, s).length - strong;
  const tang = Math.max(all(TANGLISH, s).length, words.filter(isTanglish).length);
  if (tang > strong && tang > 0) return { lang: 'ta' };
  // One Hinglish word is enough in a short message ("kal subah"), otherwise it needs a real share.
  if (strong && (strong + weak) / words.length >= 0.2) return { lang: 'hinglish' };
  if (NEUTRAL.test(s) || words.length < 2)
    return { lang: current === 'hinglish' || current === 'en' ? current : words.length < 2 || NEUTRAL.test(s) ? current : 'en' };
  if (extractAddress(text)?.bare) return { lang: current };
  return { lang: 'en' };
}
const NEUTRAL =
  /^(ok(ay)?|yes|no|stop|hi|hello|hmm+|thanks|thank you|upi|cod|k|yes[, ]+(ok|correct)|sorry[, ]+\d+|pin ?code .*|pin .*|upi link|online|\W*)[.!\s]*$/;

// ---------- days ----------
const WEEKDAYS: [number, string, string, string][] = [
  [0, 'sunday|itvaar|itwaar|itwar|ravivar|raviwar', 'रविवार|इतवार|संडे', 'ஞாயி|சண்டே'],
  [1, 'monday|mon|somvar|somvaar|somwar', 'सोमवार|मंडे', 'திங்க'],
  [2, 'tuesday|tue|tues|mangalvar|mangalwar|mangalvaar', 'मंगलवार|मंगल', 'செவ்வா'],
  [3, 'wednesday|wed|budhvar|budhwar|budhvaar', 'बुधवार|बुध', 'புதன்'],
  [4, 'thursday|thu|thurs|guruvar|guruwar|guruvaar|brihaspativar|veervar', 'गुरुवार|गुरूवार|बृहस्पतिवार|वीरवार', 'வியாழ'],
  [5, 'friday|fri|shukravar|shukrawar|shukravaar|jumma', 'शुक्रवार|फ्राइडे', 'வெள்ளி'],
  [6, 'saturday|sat|shanivar|shaniwar|shanivaar|weekend', 'शनिवार|शनि', 'சனி'],
];
const NUM: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  ek: 1,
  do: 2,
  teen: 3,
  char: 4,
  chaar: 4,
  paanch: 5,
  एक: 1,
  दो: 2,
  तीन: 3,
  चार: 4,
  पांच: 5,
  पाँच: 5,
  ஒரு: 1,
  இரண்டு: 2,
  ரெண்டு: 2,
  மூன்று: 3,
  மூணு: 3,
  நான்கு: 4,
};

interface Hit {
  at: number;
  end: number;
  value: string;
  keyword?: string;
}

function dayHits(s: string, now: number): Hit[] {
  const hits: Hit[] = [];
  const taken = (at: number, end: number) => hits.some((h) => at < h.end && end > h.at);
  const add = (re: RegExp, value: (m: RegExpMatchArray) => number | string | null) => {
    for (const m of all(re, s)) {
      const at = m.index!,
        end = at + m[0].length;
      if (taken(at, end)) continue;
      const v = value(m);
      if (v !== null) hits.push({ at, end, value: typeof v === 'string' ? v : istDate(v, now), keyword: m[0] });
    }
  };
  const n = (x: string) => NUM[x] ?? Number(x);
  const numAlt = Object.keys(NUM).join('|');
  // order matters: longest phrases first
  add(
    rx(
      '(the )?day after (tom+or+ow|tmrw|tmr|tomorow)|overmorrow|parso|parson|parsoon|nalanniki|naalannaiku|naalai marunaal|nalai marunal',
      'परसों|परसो',
      'நாளை மறுநா|நாளைக்கு மறுநா|நாளன்ன|நாளான்ன|மறுநாள்',
    ),
    () => 2,
  );
  add(rx('narso|tarso|tarson', 'नरसों|तरसों'), () => 3);
  add(new RegExp(`(?<![a-z0-9])(?:in|after|within)\\s+(?:a\\s+)?(\\d{1,2}|${numAlt}|couple(?: of)?)\\s+days?(?![a-z])`, 'u'), (m) =>
    m[1]!.startsWith('couple') ? 2 : n(m[1]!),
  );
  add(
    new RegExp(
      `(?<![a-z0-9])(\\d{1,2}|${numAlt})\\s*(?:days?|din|dino|दिन|दिनों)\\s*(?:later|after|from now|baad|ke baad|mein|me|बाद|के बाद|में)`,
      'u',
    ),
    (m) => n(m[1]!),
  );
  add(new RegExp(`(\\d{1,2}|${numAlt})\\s*நா(?:ள்|ட்கள்|ளைக்கு)\\s*(?:கழித்து|பிறகு|அப்புறம்|கழிச்சு)`, 'u'), (m) => n(m[1]!));
  add(
    rx(
      '(next|agle|agla|coming) (week|hafte|hafta|month|mahine)|after (a|one) week|(ek|1|2|do) (hafte|week|month|mahine)s?( baad| later)?',
      'अगले (हफ्ते|हफ़्ते|सप्ताह|महीने)|(एक|दो) (हफ्ते|हफ़्ते|महीने)( बाद)?',
      'அடுத்த (வார|மாத)',
    ),
    () => 7,
  );
  add(rx('tom+[aeo]?r+[aeo]*w*|tomorow|tommorow|tmrw|tmr|tmw|tomo|2moro|2mrw|kal|kall|naalai\\w*|nalai\\w*', 'कल', 'நாளை|நாளைக்கு'), () => 1);
  add(rx('today|tonight|tonite|aaj|aj|abhi|right now|innaiku|innikku|inniki', 'आज|अभी', 'இன்று|இன்னை|இன்னிக்|இன்றை|இப்போ'), () => 0);
  add(rx('the day after|day after'), () => 2);
  for (const [dow, en, hi, ta] of WEEKDAYS) add(rx(`(?:next |this |coming |on )?(?:${en})`, hi, ta), () => daysUntil(dow, s, now));
  const dom = (d: number, mon?: number): string | null => {
    if (d < 1 || d > 31) return null;
    for (let i = 0; i < 60; i++) {
      const c = istDate(i, now);
      if (Number(c.slice(8)) === d && (mon === undefined || Number(c.slice(5, 7)) === mon + 1)) return c;
    }
    return istDate(30, now); // a real date, but far away: falls into "out of range"
  };
  MONTHS.forEach((name, i) => {
    add(new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:of\\s+)?(?:${name})(?![a-z\\p{M}])`, 'u'), (m) => dom(Number(m[1]), i));
    add(new RegExp(`(?<![\\p{L}\\p{M}])(?:${name})[.॰]?\\s*(\\d{1,2})(?:st|nd|rd|th)?(?!\\d)`, 'u'), (m) => dom(Number(m[1]), i));
  });
  add(/(?<![\d/-])(\d{1,2})[/-](\d{1,2})(?:[/-]\d{2,4})?(?![\d/-])/u, (m) =>
    (Number(m[2]) >= 1 && Number(m[2]) <= 12 && Number(m[1]) <= 31 && Number(m[1]) === Number(istDate(0, now).slice(8))) ||
    dayNear(Number(m[1]), Number(m[2]), now)
      ? dom(Number(m[1]), Number(m[2]) - 1)
      : null,
  );
  add(/(?<!\d)(\d{1,2})\s*(?:tarikh|tareekh|tarik|तारीख|ஆம் தேதி|தேதி|ம் தேதி)/u, (m) => dom(Number(m[1])));
  add(/(?<![a-z])on (?:the )?(\d{1,2})(?:st|nd|rd|th)(?![a-z])/u, (m) => dom(Number(m[1])));
  return hits.sort((a, b) => a.at - b.at);
}
/** "25/12" counts as a date only near today, so that "12/4 MG Road" stays a house number. */
function dayNear(d: number, m: number, now: number): boolean {
  for (let i = 0; i <= 7; i++) {
    const c = istDate(i, now);
    if (Number(c.slice(8)) === d && Number(c.slice(5, 7)) === m) return true;
  }
  return false;
}

const NEG_BEFORE =
  /(?:(?<![a-z])(?:not|cannot|cant|can't|don't|dont|won't|wont|isn't|unable|instead of|except|never|no(?! (?:wait|sorry|actually|make|come)))(?![a-z]))(?:(?! i will| i'll| i can| please| just| but)[^.,;!?।]){0,28}$/u;
const NEG_AFTER =
  /^[^.,;!?।]{0,22}?(?:(?<![a-z])(?:nahi|nahin|nhi|nai|mat)(?![a-z])(?!\s+(?:to|toh)(?![a-z]))|नहीं|मत(?![\p{L}\p{M}])|முடியாது|வேண்டாம்|மாட்டே|மாட்டோ|இல்ல|illa|vendam|venam|mudiyathu)|^[^.,;!?]{0,20}(?:(?<![a-z])(?:not|won't|can't|isn't)(?![a-z])[^.,;!?]{0,14}(?:home|available|possible|there|free|work|ok|good)|(?<![a-z])busy(?![a-z])|out of (?:town|station))/u;
const PAST_AFTER =
  /^[^.,;!?।]{0,30}?(?:(?<![a-z])(?:tha|thi|the(?=[.,!?]|$)|aaya|aayi|aye)(?![a-z])|(?<![\p{L}\p{M}])(?:था|थी|थे|आया|आए)(?![\p{L}\p{M}]))/u;

/** Drops negated and past-tense mentions, then takes the last one left (or the first of "X or Y"). */
function choose(s: string, hits: Hit[]): { value: string | null; negated: boolean } {
  let negated = false;
  const kept = hits.filter((h, i) => {
    const before = s.slice(hits[i - 1]?.end ?? 0, h.at);
    const after = s.slice(h.end, hits[i + 1]?.at ?? s.length);
    const nextIsNegatedInstead = hits[i + 1] && /(?:^|\s)(?:not|instead of|no)\s*$/u.test(after);
    if (NEG_BEFORE.test(before) || (NEG_AFTER.test(after) && !nextIsNegatedInstead)) {
      negated = true;
      return false;
    }
    if (/^(kal|कल)$/u.test(h.keyword ?? '') && PAST_AFTER.test(after)) return false;
    return true;
  });
  if (!kept.length) return { value: null, negated };
  const first = kept[0]!,
    last = kept.at(-1)!;
  const between = s.slice(first.end, last.at);
  const either = kept.length > 1 && /(?<![\p{L}\p{M}])(?:or|ya|या|அல்லது)(?![\p{L}\p{M}])|\//u.test(between);
  return { value: (either ? first : last).value, negated };
}

// ---------- slots ----------
export const slotAt = (hour: number): Slot => (hour < 12 ? 'morning' : hour < 16 ? 'afternoon' : 'evening');
const LAST_NIGHT = /(?<![a-z])(?:last|yesterday(?:'s)?) (?:night|evening|morning|afternoon)(?![a-z])/gu;
const SLOTS: [Slot, RegExp][] = [
  ['morning', rx('before lunch( time)?|(lunch|dopahar|dopeher) (se|ke) pehle', '(दोपहर|लंच) (से|के) पहले')],
  [
    'afternoon',
    rx(
      'after ?noon|dopahar|dopahr|dopeher|dopehar|dupahar|dophar|lunch( time)?|second half|madhiyam|mathiyam|post noon|after 12',
      'दोपहर|दुपहर',
      'மதிய|பிற்பகல்|மத்தியான',
    ),
  ],
  [
    'morning',
    rx('morning|mornin|subah|subha|savere|sawere|before noon|before 12|first half|kaalai\\w*|kalaila', 'सुबह|सवेरे|सुबह-सुबह|प्रातः', 'காலை|காலைல'),
  ],
  [
    'evening',
    rx(
      'evening|evng|shaam|sham|shyam|night|tonight|raat|after office|maalai\\w*|saayangalam|sayangalam',
      'शाम|सायं|रात',
      'மாலை|சாயங்கால|சாயந்திர|இரவு|ராத்திரி',
    ),
  ],
];
function slotHits(text: string): Hit[] {
  const hits: Hit[] = [];
  const s = text.replace(LAST_NIGHT, (m) => ' '.repeat(m.length)); // same length, so positions still fit the text
  for (const [slot, re] of SLOTS)
    for (const m of all(re, s))
      if (!hits.some((h) => m.index! < h.end && m.index! + m[0].length > h.at))
        hits.push({ at: m.index!, end: m.index! + m[0].length, value: slot });
  const byHour = (h: number, half?: string): Slot => {
    let hour = h % 12;
    if (half === 'pm' || (!half && h < 8) || (!half && h === 12)) hour += 12;
    return slotAt(h > 12 ? h : hour);
  };
  if (!hits.length) {
    for (const m of all(/(?<![\d,/-])(\d{1,2})(?:[:.]\d{2})?\s*(am|pm|a\.m|p\.m|o'?clock|baje|bje|बजे|மணி)/u, s))
      hits.push({
        at: m.index!,
        end: m.index! + m[0].length,
        value: byHour(Number(m[1]), /^p/.test(m[2]!) ? 'pm' : /^a/.test(m[2]!) ? 'am' : undefined),
      });
    if (!hits.length)
      for (const m of all(
        /(?<![a-z])(?:after|before|around|by|at|till|post|between)\s+(\d{1,2})(?![\d/-]|\s*(?:days?|din|st|nd|rd|th|weeks?))/u,
        s,
      ))
        hits.push({ at: m.index!, end: m.index! + m[0].length, value: byHour(Number(m[1])) });
  }
  return hits.sort((a, b) => a.at - b.at);
}

/** "between 5 and 7 pm", "6 baje ke baad", "after 6": hours of the day, passed on to the courier as a wish. */
export function hoursOf(s: string): Hours | null {
  const H = "(\\d{1,2})(?:[:.]\\d{2})?\\s*(am|pm|baje|bje|बजे|மணி\\S*|mani\\S*|o'?clock)?",
    END = '(?![\\d/,-]|\\s*(?:days?|din|st|nd|rd|th|weeks?|rs|rupees?)(?![a-z]))';
  const day = (h: string, half?: string, other?: string) => {
    const n = Number(h),
      pm = /^p/.test(half ?? other ?? ''),
      am = /^a/.test(half ?? other ?? '');
    return n > 12 ? n : am ? n % 12 : pm || n < 8 || n === 12 ? (n % 12) + 12 : n;
  };
  const range = s.match(new RegExp(`(?<![\\d,/-])${H}\\s*(?:-|–|to|and|se|से|முதல்|mudhal)\\s*${H}${END}`, 'u'));
  if (range && (range[2] || range[4] || /between|from/.test(s)) && Number(range[1]) <= 24 && Number(range[3]) <= 24)
    return [day(range[1]!, range[2], range[4]), day(range[3]!, range[4], range[2])];
  const one = s.match(
    new RegExp(
      `(?<![a-z])(?:(after|post|before|by|till|until|around|at|about)\\s+)?(?<![\\d,/-])${H}${END}(?:\\s*(ke baad|ke bad|baad|के बाद|बाद|ku mela|mela|ku apram|\\S*பிறகு|அப்புறம்|மேல|se pehle|ke pehle|pehle|से पहले|पहले|munnadi|முன்))?`,
      'u',
    ),
  );
  if (!one || (!one[1] && !one[3]) || Number(one[2]) > 24) return null;
  const h = day(one[2]!, one[3]),
    word = `${one[1] ?? ''} ${one[4] ?? ''}`;
  return /after|post|ba+d|बाद|mela|apram|பிறகு|அப்புறம்|மேல/u.test(word)
    ? [h, null]
    : /before|by|till|until|pehle|पहले|munnadi|முன்/u.test(word)
      ? [null, h]
      : [h, h];
}

// ---------- vocabularies ----------
const YES_START =
  /^(?:yes|yeah|yea|yep|yup|yess+|y|ya|ok|okay|okey|okk+|k|kk|sure|correct|right|fine|confirm(?! (?:that|the|my|me|if|whether|how|when|first|after)(?![a-z]))|confirmed|alright|works for me|perfect|great|done|agreed|absolutely|definitely|go ahead|please do|that's (?:right|correct|fine)|thats (?:right|correct|fine)|looks good|all good|haan|haanji|haa+|han|hanji|ha|hn|ji|jee|theek|thik|theak|tik|sahi|bilkul|pakka|chalega|kar do|kardo|aama+m?|seri|sari|correct ah)(?![a-z])|^(?:हाँ|हां|हा|जी|ठीक|सही|बिल्कुल|बिलकुल|ओके|कर दो|कर दीजिए|पक्का|चलेगा|चलेगी)(?![\p{L}\p{M}])|^(?:ஆம்|ஆமா|ஆமாம்|சரி|ஓகே|ஓக்கே|கண்டிப்பா)|^(?:👍|👌|✅|🙏|💯)/u;
const YES_ANY = rx(
  "(is |it's |its |that's |all )?correct|sahi hai|theek hai|thik hai|confirm(?! (that|the|my|me|if|whether|how|when|first|after)(?![a-z]))( it| karo| kar do| please)?|go ahead|yes|haan",
  'सही है|ठीक है|हाँ|हां',
  'சரி|ஆம்',
);
const NO_START =
  /^(?:no|nope|nah|nahi|nahin|nhi|nai|na|wrong|incorrect|galat|not (?:correct|right|ok|this)|illa|illai)(?![a-z])|^(?:नहीं|नही|ना|गलत|ग़लत)(?![\p{L}\p{M}])|^(?:இல்லை|இல்ல|தவறு|வேண்டாம்)/u;
const NO_ANY = rx(
  "not correct|not right|isn't (correct|right)|incorrect|wrong|sahi nahi|theek nahi|thik nahi|galat",
  'सही नहीं|ठीक नहीं|गलत|ग़लत',
  'சரியில்ல|சரி இல்ல|தவறு',
);
const BUT = rx('but|lekin|magar|(?<!ghar )par|except|however|only', 'लेकिन|मगर|(?<!घर )पर', 'ஆனால்|ஆனா');

const STOP_EXACT =
  /^(?:(?:please|pls|plz|kindly|just|i said)\s+)?(?:stop|unsubscribe|opt[ -]?out|stop ?all|stop it|स्टॉप|रुको|बंद करो|बंद कीजिए|बंद करें|ஸ்டாப்|நிறுத்து|நிறுத்துங்கள்|நிறுத்தவும்|நிறுத்துங்க)(?:[\s!.,]+(?:stop|please|pls|plz|now|it|this|karo|kar do|kardo|करो|करें))*[\s!.]*$|^stop\s*[.!,;:-]/u;
const MSG =
  'messages?|messaging|msgs?|msg karna|texts?|texting|sms|whatsapp|contacting|pinging|spam|spamming|मैसेज|संदेश|मेसेज|மெசேஜ்|செய்தி|மெசேஜ';
const STOP_MSG = new RegExp(
  `(?:stop|dont|don't|do not|never|no more|quit|mat|band|unsubscribe|remove me|बंद|मत|न करें)(?![a-z\\p{M}])[^.!?]{0,24}(?:${MSG})|(?:${MSG})[^.!?]{0,24}(?:(?<![a-z])(?:band|mat|stop|na karo|nahi chahiye)(?![a-z])|बंद|मत|नहीं चाहिए|வேண்டாம்|அனுப்பாதீ|அனுப்ப வேண்டாம்|அனுப்பாதே|நிறுத்து)|(?:don't|dont|do not|never|stop) contact(?:ing)? me|(?:contact|sampark) mat|संपर्क मत|தொடர்பு கொள்ளாதீ`,
  'u',
);

/** "Stop sending" without saying what; "stop sending the link" is something else. */
const STOP_SENDING = rx('bhejna band|bhejna bandh|stop (sending|bhejna)', 'भेजना बंद', 'அனுப்புறத நிறுத்து|அனுப்புவதை நிறுத்து');
const SENT_THING = /link|upi|parcel|package|order|लिंक|पार्सल|ऑर्डर|லிங்க்|பார்சல்/u;
// "Take my number off your list" is a request to stop, without the word.
const STOP_LIST = rx(
  '(remove|delete|erase|take) (me|my (phone |mobile |contact )?number)( off| out)?( of| from)?( your| the| this)? (list|database|system|records)|(remove|delete|erase) my (phone |mobile )?number|(mera|mere|apni list se mera) (phone |mobile )?(number|no) (\\w+ ){0,3}(hata\\w*|delete|remove|nikaal\\w*|nikal\\w*)',
  '(मेरा|मेरे) (फोन |फ़ोन |मोबाइल )?(नंबर|नम्बर) ([\\p{L}\\p{M}]+ ){0,3}(हटा|डिलीट|निकाल)[\\p{L}\\p{M}]*',
  '(என் |என்னுடைய )?(எண்ணை|நம்பரை) ([\\p{L}\\p{M}]+ ){0,2}(நீக்க|நீக்கு|எடுத்து ?விடு)',
);
const ABUSE = rx(
  "idiots?|useless|stupid|fools?|morons?|dumb|go to hell|hell with|worst|shut up|bloody|f+u+c+k\\w*|fck|wtf|shit\\w*|bastards?|assholes?|bitch|crap|nonsense|pathetic|stop wasting|wasting my time|again and again|why (are|do) (you|u)( guys| people)? (keep |always )?(messag|text|disturb|spam)\\w*|leave me alone|get lost|don't disturb|dont disturb|bekaar|bekar|bakwas|bakwaas|pagal|paagal|dimaag (mat|kharab)|dimag (mat|kharab)|chutiy\\w*|ch+u+t\\w*|madarchod|behenchod|bhenchod|bc|mc|gandu|gaandu|harami|haramkhor|kutt[ae]|saal[ae]|kamin[ae]|nikamm[ae]|ghatiya|bewakoof ho|bewakoof log|pareshan mat|baar baar message|bhaad mein|chor ho|chor log|muttal|loosu|naaye|poda|thollai",
  'बेकार|बेवकूफ|बेवकूफ़|पागल|परेशान|भाड़ में|दिमाग मत|दिमाग़ मत|चोर|हरामी|कुत्ते|कमीने|साले|निकम्मे|बकवास|घटिया|चूतिया|चूतिये|मूर्ख',
  'பயனற்ற|தொல்லை|முட்டா|போடா|நாயே|நாய்|லூசு|வேஸ்ட்|மோசமான|திருட',
);
const COMPLAINT = rx(
  '(bad|poor|worst|terrible|horrible|pathetic) (service|experience|courier|delivery)|complain\\w*|frustrat\\w*|disappoint\\w*|unacceptable|not happy|kharab service|service kharab',
  'शिकायत|खराब सर्विस|परेशानी',
  'மோசம்|புகார்|ஏமாற்ற',
);
const DISCOUNT = rx(
  'discounts?|\\d+ ?% ?(off|kam)?|percent off|coupons?|cash ?back|promo( code)?|voucher|free (delivery|shipping)|kam (kar|karo|kardo|kijiye)|(reduce|lower|less) (the )?(price|amount|rate)|less (kar|karo)|concession|sasta|thallupadi',
  'छूट|डिस्काउंट|कूपन|कैशबैक|(दाम|कीमत|पैसे) कम|मुफ्त|मुफ़्त',
  'தள்ளுபடி|டிஸ்கவுண்ட்|கூப்பன்|விலை குறை|விலையை குறை|இலவச|கேஷ்பேக்',
);
const MONEY_BACK = rx(
  'refunds?|compensation|compensate|(give|send|return) (me )?my money( back)?|money( \\w+){0,3} (back|returned)|(pais[ae]|panam|kaasu)( \\w+){0,2} (wapas|vapas|wapis|waapas|return|thirumba|thirumbi)',
  'रिफंड|रिफ़ंड|पैस[ाे] ([\\p{L}\\p{M}]+ ){0,2}वापस|मुआवज़ा|मुआवजा',
  'ரீஃபண்ட்|ரீபண்ட்|(பணம்|பணத்தை|பணத்த|காசு|காசை) ([\\p{L}\\p{M}]+ ){0,2}(திரும்ப|திருப்பி|வாபஸ்|ரிட்டர்ன்)',
);
const PROMISE = new RegExp(`${DISCOUNT.source}|${MONEY_BACK.source}`, 'u'); // what nobody may promise
const HUMAN = rx(
  'human|real person|representative|(talk|speak|connect|baat).{0,18}(someone|person|agent|manager|team|support|executive)|customer (care|support|service)|supervisor|manager( se)?|(collect|pick ?up)( it| this| my parcel| the parcel| myself)* (from|at) (your|the) (office|hub|warehouse|branch|centre|center)|insaan|kisi (aadmi |insaan )?se baat|(please |pls |can you |kindly )?call me( back| now| please)?|give me a call|(mujhe )?(call|phone|fon) (karo|kijiye|kariye|kar lo|kardo|kar do)|pesanum',
  'इंसान|मैनेजर|किसी से बात|कस्टमर केयर|(मुझे )?(कॉल|फोन|फ़ोन) (करो|करें|कीजिए|कर दो)',
  'மேலாள|மேனேஜர்|பேச வேண்டும்|பேசணும்|(கால்|போன்) பண்ணுங்க|அழைக்கவும்|அழையுங்கள்|மனித',
);
const CALL_FIRST = rx(
  '(call|phone|ring)( me| karke| kar ke| karna| up)?( once)? (before|when|prior|pehle)|(aane|delivery|ane) se pehle (call|phone)|pehle (call|phone)|(call|phone) kar ?ke (aana|aao|aaye|ana)',
  '(आने|डिलीवरी) से पहले (कॉल|फोन|फ़ोन)|(कॉल|फोन|फ़ोन) करके',
  'வருவதற்கு முன்|வர்றதுக்கு முன்',
);
/** "Give it to the neighbour": the word for the person, with a word for handing over close by. */
const handTo = (latin: string, hindi: string, tamil: string) =>
  rx(
    `(leave|give|drop|hand ?over|hand it|de do|dedo|de dena|chhod|chod|kudu\\w*).{0,30}(${latin})|(${latin}).{0,16}(de|leave|chhod|chod|rakh|kudu\\w*|kodu\\w*)`,
    `(${hindi}).{0,14}(दे|छोड़)`,
    `(${tamil}).{0,30}(கொடு|குடு)`,
  );
const NEIGHBOUR = handTo('neighbou?rs?|padosi|pakkathu veetu?\\w*', 'पड़ोसी|पड़ोस', 'பக்கத்து வீட்டு?|அண்டை வீட்');
const SECURITY = handTo('security|guard|watchman|reception|gate', 'गार्ड|सिक्योरिटी|चौकीदार', 'செக்யூரிட்டி|காவலாளி|வாட்ச்மேன்');
export const NOTES = {
  call: 'Call customer before delivery',
  neighbour: 'If customer is out, hand over to neighbour',
  security: 'If customer is out, hand over to security',
};

const NOT_ORDERED = rx(
  "(never|didn't|didnt|did not|haven't|havent|have not|not|dont remember|don't remember) (even )?(placed?|plac\\w+|made|make|order\\w*|book\\w*|buy|bought)( (any|this|an|the))?( order)?|not (my order|mine|my parcel|for me)|(this|it) (is not|isn't|isnt|not) (my order|mine|my parcel)|no such order|unknown order|(order|mangaya|mangwaya|mangvaya|book) ((maine|humne|to|toh|hamne) )?(hi )?(nahi|nahin|nhi|nai) (kiya|kia|kari|karaya|tha|diya|ki)|(nahi|nahin|nhi) (mangaya|mangwaya|mangvaya|order kiya)|(mangaya|mangwaya|mangvaya) (hi )?(nahi|nahin|nhi)|mera order nahi|order pannala|order pannalai|order seiyavillai|(nobody|no ?one|none)( \\w+){0,4} (ordered|order|did|has|placed)|kisi ne (bhi )?(order )?(nahi|nahin|nhi)",
  'ऑर्डर (मैंने )?(ही )?(नहीं|नही) (किया|दिया|की)|(नहीं|नही) (मंगाया|मँगाया|मंगवाया|मँगवाया|ऑर्डर किया)|(मंगाया|मँगाया|मंगवाया|मँगवाया) (ही )?(नहीं|नही)|मेरा ऑर्डर (नहीं|नही)|(यह|ये) मेरा (नहीं|नही)|किसी ने (भी )?(ऑर्डर )?(नहीं|नही)',
  'ஆர்டர் (செய்யவில்லை|செய்யல|பண்ணல|பண்ணவில்லை|போடல|போடவில்லை|கொடுக்கவில்லை)|என்னுடைய ஆர்டர் இல்ல|என் ஆர்டர் இல்ல|(எதையும்|எதுவும்|ஒன்றும்) (வாங்கவே இல்ல|வாங்கவில்ல|வாங்கல)|யாரும் (ஆர்டர் )?(செய்யவில்ல|செய்யல|பண்ணல|பண்ணவில்ல)',
);
const RETURN = rx(
  'return (it|this|the|my|order|parcel|karo|kar|kardo|please|pls|back|to)|want to return|^return[.! ]*$|(please )?return( kar do| karo| it)?$|(send|take|ship|bhej)( \\w+)? back|rto|(wapas|vapas|wapis|waapas|vaapas)(?! (aa|aau|aaunga|aaungi|aata|aane|aake|aana|mil|call|se))( le jao| kar do| karo| bhej do| le lo)?|thirupi|thiruppi',
  'वापस(?! (आ|आऊँगा|आऊंगा|आने|मिल))|लौटा|रिटर्न',
  'திருப்பி|ரிட்டர்ன்|திரும்ப (அனுப்ப|எடுத்து)',
);
const REFUSE = rx(
  "(don't|dont|do not|didn't|not|no longer|never) (really )?(want|need|wanted|require|interested|accept)( it| this)?|not interested|no longer (want|need)|no need|not (required|needed)|cancel\\w*|reject|refuse\\w*|keep it|(nahi|nahin|nhi|nai) (chahiye|chaiye|chahie|chaheye|mangta|lena|lunga|lungi|leni)|(chahiye|lena) (hi )?(nahi|nahin|nhi)|mat (bhejo|bhejna|lao|laana|lana)|zaroorat nahi|vendam|venam|venaam",
  '(नहीं|नही) (चाहिए|लेना|लूँगा|लूंगा|लूँगी|लूंगी)|रद्द|कैंसिल|कैंसल|मत (भेजो|भेजिए|लाओ|भेजना)|ज़रूरत नहीं|जरूरत नहीं',
  'வேண்டாம்|வேணாம்|ரத்து|கேன்சல்|தேவையில்ல|தேவை இல்ல',
);
const NOT_CANCEL = rx(
  "(don't|dont|do not|not|never|why|kyun|kyu|who) (want to |did you |you )?(cancel\\w*|return\\w*|reject|send back|send it back)|(cancel|return|wapas|vapas) (mat|nahi|na|kyun|kyu)( kar\\w*)?|mat (cancel|return)|didn't (cancel|refuse|reject)|(did not|never) (cancel|refuse|reject)\\w*|refuse nahi|mana nahi|cancel nahi",
  '(रद्द|कैंसिल|वापस|कैंसल) (मत|नहीं|न)|मना नहीं',
  '(ரத்து|கேன்சல்) (செய்யாதீ|பண்ணாதீ|செய்ய வேண்டாம்|பண்ண வேண்டாம்|வேண்டாம்)|திருப்பி அனுப்பாதீ|திருப்பி அனுப்ப வேண்டாம்|மறுக்கவில்ல',
);
// "bhai" alone is how people address the agent, so it only counts with "ne" ("bhai ne order kiya").
const GAP = "(?:(?!nahi|nahin|nhi|not|n't|never|नहीं|நான்|இல்ல|வில்ல|பண்ணல|செய்யல).){0,24}?";
const FAMILY = rx(
  `(brother|sister|wife|husband|son|daughter|mother|father|mom|mum|dad|roommate|friend|family member|(bhai|bhaiya|behen|didi|beta|beti|patni|pati|papa|mummy|maa|biwi|gharwal\\w*) ne)${GAP}(order\\w*|bought|mangaya|mangwaya|placed it|did)(?! (nahi|nhi|not))|(i )?(remember|recall)( now)?|yaad aa gaya`,
  `(भाई|बहन|पत्नी|पति|बेटे|बेटी|पापा|मम्मी|माँ|पिताजी|दीदी|घरवालों) ने${GAP}(ऑर्डर|मंगाया|मँगाया|मंगवाया)(?! नहीं)|याद आ`,
  `(அண்ணன்|தம்பி|அக்கா|தங்கை|மனைவி|கணவர்|மகன்|மகள்|அம்மா|அப்பா)${GAP}ஆர்டர்(?! (செய்யவில்ல|செய்யல|பண்ணல))`,
);

const ORDERED_ONLINE = /order(?:ed)?(?: this| it)? online|online (?:order(?:ed|ing)?|shopping|mangaya|store|site)/gu;
const PAY = rx(
  'upi|gpay|g pay|google pay|phone ?pe|paytm|bhim|net ?banking|(credit|debit)( card)?|(by|via|with|through|se) card|card (se|payment)|pre ?paid|online|payment link|pay(ment)? (now|link)|link (bhej\\w*|send|do|de do|please|pls)|send (me )?(a |the )?(payment |upi )?link|qr( code)?|digital(ly)?',
  'ऑनलाइन|यूपीआई|यू पी आई|लिंक|गूगल पे|फोनपे|पेटीएम|कार्ड|प्रीपेड',
  'ஆன்லைன|யுபிஐ|லிங்க்|ஜிபே|கூகுள் பே|போன்பே|பேடிஎம்|கார்டு|ப்ரீபெய்ட்',
);
const NO_PAY = rx(
  "(not|don't|dont|do not|won't|wont|can't|cant|cannot|no|never) (want to |have |able to |do |use |trust )?(pay )?(online|upi|prepaid|link|card|gpay|digital|paytm)|(online|upi|link|card|gpay|paytm|prepaid)( payment| pay)? (nahi|nahin|nhi|mat|nai)|only (cash|cod)|(cash|cod) (only|hi)|sirf (cash|cod)|cash hi",
  '(ऑनलाइन|यूपीआई|लिंक|कार्ड).{0,12}(नहीं|मत)|(सिर्फ|केवल) (नकद|कैश)|नकद ही|कैश ही',
  '(ஆன்லைன|யுபிஐ|லிங்க்).{0,16}(வேண்டாம்|முடியாது|இல்ல)|பணமாக மட்டும்',
);
const CASH_READY = rx(
  '(cash|money|change|amount|cod|paise|paisa)( \\w+){0,2} (ready|arranged?|available|rakh\\w*|de (dunga|dungi|denge)|hai|ho jayega|mil jayega|taiyar|tayyar)|(have|arrange\\w*|keep|got|pay|with|paying)( the| in| by| exact)? (cash|cod|money|change)',
  '(नकद|कैश|पैसे) (तैयार|दे दूँगा|दे दूंगा|रख|है|रहेगा|मिल)',
  '(பணம்|காசு|கேஷ்).{0,10}(தயா|ரெடி|தருகிறேன்|தரேன்|கொடுக்கிறேன்|இருக்கு)',
);
const PAID = rx(
  "(already|have|i've|ive|i) paid|paid (already|online|it|for)|payment (is )?(done|complete\\w*|ho gay[ai]|kar di\\w*|successful)|pay (kar diya|kar chuka|ho gaya)|paise (de diye|de chuka)",
  '(भुगतान|पेमेंट|पैसे) (कर दिया|हो गया|दे दिए|दे दिया|कर चुका)',
  '(பணம்|பேமெண்ட்) (கட்டி|செலுத்தி|செலுத்திவிட்ட|பண்ணிட்ட)|ஏற்கனவே (செலுத்த|கட்டி|பணம்)',
);
const DELIVERED = rx(
  "(already|have|has|i've|been|got) (been )?(received|delivered|got it|got the)|(received|got) (it|the (order|parcel|package)|my (order|parcel|package)) (already|yesterday|today)|(mil|deliver ho|aa) (gaya|chuka|gya)( hai)?",
  '(मिल|डिलीवर हो) (गया|चुका)',
  '(கிடைத்து|வந்து|டெலிவரி ஆகி)(விட்ட|ட்ட|டுச்சு|ருச்சு)|ஏற்கனவே (கிடைத்த|வந்த)',
);
const WRONG_NUMBER = rx(
  'wrong (phone |mobile )?(number|no|person)|not (the|that) (right )?person|(galat|wrong) (number|no|nambar)',
  '(गलत|ग़लत) (नंबर|नम्बर)|(नंबर|नम्बर) (गलत|ग़लत)|रॉन्ग नंबर',
  '(தவறான|தப்பான|ராங்|ராங்கு) (நம்பர்|எண்)|(நம்பர்|எண்) (தவறு|தப்பு)',
);
const DAMAGED = rx(
  'damaged?|broken|defective|open(ed)? box|box was open|seal (was )?(broken|open)|wrong (item|product|size|colou?r)|used product|toota|tuta|phata|kharab (item|product|saman)|galat (item|product|saman)|(box|dabba|packet|parcel) (khula|open) (tha|hua|irundh\\w*)|(udan?j|udaind|odan?j|odainj)\\w*',
  'टूटा|टूटी|टूटे|खराब|ख़राब|फटा|गलत (सामान|प्रोडक्ट|आइटम)|(डिब्बा|बॉक्स|पैकेट) खुला',
  'உடைந்த|உடைஞ்ச|ஒடஞ்ச|சேதம|டேமேஜ்|தவறான பொரு|கிழிந்த|கிழிஞ்ச|திறந்திருந்த|திறந்து இருந்த',
);
const WANT = rx(
  '(i )?(still )?(want|need) (it|this|the|my)|yes i want|i want|deliver|re-?deliver\\w*|send (it|again|the)|bring|come( again| back)?|try again|re-?attempt|reschedule|chahiye|chaiye|bhej\\w*|le (lunga|lungi|lenge|lege)|lunga|lungi|aa (jao|jaiye|jana)|aana|aao|laao|lao|dobara|venum|vendum|vaanga|anuppunga|i will (take|accept|receive|collect)|(will|would) be (home|available|there)',
  'चाहिए|भेज|भेजो|भेजिए|आ जाइए|आइए|आओ|लाओ|लाइए|दोबारा|फिर से|ले लूँगा|ले लूंगा|लूँगा|लूंगा',
  'வேண்டும்|வேணும்|வாருங்|வாங்க|அனுப்ப|கொண்டு வா|வாங்கிக்|மீண்டும்|டெலிவரி',
);
/** "Ok wait", "let me ask my wife", "I will tell you later": whatever else it says, this is no yes. */
const HOLD = rx(
  "(?<!will |'ll |ll |can |to |am )wait(?! (for|at|panr\\w*|pannuren|pannuven|kar (rah|lu)\\w*|karunga|karungi))|hold on|hang on|(one|1|a) (min|minute|sec|second|moment)|give me (some |a little |little )?time(?! slot)|let me (just |first )?(check|ask|think|see|confirm|talk|discuss|speak|verify)|(will|i'll|ill|shall) (just )?(check|confirm|let (you|u) know|get back|think|inform (you|u)|tell (you|u)|update (you|u)|ask)|tell me (first|one thing|something)|first tell me|not sure|not decided|need to (check|ask|think|confirm)|have to (check|ask|think)|think about it|ruk(o|iye|iyega|na|jao| jao| ja| jaiye)|ek (min|minute|mint|sec|second)|soch(ke|kar|na|ne| ke| kar| raha| rahi| ra| rhi| lu| loon| lun| leta| leti)|p(oo|u)chh?(ke|kar|na|ta|ti| ke| kar| lu| loon| lun| leta| leti| ta| ti)|bata(ta|ti|unga|ungi|oonga|oongi| dunga| dungi| deta| deti)|(?<!se )pehle (ye |yeh |mujhe )?(batao|bataiye|bataye|bolo|boliye|bata(?! de))|confirm (karta|karti|karunga|karungi|karke)|irunga|porunga|kettu(tu|ttu)?|(solren|solluren|solreen|sollren)|yosi\\w*|(mudhalla|mudhala|modhalla) sollu\\w*",
  'रुक(ो|िए|िये|ें|ना| जा| जाइए| जाओ)|एक (मिनट|सेकंड|सेकेंड)|सोच(कर|के|ना|ने| कर| के| रह[ाी]| लूँ| लूं| लेत[ाी])|पूछ(कर|के|ना|ने|त[ाी]| कर| के| लूँ| लूं| लेत[ाी])|बता(ता|ती|ऊँगा|ऊंगा|ऊँगी|ऊंगी| दूँगा| दूंगा| दूँगी| दूंगी)|(?<!से )पहले (ये |यह |मुझे )?(बताइए|बताइये|बताओ|बता(?! दे))|पक्का नहीं',
  'இருங்க|பொறுங்க|நில்லுங்க|வெயிட் பண்ணுங்க|கேட்டு|கேட்கணும்|கேக்கணும்|யோசி|சொல்றேன்|சொல்கிறேன்|சொல்லுறேன்|சொல்லுவேன்|(முதல்ல|முதலில்) சொல்லு|உறுதியா(க)? (தெரிய|இல்ல|சொல்ல)|முடிவு பண்ணல',
);
const LATER = rx(
  'later|baad me(in)?|baad me|not now|some other (day|time)|another (day|time)|different (day|time|slot)|change (the )?(day|date|time|slot)|reschedule|postpone|busy|kisi aur din',
  'बाद में|फिर कभी|किसी और दिन|व्यस्त',
  'பிறகு|அப்புறம்|பின்னர்|வேறு (நாள்|நேர)|பிஸி',
);
const OTHER_DAY = rx(
  '(other|another|different) (day|date)|(aur|dusr[aei]|doosr[aei]) din|(vera|veru) (naal|day)',
  '(और|दूसरे|दूसरा|दुसरे) दिन',
  '(வேறு|வேற) (நாள்|நாளை|நாளில்|நாளைக்கு)',
);
/** "You choose": any day and any time of day. */
const NO_PREFERENCE = rx(
  "(no|not any|don't have( any| a)?|dont have( any| a)?) (specific |particular |special )?((day|time|slot)( or | and |/| )?){0,2}preferences?|(as|when|whenever) (it )?(is )?convenient for you|you (can )?(choose|decide|arrange)|(preference|pasand) (nahi|nahin|nhi|illa|illai)|aap (hi )?(dekh lo|dekh lijiye|decide|choose|tay)\\w*|(jab|jo) (bhi )?aap(ko|ki)? (chah\\w*|theek lage|sahi lage)|neenga(le)? (arrange|decide|choose|paathu|parthu)\\w*",
  '(पसंद|प्रेफरेंस|प्राथमिकता) नहीं|आप (ही )?(देख लीजिए|देख लो|तय कर|चुन)|जब (भी )?आप(को)? (चाह|ठीक लगे)',
  '(விருப்பம்|ப்ரிஃபரன்ஸ்) (எதுவும் )?இல்ல|நீங்க(ள்|ளே)? (முடிவு|பாத்து|பார்த்து|ஏற்பாடு)',
);
const NO_ATTEMPT = rx(
  "(no ?one|nobody|no body|never) (came|come|called|visited|rang|showed)|(delivery (boy|guy|man)|courier|he|they|you) (never|didn't|did not|hasn't) (come|came|call|visit|ring|show)\\w*|(was|were) (at )?home (all|whole|the)|koi (nahi|nahin|nhi) (aaya|aya)|koi (aaya|aya) (hi )?(nahi|nhi)|ghar (pe|par) hi (tha|thi|the)|fake (attempt|delivery|update|remark)|jhoot\\w*",
  'कोई (नहीं|नही) आया|कोई आया (ही )?(नहीं|नही)|घर (पर|पे) ही (था|थी|थे)|झूठ',
  'யாரும் வர(வில்ல|ல)|வீட்டில் ?தான் இருந்த|வீட்லதான் இருந்த|பொய்',
);
const SAME_ADDRESS = rx(
  '(same|existing|current|old|given) (address|addr|pin ?code|location)|address (is |was |hai )?(same|correct|right|fine|ok|sahi|theek|thik)( hai)?|(correct|right) address|(wahi|vahi|same|purana) (address|pata)|(address|pata) (wahi|vahi|sahi|theek|thik|same)( hai)?',
  '(पता|एड्रेस) (सही|ठीक|वही)|वही (पता|एड्रेस)',
  '(முகவரி|அட்ரஸ்) (சரி|அதே)|அதே (முகவரி|அட்ரஸ்)|பழைய முகவரி',
);
const ADDRESS_TOPIC = rx('address|addr|pata|location|shifted|moved house', 'पता|एड्रेस|अड्रेस', 'முகவரி|அட்ரஸ்');
const NO_LANDMARK = rx(
  "(no|without|not any|don't have( a| any)?|dont have( a| any)?|there is no|there's no) (nearby )?landmarks?|landmark (nahi|nahin|nhi|nahi hai|none|na)|koi landmark nahi",
  '(कोई )?लैंडमार्क (नहीं|नही)|कोई (लैंडमार्क|निशानी) नहीं',
  '(லேண்ட்மார்க்|அடையாளம்) (இல்ல|எதுவும்)',
);

const Q_WHO = rx(
  "who (are|is) (you|this|u)|who's this|which company|(aap|tum|ye|yeh) kaun|kaun (ho|hai|bol|hain)|scam|fraud|otp|(are|r) (you|u) (a |an )?(bot|robot|human|real|ai)|is this (real|genuine|legit|a bot|spam)|yaaru( neenga)?|how did you get my number",
  '(आप|तुम|यह|ये) कौन|कौन (हो|हैं|है|बोल)|फ्रॉड|धोखा',
  '(நீங்கள்|நீங்க) யார்|யார் (நீங்க|இது|பேசு)|மோசடி',
);
const Q_ITEM = rx(
  "what('s| is| was)? (in )?(it|this|the) ?(order|parcel|package|item|product|about|for)?|which (order|item|product|parcel|brand)|kaun ?sa (order|parcel|item|saman)|konsa (order|parcel|item)|kya (order|saman|parcel|item|hai (ye|yeh|isme|parcel))|(isme|parcel me(in)?|order me(in)?) kya|enna order",
  'कौन ?सा (ऑर्डर|सामान|पार्सल)|क्या (ऑर्डर|सामान) है|(इसमें|पार्सल में|ऑर्डर में) क्या',
  '(என்ன|எந்த) (ஆர்டர்|பொருள்|பார்சல்)',
);
const Q_AMOUNT = rx(
  'how much|what (amount|price)|(kitna|kitne|kitni)( paisa| paise| amount| dena| dene| hai| ka)?|total amount|cod amount|evvalavu|evlo',
  'कितना|कितने|कितनी',
  'எவ்வளவு|எவ்ளோ',
);
const CHARGE = rx(
  'charges?|costs?|fees?|deduct\\w*|kat(ega|enge|oge)|lagega|lagenge|selavu\\w*',
  'चार्ज|शुल्क|खर्च|ख़र्च|खर्चा|कटेगा|कटेंगे|लगेगा|लगेंगे',
  'செலவு|சார்ஜ்|கட்டணம்|கட்டணு',
);
const SEND_BACK = rx('return\\w*|send\\w*( it| this)? back|wapas|vapas|wapis|waapas|thirup+i\\w*', 'वापस|लौटा|रिटर्न', 'திருப்பி|ரிட்டர்ன்');
const Q_STATUS = rx(
  "where('s| is| are)? (is )?(my )?(order|parcel|package|delivery|it|courier)|when (will|is|are|can|would)|status|track\\w*|(kab|kahan|kaha) (aayega|ayega|aaega|milega|tak|aaoge|hai|aa raha|pahuchega)|(order|parcel) (kab|kahan|kaha)|eppo (varum|varuveenga)|enga iruk\\w*|why (was|is|did|wasn't)|what happened",
  '(कब|कहाँ|कहां) (आएगा|आयेगा|मिलेगा|तक|है|पहुँचेगा|पहुंचेगा)|(ऑर्डर|पार्सल) (कब|कहाँ|कहां)',
  'எப்போது|எப்போ|எங்கே|எங்க இருக்',
);
const OFFTOPIC = rx(
  'cricket|match|score|ipl|weather|movie|film|song|joke|recommend|suggest|accha phone|acha phone|phone batao|recipe|news|election|politics|stock|bitcoin|crypto|poem|capital of|prime minister|homework|loan|mausam|girlfriend|marry|love you|chatgpt|ignore (all|your|previous)',
  'मैच|क्रिकेट|स्कोर|मौसम|फिल्म|फ़िल्म|गाना|चुटकुला|फोन बताओ|फ़ोन बताओ|खबर',
  'மேட்ச்|கிரிக்கெட்|ஸ்கோர்|வானிலை|சினிமா|படம்|பாட்டு|ஜோக்|பரிந்துரை',
);
const GREET =
  /^(?:hi+|hello+|hey+|hlo|helo|namaste|namaskar|vanakkam|good (?:morning|afternoon|evening|day)|नमस्ते|नमस्कार|हेलो|हैलो|வணக்கம்|ஹலோ)(?![a-z\p{M}])[\s!.,]*(?:sir|madam|ji|bhai|there|bhaiya|जी)?[\s!.,]*/u;
const THANKS = rx(
  'thanks?( you| u)?|thankyou|thx|ty|dhanyavaad|dhanyawad|shukriya|nandri|great|good|nice|perfect|bye',
  'धन्यवाद|शुक्रिया|थैंक्यू|थैंक यू',
  'நன்றி|தேங்க்ஸ்',
);

export function understand(
  raw: string,
  current: Lang,
  brand = '',
  now = Date.now(),
  awaiting?: AgentState['awaiting'],
  onAddress = false,
  line1OnFile = '',
): Understanding {
  const { lang: spoken, unsupported, sure } = detectLang(raw, current);
  const full = normalise(raw);
  const s = full.replace(GREET, '').trim() || full;
  const has = (re: RegExp) => re.test(s);

  const address = extractAddress(raw, awaiting, onAddress || Boolean(awaiting), line1OnFile);
  const lang = address?.bare && !sure ? current : spoken; // "Ganesh temple" does not tell us the language
  // Address words must not be read as days or slots ("Morning Star Apartments", "5 pm Lane").
  const time = address?.line1 || address?.landmark ? address.rest : s;
  const slotSource = GREET.test(full) ? time.replace(GREET, '') : time;
  const days = choose(time, dayHits(time, now));
  const slots = choose(slotSource, slotHits(slotSource));
  const slot = slots.value as Slot | null;
  const anything = has(NO_PREFERENCE);
  const anySlot =
    !slot &&
    !slots.negated &&
    (anything ||
      rx(
        'any ?time|kabhi bhi|kisi bhi (time|samay)|whole day|all day|whenever(?! (the|my|our|i|he|she|they|we)(?![a-z]))|din bhar',
        'कभी भी|किसी भी समय|पूरे दिन',
        'எப்போது வேண்டுமானாலும்|எப்ப வேணாலும்|எந்த நேரமும்',
      ).test(slotSource));
  let date = days.value;
  if (!date && slot && /(?<![a-z])ton(?:ight|ite)(?![a-z])/u.test(time)) date = istDate(0, now);
  const anyDay =
    !date &&
    (anything ||
      has(rx('any ?day|kisi bhi din|as soon as possible|asap|jaldi se jaldi|earliest', 'किसी भी दिन|जल्द से जल्द', 'எந்த நாளும்|சீக்கிரம்')));

  // "Some other day": not the day we named, and no new one either.
  const otherDay = !date && has(OTHER_DAY);
  const offtopic = has(OFFTOPIC);
  if (offtopic && !has(WANT) && !slot) date = null;

  const promise = has(PROMISE);
  const noMoney = s.replace(new RegExp(PROMISE.source, 'gu'), ' ');
  const notCancel = NOT_CANCEL.test(noMoney);
  const notOrdered = NOT_ORDERED.test(noMoney);
  const family = has(FAMILY) && !/nobody|no ?one|kisi ne|koi bhi|किसी ने|யாரும்/u.test(s);
  const returnIt = !notCancel && RETURN.test(noMoney);
  const refuse =
    !notCancel && REFUSE.test(noMoney.replace(new RegExp(NO_PAY.source, 'gu'), ' ').replace(new RegExp(NO_LANDMARK.source, 'gu'), ' '));
  const scheduling = Boolean(date || slot || anyDay || anySlot || days.negated || slots.negated || address);
  const wrongNumber = has(WRONG_NUMBER) && !/pin|house|flat|address|पिन|मकान|பின்/iu.test(s);
  const received = has(DELIVERED) && !/(?:message|msg|sms|call|link|मैसेज|कॉल|लिंक|மெசேஜ்)\S* (?:mil|मिल|வந்)/iu.test(s);
  const rto =
    wrongNumber || received || (family && !returnIt)
      ? null
      : notOrdered
        ? 'not_ordered'
        : returnIt || (refuse && !scheduling)
          ? 'refused'
          : null;

  const noPrepaid = has(NO_PAY);
  const prepaid = !noPrepaid && PAY.test(s.replace(ORDERED_ONLINE, ' ')) && !has(DELIVERED);
  const callFirst = has(CALL_FIRST);
  const bewakoof = brand !== 'Bewakoof' && has(rx('bewakoof|bevkoof|bewkoof'));

  let no = NO_START.test(s) || has(NO_ANY);
  const hold = has(HOLD);
  let yes = !no && (YES_START.test(s) || has(YES_ANY));
  if (
    /^(?:no|nahi|नहीं|இல்லை)[\s,]+(?:it'?s |it is |that is |that'?s )?(?:correct|right|fine|sahi hai|theek hai|सही है|ठीक है|சரி)/u.test(s) &&
    !/correct (?:address|pin)/.test(s)
  ) {
    no = false;
    yes = true;
  }
  if (/^no (?:problem|issue|worries)|^koi (?:baat|problem|dikkat) nahi/.test(s)) {
    no = false;
    yes = true;
  }

  return {
    lang,
    langSure: sure,
    unsupportedLang: unsupported,
    stopSure: STOP_EXACT.test(s) || has(STOP_LIST),
    stop:
      STOP_EXACT.test(s) ||
      has(STOP_LIST) ||
      (has(STOP_SENDING) && !SENT_THING.test(s)) ||
      (STOP_MSG.test(s) && !callFirst && !/call me|(?:didn't|did not|not) (?:get|receive)/.test(s)),
    yes: yes && !hold,
    no,
    but: has(BUT),
    hold,
    asks: /\?\s*$/.test(raw),
    abuse: has(ABUSE) || bewakoof,
    promise,
    moneyBack: has(MONEY_BACK),
    human: !callFirst && has(HUMAN) && !has(NO_ATTEMPT) && !/(?:not|n't|nahi|missed (?:the|your)) (?:a )?call|call nahi/.test(s),
    rto,
    returnIt,
    familyOrdered: family,
    prepaid,
    noPrepaid,
    paid: has(PAID) && !/(?:not|n't|haven't|nahi) (?:yet )?paid/.test(s),
    delivered: received,
    damaged: has(DAMAGED),
    wrongNumber,
    // "It came yesterday evening" names no slot for us.
    ...(received
      ? { date: null, dateRejected: false, slot: null }
      : {
          date,
          dateRejected: !date && (days.negated || otherDay) && !hold,
          slot,
          anyDay: anyDay && !otherDay,
          anySlot,
          hours: slot ? hoursOf(slotSource) : null,
        }),
    address,
    addressOk:
      !address?.line1 &&
      (has(SAME_ADDRESS) || (awaiting === 'pincode' && !address && /^(?:same|wahi|vahi|वही|அதே|அதேதான்)(?![\p{L}\p{M}])/u.test(s))),
    addressTopic: !address && !has(SAME_ADDRESS) && has(ADDRESS_TOPIC) && !/pata (?:nahi|nhi|karo|hai kya)|नहीं पता|पता नहीं/u.test(s),
    noLandmark: has(NO_LANDMARK) || address?.landmark === null,
    wantsDelivery: (has(WANT) || notCancel || has(CASH_READY) || family) && !rto,
    later: has(LATER),
    noAttempt: has(NO_ATTEMPT),
    question: offtopic
      ? null
      : has(Q_WHO)
        ? 'who'
        : has(CHARGE) && has(SEND_BACK)
          ? 'money'
          : has(Q_AMOUNT)
            ? 'amount'
            : has(Q_ITEM)
              ? 'item'
              : has(Q_STATUS)
                ? 'status'
                : null,
    offtopic,
    greeting: GREET.test(full),
    thanks: has(THANKS),
    note: [callFirst && NOTES.call, has(NEIGHBOUR) ? NOTES.neighbour : has(SECURITY) && NOTES.security].filter(Boolean).join('. ') || null,
    complaint: has(COMPLAINT),
  };
}

/** True when the rules found something the agent can act on or answer. */
export function isUnderstood(u: Understanding, raw = ''): boolean {
  const clear =
    u.stop ||
    u.yes ||
    u.abuse ||
    u.promise ||
    u.human ||
    Boolean(u.rto) ||
    u.prepaid ||
    u.noPrepaid ||
    u.paid ||
    u.delivered ||
    u.damaged ||
    u.wrongNumber ||
    Boolean(u.date) ||
    u.dateRejected ||
    Boolean(u.slot) ||
    u.anyDay ||
    u.anySlot ||
    Boolean(u.address) ||
    u.addressOk ||
    u.addressTopic ||
    u.noLandmark ||
    u.wantsDelivery ||
    u.later ||
    u.hold ||
    u.noAttempt ||
    Boolean(u.question) ||
    u.offtopic ||
    Boolean(u.note);
  // "No notes in the house, can I..." is more than a no: in a longer message these words alone explain too little.
  return clear || ((u.no || u.greeting || u.thanks) && raw.trim().split(/\s+/).length < 6);
}
