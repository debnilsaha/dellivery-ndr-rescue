// Finds line 1, landmark and pincode in free text, on our own server: an address never goes to the LLM.
// How it works: every word gets a kind (everyday talk, number, address word such as "road", city, ...). Words that are
// not talk form runs ("Flat 12B", "Lotus Residency"); the runs next to each other are line 1, the run beside "near" is the landmark.
import { toAsciiDigits } from './mask.ts';
import type { AgentState } from './types.ts';
import { everyday, PLACES, WHEN } from './words.ts';

export interface ExtractedAddress {
  line1?: string;
  landmark?: string | null; // null: the customer says there is none
  pincode?: string; // exactly 6 digits
  badPincode?: string; // meant as a pincode, but not 6 digits
  city?: string;
  rest: string; // lower-cased text that was not used as address
  bare?: boolean; // the message is only address data, so it says nothing about the language
}

/** First three digits -> city, for the cities Dellivery's pilot data covers. */
const CITY_BY_PREFIX: Record<string, string> = {
  '110': 'Delhi',
  '226': 'Lucknow',
  '302': 'Jaipur',
  '400': 'Mumbai',
  '411': 'Pune',
  '500': 'Hyderabad',
  '560': 'Bengaluru',
  '600': 'Chennai',
  '641': 'Coimbatore',
  '800': 'Patna',
};
export const cityForPincode = (pin: string) => CITY_BY_PREFIX[pin.slice(0, 3)];

// ---------- vocabulary ----------
/** Whole words in Latin and Devanagari letters; Tamil words may have an ending. */
const words = (plain: string, tamil = '') =>
  new RegExp(`(?:(?:${plain})(?![\\p{L}\\p{M}\\p{N}])${tamil && `|(?:${tamil})[\\p{L}\\p{M}]*`})`.normalize('NFC'), 'iuy');
const is = (re: RegExp, word: string) => {
  re.lastIndex = 0;
  return re.test(word) && re.lastIndex === word.length;
};

/** Only address words when a number stands beside them: "Flat 5", "4th floor", but not "I am in the office". */
const UNIT = words(
  'flat|house|plot|door|floor|flr|shop|office|room|unit|h\\.? ?no\\.?|hno|ghar|makan|makaan|dukaa?n|veedu|veettu|veetu|kadai|maadi|madi|block|blk|sector|sec|phase|ward|building|bldg|फ्लैट|फ़्लैट|मकान|घर|प्लॉट|दुकान|शॉप|ऑफिस|ऑफ़िस|कमरा|मंज़िल|मंजिल|तल|सेक्टर|ब्लॉक|वार्ड|फ्लोर|फ़्लोर|बिल्डिंग',
  'பிளாட்|ப்ளாட்|ஃப்ளாட்|ஃபிளாட்|மனை|வீடு|வீட்டு|கதவு|கடை|ஆபிஸ்|ஆபீஸ்|அலுவலக|மாடி|தளம்|ஃப்ளோர்|செக்டர்|செக்டார்|பிளாக்|வார்டு|பில்டிங்|அறை|ரூம்',
);
/** Address words when a name or number stands beside them: "MG Road", "2nd Main". */
const AREA = words(
  'road|rd|street|st|lane|marg|gall?i|nagar|nagara|colony|cross|main|layout|society|enclave|vihar|extension|extn|apartments?|apts?|villas?|tower|towers|wing|residency|residence|heights|quarters?|complex|chawl|mohalla|chowk|bagh|puram|pet|salai|saalai|theru|veedhi|veethi|sandhu|gaon|gram|village|khurd|kalan|bazaar|bazar|market|circle|estate|gardens?|homes|mansion|niwas|nivas|bhavan|bhawan|kunj|plaza|arcade|centre|center|place|hills|garh|peth|kovil street|रोड|मार्ग|सड़क|गली|नगर|कॉलोनी|मोहल्ला|चौक|बाग|बाज़ार|बाजार|मार्केट|अपार्टमेंट|अपार्टमेंट्स|रेज़िडेंसी|रेजिडेंसी|टावर|टॉवर|कॉम्प्लेक्स|सोसाइटी|सोसायटी|विहार|एन्क्लेव|एक्सटेंशन|लेन|क्रॉस|लेआउट|गाँव|गांव|ग्राम|पेठ|सलाई|स्ट्रीट|विला|भवन|निवास',
  'ரோட|ரோட்|வளாக|சாலை|தெரு|வீதி|சந்து|நகர|காலனி|அபார்ட்மெ|அப்பார்ட்மெ|ரெசிடென்|ரெசிடென்சி|குடியிருப்பு|டவர|டவர்ஸ்|காம்ப்ளெக்ஸ|காம்ப்ளக்ஸ|மார்க்கெட்|லேன்|கிராஸ்|மெயின்|லேஅவுட்|கிராம|வில்லா|ஸ்ட்ரீட்|பஜார்|என்கிளேவ்|பவன்',
);
/** Everyday words that also occur inside names and addresses ("Old Post Office", "2nd Main", "टावर की चौथी मंज़िल"). */
const GLUE = words(
  'of|the|and|no|number|nos?\\.|num|nambar|new|old|big|small|little|first|second|third|fourth|fifth|sixth|post|stop|stand|station|gate|police|bus|public|ji|enn?|good|store|stores|shop|office|doctor|dr\\.?|company|city|area|ka|ki|ke|naya|nayi|naye|purana|purani|purane|bada|badi|chota|choti|chhota|chhoti|pehli|pahli|dusri|doosri|teesri|का|की|के|नया|नई|पुराना|पुरानी|पुराने|बड़ा|बड़ी|बड़े|छोटा|छोटी|पहली|दूसरी|तीसरी|चौथी|नंबर|नम्बर|संख्या|नं\\.?|डॉ\\.?|पोस्ट|स्टॉप|दुकान|जी',
  'எண்|நம்பர்|புதிய|பழைய|பெரிய|சின்ன|முதல்|இரண்டாவது|ரெண்டாவது|மூன்றாவது|மூணாவது|நான்காவது|நாலாவது|ஐந்தாவது|அஞ்சாவது|கடை|ஸ்டாப்|நிறுத்தம்',
);
const ORDINAL = words(
  'first|second|third|fourth|fifth|sixth|ground|mudhal|muthal|moon(?:aa?vathu|aa?m)|naa?la(?:avathu|vathu)|naangaa?m|rendaa?vathu|irandaa?m|aindhaa?m|pehli|pahli|dusri|doosri|teesri|पहली|दूसरी|तीसरी|चौथी|पाँचवीं|पांचवीं',
  'முதல்|இரண்டாவது|ரெண்டாவது|மூன்றாவது|மூணாவது|நான்காவது|நாலாவது|ஐந்தாவது|அஞ்சாவது|முதலாம்|இரண்டாம்|மூன்றாம்|நான்காம்|ஐந்தாம்',
);
const EDGE_GLUE = words('en|of|the|and|ka|ki|ke|का|की|के|stop|new|old|ji|जी');
/** What landmarks usually are. Such a run without a house number is the landmark even if nobody wrote "near". */
const LANDMARK_TYPE = words(
  'temple|mandir|masjid|mosque|church|cathedral|hall|club|bakery|sweets|gurudwara|dargah|kovil|koil|bank|atm|school|college|hospital|clinic|pharmacy|medicals?|medical store|stores?|metro|station|stop|stand|pump|mall|theatre|cinema|hotel|restaurant|supermarket|park|ground|मंदिर|मन्दिर|मस्जिद|चर्च|गुरुद्वारा|बैंक|एटीएम|स्कूल|विद्यालय|कॉलेज|अस्पताल|हॉस्पिटल|फार्मेसी|फ़ार्मेसी|मेडिकल|स्टोर|स्टेशन|स्टॉप|स्टैंड|पंप|मॉल|पार्क|होटल',
  'கோவில|கோயில|பள்ளி|ஸ்கூல|கல்லூரி|காலேஜ|மருத்துவமனை|ஹாஸ்பிட|வங்கி|பேங்க|பாங்க்|ஏடிஎம்|மருந்தக|பார்மசி|ஃபார்மசி|மெடிக்கல|ஸ்டேஷன|நிலையம|ஸ்டாப|பூங்கா|பார்க|சர்ச|மசூதி|மால்|ஹோட்டல',
);

type Side = 'near' | 'opposite' | 'behind' | 'label';
/** Words that connect a landmark: [side, does the landmark follow (English) or stand before (Hindi, Tamil), words]. */
const RELATIONS: [Side, 'after' | 'before', RegExp][] = [
  ['label', 'after', words('land ?mark|लैंडमार्क|लैंड मार्क|निशानी', 'லேண்ட்மார்க்|லேண்ட் மார்க்|லேன்ட்மார்க்|அடையாள')],
  ['near', 'after', words('near ?by to|near ?by|near to|near|निकट|close to|(?:right |just )?next to|beside|besides|adjacent to|nearest')],
  [
    'opposite',
    'after',
    words('(?:just |right )?opposite to|(?:just |right )?opposite|opp\\.? to|opp\\.?|in front of|across from|facing|front of'),
  ],
  ['behind', 'after', words('(?:just |right )?behind|back ?side of|at the back of')],
  [
    'near',
    'before',
    words(
      'ke (?:bilkul |bilkool |ekdum |just |theek |thik )?(?:paas|pass|pas|bagal|nazdeek|najdeek|nazdik|najdik|kareeb|karib)(?: hi| mein| me| main)?|(?:paas|bagal) (?:mein|me|main)|के (?:बिल्कुल |बिलकुल |ठीक )?(?:पास|नज़दीक|नजदीक|निकट|क़रीब|करीब|बगल|बग़ल|समीप)(?: ही| में)?|(?:पास|बगल) में|arugil\\w*|aruge|arukil\\w*|pakk?ath\\w*|pakk?am|kitta|kitte|near-?la|nearla',
      'அருகில|அருகே|அருகாமை|பக்கத்தி|பக்கத்து|பக்கம்|கிட்ட|அடுத்து',
    ),
  ],
  [
    'opposite',
    'before',
    words(
      'ke (?:bilkul |bilkool |ekdum |theek |thik |just |exactly |right )?(?:saamne|samne|saamney|samney|saame|opposite|opp)|के (?:ठीक |बिल्कुल |बिलकुल |एकदम )?(?:सामने|अपोजिट|अपोज़िट|ऑपोजिट|ऑपोज़िट)|opposite-?la|edh?ir\\w*|eth?ir\\w*',
      'எதிரி|எதிரே|எதிர்',
    ),
  ],
  [
    'behind',
    'before',
    words(
      'ke (?:bilkul |ekdum |theek |thik |just |exactly |right )?(?:peeche|piche|peechhe|pichhe|peechay|behind)|के (?:ठीक |बिल्कुल |बिलकुल |एकदम )?पीछे|pinnaa?l\\w*|pinnaa?di\\w*|pin ?pur\\w*|pin ?pakk?\\w*|behind-?la',
      'பின்னால|பின்னாடி|பின்புற|பின்பக்க|பின்புறம்',
    ),
  ],
];
const NONE = words("no|none|nothing|not|don't|dont|without|blank|empty|nahi|nahin|nhi|nai|illa|illai|illey|नहीं|नही", 'இல்ல|கிடையா');

/** Numbers that are money, phone or tracking numbers, times or dates: talk, whatever stands around them. */
const TALK_NUMBERS = [
  ...[
    '(?:₹|(?:rs|inr)\\.?)\\s*\\d[\\d,.]*|\\d[\\d,]*\\s*(?:rs|rupees?|rupaye?|रुपये|रुपए|रुपया|ரூபா[\\p{L}\\p{M}]*)',
    '(?:\\+?91[\\s-]?)?[6-9]\\d(?:[\\s-]?\\d){8}',
    '(?:dlv|awb)[a-z-]*\\d+',
  ].map((s) => new RegExp(`(?:${s})(?![\\p{L}\\p{M}\\p{N}])`, 'iuy')),
  ...WHEN,
];
const PLACE = words(
  [...PLACES.keys()]
    .filter((p) => !/[\u0b80-\u0bff]/.test(p))
    .sort((a, b) => b.length - a.length)
    .join('|'),
  [...PLACES.keys()]
    .filter((p) => /[\u0b80-\u0bff]/.test(p))
    .sort((a, b) => b.length - a.length)
    .join('|'),
);
const ABBREVIATION =
  /(?:(?:h\.? ?no|no|nos|st|rd|dr|apt|bldg|flr|mr|mrs|smt|shri|sri|नं|न|डॉ|एच|எண்|டாக்டர்)\.|(?:[a-z]\.\s?){1,3}(?=[a-z])|(?:[\u0900-\u0dff]{1,4}\.){2,3}(?= )|(?:[\u0900-\u0dff]{1,4}\.){1,2}(?=\p{L}))(?=[\s,\d\p{L}])/iuy;
/** Two words that mean a place together, although each of them is everyday talk (Hindi "बस" is also "just"). */
const COMPOUND = words(
  '(?:bus|metro|railway|police|petrol) (?:stop|stand|station|depot|pump)|post office|medical store|(?:बस|मेट्रो|रेलवे|पुलिस|पेट्रोल) (?:स्टॉप|स्टैंड|अड्डा|अड्डे|स्टेशन|डिपो|पंप)|(?:पोस्ट ऑफिस|डाक घर|डाकघर)',
  '(?:பஸ்|பேருந்து|மெட்ரோ|ரயில்|போலீஸ்|காவல்|பெட்ரோல்) (?:ஸ்டாப்|ஸ்டாண்ட்|ஸ்டேஷன்|நிறுத்தம்|நிறுத்த|நிலையம்|நிலைய|பங்க்)|தபால் நிலைய',
);
/** A neighbour is a person, not a landmark. */
const NEIGHBOUR = words('next door(?: neighbou?rs?)?|neighbou?rs?|padosi|pados|pakkathu veet\\w*|पड़ोसी|पड़ोस', '(?:பக்கத்து|அண்டை) ?வீ');
const WORD = /[\p{L}\p{M}\p{N}]+(?:['’.&/-]+[\p{L}\p{M}\p{N}]+)*/uy;

const NOT_IN_NAME =
  /^(?:my|your|our|his|her|the|this|that|same|a|an|to|at|on|in|is|it|its|from|and|or|which|what|mer[aei]|hamar[aei]|aapk[aei]|apk[aei]|tumhar[aei]|usi|isi|us|is|yeh|ye|woh|wo|wahi|yahi|sahi|correct|en|enga|enoda|ennoda|indha|andha|मेर.*|हमार.*|आपक.*|उस.*|इस.*|यह|ये|वह|वही|यही|सही|में|से|पर|को|என்|எங்க.*|உங்க.*|அந்த|இந்த|சரியான)$/iu;

// ---------- words -> kinds ----------
type Kind = 'talk' | 'glue' | 'name' | 'area' | 'unit' | 'number' | 'place' | 'relation' | 'comma' | 'stop' | 'used';
interface Token {
  kind: Kind;
  text: string;
  at: number;
  end: number;
  side?: Side;
  from?: 'after' | 'before';
}
const SOLID: Kind[] = ['name', 'area', 'unit', 'number'];

/** "naalaikku" is talk, but "Melaur" only happens to begin like "mela". */
function isTalk(whole: string): boolean {
  const word = whole.replace(/(?<=[\p{L}\p{M}]{2})(?:தான்|தானே|ங்க)$/u, ''); // "சரிதான்" is "சரி" with emphasis
  const known = everyday(word) ?? everyday(whole);
  if (!known) return false;
  if (known.length === word.length) return true;
  return known.length / word.length >= (/^[A-Z][a-z]/.test(word) ? 0.85 : 0.6);
}

function tokens(text: string): Token[] {
  const out: Token[] = [];
  const read = (re: RegExp, at: number) => {
    re.lastIndex = at;
    return re.exec(text)?.[0];
  };
  for (let at = 0; at < text.length; ) {
    if (/\s/.test(text[at]!)) {
      at++;
      continue;
    }
    const add = (kind: Kind, t: string, more: Partial<Token> = {}) => {
      out.push({ kind, text: t, at, end: at + t.length, ...more });
      at += t.length;
    };
    let t: string | undefined;
    if (TALK_NUMBERS.some((re) => (t = read(re, at)))) {
      add('talk', t!);
      continue;
    }
    if ((t = read(NEIGHBOUR, at))) {
      add('talk', t);
      continue;
    }
    if ((t = read(COMPOUND, at))) {
      add('name', t);
      continue;
    }
    const relation = RELATIONS.find(([, , re]) => (t = read(re, at)));
    if (relation) {
      add('relation', t!, { side: relation[0], from: relation[1] });
      continue;
    }
    if ((t = read(PLACE, at))) {
      add('place', t);
      continue;
    }
    if ((t = read(ABBREVIATION, at))) {
      add(is(UNIT, t.trim()) ? 'unit' : /^(?:no|nos|नं|न|எண்)\./i.test(t) ? 'glue' : 'name', t);
      continue;
    }
    if ((t = read(WORD, at))) {
      add(
        /\p{N}/u.test(t) ? 'number' : is(UNIT, t) ? 'unit' : is(AREA, t) ? 'area' : is(GLUE, t) ? 'glue' : isTalk(t) ? 'talk' : 'name',
        t,
      );
      continue;
    }
    add(/[.!?।;]/.test(text[at]!) ? 'stop' : 'comma', text[at]!);
  }
  // A second look, now that the neighbours are known.
  const solid = (y?: Token) => y && (y.kind === 'name' || y.kind === 'number' || y.kind === 'area');
  const capital = (y?: Token) => y && /^[A-Z][a-z]/.test(y.text);
  out.forEach((x, i) => {
    const before = out[i - 1],
      next = out[i + 1],
      numberNext = next?.kind === 'number' || (next?.kind === 'glue' && out[i + 2]?.kind === 'number');
    if (
      x.kind === 'unit' &&
      !numberNext &&
      before?.kind !== 'number' &&
      !(before && is(ORDINAL, before.text)) &&
      !(next?.kind === 'name' && next.text.length <= 2)
    )
      x.kind = before?.kind === 'name' ? 'area' : 'talk'; // "Prestige Building" is a name, "my house" is talk
    if (x.kind === 'place' && (((solid(next) || next?.kind === 'glue') && !solid(before)) || /^of$/i.test(before?.text ?? '')))
      x.kind = 'name'; // "Delhi Public School", "Bank of India"
    // An everyday word inside a name: "Anna Nagar", "Ring Road", "Dr. Baba Saheb Hospital"; but not "my road".
    if (
      x.kind === 'talk' &&
      !NOT_IN_NAME.test(x.text) &&
      (next?.kind === 'area' ||
        (next?.kind === 'name' &&
          (is(LANDMARK_TYPE, next.text) ||
            is(COMPOUND, next.text) ||
            (capital(x) && capital(next) && before && (before.kind === 'comma' || SOLID.includes(before.kind))))))
    )
      x.kind = 'name';
    if (x.kind === 'area' && !solid(before) && !solid(next) && !numberNext && before?.kind !== 'glue' && before?.kind !== 'place')
      x.kind = before?.kind === 'comma' && next?.kind === 'comma' ? 'name' : 'talk'; // ", Chowk,"
  });
  return out;
}

/** Neighbouring address words, without the small words at the edges. */
interface Run {
  from: number;
  to: number;
  words: Token[];
}
function runsOf(all: Token[]): Run[] {
  const runs: Run[] = [];
  for (let i = 0; i < all.length; i++) {
    let j = i;
    while (j < all.length && (SOLID.includes(all[j]!.kind) || all[j]!.kind === 'glue')) j++;
    if (j === i) continue;
    let from = i,
      to = j - 1;
    i = j;
    const next = () => all[from + 1];
    while (
      from <= to &&
      all[from]!.kind === 'glue' &&
      ((is(EDGE_GLUE, all[from]!.text) && next()?.kind !== 'name' && next()?.kind !== 'area') ||
        is(words('the|of|and|ka|ki|ke|का|की|के'), all[from]!.text) ||
        !next() ||
        from === to)
    )
      from++;
    while (
      to > from &&
      all[to]!.kind === 'glue' &&
      is(words('of|the|and|no|number|ka|ki|ke|का|की|के|new|old|naya|purana|नया|पुराना'), all[to]!.text)
    )
      to--;
    const part = all.slice(from, to + 1);
    if (part.some((x) => SOLID.includes(x.kind))) runs.push({ from, to, words: part });
  }
  return runs;
}

const PIN_WORD = '(?:pin ?code|pin ?no|pin|postal code|zip ?code|zip|पिन ?कोड|पिन|பின் ?கோடு|பின் ?கோட்|பின் ?நம்பர்|பின்)';
const tidy = (s: string) =>
  s
    .replace(/\s+/g, ' ')
    .replace(/^[\s,.;:।'"“”‘’()-]+|[\s,.;:।'"“”‘’(-]+$/g, '')
    .trim();

/** Tamil says "to the temple" in one word: "கோவிலுக்கு எதிரில்" -> "கோவில்". */
const withoutEnding = (s: string) =>
  s
    .replace(/-(?:u?kku|ku|la|il)$/i, '')
    .replace(/(?<=\p{L}{4})u?kku$/iu, '')
    .replace(/வுக்கு$/u, '')
    .replace(/ுக்கு$/u, '்')
    .replace(/க்கு$/u, '');

/** `awaiting`: the part we have just asked for, so a short answer such as "Ganesh temple" or "47" can be placed. */
export function extractAddress(raw: string, awaiting?: AgentState['awaiting'], onAddress = Boolean(awaiting)): ExtractedAddress | null {
  let text = toAsciiDigits(raw)
    .normalize('NFC')
    .replace(/[\r\n]+/g, ' ; ')
    .replace(/[“”„"«»]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const mentionsPin = new RegExp(`(?<![\\p{L}])${PIN_WORD}(?![\\p{L}\\p{M}])`, 'iu').test(text);
  const phone = /(?:\+?91[\s-]?)?(?<!\d)[6-9]\d(?:[\s-]?\d){8}(?!\d)/g;
  text = text.replace(phone, ' ');

  // ---- pincode: "not 400021, it is 400022"
  const NOT = "(?:not|isn't|instead of|old (?:one|pincode)(?: was)?|purana|पुराना)";
  const denied = text.replace(
    new RegExp(
      `${NOT}\\s+(?:${PIN_WORD}\\s+)?[1-9]\\d{2} ?\\d{3}(?!\\d)|(?<!\\d)[1-9]\\d{2} ?\\d{3}\\s+(?:nahi|nahin|nhi|नहीं|illa|illai|alla|இல்ல|அல்ல)[\\p{L}\\p{M}]*`,
      'giu',
    ),
    ' ',
  );
  const six = [...denied.matchAll(/(?<![\d/-])([1-9]\d{2} ?\d{3})(?![\d/-])/g)];
  const labelled = [
    ...denied.matchAll(new RegExp(`(?<![\\p{L}])${PIN_WORD}(?![\\p{L}\\p{M}])[^\\d,.]{0,20}(\\d[\\d ]{0,9}\\d|\\d)`, 'giu')),
  ];
  let pincode = six.at(-1)?.[1]?.replace(/ /g, ''),
    badPincode: string | undefined;
  if (!pincode && labelled.length) badPincode = labelled.at(-1)![1]!.replace(/ /g, '');
  if (!pincode && !badPincode) {
    const alone = text.match(/(?:^|[,\s])(\d{4,5}|\d{7,8})(?:\s*(?:hai|है))?[\s.!]*$/iu)?.[1];
    if (
      alone &&
      !/^20[23]\d$/.test(alone) &&
      !/(?:rs|₹|rupee|rupay|amount|price|cod)\b/i.test(text) &&
      (onAddress || /\d.*[,\s]\d{4,8}/.test(text) || /^\D{0,25}\d+\D{0,6}$/u.test(text))
    )
      badPincode = alone;
  }
  text = text
    .replace(new RegExp(`(?<![\\p{L}])${PIN_WORD}(?![\\p{L}\\p{M}])[^\\d,.]{0,20}\\d[\\d ]{0,9}`, 'giu'), ' , ')
    .replace(/(?<![\d/-])[1-9]\d{2} ?\d{3}(?![\d/-])/g, ' , ');
  if (badPincode) text = text.replace(new RegExp(`(?<!\\d)${badPincode}(?!\\d)`, 'g'), ' , ');
  // "House number is 42" -> "House 42"; "47, not 108" -> "47"
  text = text
    .replace(
      /(?<![\p{L}])(house|flat|door|plot|shop)(?: ?no\.?| ?number)?\s*(?:is|hai|:)\s*(?=[a-z]?-?\d)/giu,
      (_, w: string) => (/^[A-Z]/.test(w) ? w : w[0]!.toUpperCase() + w.slice(1)) + ' ',
    )
    .replace(
      /(?<![\p{L}])(?:not|instead of)\s+\d{1,4}[a-z]?(?![\d/-])|(?<!\d)\d{1,4}\s+(?:nahi|nahin|nhi|नहीं|illa|illai|alla|இல்ல|அல்ல)(?![\p{L}\p{M}])/giu,
      ' ',
    );

  const all = tokens(text);
  const span = (from: number, to: number) => tidy(text.slice(all[from]!.at, all[to]!.end));
  const use = (from: number, to: number) => {
    for (let k = from; k <= to; k++) all[k]!.kind = 'used';
  };

  // ---- landmark
  let landmark: string | null | undefined;
  const prefix: Record<Side, string> = { near: '', label: '', opposite: 'Opposite ', behind: 'Behind ' };
  /** "Flat 302 Shanti Nagar SBI ATM ke paas": the landmark starts after the last address word. */
  const cut = (run: Run): Run => {
    if (
      !run.words.some((x) => x.kind === 'number' || x.kind === 'unit') ||
      runsOf(all).some((x) => x.to < run.from && x.words.some((y) => y.kind === 'number'))
    )
      return run;
    let k = run.words.length - 2;
    while (k >= 0 && !['area', 'unit', 'number'].includes(run.words[k]!.kind)) k--;
    return { ...run, from: run.from + k + 1, words: run.words.slice(k + 1) };
  };
  /** "opposite Lakshmi Temple Indiranagar": it ends with the word that says what it is. */
  const end = (run: Run): Run => {
    const k = run.words.findIndex(
      (x, n) =>
        n > 0 &&
        is(LANDMARK_TYPE, x.text) &&
        !(run.words[n + 1] && (is(LANDMARK_TYPE, run.words[n + 1]!.text) || run.words[n + 1]!.kind === 'glue')),
    );
    return k < 0 ? run : { ...run, to: run.from + k, words: run.words.slice(0, k + 1) };
  };
  /** "I don't have a landmark", "landmark illa": a no in the same part of the sentence. But "no, the landmark is SBI" names one. */
  const denies = (i: number, named: boolean) => {
    const border = (x: Token) => x.kind === 'stop' || x.kind === 'comma';
    const from = named ? i : all.findLastIndex((x, k) => k < i && border(x)),
      to = all.findIndex((x, k) => k > i && border(x));
    return all.slice(from + 1, to < 0 ? undefined : to).some((x) => is(NONE, x.text));
  };
  const found: { text: string; run: Run; rank: number }[] = [];
  for (const [i, r] of all.entries()) {
    if (r.kind !== 'relation') continue;
    const runs = runsOf(all),
      next = runs.find((x) => x.from > i),
      last = runs.findLast((x) => x.to < i);
    const small = (x: Token) =>
      x.kind === 'relation' ||
      x.kind === 'glue' ||
      (r.side === 'label' && x.kind === 'comma') ||
      /^(?:the|a|an|our|my|your|to|of|is|hai|है|में|mein)$/i.test(x.text);
    const after = next && all.slice(i + 1, next.from).every(small) ? end(next) : undefined;
    const before =
      last && all.slice(last.to + 1, i).every((x) => x.kind === 'relation' || /^(?:is|the|hai|ku|kku|la|k[eai]|के|की|का)$/i.test(x.text))
        ? cut(last)
        : undefined;
    const run = r.from === 'after' ? (after ?? before) : (before ?? after);
    if (r.side === 'label' && denies(i, Boolean(after?.words.length))) landmark = null;
    else if (run?.words.length && !(run.words.length === 1 && run.words[0]!.kind === 'number')) {
      const side =
        r.side !== 'label'
          ? r.side!
          : (all.slice(i, run.from).find((x) => x.side && x.side !== 'label')?.side ??
            all.slice(run.to + 1, run.to + 3).find((x) => x.kind !== 'glue')?.side ??
            'label');
      found.push({
        text: prefix[side] + withoutEnding(span(run.from, run.to)),
        run,
        rank: r.side === 'label' ? 2 : Number(run.words.length > 1),
      });
    }
  }
  if (found.length) {
    // "Landmark: ..." beats "near ...", a name beats "near the college"
    const best = found.sort((x, y) => y.rank - x.rank)[0]!;
    landmark = best.text;
    use(best.run.from, best.run.to);
  }

  // ---- line 1: the run with the house number, and the runs around it
  let runs = runsOf(all);
  if (landmark === undefined) {
    // "House 47, Tilak Nagar, Ganesh temple"
    const type = runs.find(
      (r) =>
        !r.words.some((x) => x.kind === 'number' || x.kind === 'unit') &&
        is(LANDMARK_TYPE, r.words.at(-1)!.text) &&
        (awaiting === 'landmark' || runs.length > 1),
    );
    if (type) {
      landmark = span(type.from, type.to);
      use(type.from, type.to);
      runs = runsOf(all);
    }
  }
  const has = (r: Run, ...kinds: Kind[]) => r.words.some((x) => kinds.includes(x.kind));
  const gap = (a: Run, b: Run) => all.slice(a.to + 1, b.from);
  const first = runs.findIndex((r) => has(r, 'number', 'unit') && (has(r, 'name', 'area', 'unit') || runs.length > 1 || onAddress));
  const anchor = first >= 0 ? first : runs.findIndex((r) => has(r, 'area'));
  let line: Run[] = [];
  if (anchor >= 0) {
    line = [runs[anchor]!];
    for (let k = anchor + 1; k < runs.length; k++) {
      const between = gap(runs[k - 1]!, runs[k]!),
        strong = has(runs[k]!, 'number', 'area', 'unit');
      if (between.at(-1)?.kind === 'relation' && !has(runs[k]!, 'number')) break; // "near the bank there is a small street"
      const talk = between.filter((x) => x.kind === 'talk' && !/^(?:in|at|on|mein|me|में)$/i.test(x.text)).length;
      if (between.some((x) => x.kind === 'stop') ? !strong || talk : talk > (strong ? 3 : 0)) break;
      if (between.some((x) => x.kind === 'place') && !strong) break; // what follows the city is no longer the street
      line.push(runs[k]!);
    }
    for (
      let k = anchor - 1;
      k >= 0 && gap(runs[k]!, runs[k + 1]!).every((x) => x.kind === 'comma') && (has(runs[k]!, 'area') || runs[k]!.words.length > 1);
      k--
    )
      line.unshift(runs[k]!);
  } else if (awaiting === 'address') line = runs.filter((r) => r.words.length > 1 || runs.length > 1);
  else if (awaiting === 'landmark' && runs.length) {
    landmark = runs.map((r) => span(r.from, r.to)).join(', ');
    for (const r of runs) use(r.from, r.to);
  }

  // Is it really an address? "3rd floor" or "Sector 21" alone could be anything, so ask for enough signs.
  const signs =
    Number(line.some((r) => has(r, 'number', 'unit'))) +
    Number(line.some((r) => has(r, 'area', 'unit'))) +
    Number(line.length > 1 || (line[0]?.words.length ?? 0) > 3) +
    Number(Boolean(pincode || badPincode || landmark)) +
    Number(onAddress) +
    Number(/address|addr|pata|पता|முகவரி|mugavari|அட்ரஸ்/iu.test(text));
  const houseOnly =
    line.length === 1 &&
    has(line[0]!, 'unit') &&
    has(line[0]!, 'number') &&
    is(
      words('house|flat|door|plot|h\\.? ?no\\.?|hno|ghar|makaa?n|फ्लैट|फ़्लैट|मकान|घर|प्लॉट', 'பிளாட்|ப்ளாட்|வீட|கதவு'),
      line[0]!.words.find((x) => x.kind === 'unit')!.text,
    );
  let line1: string | undefined;
  if (line.length && (signs >= 3 || houseOnly || awaiting === 'house')) {
    line1 = tidy(line.map((r) => span(r.from, r.to)).join(', ')).slice(0, 200);
    for (const r of line) use(r.from, r.to);
  }
  // Outside a talk about the address, "near ..." alone counts only for something that usually is a landmark.
  if (!line1 && landmark && !pincode && !badPincode && !onAddress && !landmark.split(/\s+/).some((w) => is(LANDMARK_TYPE, w)))
    landmark = undefined;
  if (!line1 && landmark === undefined && !pincode && !badPincode) return null;
  if (!line1 && landmark === undefined && !pincode && !mentionsPin && !onAddress && badPincode!.length !== 5 && badPincode!.length !== 7)
    return null;

  const place = all.findLast((x) => x.kind === 'place')?.text.toLowerCase();
  const city = [...PLACES]
    .filter(([k]) => place && (k === place || (/[\u0b80-\u0bff]/.test(k) && place.startsWith(k))))
    .map(([, v]) => v)
    .find((v) => Object.values(CITY_BY_PREFIX).includes(v) || PLACES.get(v.toLowerCase()) === v);
  const rest = all
    .filter((x) => x.kind !== 'used')
    .map((x) => x.text)
    .join(' ')
    .toLowerCase();
  return { line1, landmark, pincode, badPincode, city, rest, bare: !all.some((x) => x.kind === 'talk') };
}

/** "House 14" + "108, Civil Lines" -> "House 14, Civil Lines" when the customer only sends a house number. */
export function mergeLine1(incoming: string, onFile: string): string {
  const onlyHouse =
    /\d/.test(incoming) &&
    incoming
      .split(/\s+/)
      .every(
        (w) =>
          /\d/.test(w) || w.length === 1 || (is(UNIT, w) && !is(words('sector|sec|phase|block|सेक्टर|ब्लॉक', 'செக்டர்|பிளாக்'), w)) || is(GLUE, w),
      );
  if (!onlyHouse) return incoming;
  const area = onFile.replace(/^[^,]*\d[^,]*,\s*/, '').trim();
  return area && area !== onFile ? `${incoming}, ${area}` : `${incoming}, ${onFile}`;
}
export const hasHouseNumber = (line1: string) => /\d/.test(line1);
