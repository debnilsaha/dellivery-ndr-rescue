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
  humanSure?: boolean; // "a real person, not a bot"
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
  later: boolean; // "busy now", "I will send the address when I am home"
  dontKnow: boolean; // "I don't know the pincode"
  askSomebody: boolean; // "ask my wife, she has the address"
  noAttempt: boolean;
  question: 'who' | 'status' | 'item' | 'amount' | 'money' | 'why' | 'other' | null; // money: what does a return cost me, when do I get it back? why: do you need my address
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
  [0, 'sunday|itvaar|itwaar|itwar|ravivar|raviwar|[gn]+[jy]aa?yi(ru|tru)', 'रविवार|इतवार|संडे', 'ஞாயி|சண்டே'],
  [1, 'monday|mon|som(v|w)aa?r|thing(al|a)', 'सोमवार|मंडे', 'திங்க|மண்டே'],
  [2, 'tuesday|tue|tues|tuseday|mangal(v|w)aa?r|(ch|s)evv?aa?i', 'मंगलवार|मंगल|ट्यूज़डे|ट्यूजडे', 'செவ்வா|ட்யூஸ்டே'],
  [3, 'wednesday|wed|wednsday|wensday|budh(v|w)aa?r|(b|bh|p)ud?t?h[ae]n', 'बुधवार|बुध|वेडनेसडे', 'புதன்|புதன|வெட்னஸ்டே'],
  [
    4,
    'thursday|thu|thurs|thrusday|thurday|guru(v|w)aa?r|brihaspati(v|w)aa?r|veer(v|w)aa?r|vi?yaa?(zh|l)ak?k?a?n?',
    'गुरुवार|गुरूवार|बृहस्पतिवार|वीरवार|थर्सडे',
    'வியாழ|தர்ஸ்டே',
  ],
  [5, 'friday|fri|shukra(v|w)aa?r|jumma|velli', 'शुक्रवार|फ्राइडे', 'வெள்ளி|ஃப்ரைடே'],
  [6, 'saturday|sat|shani(v|w)aa?r|weekend|sani', 'शनिवार|शनि|सैटरडे', 'சனி|சாட்டர்டே'],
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

/** "Send it right now" means today. "I don't have it right now" and "right now I am at work" name no day. */
const NOW = rx('abhi|right now|ippo(dhu)?', 'अभी', 'இப்போ|இப்ப');
const COME = rx(
  'come|deliver\\w*|bring|send|bhej\\w*|aa (jao|jaiye|jaaiye)|aao|aaiye|le aao|lao|laiye|anupp\\w*|va+nga|kondu',
  'भेज[\\p{L}\\p{M}]*|आ जाओ|आ जाइए|आओ|आइए|लाओ|लाइए|डिलीवर[\\p{L}\\p{M}]*',
  'அனுப்ப|அனுப்பு|வாங்க|வாருங்|கொண்டு|டெலிவரி',
);
const NEVER = rx("not|cannot|can't|cant|don't|dont|won't|nahi|nahin|nhi|mat|illa|vend?am|venam", 'नहीं|मत', 'இல்ல|வேண்டாம்|வேணாம்|முடியாது');
function comeNow(s: string, at: number): boolean {
  const from = Math.max(...[...'.,;!?।'].map((c) => s.lastIndexOf(c, at))) + 1,
    part = s.slice(from).split(/[.,;!?।]/)[0]!;
  return COME.test(part) && !NEVER.test(part);
}

/** "ஏற்ற நாளை" is "a day that suits", and "நாளையும் நேரத்தையும்" is "the day and the time". Both look like "நாளை", tomorrow. */
const THE_DAY = '(?<!(?:ஏற்ற|வசதியான|சரியான|விருப்பமான|பொருத்தமான|எந்த|வேறு|வேற|டெலிவரிக்கான) )';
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
      '(the )?day after (tom+or+ow|tmrw|tmr|tomorow)|overmorrow|parso|parson|parsoon|kal ke agle din|naa?lann?(ai|i)k+[ui]|naa?lai\\w* (maru|adutha|aduththa) ?naa?l\\w*',
      'परसों|परसो|कल के अगले दिन',
      'நாளை மறுநா|நாளைக்கு மறுநா|நாளைக்கு அடுத்த நா|நாளன்ன|நாளான்ன|மறுநாள்',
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
  add(
    rx(
      'tom+[aeo]?r+[aeo]*w*|tomorow|tommorow|tmrw|tmr|tmw|tomo|2moro|2mrw|kal|kall|(?<!(?:[ye]*[td]h?ra|vasa[td]h?iya+na|sari+ya+na|viruppama+na|en[td]h?a|ver[au]) )n+a+lai(?!yum (?:\\w+ )?ner)\\w*',
      'कल',
      THE_DAY + 'நாளை(?!(?:யும்|யோ)(?: [\\p{L}\\p{M}]+)? நேர|ச் சொல்|த் தெரிவி|க் குறி|க் கூறு)|நாளைக்கு',
    ),
    () => 1,
  );
  add(rx('today|tonight|tonite|aaj|aj|inn?(ai|i)k+[ui]|ind?ru', 'आज', 'இன்று|இன்றே|இன்னை|இன்னிக்|இன்றை'), () => 0);
  // "Naalaikku mudiyadhu, adutha naal": the day after the one they just named
  add(rx('(the |uske )?(next|adutha|aduththa|agle) (day|naa?l|din)', 'अगले दिन', 'அடுத்த நாள|அடுத்தநாள'), () =>
    hits.some((h) => h.value === istDate(1, now)) ? 2 : 1,
  );
  add(NOW, (m) => (comeNow(s, m.index!) ? 0 : null));
  add(rx('the day after|day after'), () => 2);
  for (const [dow, en, hi, ta] of WEEKDAYS)
    add(rx(`(?:next |this |coming |on )?(?:${en})(?: ?ki(?:zh|l|z)h?amai\\w*)?`, hi, ta), () => daysUntil(dow, s, now));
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

/** "I have work tomorrow", "kal office mein rahunga", "naalaikku veetla yaarum illa": the reason, not the wish. */
const BUSY = rx(
  "(confirm|decide|solla)( panna)? mudiya\\w*|(have|has|got)( an?| some)?( \\w+)? (work|meeting|appointment|exam|function|class|interview|wedding|trip|flight|train|commitment|plans)|have to (go|travel|work|attend|leave|visit|be)|(be|am|i'm|im) (\\w+ )?(out|away|busy|travell?ing|outside|unavailable|(at|in) (the |my )?(work|office))|not (possible|available|home|free)|no ?one|nobody|" +
    'office|meeting|function|kaam|duty|bahar|baahar|shaadi|appointment|koi (nahi|nahin|nhi)|possible (nahi|nahin|nhi)|velai|veliya\\w*|yaarum\\w*|kalyaa?nam|irukk?a maat\\w*',
  'ऑफिस|ऑफ़िस|दफ्तर|मीटिंग|काम|बाहर|व्यस्त|शादी|ड्यूटी|कोई नहीं|संभव नहीं',
  'வேலை|மீட்டிங்|ஆபீஸ|ஆபிஸ|வெளிய|வெளியூர|யாரும்|இருக்க மாட்ட|பிஸி|கல்யாண',
);

/** "Nobody came today", "inniku varala" */
const MISSED = rx(
  "(did|has|have|was) ?(not|n't) (come|came|show|reach|deliver|arrive|receive|get|here|home)\\w*|(didn't|hasn't|haven't|wasn't|never) (come|came|show|reach|deliver|arrive|receive|get|got|here|home)\\w*|missed|" +
    '(nahi|nahin|nhi) (aa?y[aei]|mil[aei]|hua|hui|pahu\\w*)|miss (ho|aa|pann|kar)\\w*|vara(la|villa|vilai)\\w*|(kedai|kidai)kk?ala\\w*|ghar (pe|par|me|mein) (hi )?(tha|thi|the)|was (at )?home|(veetla|veettula|(home|veedu|veetu) ?la)( dhaa?n| thaa?n)? irund\\w*',
  '(?:नहीं|नही) (?:आय|आई|आए|मिल|हु|पहु)[\\p{L}\\p{M}]*|मिस हो|घर (पर|पे|में) (ही )?(था|थी|थे)',
  'வீட்(ல|டுல|டில)(ே|யே)? ?(தான் )?இருந்த|வரல|வரவில்ல|கிடைக்கல|மிஸ் ',
);

/** Drops negated and past-tense mentions and mere reasons, then takes the last one left (or the first of "X or Y"). */
function choose(s: string, hits: Hit[], wish: (part: string) => boolean): { value: string | null; negated: boolean } {
  let negated = false;
  const reason = (h: Hit, i: number) => {
    const next = hits[i + 1],
      gap = s.slice(h.end, next?.at ?? s.length),
      sentence = gap.split(/[.;!?।\n]/)[0]!;
    // Behind the last comma begins what they say about the next day: "tomorrow evening please, nobody came today"
    const after = next && sentence === gap && gap.includes(',') ? gap.slice(0, gap.lastIndexOf(',')) : sentence,
      before = s
        .slice(hits[i - 1]?.end ?? 0, h.at)
        .split(/[.,;!?।\n]/)
        .at(-1)!,
      part = `${before} ${after}`;
    return MISSED.test(part) || (BUSY.test(part) && !wish(part));
  };
  const wanted = hits.filter((h, i) => !reason(h, i));
  if (wanted.length) hits = wanted; // the only day they name is kept, whatever they say about it
  const kept = hits.filter((h, i) => {
    const before = s.slice(hits[i - 1]?.end ?? 0, h.at);
    const after = s.slice(h.end, hits[i + 1]?.at ?? s.length);
    const nextIsNegatedInstead = hits[i + 1] && /(?:^|\s)(?:not|instead of|no)\s*$/u.test(after);
    const only = /^\s*(?:ke (?:alaa?wa|siwa\w*|siva\w*)|के (?:अलावा|सिवा\S*)|தவிர)/u.test(after); // "not at home except in the evening"
    if (!only && (NEG_BEFORE.test(before) || (NEG_AFTER.test(after) && !nextIsNegatedInstead))) {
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
      'after ?noon|dopahar|dopahr|dopeher|dopehar|dupahar|dophar|lunch( time)?|second half|ma[dt]h?i?yaa?n?a?m\\w*|post noon|after 12|pi[rt]pagal\\w*|apraa?hn?a',
      'दोपहर|दुपहर|अपराह्न|आफ्टरनून|आफ़्टरनून',
      'மதிய|பிற்பக|மத்தியான|ஆஃப்டர்நூன்|ஆப்டர்நூன்|அஃப்டர்நூன்',
    ),
  ],
  [
    'morning',
    rx(
      'morning|mornin|subah|subha|savere|sawere|before noon|before 12|first half|kaalai\\w*|kalai(la|yila)\\w*|kaa?rthaa?la|kaathaala',
      'सुबह|सवेरे|सुबह-सुबह|प्रातः|मॉर्निंग|मार्निंग',
      'காலை|காலைல|மார்னிங்|கார்த்தால',
    ),
  ],
  [
    'evening',
    rx(
      'evening|evng|eve|shaam|sham|shyam|night|tonight|raat|after office|maalai\\w*|saa?ya[nm][gk]aa?la\\w*|saa?yan?dh?i?ra\\w*',
      'शाम|सायं|सायंकाल|संध्या|रात|इवनिंग|ईवनिंग',
      'மாலை|சாயங்கால|சாயந்திர|சாய்ங்கால|இரவு|ராத்திரி|ஈவ்னிங்|ஈவினிங்',
    ),
  ],
];
const CLOCK = "(\\d{1,2})(?:[:.]\\d{2})?\\s*(am|pm|a\\.m|p\\.m|o'?clock|baje|bje|mani(?![a-jl-z])|बजे|மணி)",
  UNTIL = '(?:-|–|to|and|se|से|முதல்|mudhal|(?:la |ல )?(?:irun[dt]hu|இருந்து)|len?dhu|lerndhu)';
const CLOCKS = [
  // "5 pm", "5 se 8 baje", "5 mani lendhu 8 mani varaikkum": the beginning counts
  new RegExp(`(?<![\\d,/-])(?:${CLOCK}?[^\\s\\d]*\\s*${UNTIL}\\s*)?${CLOCK}`, 'u'),
  // "after 5", "5 ke baad", "5 se 8 ke beech"
  /(?<![a-z])(?:after|before|around|by|at|till|post|between)\s+(\d{1,2})(?![\d/-]|\s*(?:days?|din|st|nd|rd|th|weeks?))/u,
  new RegExp(
    `(?<![\\d/-])(1[0-2]|[1-9])\\s*(?:${UNTIL}\\s*\\d{1,2}\\s*)?(?:ke (?:beech|bich|aas ?-?paas|baad|pehle|kareeb|karib)|tak|के (?:बीच|आस ?-?पास|बाद|पहले|करीब|क़रीब)|तक)(?![a-z\\p{M}])`,
    'u',
  ),
  /(?<![\d:])([01]?\d|2[0-3]):\d{2}(?![\d:])/u, // "tomorrow 5:30"
];
const FROM_THEN = /^(?:after|post)|^\S*\s*(?:ke baad|ke bad|baad|के बाद|बाद|ku mela?|mela?|க்கு மேல|மேல|பிறகு|அப்புறம்)/u;

function slotHits(text: string): Hit[] {
  const hits: Hit[] = [];
  const s = text.replace(LAST_NIGHT, (m) => ' '.repeat(m.length)); // same length, so positions still fit the text
  for (const [slot, re] of SLOTS)
    for (const m of all(re, s))
      if (!hits.some((h) => m.index! < h.end && m.index! + m[0].length > h.at))
        hits.push({ at: m.index!, end: m.index! + m[0].length, value: slot });
  /** Nobody delivers at 5 in the morning: "5" is 5 pm. "After 8" is the evening, but "at 8" could be both, so we ask. */
  const byHour = (h: number, half: string | undefined, later: boolean): Slot | null => {
    if (h > 12) return slotAt(h);
    if (h === 8 && !half && !later) return null;
    const pm = half ? /^p/.test(half) : h <= 8 || h === 12;
    return slotAt((h % 12) + (pm ? 12 : 0));
  };
  for (const [i, re] of CLOCKS.entries()) {
    if (hits.length) break; // a word such as "evening" says more than a clock time
    for (const m of all(re, s)) {
      const end = m.index! + m[0].length,
        half = (x?: string) => (/^[ap]/.test(x ?? '') ? x : undefined);
      // "10 to 5 pm" begins at 10 am
      const range = i === 0 && m[1] !== undefined,
        first = Number(range ? m[1] : i === 0 ? m[3] : m[1]),
        turns = range && first !== 12 && first > Number(m[3]);
      const said = i === 0 ? (half(range ? m[2] : m[4]) ?? (turns ? 'am' : half(m[4]))) : undefined;
      const value = byHour(first, said, FROM_THEN.test(m[0]) || FROM_THEN.test(s.slice(end)));
      if (value) hits.push({ at: m.index!, end, value });
    }
  }
  return hits.sort((a, b) => a.at - b.at);
}

/** "between 5 and 7 pm", "6 baje ke baad", "after 6": hours of the day, passed on to the courier as a wish. */
export function hoursOf(s: string, slot?: Slot): Hours | null {
  const hours = saidHours(s);
  if (!hours) return null;
  let [from, to] = hours;
  const other = (h: number) => (h < 12 ? h + 12 : h - 12);
  // "Evening at 8" is 20, and "5 se 8 baje" ends at 20
  if (from !== null && slot && slotAt(from) !== slot && slotAt(other(from)) === slot) from = other(from);
  if (from !== null && to !== null && to < from) to = other(to);
  if (from === null && to !== null && slot && slotAt(to - 1) !== slot && slotAt(other(to) - 1) === slot) to = other(to);
  return from !== null && to !== null && to < from ? null : [from, to];
}
function saidHours(s: string): Hours | null {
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
  /^(?:yes|yeah|yea|yep|yup|yess+|y|ya|ok|okay|okey|okk+|k|kk|sure|correct|right(?! now)|fine|confirm(?! (?:that|the|my|me|if|whether|how|when|first|after)(?![a-z]))|confirmed|alright|works for me|perfect|great|done|agreed|absolutely|definitely|go ahead|please do|that's (?:right|correct|fine)|thats (?:right|correct|fine)|looks good|all good|haan|haanji|haa+|han|hanji|ha|hn|ji|jee|theek|thik|theak|tik|sahi|bilkul|pakka|chalega|kar do|kardo|aama+m?|seri|sari|correct ah)(?![a-z])|^(?:हाँ|हां|हा|जी|ठीक|सही|बिल्कुल|बिलकुल|ओके|कर दो|कर दीजिए|पक्का|चलेगा|चलेगी)(?![\p{L}\p{M}])|^(?:ஆம்|ஆமா|ஆமாம்|சரி|ஓகே|ஓக்கே|கண்டிப்பா)|^(?:👍|👌|✅|🙏|💯)/u;
const YES_ANY = rx(
  "(is |it's |its |that's |all )?correct|sahi hai|theek hai|thik hai|confirm(?! (that|the|my|me|if|whether|how|when|first|after|panna mudiya\\w*|pannala|nahi|nahin|nhi|mat)(?![a-z]))( it| karo| kar do| please)?|go ahead|yes|haan",
  'सही है|ठीक है|हाँ|हां',
  'சரி|ஆம்',
);
const NO_START =
  /^(?:no(?! cash)|nope|nah|nahi|nahin|nhi|nai|na|wrong|incorrect|galat|not (?:correct|right|ok|this)|illa|illai)(?![a-z])|^(?:नहीं|नही|ना|गलत|ग़लत)(?![\p{L}\p{M}])|^(?:இல்லை|இல்ல|தவறு|வேண்டாம்)/u;
const NO_ANY = rx(
  "not correct|not right|isn't (correct|right)|incorrect|wrong|sahi nahi|theek nahi|thik nahi|galat",
  'सही नहीं|ठीक नहीं|गलत|ग़लत',
  'சரியில்ல|சரி இல்ல|தவறு',
);
const BUT = rx('but|lekin|magar|(?<!ghar )par|except|however|only', 'लेकिन|मगर|(?<!घर )पर', 'ஆனால்|ஆனா');

const STOP_EXACT =
  /^(?:(?:please|pls|plz|kindly|just|i said)\s+)?(?:stop|unsubscribe|opt[ -]?out|stop ?all|stop it|स्टॉप|रुको|बंद करो|बंद कीजिए|बंद करें|ஸ்டாப்|நிறுத்து|நிறுத்துங்கள்|நிறுத்தவும்|நிறுத்துங்க)(?:[\s!.,]+(?:stop|please|pls|plz|now|it|this|karo|kar do|kardo|करो|करें))*[\s!.]*$|^stop\s*[.!,;:-]/u;
const MSG =
  'messages?|messaging|msgs?|msg karna|sandesh|se[iy][dt]h+i(?!ru|tt)[a-z]*|texts?|texting|sms|whatsapp|contacting|pinging|spam|spamming|मैसेज|संदेश|मेसेज|மெசேஜ்|செய்தி|மெசேஜ|thagaval[a-z]*|தகவல';
/** "I don't know what this message is" has a "don't" and a "message", but is no request to stop. */
const NO_STOP =
  'know|knew|remember|recall|understand|see|saw|gets?|got|have|mind|forget|delete|receive|received|read|use|think|find|recogni[sz]e';
const OFF = 'band(?! (?:hai|tha|thi|ho|hota|rah|rehta))'; // "phone band hai": switched off
const STOP_MSG = new RegExp(
  [
    `(?:stop(?! (?:at|by|near|in))|(?:dont|don't|do not|never)(?! (?:${NO_STOP})(?![a-z]))|no (?:more|further|additional)|quit|${OFF}|unsubscribe|remove me|बंद|मत|न करें)(?![a-z\\p{M}])[^.!?]{0,24}(?:${MSG})`,
    `mat [a-z]+ (?:koi )?(?:${MSG})(?! (?:kar|kij|bhej))`, // "mat bhejo message", but not "call mat karo, message karo"
    `(?:${MSG}|contact)[^.!?]{0,24}(?:(?<![a-z])(?:${OFF}|mat(?! bh(?:oo|u)l)|stop|niru[td]h+[a-z]*|na (?:kar|bhej|aa?y|aana)\\w*|nahi chahiye|(?:anup+a|pann?a|poda)[dt]h?[eiy]+\\w*|(?:vara|anup+a|pann?a)k? ?k?koo?[dt]a[dt]h?u|(?:anup+a|pann?a) (?:vend?aa?m|venaa?m))(?![a-z])|बंद|मत|न (?:करें|कीजिए|भेजें|भेजिए)|नहीं चाहिए|भेजने की (?:आवश्यकता|ज़रूरत|जरूरत) नहीं|வேண்டாம்|வேணாம்|அனுப்பாத|பண்ணாதீ|பண்ணாதே|போடாதீ|(?:வர|அனுப்ப|பண்ண)(?:க்)? ?கூடாது|நிறுத்து)`,
    "(?:don't|dont|do not|never|stop) contact(?:ing)? me|(?:contact|sampark) (?:mat|na(?= ?k))|anup+aamal iruk\\w*|messaging se hata|संपर्क (?:मत|न)(?![\\p{L}\\p{M}])|தொடர்பு கொள்ளாதீ",
  ].join('|'),
  'u',
);
/** "Don't message, call me" wants another way, not silence. */
const CALL_INSTEAD = rx(
  "(?<!(don't|dont|not|never|stop|mat) )(call|phone|fon) (me|karo|karna|karein|kar do|kar lo|kijiye|kariye|pannunga)(?! (or|and|mat|nahi))",
  '(कॉल|फोन|फ़ोन) (करो|करना|करें|कीजिए|कर दो|कर लो)',
  '(கால்|போன்|call|phone) பண்ணுங்க',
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
  'discounts?|\\d+ ?% ?(off|kam)?|percent off|coupons?|cash ?back|promo( code)?|voucher|free (delivery|shipping)|kam (kar|karo|kardo|kijiye)|(reduce|lower|less) (the )?(price|amount|rate)|less (kar|karo)|(price|amount|rate|cost)( \\w+){0,7} (reduced|lowered|less)|offers?|concession|sasta|thallu[bp]adi|\\d+( ?(rs|rupees?|rupa[iy]\\w*|rubai|bucks))?( \\w+)? (off|less|kam(mi)?|kuraic\\w*)|(some|little|kuch|thoda|konjam)( money| paisa| amount)? (off|kam(mi)?|less)|(money|amount) off|off (kar|karo|karwa|do|de|dedo|kudu)\\w*|kammi pann\\w*|chh?(oo|u)t (d[eio]|mil)\\w*|(thodi|kuch|koi) chh?(oo|u)t(?! g[ae]y)|riya+y[ae]t|salugai\\w*|vilai ?k?kurai\\w*',
  'छूट|रियायत|डिस्काउंट|कूपन|कैशबैक|(दाम|कीमत|पैसे) कम|\\d+ ?(रुपये|रुपए|रु)? ?कम|कम कर(वा)? (दो|दें|दीजिए|दीजिएगा|सकते)|मुफ्त|मुफ़्त',
  'தள்ளுபடி|\\d+ ?(ரூபா[\\p{L}\\p{M}]* )?(குறை|கம்மி)|கம்மி பண்|குறைச்சு|டிஸ்கவுண்ட்|கூப்பன்|சலுகை|விலை ?(க்)?(யை(க்)? )?குறை|இலவச|கேஷ்பேக்',
);
const MONEY_BACK = rx(
  'refunds?|compensation|compensate|(give|send|return) (me )?my money( back)?|money( \\w+){0,3} (back|returned)|(pais[ae]|panam|kaasu)( \\w+){0,2} (wapas|vapas|wapis|waapas|return|thirumba|thirumbi)',
  'रिफंड|रिफ़ंड|पैस[ाे] ([\\p{L}\\p{M}]+ ){0,2}वापस|मुआवज़ा|मुआवजा',
  'ரீஃபண்ட்|ரீபண்ட்|(பணம்|பணத்தை|பணத்த|காசு|காசை) ([\\p{L}\\p{M}]+ ){0,2}(திரும்ப|திருப்பி|வாபஸ்|ரிட்டர்ன்)',
);
const PROMISE = new RegExp(`${DISCOUNT.source}|${MONEY_BACK.source}`, 'u'); // what nobody may promise
const NOT_A_BOT = rx(
  '(real|actual|live|human) ((customer|service|care|support) ){0,3}(person|human|representative|agent|executive|employee)|(not|no|without) ((want|wish|like) to )?((talk|speak|chat|communicate)\\w* )?((to|with) )?(a |an )?((ro|chat)?bot|machine)',
);
const HUMAN = rx(
  'human|real person|representative|(talk|speak|connect|baat).{0,18}(someone(?! (at|in|from) (home|my|the family))|person|agent|manager|team|support|executive)|customer (care|support|service)|supervisor|manager( se)?|(collect|pick ?up)( it| this| my parcel| the parcel| myself)* (from|at) (your|the) (office|hub|warehouse|branch|centre|center)|(employees?|staff)(?! (has |had )?(not|never|came|did))|call ?back|(agent|officer|someone|somebody)( \\w+){0,3} (call|phone|speak|talk)|speak (directly )?to me|(not|no) (a |with a |with |to )?((ro|chat)?bot|machine)|((ro|chat)?bot|machine)( \\w+){0,3} (nahi|nahin|nhi|vend?aa?m|venaa?m)|real (aal|aadmi|human)|karmch?aa?ri(?! (ne|nahi\\w*|na|aay[ae]|aaya))|insaan|p(r|ra)thi?nidhi\\w*|pratinidhi|oo?zhiyar\\w*(?! (var|vand|van[dt]h)\\w*)|(asli|vaastavik|vastavik) (vyakti|aadmi|insaan)|kisi (aadmi |insaan )?se baat|(please |pls |can you |kindly )?call me( back| now| please)?|give me a call|(mujhe )?(call|phone|fon) (karo|kijiye|kariye|kar lo|kardo|kar do)|pesanum',
  'इंसान|(असली|वास्तविक) (व्यक्ति|आदमी)|कर्मचारी(?! (ने|नहीं|न|आया|आए))|प्रतिनिधि|स्टाफ|(बॉट|मशीन) (से|को|पर) ([\\p{L}\\p{M}]+ ){0,2}नहीं|मैनेजर|किसी से बात|कस्टमर केयर|(मुझे )?(कॉल|फोन|फ़ोन) (करो|करें|कीजिए|कर दो)',
  'மேலாள|மேனேஜர்|பேச வேண்டும்|பேசணும்|(கால்|போன்|call|phone) பண்ணுங்க|ஊழியர(?![\\p{L}\\p{M}]* (வர|வந்த|அழை))|employee|ஆளே? கூப்பிட|(கால்|போன்|call|phone) (பண்ணட்டும்|பண்ண(ச்)? சொல்)|((chat ?)?bot|பாட்) (வேண்டாம்|வேணாம்)|அழைக்கவும்(?! இல்ல)|அழையுங்கள்|மனித|பிரதிநிதி|பணியாளர[\\p{L}\\p{M}]*( ஒருவ[\\p{L}\\p{M}]*)? பேச|பணியாளரிடம்',
);
const CALL_FIRST = rx(
  '(call|phone|ring)( me| karke| kar ke| karna| up)?( once)? (before|when|prior|pehle)|(aane|delivery|ane) se pehle (call|phone)|pehle (call|phone)|(call|phone) kar ?ke (aana|aao|aaye|ana)|(call|phone|ring)( me)? (once|after|as soon as) (you|u) (come|reach|arrive|are)|(pahu?n?ch|aa)( ?kar| ?ke|ne par) (call|phone)|van(dh|th)(adh?um|avudan|aa) (call|phone)',
  '(आने|डिलीवरी) से पहले (कॉल|फोन|फ़ोन)|(कॉल|फोन|फ़ोन) करके|(पहुँच|पहुंच|आ)( ?कर|ने पर) (कॉल|फोन|फ़ोन)',
  'வருவதற்கு முன்|வர்றதுக்கு முன்|வந்த(தும்|வுடன்|ா) (call|phone|கால்|போன்|ஃபோன்)',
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
  "(never|didn't|didnt|did not|haven't|havent|have not|not|dont remember|don't remember) (even )?(placed?|plac\\w+|(made|make)(?= ([a-z]+ ){0,3}(order|purchase|booking))|order\\w*|book\\w*|buy|bought)( (any|this|an|the))?( order)?|not (my order|mine|my parcel|for me)|(this|it) (is not|isn't|isnt|not) (my order|mine|my parcel)|no such order|unknown order|(order|mangaya|mangwaya|mangvaya|book) ((maine|humne|to|toh|hamne) )?(hi )?(nahi|nahin|nhi|nai) (kiy[ae]|kia|kari|karaya|tha|diya|ki)|(nahi|nahin|nhi) (mang(aa?|wa|va)y[ae]|order kiya)|mang(aa?|wa|va)y[ae] (hi )?(nahi|nahin|nhi)|mera order nahi|(order|book) pann?a(la|lai|leye|ve ?illa\\w*|vum ?illa\\w*|dh?u ?illa\\w*|( \\w+){0,2} illa\\w*|villai?)|(order|book|munpadhivu)(-?um)? se[iy]+a ?vill?a\\w*|(order|book) (seydh?u|seidhu)?(adhu)? ?illa\\w*|(idhu |ithu )?en(noda|nudaiya|oda)? (order|parcel) (kidaiyadhu|illa\\w*)|(nobody|no ?one|none)( \\w+){0,4} (ordered|order|did|has|placed)|kisi ne (bhi )?(order )?(nahi|nahin|nhi)",
  'ऑर्डर (मैंने )?(ही )?(नहीं|नही) (किया|किए|किये|दिया|की)|(नहीं|नही) (म[ंँ]ग(वा|ा)(या|ए|ये)|ऑर्डर किया)|म[ंँ]ग(वा|ा)(या|ए|ये) (ही )?(नहीं|नही)|मेरा ऑर्डर (नहीं|नही)|(यह|ये) मेरा (नहीं|नही)|किसी ने (भी )?(ऑर्डर )?(नहीं|नही)',
  '(ஆர்டர்|முன்பதிவு) செய்த(தில்ல|து இல்ல)|முன்பதிவு செய்யவில்ல|ஆர்டர் என்னால் செய்யப்படவில்ல|ஆர்டர் ((செய்ய|பண்ண|போட)(வே|வும்) ?இல்ல|(செய்யா|பண்ணா|போடா)த |செய்யவில்லை|செய்யல|பண்ணல|பண்ணவில்லை|போடல|போடவில்லை|கொடுக்கவில்லை)|(என்னுடைய|என்னோட|என்) (ஆர்டர்|order|பார்சல்|parcel) (இல்ல|கிடையா)|(எதையும்|எதுவும்|ஒன்றும்) (வாங்கவே இல்ல|வாங்கவில்ல|வாங்கல)|யாரும் (ஆர்டர் )?(செய்யவில்ல|செய்யல|பண்ணல|பண்ணவில்ல)',
);
const RETURN = rx(
  '(to )?be (returned|sent back)|return (it|this|the|my|order|parcel|karo|kar|kardo|please|pls|back|to)|want to return|^return[.! ]*$|for (a )?return|(please )?return( kar do| karo| it)?$|(send|take|ship|bhej)( \\w+)? back|rto|(wapas|vapas|wapis|waapas|vaapas)(?! (aa|aau|aaunga|aaungi|aata|aane|aake|aana|mil|call|se))( le jao| kar do| karo| bhej do| le lo)?|thirupi|thiruppi|thirumba (anup+|edu|koduth)\\w*',
  'वापस(?! (आ|आऊँगा|आऊंगा|आने|मिल))|लौटा|रिटर्न',
  'திருப்பி|ரிட்டர்ன்|திரும்ப (அனுப்ப|எடுத்து)',
);
const REFUSE = rx(
  "(don't|dont|do not|didn't|not|no longer|never) (really )?(want|need|wanted|require|interested|accept)( it| this)?|not interested|not to (accept|take|receive|keep)|no longer (want|need)|no need|not (required|needed)|(won't|wont|will not) (be )?(tak|accept|receiv|collect)\\w*|deliver(y)? (try )?(pann?a|seyya)[dt]h?[eiy]+\\w*|cancel\\w*|reject|refuse\\w*|keep it|(nahi|nahin|nhi|nai) (chahiye|chaiye|chahie|chaheye|mangta|lena|lunga|lungi|leni)|(chahiye|lena) (hi )?(nahi|nahin|nhi)|mat (bhejo|bhejna|lao|laana|lana)|zaroorat nahi|vend?aa?m|venaa?m",
  '(नहीं|नही) (चाहिए|लेना|लूँगा|लूंगा|लूँगी|लूंगी)|रद्द|कैंसिल|कैंसल|मत (भेजो|भेजिए|लाओ|भेजना)|ज़रूरत नहीं|जरूरत नहीं',
  'வேண்டாம்|வேணாம்|(டெலிவரி|delivery|deliver) (பண்ணாதீ|செய்யாதீ)|ரத்து|கேன்சல்|தேவையில்ல|தேவை இல்ல',
);
/** "No need to ask again", "don't change it": a no to something else than the parcel. */
const NO_NEED_TO = rx(
  "(don't|dont|do not|didn't) want to (chat|talk|speak|text|type|reply|deal|discuss)( \\w+){0,3}|(?!deliver|try|return)\\w+ panna ?(vend?aa?m|venaa?m)|(no need|not necessary|don't need|dont need|needn't) to (ask|change|call|update|repeat|share|give|tell|worry)|(p(oo|u)chh?ne|badalne|karne|batane|dene) ki (zaroorat|zarurat|jarurat|jaroorat) (nahi|nahin|nhi)|(cod|cash on delivery|cash) (nahi|nahin|nhi) (chahiye|karna|dena)|(cod|cash|maath?t?ha?|maatra|kekka|call panna|phone panna|solla|pesa|(chat ?)?bot|reply|message|msg|sms) ?(vend?aa?m|venaa?m|theva ?illa)",
  '(पूछने|बदलने|करने|बताने|देने|दोहराने) की (ज़रूरत|जरूरत|आवश्यकता) (नहीं|नही)',
  '(மாத்த|மாற்ற|கேக்க|கேட்க|கால் பண்ண|போன் பண்ண|சொல்ல|கவலைப்பட|பேச|சாட் பண்ண|cod|cash|கேஷ்|(chat ?)?bot|பாட்|ரிப்ளை|மெசேஜ்) ?(வேண்டாம்|வேணாம்|தேவையில்ல|தேவை இல்ல)',
);
const NOT_CANCEL = rx(
  "(don't|dont|do not|not|never|why|kyun|kyu|who) (want to |did you |you )?(cancel\\w*|return\\w*|reject|send back|send it back)|(cancel|return|wapas|vapas) (mat|nahi|na|kyun|kyu)( kar\\w*)?|mat (cancel|return)|didn't (cancel|refuse|reject)|(did not|never) (cancel|refuse|reject)\\w*|refuse nahi|mana nahi|cancel nahi",
  '(रद्द|कैंसिल|वापस|कैंसल) (मत|नहीं|न)|मना नहीं',
  '(ரத்து|கேன்சல்) (செய்யாதீ|பண்ணாதீ|செய்ய வேண்டாம்|பண்ண வேண்டாம்|வேண்டாம்)|திருப்பி அனுப்பாதீ|திருப்பி அனுப்ப வேண்டாம்|மறுக்கவில்ல',
);
// "bhai" alone is how people address the agent, so it only counts with "ne" ("bhai ne order kiya").
const GAP = "(?:(?!nahi|nahin|nhi|not|n't|never|नहीं|நான்|இல்ல|வில்ல|பண்ணல|செய்யல).){0,24}?";
const FAMILY = rx(
  `(brother|sister|wife|husband|son|daughter|mother|father|mom|mum|dad|roommate|friend|family member|en (paiyan|ponnu|anna|akka|thambi|thangachi|amma|appa|manaivi|kanavar|veetu ?kaarar)|(bhai|bhaiya|behen|didi|beta|beti|patni|pati|papa|mummy|maa|biwi|gharwal\\w*) ne)${GAP}(order\\w*|bought|mangaya|mangwaya|placed it|did)(?! (nahi|nhi|not))|(i )?(remember|recall)( now)?|yaad aa gaya|(bhai|bhaiya|behen|didi|beta|beti|patni|pati|papa|mummy|maa|biwi|wife|husband|brother|sister|son|daughter) (ka|ki|oda|odadhu) (order|parcel)(?! (nahi|nhi|illa))|(kudumba\\w*|veet+il)( \\w+){0,2} (oruvar|veroruvar|matroruvar)\\w*|(order|parcel) en (paiyan|ponnu|anna|akka|thambi|thangachi|amma|appa|manaivi|kanavar|magan|magal)\\w* (sei|sey|pann|pot)\\w*`,
  `(भाई|बहन|पत्नी|पति|बेटे|बेटी|पापा|मम्मी|माँ|पिताजी|दीदी|घरवालों) (ने${GAP}(ऑर्डर|मंगाया|मँगाया|मंगवाया)|(का|की) (पार्सल|ऑर्डर|parcel|order))(?! नहीं)|(परिवार|घर) के ([\\p{L}\\p{M}]+ ){0,2}सदस्य ने|याद आ`,
  `(அண்ணன்|தம்பி|அக்கா|தங்கை|மனைவி|கணவர்|மகன்|மகள்|அம்மா|அப்பா)(${GAP}ஆர்டர்(?! (செய்யவில்ல|செய்யல|பண்ணல))| (போட்ட|பண்ணது|பண்ணாங்க|பண்ணின|வாங்கின))|(குடும்பத்த|வீட்டி)[\\p{L}\\p{M}]*( உள்ள)? (வேறு )?(ஒருவர|வேறொருவர|மற்றொருவர)`,
);

const ORDERED_ONLINE = /order(?:ed)?(?: this| it)? online|online (?:order(?:ed|ing)?|shopping|mangaya|store|site)/gu;
const PAY = rx(
  'upi|gpay|g pay|google pay|phone ?pe|paytm|bhim|net ?banking|(credit|debit)( card)?|(by|via|with|through|se) card|card (se|payment)|pre ?paid|online|payment link|pay(ment)? (now|link)|link (bhej\\w*|send|do|de do|please|pls)|send (me )?(a |the )?(payment |upi )?link|qr( code)?|digital(ly)?',
  'ऑनलाइन|यूपीआई|यू पी आई|लिंक|गूगल पे|फोनपे|पेटीएम|कार्ड|प्रीपेड',
  'ஆன்லைன|இணைய ?வழி|இணையம் (வழி|மூல)|யுபிஐ|லிங்க்|ஜிபே|கூகுள் பே|போன்பே|பேடிஎம்|கார்டு|ப்ரீபெய்ட்',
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
  '(பணம்|பேமெண்ட்) (கட்டி|செலுத்தி|செலுத்திவிட்ட|பண்ணிட்ட)(?!ய? ?(பிறகு|பின்)|ப் பெ)|ஏற்கனவே (செலுத்த|கட்டி|பணம்)',
);
const DELIVERED = rx(
  "(already|have|has|i've|been|got) (been )?(received|delivered|got it|got the)|(received|got) (it|the (order|parcel|package)|my (order|parcel|package)) (already|yesterday|today)|(mil|deliver ho|aa) (ga?y[ae]|ga?yi|chuk[aei])( hai| hain)?|(received|got) (the|my) (?!message|msg|call|link|otp|sms|money|cash|refund)\\w+ (already|yesterday|today|last|this)|(k[ei]d(ai|a)ch|vand?th?|vandh)[iu]?([dr]u|[dr]i)?ch[ui]|(k[ei]d(ai|a)ch|vandh|vanth)aachu|receiv(ed?|ing) (kar (li|di|chuk)\\w*|kiya|ho (gaya|chuka)|pann?i[dt]*[ae][nm]\\w*)|(parcel|order|package) (is |was |has been |already )?received|(parcel|order|package|it) has (already )?(reached|arrived)( me)?|deliver(y|ed)? pann?i[dt]+aa?n?ga|(parcel|order|package) (is |was |got |has been )?(already )?delivered(?=[.,!]|$| (already|yesterday|today|thank))|vaang?i[dt]+[ae][nm]|prapt (ho|kar) (gay|chuk|li)\\w*|kidai(t|th)?(th|dh)u ?vitta\\w*|pet+h?ru ?(kk?onde|vitt)\\w*|vandhu ?s[ae][ri]n[dt]hu\\w*",

  '(मिल|डिलीवर हो|प्राप्त हो|प्राप्त कर) (गया|गए|गये|गई|चुका|चुके|चुकी|लिया|ली)|रिसीव (कर लिया|हो गया|किया)',
  'பெற்றுக்கொண்டே|பெற்றுவிட்டே|(கிடைத்து|வந்து|சேர்ந்து|டெலிவரி ஆகி) ?(விட்ட|ட்ட|டுச்சு|ருச்சு)|(கிடைச்ச?|வந்த?)[ிு]?(டுச்சு|ருச்சு|ாச்சு)|வாங்கி(க்கி)?ட்டே|(பார்சல்|ஆர்டர்)[\\p{L}\\p{M}]* எடுத்து?ட்டே|ஏற்கனவே (கிடைத்த|வந்த)',
);
const WRONG_NUMBER = rx(
  "wrong (phone |mobile )?(number|no|person|contact)|number (does not|doesn't) belong to|not (acquainted|familiar) with (the|this|that|your)|(number|nambar)( \\w+){0,4} (customer|vyakti|person)( ka| ke)? (nahi|nahin|nhi)|unse parichit nah\\w*|thavaraa?na (enn?|number|nambar)|not (the|that) (right )?person|not (the |this )?(customer|their|his|her)('?s)? (phone |mobile )?number|(don't|dont|do not) know (this|the|that) (person|customer|lady|man|name)|(galat|wrong|thapp?u|thapp?aa?na|raang) (number|no|nambar|contact|insaan|aadmi)|number (shayad )?(galat|thapp?u)|(unko|unhe|unhen|inko|usko|isko)( bhi)? (nahi|nahin|nhi) jaan\\w*|(is|iss|us) naam (ka|ki|ke) (koi|kisi|insaan|aadmi|bande)|no ?(one|body) (by|with|of) (this|that) name|(indha|andha) (customer|person|aal|name)( \\w+)? theriya\\w*|naan (andha |unga |indha )?(customer|person|aal) (kidaiyadhu|illa)|(customer|person|aal) naan illa|" +
    '(is|iss|us|uss|in|un) (person|insaan|aadmi|bande|customer|naam)( ko| ka| ke)?( \\w+)? (nahi|nahin|nhi) jaan\\w*|(avang?a|avar|ivang?a|ivar)(la|a|ai)? (yaaru\\w* )?(enakku |enaku )?theriya\\w*|(perunar|nabar|customer|person|vaa?[dt]ik+aiyaa?lar)(ai|a)?( \\w+){0,2} (ariye+n|ariya ?maatt?en|therin[dt]h?avar (alla|illai)|arimugam (alla|illai)|naan alla)|[td]h?avaraa?na thodarbu|thavaru[td]h?al\\w*( \\w+){0,2} (enn?|number|nambar)\\w* (sei[td]h?i|message|msg)',
  '(गलत|ग़लत) (नंबर|नम्बर|व्यक्ति)|(नंबर|नम्बर) ([\\p{L}\\p{M}]+ ){0,2}(व्यक्ति|ग्राहक|कस्टमर) का नहीं|(नंबर|नम्बर) (शायद )?(गलत|ग़लत)|(व्यक्ति|ग्राहक|कस्टमर) का (नंबर|नम्बर) नहीं|(उन्हें|उनको|इन्हें) नहीं जानत[\\p{L}\\p{M}]*|रॉन्ग नंबर|(इस|उस) नाम (का|की|के) (कोई|किसी|व्यक्ति|इंसान|आदमी)|(इस|उस|इन|उन) (व्यक्ति|इंसान|आदमी|ग्राहक|नाम)( को| का| के)?( [\\p{L}\\p{M}]+)? नहीं जानत[\\p{L}\\p{M}]*',
  '(தவறான|தப்பான|ராங்|ராங்கு) (நம்பர|எண்)|எண் தவறாக|(வாடிக்கையாளரை|நபரை)(த்)? (எனக்கு(த்)? )?தெரியாது|நபர் எனக்கு(த்)? தெரியாதவர|(வாடிக்கையாளர்|நபர்) (நான் )?அல்ல|நான் (அந்த |இந்த |உங்க )?(கஸ்டமர்|வாடிக்கையாளர்|ஆள்|நபர்) இல்ல|கஸ்டமர் யார[\\p{L}\\p{M}]* தெரிய|(நம்பர்|எண்) (தவறு|தப்பு)|(அவங்க|அவர்|இவங்க|இவர்) யார[\\p{L}\\p{M}]*( எனக்கு)? தெரிய',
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
  "(time|samay|neram) (dijiye|dijie|de do|dedo|dena|dein|kudunga|kodunga|kudungal|thaanga|tharunga)|(?<!will |'ll |ll |can |to |am )wait(?! (for|at|panr\\w*|pannuren|pannuven|kar (rah|lu)\\w*|karunga|karungi))|hold on|hang on|(one|1|a) (min|minute|sec|second|moment)|give me (some |a little |little )?time(?! slot)|let me (just |first )?(check|ask|think|see|confirm|talk|discuss|speak|verify)|(will|i'll|ill|shall) (just )?(check|confirm|let (you|u) know|get back|think|inform (you|u)|tell (you|u)|update (you|u)|ask)|tell me (first|one thing|something)|first tell me|not sure|not (yet )?(decided|deciding|confirming|confirmed)|(can't|cannot|can not) decide|decide (later|nahi|nahin|nhi|pannala)|(i|we|i'll|will) (will )?(reply|message|msg|respond|revert|write)( to)?( you| u)? (back|later|again|soon|after|once|when|in)|need to (check|ask|think|confirm|discuss|talk)|have to (check|ask|think)|(must|should|unable to|not able to) (first )?(check|ask|think|speak|talk|discuss|consult|confirm|decide|say)|think about it|ruk(o|iye|iyega|na|jao| jao| ja| jaiye)|ek (min|minute|mint|sec|second)|(faisla|nirnay|decision|mudivu|decide)( \\w+)? (nahi|nahin|nhi|sey+a ?vill?a\\w*|sei+ya ?vill?a\\w*|panna ?(la|lai|villai))|soch(ke|kar|na|ne| ke| kar| raha| rahi| ra| rhi| lu| loon| lun| leta| leti)|p(oo|u)chh?(ke|kar|na|ta|ti| ke| kar| lu| loon| lun| leta| leti| ta| ti)|bata(ta|ti|unga|ungi|oonga|oongi| dunga| dungi| deta| deti)|(?<!se )pehle (ye |yeh |mujhe )?(batao|bataiye|bataye|bolo|boliye|bata(?! de))|confirm (karta|karti|karunga|karungi|karke)|(reply|message|msg|jawab) (kar|d)(ta|ti|unga|ungi|oonga|oongi)|baat kar ?ke|(ghar ?wal\\w*|ghar (me|mein|pe|par)|family|wife|husband|papa|mummy|pati|biwi) se baat|irunga|porunga|kettu(tu|ttu)?|pesi ?t+u|(reply|message|msg) pann?u?re+n|ippo\\w* solla mudiya\\w*|(solren|solluren|solreen|sollren)|yosi\\w*|(mudhalla|mudhala|modhalla) sollu\\w*|kalan[dt]h?u? ?(pes|aalos)\\w*|aalosan?\\w*|aalosi(th|dh|t)\\w*|(pinnar|piragu|pin)( \\w+){0,2} (ezhu[td]h?|therivi|pa[td]h?il|ba[td]h?il|sol)\\w*|mudivu( \\w+)? (iyal|mudiya)\\w*|ketta (pinbu|piragu|pin)|kaa?[td]h?iru\\w*|avaka+sam (ali|kod|kud|tha)\\w*",
  '(समय|टाइम|वक़्त|वक्त) (दीजिए|दें|दो|दे दो)|रुक(ो|िए|िये|ें|ना| जा| जाइए| जाओ)|एक (मिनट|सेकंड|सेकेंड)|सोच(कर|के|ना|ने| कर| के| रह[ाी]| लूँ| लूं| लेत[ाी])|पूछ(कर|के|ना|ने|त[ाी]| कर| के| लूँ| लूं| लेत[ाी])|बता(ता|ती|ऊँगा|ऊंगा|ऊँगी|ऊंगी| दूँगा| दूंगा| दूँगी| दूंगी)|(?<!से )पहले (ये |यह |मुझे )?(बताइए|बताइये|बताओ|बता(?! दे))|पक्का नहीं|(?<!पता )(?<!पते )(तय|फैसला|फ़ैसला|डिसाइड) नहीं|बात कर ?के|(जवाब|मैसेज|रिप्लाई) (कर|द)(ता|ती|ूँगा|ूंगा|ूँगी|ूंगी)',
  '(நேரம்|டைம்|அவகாசம்) (கொடு|குடு|தா|அளி)|ஆலோசி|இருங்க|பொறுங்க|நில்லுங்க|வெயிட் பண்ணுங்க|கேட்டு|கேட்கணும்|கேக்கணும்|யோசி|சொல்றேன்|சொல்கிறேன்|சொல்லுறேன்|சொல்லுவேன்|(முதல்ல|முதலில்) சொல்லு|உறுதியா(க)? (தெரிய|இல்ல|சொல்ல)|முடிவு (பண்ணல|பண்ண முடிய|எடுக்க)|பேசிட்டு|பேசிவிட்டு|(மெசேஜ்|ரிப்ளை) பண்(றேன்|ணுறேன்|ணுவேன்)|இப்போ(து|தைக்கு)? சொல்ல முடிய',
);
const LATER = rx(
  'later|baad me(in)?|baad me|not now|abhi (nahi|nahin|nhi|mat)|some other (day|time)|another (day|time)|different (day|time|slot)|change (the )?(day|date|time|slot)|reschedule|postpone|busy|kisi aur din',
  'बाद में|अभी (नहीं|मत)|फिर कभी|किसी और दिन|व्यस्त',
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
  '(same|existing|current|old|given) (address|addr|pin ?code|location)|address (is |was |hai )?(still )?(the )?(same|correct|right|fine|ok|sahi|theek|thik)( hai)?|(correct|right) address|(wahi|vahi|same|purana|adhe|adhu) (address|pata|mugavari)|(address|pata)( abhi| bhi| toh?| still){0,2} (wahi|vahi|sahi|theek|thik|same)( hai)?',
  '(पता|एड्रेस) (सही|ठीक|वही)|वही (पता|एड्रेस)',
  '(முகவரி|அட்ரஸ்) (சரி|அதே)|அதே (முகவரி|அட்ரஸ்)|பழைய முகவரி',
);
/** "The address in the order", "you already have it": two things at most six words apart, in either order. */
const together = (one: string, other: string, gap = 6) => {
  const between = `[\\p{L}\\p{M}]*[ ,-]+(?:[\\p{L}\\p{M}\\p{N}'-]+[ ,]+){0,${gap}}?`;
  return `(?<![\\p{L}\\p{M}])(?:(?:${one})${between}(?:${other})|(?:${other})${between}(?:${one}))`;
};
// Hindi "pata" is "address", but "nahi pata" is "I don't know".
const ADDRESS =
  'address|addr(?![a-z])|(?:mer[aei]|poora|pura|apna|jo) pata(?![a-z])|mugavari|(?<!नहीं )पता(?!\\p{L}| नहीं(?! बदल)| चल| कर)|पते|एड्रेस|अड्रेस|முகவரி|அட்ரஸ்';
const GIVEN =
  'order|file(?![a-z])|record|system|account|app(?![a-z])|parcel|package|profile|already|you have|unga side|provided|mentioned|registered|saved|usual|pehle se|pehle hi|a+pke paas|unga ?kitta|munnadiye|ऑर्डर|आर्डर|पार्सल|सिस्टम|रिकॉर्ड|अकाउंट|सेव|पहले से|पहले ही|पहले जैसा|आपके पास|दर्ज|ஆர்டர்|பார்சல்|சிஸ்டம்|ஏற்கனவே|உங்ககிட்ட|உங்களிட|முன்னாடியே';
const GIVEN_ADDRESS = new RegExp(together(ADDRESS, GIVEN).normalize('NFC'), 'u');
/** Our question was about the address, so "it is in the order" needs no word for it. */
const IN_ORDER = rx(
  '(in|on|from|check|see|use|with|against) (the |my |your |this )*(order|file|record|system|app|account)|order(-?la| la| mein| me| main| wal[aie]| details| time| pod\\w*| pann\\w*)|(when|while) (i )?(was )?(placing|order\\w*)|already|usual|pehle (se|hi|bhi|diya|de)',
  '(ऑर्डर|आर्डर) (में|से|वाल[ाेी])|पहले (से|ही)',
  'ஆர்டர்(ல|ில|லயே|லேயே)|ஆர்டர் (போட|பண்ண|விவர|தகவல)|சிஸ்டம்ல|சிஸ்டத்தில|ஏற்கனவே',
);
const NOT_CHANGED = [
  "(?:not|never|n't|no|koi|kuch|illa|illai|कोई|कुछ|नहीं)[ ]+(?:chang|badl|shift|moved|बदल)|unchanged",
  '(?:chang|badal|badl|update|new|naya|pudhusa|बदल|चेंज|नया)[\\p{L}\\p{M}]*(?: (?:karne|karna|jaisa|ko|kuch|hua|panna|edhuvum|कुछ|करने|जैसा)){0,3} (?:nahi|nahin|nhi|mat|na(?![a-z])|illa|aagala|pannala|vend?am|venam|नहीं|मत)',
  'maarala|maaravilla|maathala|மாறல|மாறவே இல்ல|மாறவில்ல|மாற்றமும் (?:இல்ல|செய்ய|பண்ண)|அப்படியே|மாற்ற வேண்டாம்|மாத்த வே(?:ண்டா|ணா)ம்',
].join('|');
const UNCHANGED = new RegExp(
  `${together(ADDRESS, NOT_CHANGED, 5)}|(?<![a-z])(?:nothing|not|n't|never)(?: has| have)? (?:changed|shifted|moved)`.normalize('NFC'),
  'u',
);
/** What we have is wrong, there is another one ("my office address"), or they want to give us one. */
const ADDRESS_WRONG = rx(
  "wrong|incorrect|incomplete|not (the |my )?(right|correct|same)|(sahi|theek|thik|correct|same) (nahi|nahin|nhi|illa)|gh?alat|adhura|new|naya|nayi|pudh?u\\w*|puthu\\w*|different|another|other|alag|dusr[aei]|doosr[aei]|vera|veru|shifted|moved|shift (ho|kar)\\w*|chang(e|ed|ing)|badal\\w*|badl\\w*|(?<!already )updat\\w*|correct (it|the|my)|maari\\w*|maath?a?nu?m|thapp?u\\w*|thavar\\w*|(give|send|share|tell|note)( you| down| me| the| my| a| full)* (address|addr)|(office|work|shop|home|hostel|ghar|dukaa?n|village|gaon|mummy|papa|parents?|sister|brother|friend|relative|neighbou?r)('?s)?( ka| ke| wala| wale| oda)? (address|addr|pata|pate)",
  'गलत|ग़लत|(सही|ठीक) (नहीं|नही)|अधूरा|नया|नये|नए|दूसरा|दूसरे|अलग|बदल[\\p{L}\\p{M}]*|शिफ्ट|(ऑफिस|ऑफ़िस|घर|दुकान|गाँव|भाई|बहन|दोस्त|मम्मी|पापा)( का| के| वाला| वाले)? (पता|पते|एड्रेस)',
  'தப்ப|தவற|புது|புதிய|வேற|மாறிட|மாறி|மாத்த|மாற்ற|சரியில்ல|சரி இல்ல|(ஆபிஸ்|ஆபீஸ்|வீட்டு|கடை) (முகவரி|அட்ரஸ்)',
);
/** Said when we ask for the pincode and name the one in the order: it stays. */
const SAME_PIN = rx(
  'same|unchanged|no changes?|not chang(ed|ing)|correct|right|fine|okay|ok|sahi|theek|thik|wahi|vahi|yatha?avat|(badlaa?v|change|parivartan) (nahi|nahin|nhi|illa\\w*)|a(dh|th)(e|uve)\\w*|sari\\w*|seri\\w*|appadiye|maatram (\\w+ )?(illa\\w*|vend\\w*)',
  'सेम|वही|सही|ठीक|यथावत|(बदलाव|परिवर्तन|चेंज) नहीं',
  'அதே|அதுவே|சேம்|சரி(?! ?யி?ல்ல)|மாற்றம் ([\\p{L}\\p{M}]+ )?இல்ல|மாறவில்ல|மாறல',
);
const PIN_WRONG = rx(
  'wrong|incorrect|not (the )?(same|right|correct)|gh?alat|thapp?u\\w*|thavar\\w*|(sahi|theek|thik|sari|seri) (nahi|nahin|nhi|illa\\w*)',
  'गलत|ग़लत|(सही|ठीक) (नहीं|नही)',
  'தப்ப|தவற',
);
const ADDRESS_TOPIC = rx('address|addr|pata|location|shifted|moved house', 'पता|पते|एड्रेस|अड्रेस', 'முகவரி|அட்ரஸ்');
/** Answers to a question about the address: "I will send it when I am home", "ask my wife", "I don't have it here". */
const SEND_LATER = rx(
  "(will|'ll|ll|can|shall) (then |just )?(send|share|forward|give|message|text|update|find out|check|type)|(once|when|after) (i|i'm|im) (reach|get|go|return|come|am|free)|ask my|(wife|husband|mother|father|son|daughter|brother|sister) (has|knows|will)|(don't|dont|do not) have (it|them|the|those|any)( \\w+){0,4} (here|now|with me)|bhej(ta|ti|unga|ungi| dunga| dungi| deta| deti| denge)|bata (dunga|dungi)|se p(oo|u)ch\\w*|p(oo|u)chh? (lo|lijiye)|mere paas( \\w+){0,3} (nahi|nahin|nhi)|anupp?u?(ren|raen|ven)|send pann?(ren|uren|uven)|tharen|kitta (kelu|ask|pesu|pesi)\\w*|(details|address)( \\w+){0,2} illa|(am|i'm|im) (now |still )?(outside|out|travell?ing|driving|at work)|bahar (hoon|hu|hun|nikl\\w*)|veliya( dhaan)? iru\\w*",
  'भेज(ता|ती|ूँगा|ूंगा|ूँगी|ूंगी| दूँगा| दूंगा| दूँगी| दूंगी| देता| देती)|से पूछ [\\p{L}\\p{M}]+|(मेरे पास|हाथ में) ([\\p{L}\\p{M}]+ ){0,4}(नहीं|नही)|घर (पहुँच|पहुंच|जा)कर',
  'அனுப்புறேன்|அனுப்பறேன்|அனுப்புகிறேன்|அனுப்புவேன்|தர்றேன்|தரேன்|தருகிறேன்|மெசேஜ் பண்றேன்|(கையில்?|என்கிட்ட|என்னிடம்) ([\\p{L}\\p{M}]+ ){0,2}இல்ல|வெளிய(ே|ில)? (இருக்|போயிருக்)',
);
/** "Ask my wife, she knows the address": we cannot call her, but the desk can. */
const ASK_SOMEBODY = rx(
  "(?<!let me |will |'ll |i |to )(ask|call|contact|check with|talk (to|with)|speak (to|with)|confirm with) (my|the) (wife|husband|mother|father|mom|mum|dad|son|daughter|brother|sister|friend|person|family)|(call|ask|call and ask|contact) (her|him|them)|(wife|husband|biwi|pati|patni|mummy|papa|bhai|behen|un)( ?(se|ko|kitta|ta|-?a))( \\w+){0,3} (p(oo|u)chh?|baat|kelu|kettu|ketu|ask|pesu|pesi|contact|call)\\w*",
  '(पत्नी|पति|बीवी|मम्मी|पापा|भाई|बहन|बेटे|बेटी|उन)( ?(से|को))( [\\p{L}\\p{M}]+){0,3} (पूछ|बात कर|कॉल कर)[\\p{L}\\p{M}]* (लीजिए|लो|लीजिएगा|लें|लेना|के|दीजिए)',
  '(மனைவி|கணவ|வீட்டுக்கார|வைஃப்|அம்மா|அப்பா|அண்ணன்|தம்பி|அக்கா)[\\p{L}\\p{M}]*( [\\p{L}\\p{M}]+){0,2} (கேளுங்க|கேட்டா|கேட்டு|பேசுங்க)',
);
const DONT_KNOW = rx(
  "(don't|dont|do not|not|no) (even |really |actually |exactly )?(know|remember|recall|aware|sure|idea|clue)|unsure|forgot(ten)?|(pata|maloom|yaad|idea) (bhi |hi )?(nahi|nahin|nhi)|(nahi|nahin|nhi) (pata|maloom|yaad)|theriya(la|lai|dhu|thu|adhu|athu)|nyabagam (illa|varala)|marandh\\w*",
  '(पता|मालूम|याद|ज्ञात|जानकारी) (भी |ही )?(नहीं|नही)|(नहीं|नही) (पता|मालूम|याद|जानत[ाी])|भूल गय[ाी]',
  'தெரியா|தெரியல|தெரியவில்ல|ஞாபக[\\p{L}\\p{M}]* (இல்ல|வரல)|நினைவில்ல|மறந்து',
);
const PIN_OR_LANDMARK = rx('pin(-?um| ?codes?)?|landmarks?', 'पिन ?कोड|पिन|लैंडमार्क', 'பின்கோடு|பின்|லேண்ட்மார்க்|அடையாள');
const WHY = rx('why|(what|enna) reason|kyu|kyun|kyon|kisliye|yen|edhukku|ethukku', 'क्यों|क्यूँ|किसलिए', 'ஏன்|எதுக்கு|எதற்கு');
const NO_LANDMARK = rx(
  "(no|without|not any|don't have( a| any)?|dont have( a| any)?|there is no|there's no) (nearby )?landmarks?|landmark (nahi|nahin|nhi|nahi hai|none|na)|koi landmark nahi",
  '(कोई )?लैंडमार्क (नहीं|नही)|कोई (लैंडमार्क|निशानी) नहीं',
  '(லேண்ட்மார்க்|அடையாளம்) (இல்ல|எதுவும்)',
);

const Q_WHO = rx(
  "who (are|is) (you|this|u)|who you are|who('s| is)( this)? (messaging|texting|calling|writing|contacting)|who (has |had )?(messaged|texted|contacted|called me|written|sent (me )?this)|who's this|(which|kis|enna|endha) (company|courier)|yaar kitt?a irundh\\w*|sender( ka)? (naam|name)|kahan? se (bol|message|call)\\w*|(courier )?company lendha|yaar(u|unu|nu)? (message|msg|call|pesu)\\w*|(aap|tum|ye|yeh) kaun|kaun (ho|hai|bol|hain)|scam|fraud|otp|(are|r) (you|u) (a |an )?(bot|robot|human|real|ai)|is this (real|genuine|legit|a bot|spam)|yaaru( neenga)?|yaarid?a[mt] ?(irun[td]h?\\w*)|kis( ?ki)? (taraf|or|company) se|apna (parichay|naam)|how did you get my number",
  '(आप|तुम|यह|ये) कौन|कह(ाँ|ां) से (बोल|मैसेज)|किस(की)? (तरफ|ओर) से|अपना (परिचय|नाम)|किस कंपनी|कौन (हो|हैं|है|बोल)|फ्रॉड|धोखा',
  '(நீங்கள்|நீங்க) யார்|யார[்ு]? ?(நீங்க|இது|பேசு|மெசேஜ்)|யார்ன?்?னு தெரிய|எங்க(ே|ி)? ?இருந்து|(தங்கள்|உங்கள்) பெயர|எந்த(ப்)? (பார்சல|ஆர்டர)|மோசடி',
);
const Q_ITEM = rx(
  "what('s| is| was)? (in )?(it|this|the) ?(order|parcel|package|item|product|about|for)?|which (order|item|product|parcel|brand)|kaun ?sa (order|parcel|item|saman)|konsa (order|parcel|item)|kis ?ka (order|parcel|delivery|saman)|(kis|kaun ?se|konse) (order|parcel|item|cheez|delivery) (ke|ka|ki)|kya (order|saman|parcel|item|hai (ye|yeh|isme|parcel))|(isme|parcel me(in)?|order me(in)?) kya|(enna|endha|entha) (order|parcel|porul)[a-z-]*",
  'कौन ?सा (ऑर्डर|सामान|पार्सल)|किस (ऑर्डर|पार्सल|सामान|चीज़|चीज) (के|का|की)|क्या (ऑर्डर|सामान) है|(इसमें|पार्सल में|ऑर्डर में) क्या',
  '(என்ன|எந்த)(ப்|த்)? ?(ஆர்டர்|பொருள்|பார்சல்|டெலிவரி)',
);
const Q_AMOUNT = rx(
  'how much|what (amount|price)|(kitna|kitne|kitni)( paisa| paise| amount| dena| dene| hai| ka)?|total amount|cod amount|evvalavu|evlo',
  'कितना|कितने|कितनी',
  'எவ்வளவு|எவ்ளோ',
);
const CHARGE = rx(
  'charges?|costs?|fees?|shulk|kharch\\w*|kattanam\\w*|deduct\\w*|kat(ega|enge|oge)|lagega|lagenge|selav\\w*',
  'चार्ज|शुल्क|खर्च|ख़र्च|खर्चा|कटेगा|कटेंगे|लगेगा|लगेंगे',
  'செலவ|சார்ஜ்|கட்டணம்|கட்டணு',
);
const SEND_BACK = rx(
  'return\\w*|send\\w*( it| this)? back|wapas|vapas|wapis|waapas|thirup+i\\w*',
  'वापस|लौटा[\\p{L}\\p{M}]*|रिटर्न',
  'திருப்பி|ரிட்டர்ன்',
);
/** "Tell me what a return would cost." */
const TELL_ME = rx(
  '(tell|inform|advise) (me|us)|let (me|us) know|bata(iye|iyega|ye|o|en|yein)|(solla|theriviy)\\w*',
  'बताइए|बताइएगा|बताइये|बताएँ|बताएं|बताओ',
  'கூறுங்க|கூறவும்|சொல்லுங்க|தெரிவி',
);
/** "If I send it back, what does it cost?" asks about a return, it does not order one. */
const IF = rx(
  'if|in case|agar|yadi|(pann|anup+)i?naa?l?|(mudiya|edukka)la?nna\\w*',
  'अगर|यदि',
  '(அனுப்பி|பண்ணி|பண்|முடியல|எடுக்கல|வேண்டாம்)((?:ன்)?னா|ணா)(ல்)?',
);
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
  const days = choose(time, dayHits(time, now), (part) => COME.test(part) || slotHits(part).length > 0);
  const slots = choose(slotSource, slotHits(slotSource), (part) => COME.test(part));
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
  if (awaiting && !slot && has(SEND_LATER) && !/deliver|book|डिलीवर|டெலிவர/u.test(s)) date = null; // "I can send it tomorrow": the address, not the parcel

  const promise = has(PROMISE);
  const noMoney = s.replace(new RegExp(PROMISE.source, 'gu'), ' ');
  const notCancel = NOT_CANCEL.test(noMoney);
  const notOrdered = NOT_ORDERED.test(noMoney);
  const family = has(FAMILY) && !/nobody|no ?one|kisi ne|koi bhi|किसी ने|யாரும்/u.test(s);
  const hold = has(HOLD);
  const sentences = raw.split(/(?<=[.!?।\n])/).filter((part) => SEND_BACK.test(normalise(part)));
  const onlyAsks =
    (has(IF) && raw.includes('?') && has(SEND_BACK)) ||
    ((has(CHARGE) || has(MONEY_BACK)) &&
      (has(IF) || hold || (has(CHARGE) && has(TELL_ME)) || (sentences.length > 0 && sentences.every((q) => q.endsWith('?')))));
  const returnIt = !notCancel && !onlyAsks && RETURN.test(noMoney);
  const refuse =
    !notCancel &&
    !onlyAsks &&
    REFUSE.test([NO_PAY, NO_LANDMARK, NO_NEED_TO].reduce((text, no) => text.replace(new RegExp(no.source, 'gu'), ' '), noMoney));
  const scheduling = Boolean(date || slot || anyDay || anySlot || days.negated || slots.negated || address);
  const wrongNumber = has(WRONG_NUMBER) && !/pin|house|flat|address(?!ed)|पिन|मकान|பின்/iu.test(s);
  // "Got one from another shop already" is no delivery of ours.
  const elsewhere = /shop|store|dukaa?n|kadai|amazon|flipkart|दुकान|கடை/u.test(s);
  const received = has(DELIVERED) && !elsewhere && !/(?:message|msg|sms|call|link|otp|मैसेज|कॉल|लिंक|மெசேஜ்)\S* (?:mil|मिल|வந்)/iu.test(s);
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

  const asked = awaiting === 'address' || awaiting === 'pincode' || awaiting === 'house';
  const sameAddress =
    UNCHANGED.test(s) ||
    (awaiting === 'pincode' && !/\d/.test(s) && has(SAME_PIN) && !has(PIN_WRONG)) ||
    (!has(ADDRESS_WRONG) &&
      (has(SAME_ADDRESS) ||
        GIVEN_ADDRESS.test(s) ||
        (asked && !address && /^(?:same|wahi|vahi|वही|அதே|அதேதான்)(?![\p{L}\p{M}])/u.test(s)) ||
        (awaiting === 'address' && has(IN_ORDER))));

  let no = NO_START.test(s) || has(NO_ANY);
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
      (STOP_MSG.test(s) && !callFirst && !has(CALL_INSTEAD) && !/(?:didn't|did not|not) (?:get|receive)/.test(s)),
    yes: yes && !hold,
    no,
    but: has(BUT),
    hold,
    asks: /\?\s*$/.test(raw),
    abuse: has(ABUSE) || bewakoof,
    promise,
    moneyBack: has(MONEY_BACK),
    human: !callFirst && has(HUMAN) && !has(NO_ATTEMPT) && !/(?:not|n't|nahi|missed (?:the|your)) (?:a )?call|call nahi/.test(s),
    humanSure: has(NOT_A_BOT),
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
          hours: slot ? hoursOf(slotSource, slot) : null,
        }),
    address,
    addressOk: !address?.line1 && sameAddress,
    // While we ask for one part, the word "address" alone does not mean that all of it is wrong.
    addressTopic:
      !address &&
      !sameAddress &&
      has(ADDRESS_TOPIC) &&
      (!awaiting || awaiting === 'address' || has(ADDRESS_WRONG)) &&
      !/pata (?:nahi|nhi|kar|lag|chal|hai kya)|नहीं पता|पता (?:नहीं|कर|लगा|चल)/u.test(s),
    noLandmark: has(NO_LANDMARK) || address?.landmark === null,
    wantsDelivery: (has(WANT) || notCancel || has(CASH_READY) || family) && !rto && !onlyAsks,
    later: has(LATER) || (Boolean(awaiting) && has(SEND_LATER)),
    askSomebody: Boolean(awaiting) && has(ASK_SOMEBODY),
    dontKnow: has(DONT_KNOW) && (awaiting === 'pincode' || has(PIN_OR_LANDMARK)),
    noAttempt: has(NO_ATTEMPT),
    question: offtopic
      ? null
      : has(Q_WHO)
        ? 'who'
        : (has(CHARGE) || onlyAsks) && has(SEND_BACK)
          ? 'money'
          : has(Q_AMOUNT)
            ? 'amount'
            : has(Q_ITEM)
              ? 'item'
              : awaiting && has(WHY)
                ? 'why'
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
