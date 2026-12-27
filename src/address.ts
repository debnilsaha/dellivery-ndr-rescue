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
  sameHouse?: boolean; // "only the street is wrong": the house number on file stays
  samePin?: boolean; // "the pincode is right"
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
  'flat|house|plot|door|floor|flr|shop|office|room|unit|h\\.? ?no\\.?|hno|ghar|makan|makaan|dukaa?n|veedu|veettu|veetu|veet+in|illa(?:th|dh)+in|kadai|maadi|madi|block|blk|sector|sec|phase|ward|building|bldg|फ्लैट|फ़्लैट|मकान|घर|प्लॉट|दुकान|शॉप|ऑफिस|ऑफ़िस|कमरा|मंज़िल|मंजिल|तल|सेक्टर|ब्लॉक|वार्ड|फ्लोर|फ़्लोर|बिल्डिंग',
  'பிளாட்|ப்ளாட்|ஃப்ளாட்|ஃபிளாட்|மனை|வீடு|வீட்டு|வீட்டின்|இல்லத்தின்|கதவு|கடை|ஆபிஸ்|ஆபீஸ்|அலுவலக|மாடி|தளம்|ஃப்ளோர்|செக்டர்|செக்டார்|பிளாக்|வார்டு|பில்டிங்|அறை|ரூம்',
);
/** Address words when a name or number stands beside them: "MG Road", "2nd Main". */
const AREA = words(
  'road|rd|street|st|lane|marg|gall?i|nagar|nagara|colony|cross|main|layout|society|enclave|vihar|extension|extn|apartments?|apts?|villas?|tower|towers|wing|residency|residence|heights|quarters?|complex|chawl|mohalla|chowk|bagh|puram|pet|salai|saalai|theru|veedhi|veethi|sandhu|gaon|gram|village|khurd|kalan|bazaar|bazar|market|circle|estate|gardens?|homes|mansion|niwas|nivas|bhavan|bhawan|kunj|plaza|arcade|centre|center|place|hills|garh|peth|kovil street|रोड|मार्ग|सड़क|गली|नगर|कॉलोनी|मोहल्ला|चौक|बाग|बाज़ार|बाजार|मार्केट|अपार्टमेंट|अपार्टमेंट्स|रेज़िडेंसी|रेजिडेंसी|टावर|टॉवर|कॉम्प्लेक्स|सोसाइटी|सोसायटी|विहार|एन्क्लेव|एक्सटेंशन|लेन|क्रॉस|लेआउट|गाँव|गांव|ग्राम|पेठ|सलाई|स्ट्रीट|विला|भवन|निवास',
  'ரோட|ரோட்|வளாக|சாலை|தெரு|வீதி|சந்து|நகர|காலனி|அபார்ட்மெ|அப்பார்ட்மெ|ரெசிடென்|ரெசிடென்சி|குடியிருப்பு|டவர|டவர்ஸ்|காம்ப்ளெக்ஸ|காம்ப்ளக்ஸ|மார்க்கெட்|லேன்|கிராஸ்|மெயின்|லேஅவுட்|கிராம|வில்லா|ஸ்ட்ரீட்|பஜார்|என்கிளேவ்|பவன்',
);
/** Everyday words that also occur inside names and addresses ("Old Post Office", "2nd Main", "टावर की चौथी मंज़िल"). */
const GLUE = words(
  'of|the|and|no|number|nos?\\.|num|nambar|sankhya|new|old|big|small|little|first|second|third|fourth|fifth|sixth|post|stop|stand|station|gate|police|bus|public|ji|enn?|good|store|stores|shop|office|doctor|dr\\.?|company|city|area|ka|ki|ke|naya|nayi|naye|purana|purani|purane|bada|badi|chota|choti|chhota|chhoti|pehli|pahli|dusri|doosri|teesri|का|की|के|नया|नई|पुराना|पुरानी|पुराने|बड़ा|बड़ी|बड़े|छोटा|छोटी|पहली|दूसरी|तीसरी|चौथी|नंबर|नम्बर|संख्या|नं\\.?|डॉ\\.?|पोस्ट|स्टॉप|दुकान|जी',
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
  ['label', 'after', words('land ?mark|लैंडमार्क|लैंड मार्क|निशानी', 'லேண்ட்மார்க்|லேண்ட் மார்க்|லேன்ட்மார்க்|அடையாளக்? குறி|அடையாள')],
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
      'ke (?:bilkul |bilkool |ekdum |just |theek |thik )?(?:paas|pass|pas|bagal|nazdeek|najdeek|nazdik|najdik|kareeb|karib)(?: hi| mein| me| main)?|ke (?:samee?p|nikat)|(?:paas|bagal) (?:mein|me|main)|के (?:बिल्कुल |बिलकुल |ठीक )?(?:पास|नज़दीक|नजदीक|निकट|क़रीब|करीब|बगल|बग़ल|समीप)(?: ही| में)?|(?:पास|बगल) में|aru[gk](?:il|e|a+ma+[iy])\\w*|pakk?ath\\w*|pakk?am|kitta|kitte|near-?la|nearla',
      'அருகில|அருகே|அருகாமை|பக்கத்தி|பக்கத்து|பக்கம|கிட்ட|அடுத்து',
    ),
  ],
  [
    'opposite',
    'before',
    words(
      'ke (?:bilkul |bilkool |ekdum |theek |thik |just |exactly |right |direct(?:ly)? |see?dh?[ea] )?(?:saamne|samne|saamney|samney|saame|opposite|opp)|के (?:ठीक |बिल्कुल |बिलकुल |एकदम )?(?:सामने|अपोजिट|अपोज़िट|ऑपोजिट|ऑपोज़िट)|(?:(?:nee?r(?:aa?(?:ga)?)?|sariyaa?ga|straight|direct|exact)(?:-?aa?)? ?)?(?:opp(?:osite)?[ -]?la|e[dt]h?ir\\w*)',
      '(?:நேர்?(?:ா|ாக)? ?|சரியா?க? )?(?:எதிரி|எதிரே|எதிர்)|நேரெதிர',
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
const NONE = words(
  "no|none|nothing|not|don't|dont|isn't|can't|cannot|unable|without|blank|empty|nahi|nahin|nhi|nai|illa|illai|illey|kidaiya\\w*|theriya(?:la|lai|thu|dhu|vill?ai)|varavill?ai|mudiyavill?ai|नहीं|नही|नो",
  'நோ|இல்ல(?!ம்|த்)|கிடையா|தெரியல|தெரியவில்ல|தெரியா|நினைவில்ல|மறந்து|முடியவில்ல|வரவில்ல',
);

/** Between a name and the word that makes it the landmark: "Ganesh temple is my landmark", "கணேஷ் கோவில் தான் லேண்ட்மார்க்" */
const IS_THE = words(
  'is|as|the|a|my|our|hai|hi|ko|ku|kku|la|k[eai]|mera|meri|hamara|thaan?|dhaan?|en|enga|के|की|का|को|ही|है|मेरा|मेरी|हमारा',
  'தான்|தா|என்|எங்க|எங்கள்',
);

/** The customer's own house: in "Ganesh temple ghar ke paas hai" and "Veetukku pakkathula Ganesh temple" it is not the landmark. */
const HOME = words(
  'house|home|residence|ghar|makaa?n|nivaa?s|niwaa?s|aa?waa?s|veedu|veet+(?:u|il|in|oda|[iu]?r?k+u)|illa(?:m|(?:th|dh)+(?:il|in|[iu]?r?k+u))|place|jagah|sthaa?n|idath\\w*|घर|मकान|निवास|आवास|जगह|स्थान',
  'வீட|இல்லம்|இல்லத்த|இடத்த',
);
const MINE = words(
  'my|our|mer[aei]|hamaa?r[aei]|apn[aei]|en|enga|engal|ena[dt]hu|en+udaiya|en+oda|मेर[ाेी]|हमार[ाेी]|अपन[ाेी]',
  'என்|எங்க|எனது|என்னுடைய|என்னோட|நம்ம',
);

/** "Koi dukaan, school ya mandir nahi hai": with one of these and a no, whatever is listed is not there. */
const ANY = words(
  'any|no|none|nothing|such|koi|kuch|aisa|aisi|e[nd]+[dt]?ha|e[dt]h?uvum|e[dt]h?aiyum|onnum|कोई|कुछ|ऐसा|ऐसी',
  'எந்த|எதுவும்|எதையும்|ஒன்னும்|ஒண்ணும்|ஒன்றும்',
);
const EXCEPT = words('but|only|except|besides|lekin|magar|bas|alaa?wa|si[vw]a+y?|thavira|aa?naa?l?|लेकिन|मगर|बस|अलावा|सिवा', 'ஆனால்|ஆனா|தவிர');

/** In front of the word "landmark": "I do not have a", "there is no" */
const HAS_NO =
  /(?:(?:not|n't|dont) (?:have|know|see|got)(?: of)?(?: an?| any)?|no|without|not any)(?: such| nearby| specific| particular| proper)? ?$/i;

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
/** "Doctor ke paas", "wife kitta": with a person, not near a place. */
const PERSON = words(
  'en|enga|unga|avan|aval|avanga|avar|wife|husband|mummy|mum|mom|papa|dad|amma|appa|anna|akka|thambi|bhai|bhaiya|behen|sister|brother|friends?|son|daughter|family|mama|doctor|dr|lawyer|boss|manager|teacher|driver|courier|guard|डॉक्टर|डाक्टर|पत्नी|पति|भाई|बहन|दोस्त|माँ|मम्मी|पापा|बेटे|बेटी|परिवार|घरवालों|मैनेजर|टीचर',
  'என்|எங்க|உங்க|அவ|டாக்டர்|மனைவி|கணவ|அம்மா|அப்பா|அண்ணன்|தம்பி|அக்கா|தங்கை|மாமா|பையன|பொண்ண|வைஃப்|ஃப்ரெண்ட்|நண்ப',
);
/** Colloquial Tamil "பின்னாடி" is "behind", but "பின்னாடி அனுப்புறேன்" is "I will send it later". */
const BEHIND_OR_LATER = words('pinn?aa?di', 'பின்னாடி');
const GIVE_OR_COME = words('(?:anupp|thar|soll|kudu|kodu|var|pann)[a-z]*', 'அனுப்|தர|சொல்|கொடு|குடு|வர|பண்ண');
/** A neighbour is a person, not a landmark. */
const NEIGHBOUR = words('next door(?: neighbou?rs?)?|neighbou?rs?|padosi|pados|pakkathu veet\\w*|पड़ोसी|पड़ोस', '(?:பக்கத்து|அண்டை) ?வீ');
const WORD = /[\p{L}\p{M}\p{N}]+(?:['’.&/-]+[\p{L}\p{M}\p{N}]+)*/uy;

// ---------- corrections: "108 is wrong, it is 47", "Tilak Nagar, not Civil Lines", "street and pincode are right" ----------
const SIX = '[1-9]\\d{2} ?\\d{3}';
const PIN_WORD =
  '(?:(?:postal )?pin ?code|pin ?no|pin|postal code|post code|zip ?code|zip|anjal (?:kuri\\w+|enn?|code)|पिन ?कोड|पिन|डाक कोड|பின் ?கோடு|பின் ?கோட்|பின் ?நம்பர்|பின்|(?:அஞ்சல்|தபால்) ?(?:குறியீ|எண்|கோடு)[\\u0b80-\\u0bff]*)';
const MARK = '§'; // stands for "the street is"
const START = '(?<![\\p{L}\\p{M}\\p{N}])';
const HOUSE_NUMBER = words(
  '(?:house|flat|door|plot|ghar|makaa?n|veedu|veet?tu|veet+in|illa(?:th|dh)+in|मकान|घर|फ्लैट|फ़्लैट|प्लॉट)(?: ka| ki| का| की)? ?(?:no\\.?|num|number|nambar|sankhya|enn?|नंबर|नम्बर|संख्या)|h\\.? ?no\\.?|hno',
  '(?:வீட்டு|வீட்டின்|வீடு|இல்லத்தின்|மனை|கதவு|பிளாட்|ப்ளாட்|ஃப்ளாட்) ?(?:எண்|நம்பர)',
).source;
const STREET = words(
  'street|road|area|colony|locality|gal?i|gully|sadak|ilaa?ka|moh?alla|theru|गली|सड़क|रोड|स्ट्रीट|एरिया|मोहल्ला|इलाका|क्षेत्र',
  'தெரு|ரோடு|ஏரியா|சாலை|வீதி|பகுதி',
).source;
const REST = words('rest|everything else|other(?: things| details| parts)?|remaining|baa?ki|बाकी|बाक़ी|mat+[rh]a\\w*', 'மற்ற|மத்த').source;
/** Behind a value. "47 not 108" says yes to 47, "108 is not my number" says no to 108. */
const NOT = words(
  "nahi|nahin|nhi|नहीं|नही|illa|illai|illey|alla|(?:(?<=(?:is|was) )(?:not|no longer)|isn't|wasn't)(?! (?:wrong|incorrect|chang|far|near))",
  'இல்ல|அல்ல',
).source;
const WRONG = `${
  words(
    'wrong|incorrect|not (?:right|correct)|gh?alat|गलत|ग़लत|(?:sahi|theek|thik|correct|सही|ठीक) (?:nahi|nahin|nhi|नहीं|नही)|thap+[ua]\\w*|thav[ua]r\\w*|(?:sari|seri|correct) ?(?:illa|illai|illey)',
    'தப்ப(?!ில்ல)|தவற|சரி ?யி?ல்ல|சரி இல்ல',
  ).source
}(?!\\s*${NOT})`; // "galat nahi hai" is not wrong
const RIGHT = `${
  words(
    'same|right(?! now)|correct|fine|perfect|okay|ok|sahi|theek|thik|barabar|wahi|vahi|सही|ठीक|बराबर|वही|sari|seri|sariya\\w*|seriya\\w*|adh?e|adhu ?dh?aan',
    'சரி(?! ?யி?ல்ல)|அதே|கரெக்ட்|ஓகே|ஓக்கே',
  ).source
}(?!\\s*(?:not|${NOT}))`;
const LINK =
  '(?:\\s+(?:is|was|hai|है|tha|था|to|toh|तो|dh?aan|தான்|wala|likha|diya|वाला|लिखा|written|given|shown|nu|nnu|pott?[au]\\w*|irukk?\\w*)(?![\\p{L}\\p{M}]))*\\s*'; // "108 nu potadhu wrong"
const NOT_BEFORE = `${START}(?:not|isn't|instead of|(?:old|purana|पुराना|பழைய)(?: (?:address|one|pata|${PIN_WORD}|पता|முகவரி))?)(?: is| was| hai| tha| है| था|:)*\\s+`;
const INSTEAD = words(
  'ki jagah|ke (?:badle|bajaye?|sthaa?n (?:par|pe))|की जगह|के (?:बदले|बजाय|स्थान पर)|(?:enba[dt]h[ai]r?k+u )?(?:k?ku )?(?:badh?il|pathil)\\w*',
  '(?:-?க்கு |என்பதற்குப்? )?பதில',
).source;
const NOT_AFTER = `${LINK}(?:${WRONG}|${NOT}|${INSTEAD})`;
const CALLED_WRONG = new RegExp(`^${LINK}(?:${WRONG}|${INSTEAD})`, 'iu');
const IS_NOT = new RegExp(`^${LINK}${NOT}`, 'iu');
/** "Street and pincode are right": close together in one part of a sentence, with no other verdict in between. */
const called = (what: string, verdict: string, text: string) =>
  new RegExp(
    `${START}${what}(?:(?!${START}(?:${WRONG}|${RIGHT}|not|${NOT}))[^\\d,.;।!?]){0,30}${START}${verdict}|${START}${verdict}\\s+${what}`,
    'iu',
  ).test(text);
/** "... and the street and pincode are correct": parts that are named, but do not change. */
const PART = `(?:${[
  `(?:\\d{1,4}[a-z]?\\s+)?${HOUSE_NUMBER}(?:\\s*[:=]?\\s*\\d{1,4}[a-z]?(?![\\p{L}\\p{M}\\d/-]))?`, // "108 house number", "house number: 108"
  `\\d{1,4}[a-z]?\\s+${words('number|nambar|नंबर|नम्बर', 'நம்பர|எண்').source}`,
  `${STREET}(?:\\s+(?:name|ka naam|का नाम|peyar|peru|பெயர்|பேர்)(?![\\p{L}\\p{M}]))?`,
  `${PIN_WORD}(?![a-z\\u0900-\\u097f])[\\u0b80-\\u0bff]*`,
  'பின் ?நம்பர[\\u0b80-\\u0bff]*',
  words('city|town|shehar|sheher|शहर', 'நகரம|ஊர').source,
].join('|')})`;
const PARTS = new RegExp(PART, 'giu');
const JOIN = `(?:[\\s,&]|${SIX}(?!\\d)|${START}${words('and|or|the|my|our|also|both|as well as|aur|mera|meri|mere|wal[ai]|और|मेरा|मेरी|मेरे|वाला|वाली|um|en|matrum|என்|மற்றும்').source})+`;
const STILL = `(?:\\s|${START}${
  words(
    'is|are|was|were|has|have|the|both|all|also|still|already|absolutely|perfectly|remains?|stays?|exactly|hai|hain|bhi|dono|sab|bilkul|ekdum|है|हैं|भी|दोनों|सब|बिल्कुल|एकदम|um|dh?aan|thaan|ellaa?m|rendum',
    'தான்|எல்லாம்|ரெண்டும்|இரண்டும்',
  ).source
})+`;
const KEPT = words(
  'as (?:(?:it|they|these|those) )?(?:is|was|are|were)|as (?:given|before|mentioned|shown|written|in the order|on the order|on file)|unchanged|not chang(?:ed|ing)|waisa hi|waise hi|mat badal\\w*|वैसा ही|वैसे ही|वैसी ही|मत बदल\\S*|maat?h?r?a vend\\w*|(?:(?:la|me|mein|में) )?(?:koi |कोई |endha )?(?:changes?|badlaa?v|maatram|बदलाव) (?:illa\\w*|nahi|nahin|nhi|नहीं)',
  'உட்பட|தப்பில்ல|தப்பு இல்ல|மாறல|மாறவில்ல|மாற்றம் இல்ல|(?:மாற்ற|மாத்த) வே',
).source;
const CONFIRMED = new RegExp(
  `((?:${START}${words('and|but|while|the|my|our|aur|lekin|par|mera|meri|और|लेकिन|मेरा|मेरी|en|aanaa?l?', 'என்|ஆனால்|ஆனா').source}\\s+)*)` +
    `${START}${PART}(?:${JOIN}${PART}){0,4}(?:\\s+${SIX}(?!\\d))?${STILL}(?:${RIGHT}|${KEPT})|${START}${words("same|wahi|vahi|वही|adh?e|including|especially|details,?|(?:right|correct|fine|ok|okay) (?:for|about)(?: the| my)?|(?:no changes? (?:in|to)|(?:no need to|do not|don't|dont) (?:change|touch|update))(?: the| my)?", 'அதே').source}\\s+${PART}(?:${JOIN}${PART})*`,
  'giu',
);
/** "The road is correct" confirms the street, "Ring Road is correct" names it. */
const isLabel = (phrase: string, joined: string | undefined, before: string) => {
  if (joined || !new RegExp(`^${STREET}`, 'iu').test(phrase)) return true;
  const word = before.match(/[\p{L}\p{M}\p{N}'-]+(?=\s*$)/u)?.[0];
  return !word || /^\d+[a-z]?$/i.test(word) || NOT_IN_NAME.test(word) || new RegExp(`^${REST}$`, 'iu').test(word);
};

/** "Street: Tilak Nagar", "and the street is Tilak Nagar", "gali ka naam Tilak Nagar hai": what follows such a label is the street. */
const AND = 'and|the|my|our|aur|mera|meri|और|मेरा|मेरी|en|என்';
const LABEL = new RegExp(
  `(?:${START}(?:${AND})\\s+)*${START}(?:${STREET}|building|society|apartment)(?:\\s*(?:name|ka naam|का नाम|peyar|peru|per|பெயர்|பேர்)\\s*(?:is|hai|है|[:=-])?|(?<=(?:^|[,;.]\\s*|${START}(?:${AND})\\s+)[\\p{L}\\p{M}]+)\\s*(?:is|[:=]))\\s+(?=[\\p{L}\\d])`,
  'giu',
);
/** "the 6-digit pincode", "6 अंकों का पिनकोड": how long it is, not what it is */
const DIGIT_COUNT = /(?<![\p{L}\p{N}])\d[\s-]?(?:digits?|अंक(?:ों)?(?: का| के| वाला)?|இலக்க[\p{L}\p{M}]*|ilakka\w*)(?![\p{L}\p{M}])/giu;
/** "streetum pincode-a": Tamil endings on English words */
const LABEL_ENDING =
  /(?<=(?<![\p{L}])(?:street|road|area|colony|city|pin ?code|number|name|address|landmark|correct|right|same))(?:-(?=(?:um|u|la|aa?|ah|ku|nn?u|e)(?![\p{L}]))|(?=(?:um|u)(?![\p{L}])))/giu;
/** "எண்ணை", "நம்பரும்", "தெருவோ", "பின்கோட்டை": "number", "street" and "pincode" with an ending */
const TAMIL_LABEL = /(?:(எண்)ண(?:ை|ும்|ோ|ு)|(நம்பர)(?:ை|ும்|ோ|ு)|(தெரு)வ(?:ை|ும்|ோ|ு)|(பின் ?கோ)(?:ட்)?ட(?:ை|ும்|ோ))(?![\p{L}\p{M}])/gu;
/** "I can't tell you house number street landmark pincode": the names of the parts, and none of them is given. */
const LABELS = new RegExp(
  [
    HOUSE_NUMBER,
    STREET,
    PIN_WORD,
    words(
      'house|flat|ghar|makaa?n|veedu|veet?tu|number|no|num|nambar|name|address|place|home|location|jagah|idam|about|my|or|ya|and|aur|new|old|exact|correct|nay[aei]|pu[dt]h?(?:u|iya)|नंबर|नम्बर|नाम|जगह|घर|या|और|नया|नए|नये|नई',
      'எண்|நம்பர்|பெயர்|பேர்|முகவரி|இடம்|புது|புதிய|பழைய|வீட்டு',
    ).source,
  ].join('|'),
  'giu',
);
const labelsOnly = (s: string) => !/[\p{L}\p{N}]/u.test(s.replace(LABELS, ' '));
/** "House number and street 47 Tilak Nagar", "street Tilak Nagar" */
const LABELS_IN_FRONT =
  /^(?:(?:(?:house|flat|number|no\.?)\s+)*(?:and|&|aur)\s+(?:street|road|area)(?:\s+name)?\s+(?=\d)|(?:sadak|सड़क)\s+|(?:street|road|area|locality|ilaa?ka|theru|रोड|एरिया|इलाका|क्षेत्र|தெரு|ஏரியா|பகுதி)\s+(?!no|number|नंबर|எண்|\d))/iu;
/** Without endings that are no part of the name: "நகரும்", "நகர் பகுதியில்" -> "நகர்", "லைன்ஸ்தான்" -> "லைன்ஸ்", "Civil Lines wali street" */
const bareName = (s: string) =>
  s
    .replace(/\s+(?:wal[aei]|वाल[ाेी])\s+(?:street|road|gali|area|सड़क|गली|रोड|एरिया)$/iu, '')
    .replace(/(?:\s+(?:பகுதியில்|பகுதியிலே|pagu[dt]h?i(?:yil|la))|(?<=[a-z]{3})-(?:il|la|le))$/iu, '')
    .replace(/(?<=[\p{L}\p{M}]{2})(?:வும்|-?(?<!ஜஸ்|துஸ்|கிஸ்)தான்|ன்னு|(?<=்)னு|(?<=தெரு)வில்|(?<=சாலை|வீதி|காலனி)யில்)$/u, '')
    .replace(/(?<=நகர|லைன்ஸ)ில்$/u, '்')
    .replace(/(?<=[\p{L}\p{M}]{2})ும்$/u, '்');
const JUST_AREA = /(?<=\s)(?:area|side|ilaa?ka|kshetra|pagu[dt]h?i|क्षेत्र|इलाका|एरिया|பகுதி|ஏரியா)[\p{L}\p{M}]*$/iu;
const ADDRESS_IS_RIGHT = new RegExp(`${START}${words('address|addr|pata|पता', 'முகவரி|அட்ரஸ').source}${STILL}${RIGHT}`, 'iu');
const LANDMARK_WORD = new RegExp(START + RELATIONS[0]![2].source, 'iu');
/** "47 is my house number" */
const IS_MY_HOUSE = new RegExp(
  `(?<![\\p{L}\\p{M}\\d/-])(\\d{1,4}[a-z]?)\\s+(?:is|hai|है|dh?aan|thaan|தான்)\\s+(?:(?:my|the|our|mera|meri|mere|मेरा|मेरे|en|enga|என்|எங்க)\\s+)?(${HOUSE_NUMBER})(?!\\s*(?:is|hai|है|:)?\\s*\\d)`,
  'giu',
);
const AND_HOUSE =
  /\s+(?:and|aur|और|&)\s+(?:(?:the|my|mera|meri|मेरा|मेरी)\s+)?(?=(?:house|flat|door|plot|shop|ghar|makaa?n|मकान|घर|फ्लैट)(?![\p{L}\p{M}]))/giu;
const NUMBER_OR_NAME = words('number|num|no|nambar|sankhya|enn?|name|naam|peyar|peru|नंबर|नम्बर|संख्या|नाम', 'எண்|நம்பர்|பெயர்|பேர்');
const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Everyday words that never belong to the street name behind them: "but the street", "47 dhaan street". Others do: "Ring Road". */
const NOT_IN_NAME = new RegExp(
  `^(?:${[
    'my|your|our|his|her|the|this|that|same|a|an|to|at|on|in|is|are|was|be|it|its|from|and|or|but|because|so|if|then|for|with|by|which|what|where',
    'should|will|can|have|has|not|no|yes|ok|okay|please|pls|kindly|only|also|just|now|here|there|actually|name|called|wrong|right|correct|order|orders',
    'ar+e+y?|oh+o?|hey|hello|hi|sorry|sir|madam|update|change|add|write|put|dekho|suno|ach+a|अरे|ओह|सर|मैडम|कृपया|சாரி|சார்',
    'mer[aei]|hamar[aei]|aapk[aei]|apk[aei]|tumhar[aei]|usi|isi|us|yeh|ye|woh|wo|wahi|yahi|sahi|galat|ghalat|theek|hai|hain|tha|thi|ko|se|me|mein|par|pe|aur|ya|toh?|bhi|hi|bas|sirf|nahi|haan|ji|ab|abhi|phir|fir|lekin|magar|matlab',
    'en|enga|enoda|ennoda|indha|andha|dh?aan|thaan|than|mattum|um|la|ku|illa|illai|aanaa?|aama|sari|seri|inga|anga|ippo|iruk\\w*',
    'मेर.*|हमार.*|आपक.*|उस.*|इस.*|यह|ये|वह|वही|यही|सही|गलत|ग़लत|ठीक|है|हैं|था|थी|में|से|पर|को|और|या|तो|भी|ही|बस|सिर्फ|नहीं|हाँ|जी|अब|फिर|लेकिन|मगर',
    'என்|எங்க.*|உங்க.*|அந்த|இந்த|சரி.*|தப்ப.*|தவற.*|தான்|மட்டும்|இல்ல.*|ஆனா|ஆனால்|ஆமா|ஆம்|இங்க|அங்க|இருக்.*',
  ].join('|')})$`,
  'iu',
);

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
const isLandmark = (word: string) => is(LANDMARK_TYPE, word) || is(COMPOUND, word); // "temple", "bus stop"
const SOLID: Kind[] = ['name', 'area', 'unit', 'number'];

/** "சொல்லக்கூடிய", "sollakkoodiya", "kurippidaththakka": worth telling, notable */
const ABLE = /(?:க்?கூடிய|த்?தக்க|k?kk?oo?diya|th?th?ak+a)$/iu;
/** Tamil verbs in Latin letters are spelled in many ways: "irukk" + "iradhu", "anuppu" + "giren", "varuv" + "aanga". */
const VERB_ENDING =
  /^(?:[kg]?[iu]?n?d?r(?:adh?u|athu|en|om|aa?r(?:gal)?|eergal|irgal|eenga|aanga)|[ua]{1,2}(?:dh?|th)u(?:nga)?|(?:ee|i|aa|u)?nga(?:l|la)?|attum|alaa?m|avum|anum|a(?:vill)?ai|avendum|aa?ga|aa?na(?:dh?u|thu)?|udaiya|gal|konga|(?:zhu|lu)?(?:dh|th)u|[dt]haan)$/;

/** "naalaikku" is talk, but "Melaur" only happens to begin like "mela". */
function isTalk(whole: string): boolean {
  const word = whole.replace(/(?<=[\p{L}\p{M}]{2})(?:க்கோங்க|ன்னு|தான்|தானே|ங்க)$/u, ''); // "சரிதான்" is "சரி" with emphasis
  if (ABLE.test(whole)) return true;
  const known = everyday(word) ?? everyday(whole);
  if (!known) return false;
  if (known.length === word.length || (known.length > 3 && VERB_ENDING.test(word.slice(known.length).toLowerCase()))) return true;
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
    const buildingName = x.kind === 'area' && before?.kind === 'name' && !isLandmark(before.text); // "Shanti Niwas ke paas"
    if (
      is(HOME, x.text) &&
      !numberNext &&
      before?.kind !== 'number' &&
      ((before && is(MINE, before.text)) || (next?.kind === 'relation' && next.from === 'before' && !buildingName))
    )
      x.kind = 'talk';
    if (
      x.kind === 'unit' &&
      !numberNext &&
      before?.kind !== 'number' &&
      !(before && is(ORDINAL, before.text)) &&
      !(next?.kind === 'name' && next.text.length <= 2)
    )
      x.kind = before?.kind === 'name' ? 'area' : 'talk'; // "Prestige Building" is a name, "my house" is talk
    if (
      x.kind === 'relation' &&
      ((x.from === 'before' && before && is(PERSON, before.text)) || (is(BEHIND_OR_LATER, x.text) && next && is(GIVE_OR_COME, next.text)))
    )
      x.kind = 'talk';
    // "2nd Main", "Main Road", but Hinglish "address main baad mein bhejunga" (I will send it later)
    if (
      /^main$/i.test(x.text) &&
      before?.kind !== 'number' &&
      !(before && is(ORDINAL, before.text)) &&
      next?.kind !== 'area' &&
      !numberNext
    )
      x.kind = 'talk';
    const joins =
      solid(next) ||
      (next?.kind === 'glue' && !/^(?:and|the)$/i.test(next.text) && (!/^(?:k[aei]|का|की|के)$/i.test(next.text) || solid(out[i + 2]))); // not "Mumbai ka hai"
    if (x.kind === 'place' && ((joins && !solid(before)) || /^of$/i.test(before?.text ?? ''))) x.kind = 'name'; // "Delhi Public School", "Bank of India"
    // An everyday word inside a name: "Anna Nagar", "Ring Road", "Dr. Baba Saheb Hospital"; but not "my road".
    if (
      x.kind === 'talk' &&
      !NOT_IN_NAME.test(x.text) &&
      (next?.kind === 'area' ||
        (next?.kind === 'name' &&
          (isLandmark(next.text) ||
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
    // "New No. 47, Old No. 108" (Chennai)
    const oldNo = () => is(words('new|old', 'புதிய|பழைய'), all[from]!.text) && next()?.kind === 'glue' && all[from + 2]?.kind === 'number';
    while (
      from <= to &&
      all[from]!.kind === 'glue' &&
      !oldNo() &&
      ((is(EDGE_GLUE, all[from]!.text) && next()?.kind !== 'name' && next()?.kind !== 'area') ||
        (/^no$/i.test(all[from]!.text) && next()?.kind !== 'number') || // "No the house number is 47"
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

/**
 * We asked for a landmark, and the answer is "koi dukaan, school ya mandir nahi hai" or "no shop or temple nearby": what is listed is
 * not there. It becomes talk. Kept is what stands in another part: "Ganesh temple irukku, vera edhuvum illai" (nothing else).
 */
function denyLists(all: Token[]): boolean {
  let denied = false;
  for (let from = 0; from < all.length; ) {
    const border = all.findIndex((x, k) => k >= from && (x.kind === 'stop' || is(EXCEPT, x.text)));
    const to = border < 0 ? all.length : border;
    const first = from === 0 && is(NONE, all[0]!.text) && all[1]?.kind === 'comma' ? 2 : from; // "No, near Ganesh temple"
    const find = (re: RegExp) => all.findIndex((x, k) => k >= first && k < to && is(re, x.text));
    const part = (at: number) => all.slice(from, at).filter((x) => x.kind === 'comma').length;
    const no = find(NONE),
      any = find(ANY),
      runs = runsOf(all).filter((r) => r.from >= first && r.to < to);
    const generic = (r: Run) => r.words.every((x) => isLandmark(x.text) || x.kind === 'glue' || x.kind === 'unit');
    const [low, high] = [part(no), part(any)].sort();
    for (const r of runs)
      if (no >= 0 && (any < 0 ? runs.every(generic) : generic(r) || (part(r.from) >= low! && part(r.from) <= high!))) {
        for (const x of r.words) x.kind = 'talk';
        denied = true;
      }
    denied ||= no >= 0 && any >= 0;
    from = to + 1;
  }
  return denied;
}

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
    .replace(/த்திற்கு$/u, 'ம்')
    .replace(/வுக்கு$/u, '')
    .replace(/ுக்கு$/u, '்')
    .replace(/க்கு$/u, '');

/**
 * `awaiting`: the part we have just asked for, so a short answer such as "Ganesh temple" or "47" can be placed.
 * `onFile`: line 1 as we know it, so we notice which part of it is called wrong.
 */
export function extractAddress(
  raw: string,
  awaiting?: AgentState['awaiting'],
  onAddress = Boolean(awaiting),
  onFile = '',
): ExtractedAddress | null {
  let text = toAsciiDigits(raw)
    .normalize('NFC')
    .replace(/[\r\n]+/g, ' ; ')
    .replace(/[“”„"«»]/g, ' ')
    .replace(/[’‘]/g, "'")
    .replace(
      /(?<=\d)(?:-?(?:[வயம]?ும்|ம்|(?:ன்)?னு|ல்?|க்கு|தான்|ஆக?|ங்க|um|nn?u)|-(?:la|le|ku|il|dh?aan))(?![\p{L}\p{M}]| ?பதில| ?badh?il| ?pathil)/gu,
      '',
    ) // "400021-ம்": Tamil endings
    .replace(DIGIT_COUNT, ' ')
    .replace(LABEL_ENDING, ' ') // "streetum", "pincode-a"
    .replace(TAMIL_LABEL, (_, number, name, street, pin) => (number ? 'எண்' : name ? 'நம்பர்' : street ? 'தெரு' : `${pin}டு`))
    .replace(/\s+/g, ' ')
    .trim();
  const mentionsPin = new RegExp(`(?<![\\p{L}])${PIN_WORD}(?![\\p{L}\\p{M}])`, 'iu').test(text);
  const phone = /(?:\+?91[\s-]?)?(?<!\d)[6-9]\d(?:[\s-]?\d){8}(?!\d)/g;
  text = text.replace(phone, ' ');
  const whole = text;
  let confirmed = '';
  const houseOnFile = splitLine(onFile)[0]
    .match(/\d+[a-z]?/i)?.[0]
    .toLowerCase();
  text = text.replace(CONFIRMED, (phrase: string, joined: string | undefined, at: number) => {
    if (!isLabel(phrase, joined, whole.slice(0, at))) return phrase;
    const values: string[] = phrase.match(new RegExp(`(?<!\\d)${SIX}(?!\\d)`, 'g')) ?? [];
    for (const [part] of phrase.matchAll(PARTS)) {
      const number = part.match(/\d+[a-z]?/i)?.[0].toLowerCase();
      if (number && number !== houseOnFile)
        values.push(part); // "house number 47 and the street are correct": 47 is new
      else confirmed += number ? ' house number' : ` ${part}`;
    }
    return ` , ${values.join(' , ')} , `;
  });

  // ---- pincode: "not 400021, it is 400022"
  const denied = text.replace(new RegExp(`${NOT_BEFORE}(?:${PIN_WORD}\\s+)?${SIX}(?!\\d)|(?<!\\d)${SIX}${NOT_AFTER}`, 'giu'), ' ');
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
  const said = whole.replace(new RegExp(`(?<!\\d)${SIX}(?!\\d)`, 'g'), ' ');
  const stays = (part: string) => new RegExp(START + part, 'iu').test(confirmed) || called(part, RIGHT, said);
  text = text
    .replace(new RegExp(`(?<![\\p{L}])${PIN_WORD}(?![\\p{L}\\p{M}])[^\\d,.]{0,20}\\d[\\d ]{0,9}`, 'giu'), ' , ')
    .replace(/(?<![\d/-])[1-9]\d{2} ?\d{3}(?![\d/-])/g, ' , ');
  if (badPincode) text = text.replace(new RegExp(`(?<!\\d)${badPincode}(?!\\d)`, 'g'), ' , ');
  // What they call wrong is no part of the new address.
  const [house, street] = splitLine(onFile);
  const drop = (part: string) => {
    const before = text;
    text = text.replace(
      new RegExp(`${NOT_BEFORE}${part}(?![\\p{L}\\p{M}\\d/-])|(?<![\\p{L}\\p{M}\\d/-])${part}${NOT_AFTER}`, 'giu'),
      ' , ',
    );
    return text !== before;
  };
  if (street) drop(`${literal(house)}[\\s,]*${literal(street)}`);
  let newStreet = Boolean(street && drop(literal(street))) || called(STREET, WRONG, said);
  const newHouse = drop('\\d{1,4}[a-z]?') || called(HOUSE_NUMBER, WRONG, said);
  // A label becomes a mark in front of the street. "House number is 42" -> "House 42", "मकान नंबर: 42" -> "मकान नंबर 42"
  text = text
    .replace(IS_MY_HOUSE, '$2 $1')
    .replace(LABEL, ` ${MARK} `)
    .replace(AND_HOUSE, ' , ')
    .replace(
      /(?<![\p{L}])(house|flat|door|plot|shop)(?: ?no\.?| ?number)?\s*(?:is|hai|:)\s*(?=[a-z]?-?\d)/giu,
      (_, w: string) => (/^[A-Z]/.test(w) ? w : w[0]!.toUpperCase() + w.slice(1)) + ' ',
    )
    .replace(
      new RegExp(
        `(${START}(?:${HOUSE_NUMBER}|${words('ghar|makaa?n|मकान|घर|फ्लैट', 'வீடு|மனை|கதவு|பிளாட்').source}))\\s*:\\s*(?=[a-z]?-?\\d)`,
        'giu',
      ),
      '$1 ',
    );

  const all = tokens(text);
  const noneThere = awaiting === 'landmark' && denyLists(all);
  // "It is 47 street and pincode are right": this street is no name.
  const sameStreet = stays(STREET);
  if (sameStreet)
    all.forEach((x, i) => {
      if (x.kind === 'area' && /^\d+[a-z]?$/i.test(all[i - 1]?.text ?? '') && new RegExp(`^${STREET}`, 'iu').test(x.text)) x.kind = 'talk';
    });
  const span = (from: number, to: number) => tidy(text.slice(all[from]!.at, all[to]!.end));
  const of = (r: Run) => span(r.from, r.to);
  const has = (r: Run, ...kinds: Kind[]) => r.words.some((x) => kinds.includes(x.kind));
  const isStreet = (r: Run) => all[r.from - 1]?.text === MARK;
  const use = (from: number, to: number) => {
    for (let k = from; k <= to; k++) all[k]!.kind = 'used';
  };

  for (const r of runsOf(all)) {
    const behind = text.slice(all[r.to]!.end);
    // "सिविल लाइन्स गलत है", "Tilak Nagar hai, Civil Lines nahi"
    if (!CALLED_WRONG.test(behind) && !(IS_NOT.test(behind) && runsOf(all).some((x) => x !== r && x.from !== r.from && has(x, 'area'))))
      continue;
    use(r.from, r.to);
    newStreet = true;
  }

  // ---- landmark
  let landmark: string | null | undefined;
  const prefix: Record<Side, string> = { near: '', label: '', opposite: 'Opposite ', behind: 'Behind ' };
  /** "Flat 302 Shanti Nagar SBI ATM ke paas": the landmark starts after the last address word. But behind "House 47, Tilak Nagar," it is all of "MG Road metro station". */
  const cut = (run: Run): Run => {
    const earlier = runsOf(all).filter((x) => x.to < run.from);
    if (earlier.some((x) => has(x, 'number')) ? earlier.some((x) => has(x, 'area')) : !has(run, 'number', 'unit')) return run;
    let k = run.words.length - 2;
    while (k >= 0 && !['area', 'unit', 'number'].includes(run.words[k]!.kind)) k--;
    return { ...run, from: run.from + k + 1, words: run.words.slice(k + 1) };
  };
  /** "opposite Lakshmi Temple Indiranagar": it ends with the word that says what it is. */
  const end = (run: Run): Run => {
    const k = run.words.findIndex(
      (x, n) =>
        n > 0 && isLandmark(x.text) && !(run.words[n + 1] && (isLandmark(run.words[n + 1]!.text) || run.words[n + 1]!.kind === 'glue')),
    );
    return k < 0 ? run : { ...run, to: run.from + k, words: run.words.slice(0, k + 1) };
  };
  /**
   * "I don't have a landmark to share", "landmark illa": a no in the same part of the sentence. But "no, the landmark is SBI" names one,
   * and in "that is not my address, it is 47 Tilak Nagar Ganesh temple landmark" the no is about something else.
   */
  const denies = (i: number, named: boolean) => {
    if (HAS_NO.test(text.slice(0, all[i]!.at)) && !/^\s*(?:is|hai|है|[:=-])/i.test(text.slice(all[i]!.end))) return true;
    const border = (x: Token) => x.kind === 'stop' || x.kind === 'comma';
    const place = (x: Token) => ['number', 'area', 'unit'].includes(x.kind) || (SOLID.includes(x.kind) && isLandmark(x.text));
    const from = named ? i : all.findLastIndex((x, k) => k < i && (border(x) || place(x))),
      to = all.findIndex((x, k) => k > i && border(x));
    return all.slice(from + 1, to < 0 ? undefined : to).some((x) => is(NONE, x.text));
  };
  /** "Landmark Murugan temple ku opposite la irukku". But in "landmark Ganesh temple opposite SBI" it belongs to SBI. */
  const sideAfter = (run: Run) => {
    const behind = all.slice(run.to + 1, run.to + 4);
    const k = behind.findIndex((x) => x.kind === 'comma' || x.kind === 'stop' || (x.kind === 'relation' && x.side !== 'label'));
    const next = all[run.to + k + 2];
    return k >= 0 && (behind[k]!.from === 'before' || !next || !SOLID.includes(next.kind)) ? behind[k]!.side : undefined;
  };
  const found: { text: string; run: Run; rank: number; label: number; beside: boolean }[] = [];
  /** "Ganesh temple", "Reliance Fresh". Not named: "Ganesh mandir hai, isse landmark maaniye" (please take it as the landmark). */
  const named = (x: Run) =>
    x.words.some(
      (w, k) => isLandmark(w.text) || (/^[A-Z]/.test(w.text) && !(k === 0 && [undefined, 'stop'].includes(all[x.from - 1]?.kind))),
    );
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
    const between = next ? all.slice(i + 1, next.from) : [];
    // "Only a landmark to add: Ganesh temple"
    const listed = r.side === 'label' && between.at(-1)?.text === ':' && !between.some((x) => x.kind === 'stop');
    const after = next && (listed || between.every(small)) ? end(next) : undefined;
    const link = all.slice((last?.to ?? i) + 1, i),
      atHome = link.some((x) => is(HOME, x.text));
    const before =
      last &&
      link.every((x) => x.kind === 'relation' || [IS_THE, HOME, MINE].some((re) => is(re, x.text))) &&
      !(atHome && after && has(last, 'number', 'area', 'unit')) // "47 Tilak Nagar ghar ke paas Ganesh mandir"
        ? cut(last)
        : undefined;
    // "Ganesh temple landmark, Tilak Nagar, house 47": the landmark is the one that is a landmark
    const usual = (x?: Run) => Boolean(x?.words.some((w) => SOLID.includes(w.kind) && isLandmark(w.text)));
    const behind = r.side === 'label' && usual(before) && !usual(after);
    const run = r.from === 'after' && !behind ? (after ?? before) : (before ?? after);
    if (r.side === 'label' && denies(i, Boolean(after?.words.length))) landmark = null;
    else if (run?.words.length && !(run.words.length === 1 && run.words[0]!.kind === 'number') && !labelsOnly(span(run.from, run.to))) {
      const side =
        r.side !== 'label'
          ? r.side!
          : (all.slice(i, run.from).find((x) => x.side && x.side !== 'label')?.side ?? sideAfter(run) ?? 'label');
      found.push({
        text: prefix[side] + withoutEnding(span(run.from, run.to)),
        run,
        rank: run.words.length === 1 && !named(run) ? -1 : r.side === 'label' ? 2 : Number(run.words.length > 1) + Number(usual(run)) / 2,
        label: run === before ? i : -1,
        beside: r.side !== 'label',
      });
    }
  }
  // "Landmark: ..." beats "near ...", a name beats "near the college", a bank beats "near the main road", and one unknown word is the last choice
  const best = found.sort((x, y) => y.rank - x.rank)[0];
  const isNone = landmark === null || noneThere;
  const elsewhere = runsOf(all).some((x) => x.words.length > 1 && isLandmark(x.words.at(-1)!.text));
  if (best && !(isNone ? !named(best.run) : best.rank < 0 && elsewhere)) {
    landmark = best.text;
    use(best.run.from, best.run.to);
    // "Opposite Ganesh temple, near the main road": the main road is beside the house, it is not the street
    for (const x of found) if (x !== best && x.beside && !has(x.run, 'number', 'unit')) use(x.run.from, x.run.to);
    if (best.label >= 0) all[best.label]!.kind = 'comma'; // "47 Ganesh temple landmark Tilak Nagar": the street goes on behind it
  }

  // ---- line 1: the run with the house number, and the runs around it
  let runs = runsOf(all);
  if (landmark === undefined) {
    // "House 47, Tilak Nagar, Ganesh temple", or without commas: "47 tilak nagar ganesh temple"
    const landmarks = runs.filter((r) => isLandmark(r.words.at(-1)!.text));
    const own = landmarks.find(
      (r) =>
        !has(r, 'number', 'unit') &&
        (awaiting === 'landmark' || runs.length > 1 || stays(REST) || ADDRESS_IS_RIGHT.test(said) || LANDMARK_WORD.test(said)),
    );
    const long = landmarks.find((r) => has(r, 'number') && has(r, 'area'));
    const run = own ? cut(own) : long && cut(long);
    if (run && run !== long) {
      landmark = of(run);
      use(run.from, run.to);
      runs = runsOf(all);
    }
  }
  const gap = (a: Run, b: Run) => all.slice(a.to + 1, b.from);
  const first = runs.findIndex((r) => has(r, 'number', 'unit') && (has(r, 'name', 'area', 'unit') || runs.length > 1 || onAddress));
  const anchor = first >= 0 ? first : runs.findIndex((r) => has(r, 'area'));
  let line: Run[] = [];
  if (anchor >= 0) {
    line = [runs[anchor]!];
    for (let k = anchor + 1; k < runs.length; k++) {
      const between = gap(runs[k - 1]!, runs[k]!),
        strong = has(runs[k]!, 'number', 'area', 'unit') || isStreet(runs[k]!);
      if (between.at(-1)?.kind === 'relation' && !has(runs[k]!, 'number')) break; // "near the bank there is a small street"
      const talk = between.filter((x) => x.kind === 'talk' && !/^(?:in|at|on|mein|me|में|is|hai|है|dh?aan|thaan|தான்)$/i.test(x.text)).length;
      // "House 14 is right, but the area is Tilak Nagar": a house number still waits for its street.
      const limit = !strong ? 0 : has(runs[k]!, 'area') && line.every((r) => isHouse(of(r))) ? 8 : 3;
      if (between.some((x) => x.kind === 'stop') ? !strong || talk : talk > limit) break;
      if (between.some((x) => x.kind === 'place') && !strong) break; // what follows the city is no longer the street
      line.push(runs[k]!);
    }
    for (
      let k = anchor - 1;
      k >= 0 &&
      gap(runs[k]!, runs[k + 1]!).every((x) => x.kind === 'comma' && x.text !== MARK) &&
      (has(runs[k]!, 'area') || runs[k]!.words.length > 1);
      k--
    )
      line.unshift(runs[k]!);
    if (line.every((r) => isHouse(of(r)))) {
      // "The street is Tilak Nagar and the house number is 47"
      const before = runs.slice(0, anchor).findLast((r) => !line.includes(r) && (isStreet(r) || has(r, 'area')));
      if (before) line.push(before);
    }
  } else if (newStreet || runs.some(isStreet)) line = runs;
  else if (awaiting === 'address') {
    // Only names, "Lotus Pearl, Hiranandani": an address if the message says little else.
    const names = runs.filter((r) => r.words.length > 1 || runs.length > 1);
    const said = all.filter((x) => x.kind !== 'comma' && x.kind !== 'stop').length;
    if (2 * names.reduce((n, r) => n + r.words.length, 0) >= said) line = names;
  } else if (awaiting === 'house') {
    // "The house number is forty-seven", "Shanti Sadan": the courier gets it in the customer's own words
    const numberIs = (x?: Token) => Boolean(x && is(NUMBER_OR_NAME, x.text));
    const inFront = (r: Run) => all.slice(0, r.from).findLast((x) => x.kind !== 'comma' && !is(IS_THE, x.text));
    const run =
      runs.find((r) => numberIs(all[r.from]) || numberIs(inFront(r))) ?? (all.some((x) => x.kind === 'talk') ? undefined : runs[0]);
    if (run) {
      let to = run.to;
      while (/^(?:one|two|three|four|five|six|seven|eight|nine)$/i.test(all[to + 1]?.text ?? '')) to++;
      line = [{ ...run, from: run.from + Number(numberIs(all[run.from]) && to > run.from), to }];
    }
  } else if (awaiting === 'landmark' && landmark === undefined) {
    const places = runs.filter((r) => !labelsOnly(of(r)) && (!noneThere || named(r)));
    landmark = places.map(of).join(', ') || undefined;
    for (const r of places) use(r.from, r.to);
  }

  if (noneThere && landmark === undefined) landmark = null;

  // Is it really an address? "3rd floor" or "Sector 21" alone could be anything, so ask for enough signs.
  const signs =
    Number(line.some((r) => has(r, 'number', 'unit'))) +
    Number(line.some((r) => has(r, 'area', 'unit'))) +
    Number(line.length > 1 || (line[0]?.words.length ?? 0) > 3) +
    Number(Boolean(pincode || badPincode || landmark)) +
    Number(onAddress) +
    Number(Boolean(street) && line.some((r) => has(r, 'number') && of(r).toLowerCase().includes(street.toLowerCase()))) +
    Number(/address|addr|pata|पता|முகவரி|mugavari|அட்ரஸ்/iu.test(text));
  const houseOnly =
    line.length === 1 &&
    has(line[0]!, 'unit') &&
    has(line[0]!, 'number') &&
    is(
      words('house|flat|door|plot|h\\.? ?no\\.?|hno|ghar|makaa?n|फ्लैट|फ़्लैट|मकान|घर|प्लॉट', 'பிளாட்|ப்ளாட்|வீட|கதவு'),
      line[0]!.words.find((x) => x.kind === 'unit')!.text,
    );
  // "108 is wrong, it is 47": a lone number is the house number when they talk about house numbers, unless it is a time.
  if (sameStreet && street) line = line.filter((r) => isHouse(of(r)) || !of(r).toLowerCase().includes(street.toLowerCase()));
  // "The street is Tilak Nagar", "Tilak Nagar, the house number is right": only the street is new.
  if ((line.some(isStreet) || (stays(HOUSE_NUMBER) && line.some((r) => has(r, 'area')))) && !line.some((r) => has(r, 'number')))
    newStreet = true;
  // "it says 108, but it is 47"
  const otherHouse = newHouse || line.some((r) => isHouse(of(r)) && !repeats(of(r), houseOnFile));
  // "House number, street, landmark": only labels, and nothing behind them.
  line = line.filter((r) => !labelsOnly(of(r)) && !(line.length > 1 && otherHouse && of(r).toLowerCase() === houseOnFile));
  // "The address is 108, Civil Lines. The house number is 108, the street is Civil Lines."
  if (line.length < 12) line = line.filter((r, k) => !k || !repeats(of(r), line.slice(0, k).map(of).join(' ')));
  const number =
    line.length === 1 &&
    isHouse(of(line[0]!)) &&
    (newHouse || sameStreet || new RegExp(START + HOUSE_NUMBER, 'iu').test(said)) &&
    !/(?:by|at|after|before|around|till|until|from|within|in)\s*$/i.test(text.slice(0, all[line[0]!.from]!.at)) &&
    !/^\s*(?:ke baad|se pehle|ke pehle|tak|baje|के बाद|से पहले|तक|बजे|days?|din|दिन|naal|நாள்)/iu.test(text.slice(all[line[0]!.to]!.end));
  let line1: string | undefined;
  if (line.length && (signs >= 3 || houseOnly || awaiting === 'house' || (onAddress && (number || newStreet)))) {
    line1 = tidy(line.map((r) => bareName(of(r)).replace(LABELS_IN_FRONT, '')).join(', '))
      .replace(/^(?:number|nambar|no\.?|नंबर|எண்|நம்பர்)\s+(?=\d)/iu, '')
      .slice(0, 200);
    for (const r of line) use(r.from, r.to);
  }
  // "The landmark is the Civil Lines area": that is the street once more. "Ganesh Temple" is not, even in Ganesh Temple Street.
  const more = landmark?.replace(JUST_AREA, ' ');
  if (awaiting !== 'landmark' && more && !more.split(' ').some(isLandmark) && repeats(more, `${line1 ?? ''} ${onFile}`))
    landmark = undefined;
  // Outside a talk about the address a landmark alone needs both: "near" and something that usually is one. "I am at the bank" has only one.
  const usual = found.length > 0 && landmark?.split(/\s+/).some((w) => isLandmark(w));
  if (!line1 && landmark && !pincode && !badPincode && !onAddress && !usual) landmark = undefined;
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
  const same = {
    ...((newStreet || stays(REST) || stays(HOUSE_NUMBER)) && !newHouse && { sameHouse: true }),
    ...((stays(REST) || stays(PIN_WORD)) && { samePin: true }),
  };
  return { line1, landmark, pincode, badPincode, city, ...same, rest, bare: !all.some((x) => x.kind === 'talk') };
}

// ---------- line 1 on file and what the customer says ----------
const SECTOR = words('sector|sec|phase|stage|block|blk|ward|सेक्टर|ब्लॉक|वार्ड', 'செக்டர்|செக்டார்|பிளாக்|வார்டு');
const isHouse = (line: string) =>
  /\d/.test(line) &&
  line
    .split(/[\s.:#]+/)
    .filter(Boolean)
    .every((w) => /\d/.test(w) || w.length === 1 || (is(UNIT, w) && !is(SECTOR, w)) || is(GLUE, w));
const ORDINAL_NUMBER = /\d+(?:st|nd|rd|th|வது|ஆம்|वीं|वां)(?![\p{L}\p{M}])/giu;
/** "108, Civil Lines" -> ["108", "Civil Lines"]; "House number 14 MG Road" -> ["House number 14", "MG Road"] */
export function splitLine(line: string): [house: string, street: string] {
  const [first = '', ...rest] = line.split(/,\s*/);
  if (isHouse(first)) return [first, rest.join(', ')];
  const parts = line.split(' ');
  const n = parts.findIndex((w) => /\d/.test(w.replace(ORDINAL_NUMBER, '')));
  const house = parts.slice(0, n + 1).join(' ');
  return isHouse(house) ? [house, parts.slice(n + 1).join(' ')] : ['', line];
}
/** Does it name a street or an area, or is it only "47" or "Rose Villa"? */
export const namesStreet = (line: string) =>
  line
    .split(/[\s,]+/)
    .some(
      (w) =>
        is(AREA, w) &&
        !/^(?:villas?|bhaw?van|ni[wv]as|kunj|mansion|homes|heights|apartments?|apts?|towers?|wing|residency|residence)$/i.test(w),
    );
/** The customer often corrects one half only: "House 14" or "Tilak Nagar". The other half stays as it is on file. */
export function mergeLine1(incoming: string, onFile: string, sameHouse = false): string {
  const [house, street] = splitLine(onFile);
  if (isHouse(incoming)) return street ? `${incoming}, ${street}` : incoming;
  const known = street && incoming.toLowerCase().includes(street.toLowerCase());
  return house && !hasHouseNumber(incoming) && (sameHouse || known) ? `${house}, ${incoming}` : incoming;
}
/** The first number that is a house: "Sector 12" and "2nd Stage" are streets. */
const houseNumber = (line1: string) =>
  line1
    .replace(new RegExp(`${START}${SECTOR.source}[\\s.-]*\\d+`, 'giu'), '')
    .replace(ORDINAL_NUMBER, '')
    .match(/\d+[a-z]?/i)?.[0]
    .toLowerCase();
export const hasHouseNumber = (line1: string) => Boolean(houseNumber(line1));

const FORM_WORDS = words(
  'house|flat|door|plot|h|no|num|number|nambar|and|the|on|in|at|ghar|makaa?n|veedu|veet?tu|मकान|घर|फ्लैट|नंबर|नम्बर|और|में',
  'வீட்டு|வீடு|மனை|கதவு|எண்|நம்பர்',
);
/** "house number 47 on Civil Lines" says nothing that "House 47, Civil Lines" does not say. */
export function repeats(part: string | null | undefined, whole: string | null | undefined): boolean {
  const told = (s: string) => (s.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).filter((w) => !is(FORM_WORDS, w));
  if (!part) return true;
  if (hasHouseNumber(part) && houseNumber(part) !== houseNumber(whole ?? '')) return false; // "House 12" is not in "229, Sector 12"
  const known = told(whole ?? '');
  return told(part).length > 0 && told(part).every((w) => known.includes(w));
}
