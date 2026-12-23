// Pulls line 1, landmark and pincode out of free text, locally. Addresses never go to the LLM.
import { toAsciiDigits } from './mask.ts';

export interface ExtractedAddress {
  line1?: string;
  landmark?: string;
  pincode?: string; // exactly 6 digits
  badPincode?: string; // looks like a pincode but is not 6 digits
  city?: string;
  rest: string; // lower-cased text that was not used as address
  bare?: boolean; // message is only address data, so it says nothing about the language
}

/** First three digits -> city, for the cities Dellivery's pilot data covers. */
const CITY_BY_PREFIX: Record<string, string> = { '110': 'Delhi', '226': 'Lucknow', '302': 'Jaipur', '400': 'Mumbai', '411': 'Pune', '500': 'Hyderabad', '560': 'Bengaluru', '600': 'Chennai', '641': 'Coimbatore', '800': 'Patna' };
export const cityForPincode = (pin: string) => CITY_BY_PREFIX[pin.slice(0, 3)];
const CITY = /^(?:new )?(delhi|lucknow|jaipur|mumbai|bombay|pune|hyderabad|bengaluru|bangalore|chennai|madras|coimbatore|patna)$/i;

const KEYWORD = /(?<![a-z])(?:flat|house|plot|door|block|sector|floor|building|bldg|apartments?|apts?|villa|tower|wing|lane|street|st|road|rd|marg|gali|nagar|colony|cross|\d(?:st|nd|rd|th)? main|main road|layout|society|enclave|vihar|extension|extn|phase|chowk|bagh|puram|pet|salai|theru|ghar no|makan|h\.? ?no|hno|quarters?|residency|heights|park|complex|chawl|ward|mohalla|gaon|village)(?![a-z])/i;
const KEYWORD_INDIC = /(?:फ्लैट|फ़्लैट|मकान|प्लॉट|सेक्टर|गली|रोड|नगर|कॉलोनी|मोहल्ला|अपार्टमेंट|மனை|தெரு|சாலை|நகர்|காலனி|பிளாட்|அபார்ட்மெண்ட்|வீட்டு எண்|கதவு எண்)/u;
const PIN_WORD = "(?:pin ?code|pin ?no|pin|postal code|zip ?code|zip|पिन ?कोड|पिनकोड|पिन|பின் ?கோடு|பின்கோடு|பின்கோட்|பின்)";
const YES_WORDS = /^(?:yes|yeah|ok|okay|haan|ji|sorry|no|nahi|हाँ|हां|जी|माफ़ कीजिए|माफ कीजिए|नहीं|ஆம்|மன்னிக்கவும்|இல்லை|bhaiya|bhai|please|pls|hai|है|hi|hello|hey|namaste)$/iu;
const TIME_ONLY = /(?<![a-z])(?:tomorrow|today|tonight|day after|morning|afternoon|evening|kal|parso|aaj|subah|shaam|dopahar|deliver|bhej|come|monday|tuesday|wednesday|thursday|friday|saturday|sunday|call me|pay|upi|online|cash)(?![a-z])|कल|परसों|आज|सुबह|शाम|दोपहर|भेज|நாளை|இன்று|காலை|மாலை|மதியம்|அனுப்ப|வாருங்/iu;

const tidy = (s: string) => s.replace(/\s+/g, ' ').replace(/^[\s,.;:।-]+|[\s,.;:।-]+$/g, '').trim();
const DROP_TAIL = /[\s,]+(?:hai|h|है|please|pls|thanks|thank you|bhaiya|ji)$/iu;
const DROP_NEAR = /\s+(?:ke (?:paas|pass|samne|saamne|peeche|nazdeek)|के (?:पास|सामने|पीछे)|அருகில்|எதிரில்)$/iu;
const trimTail = (s: string) => { let p = s; do { s = p; p = tidy(s.replace(DROP_TAIL, '')); } while (p !== s); return s; };

export function extractAddress(raw: string): ExtractedAddress | null {
  let text = toAsciiDigits(raw).normalize('NFC').replace(/[\r\n]+/g, ', ').replace(/\s+/g, ' ').trim();
  const lower = text.toLowerCase();
  const mentionsPin = new RegExp(`(?<![\\p{L}])${PIN_WORD}(?![\\p{L}\\p{M}])`, 'iu').test(text);

  // Phone numbers must not be mistaken for pincodes.
  text = text.replace(/(?:\+?91[\s-]?)?(?<!\d)[6-9]\d(?:[\s-]?\d){8}(?!\d)/g, ' ');

  // --- pincode: "not 400021, it is 400022" -> the last one wins
  let pincode: string | undefined, badPincode: string | undefined;
  const labelled = [...text.matchAll(new RegExp(`(?<![\\p{L}])${PIN_WORD}(?![\\p{L}\\p{M}])[^\\d,.]{0,20}(\\d[\\d ]{0,9}\\d|\\d)`, 'giu'))];
  const six = [...text.matchAll(/(?<![\d/-])([1-9]\d{2} ?\d{3})(?![\d/-])/g)];
  if (six.length) pincode = six.at(-1)![1]!.replace(/ /g, '');
  else if (labelled.length) badPincode = labelled.at(-1)![1]!.replace(/ /g, '');
  const hasKeyword = KEYWORD.test(text) || KEYWORD_INDIC.test(text);
  if (!pincode && !badPincode) {
    const trailing = text.match(/(?:^|[,\s])(\d{4,5}|\d{7,8})(?:\s*(?:hai|है))?[\s.!]*$/iu);
    if (trailing && (hasKeyword || /^\D{0,25}\d+\D{0,6}$/u.test(text))) badPincode = trailing[1];
  }
  text = text.replace(new RegExp(`(?:my |the |correct |sahi |mera |new |and |aur |और )*(?<![\\p{L}])${PIN_WORD}(?![\\p{L}\\p{M}])[^\\d,.]{0,20}\\d[\\d ]{0,9}`, 'giu'), ', ');
  for (const p of [pincode, badPincode]) if (p) text = text.replace(new RegExp(p.length === 6 ? `${p.slice(0, 3)} ?${p.slice(3)}` : `(?<!\\d)${p}(?!\\d)`, 'g'), ' ');
  text = text.replace(/[,\s]+(,|$)/g, '$1');

  // --- landmark
  let landmark: string | undefined;
  const take = (re: RegExp, prefix = '') => {
    if (landmark) return;
    const m = text.match(re);
    if (!m) return;
    const value = trimTail(tidy(m[1]!)).replace(DROP_NEAR, '');
    if (!value || value.length > 80 || TIME_ONLY.test(value) || /^(?:is|nahi|nahin|missing|none|no)$/i.test(value)) return;
    landmark = prefix + value;
    text = text.replace(m[0], ', ');
  };
  const noLandmark = /\b(?:no|without)\s+(?:nearby )?landmark/i.test(text);
  if (!noLandmark) {
    take(/(?<![a-z])(?:land ?mark|लैंडमार्क|லேண்ட்மார்க்|அடையாளம்)(?:\s+(?:is|hai|ye hai))?\s*[:\-]?\s*(?:near |opposite )?([^,.;।]+)/iu);
    take(/(?:^|[,.;।]\s*|\s)(?:near ?by|near|close to|next to|beside|adjacent to)\s*(?:to )?(?:the )?([^,.;।]+)/iu);
    take(/(?:^|[,.;।]\s*|\s)(?:opposite to|opposite|opp\.?|in front of)\s+(?:the )?([^,.;।]+)/iu, 'Opposite ');
    take(/(?:^|[,.;।]\s*|\s)behind\s+(?:the )?([^,.;।]+)/iu, 'Behind ');
    take(/([^,.;।]+?)\s+(?:ke (?:paas|pass|bagal(?: mein| me)?|nazdeek)|के (?:पास|बगल में|नज़दीक|नजदीक)|அருகில்|பக்கத்தில்|பக்கத்துல|கிட்ட)/iu);
    take(/([^,.;।]+?)\s+(?:ke (?:samne|saamne)|के सामने|எதிரில்|எதிரே)/iu, 'Opposite ');
    take(/([^,.;।]+?)\s+(?:ke (?:peeche|piche)|के पीछे|பின்னால்|பின்புறம்)/iu, 'Behind ');
  }

  // --- line 1: whatever remains and looks like an address
  let city: string | undefined;
  const leftovers: string[] = [];
  let kept: string[] = [];
  // "." ends a sentence only when it does not follow an abbreviation such as "No." or "Rd."
  for (const sentence of text.split(/(?<!\b(?:no|st|rd|dr|apt|opp|h|bldg|mr|mrs))[.।!?]+\s+|\n|;/iu)) {
    const complaint = /(?:wrong|missing|incorrect|galat|not correct|change|गलत|ग़लत|தவறு|தப்பு)/iu.test(sentence) && !/\d/.test(sentence);
    if (complaint) { leftovers.push(sentence); continue; }
    const body = sentence.replace(/^.*?(?:address|addr|location|pata|it|पता|முகவரி|அட்ரஸ்)\s*(?:is|hai|h|now is|ye hai|yeh hai|to|है|यह है|:|-)+\s*(?=\S)/iu, (lead) => { leftovers.push(lead); return ''; })
      .replace(/^(?:(?:my|the|new|correct|full|complete|sahi|naya|mera|please|deliver|send|it|bring|to|at|update|change|address|पता|मेरा|नया|முகவரி|என்|புதிய)(?::|\s)+)+/iu, (lead) => { leftovers.push(lead); return ''; });
    for (const part of body.split(',')) {
      const p = trimTail(tidy(part));
      if (!p) continue;
      if (CITY.test(p)) { city = p.replace(/^new /i, ''); continue; }
      const looksAddress = KEYWORD.test(p) || KEYWORD_INDIC.test(p);
      if (YES_WORDS.test(p) || (TIME_ONLY.test(p) && !(looksAddress && /\d/.test(p)))) { leftovers.push(p); continue; }
      kept.push(p);
    }
  }
  const line = tidy(kept.join(', ')).replace(/^(?:office|home|ghar)\s*:\s*/i, '').replace(/^(?:house|ghar ka|flat) (?:no\.?|number)?\s*(?:is|hai|:)\s*(?=[a-z]?-?\d)/i, (m) => (/flat/i.test(m) ? 'Flat ' : 'House '));
  const strong = (KEYWORD.test(line) || KEYWORD_INDIC.test(line)) && (/\d/.test(line) || kept.length > 1 || Boolean(pincode));
  const houseNumber = /^(?:no\.? ?|#|h\.? ?no\.? ?|house (?:no\.?|number) ?(?:is )?)?[a-z]?[-/ ]?\d{1,4}[a-z]?(?:[-/]\w{1,4})?$/i.test(line);
  const listLike = /\d/.test(line) && kept.length >= 2 && !/[?]/.test(raw);
  let line1: string | undefined;
  if (line && line.length >= 2 && line.length <= 200 && (strong || listLike || (houseNumber && /house|flat|h\.? ?no|door|#/i.test(line)) || ((pincode || badPincode) && /\d/.test(line) && line.split(' ').length >= 2))) line1 = line;
  else { leftovers.push(...kept); kept = []; }

  if (!line1 && !landmark && !pincode && !badPincode) return null;
  // A lone number is only a pincode if it could be one ("at 5", "499 rupees" are not).
  if (!line1 && !landmark && !pincode && !mentionsPin && badPincode && /(?:rs|₹|rupee|rupay|amount|price)/i.test(lower)) return null;
  const rest = leftovers.join(' , ').toLowerCase().trim();
  return { line1, landmark, pincode, badPincode: pincode ? undefined : badPincode, city, rest, bare: !leftovers.join('').replace(/[\s,.]/g, '') };
}

/** "House 14" + "108, Civil Lines" -> "House 14, Civil Lines" when the customer only sends a house number. */
export function mergeLine1(incoming: string, onFile: string): string {
  const onlyHouse = !incoming.includes(',') && incoming.split(/\s+/).length <= 3 && /\d/.test(incoming) && !/road|street|nagar|colony|sector|lane/i.test(incoming);
  if (!onlyHouse) return incoming;
  const area = onFile.replace(/^[^,]*\d[^,]*,\s*/, '').trim();
  return area && area !== onFile ? `${incoming}, ${area}` : `${incoming}, ${onFile}`;
}
export const hasHouseNumber = (line1: string) => /\d/.test(line1);
