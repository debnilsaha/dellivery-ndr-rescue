// Single customer messages with the reading we expect. Used by eval/reading-check.ts.
// `day` is days from today (Monday 21 December 2026). A field that is left out must stay empty.
export interface Want {
  day?: number | 'any';
  slot?: 'morning' | 'afternoon' | 'evening';
  rto?: 'not_ordered' | 'refused';
  yes?: true;
  no?: true;
  prepaid?: true;
  noPrepaid?: true;
  paid?: true;
  stop?: true;
  human?: true;
  promise?: true;
  abuse?: true;
  delivered?: true;
  damaged?: true;
  wrongNumber?: true;
  question?: 'who' | 'status' | 'item' | 'amount' | 'other';
  offtopic?: true;
  deliver?: true; // wants the parcel, without a day or slot
}
export type Stage = 'open' | 'confirm'; // confirm: we just asked "Delivery tomorrow (Tue, 22 Dec), evening. Is this correct?"
export type Example = [text: string, want: Want, stage?: Stage];

/** Used while building the reader: failures here led to changes. */
export const TUNED: Example[] = [
  // English
  ['Sorry, I missed the call. Please try again tomorrow, Tuesday 22 December, in the evening.', { day: 1, slot: 'evening' }],
  [
    'Hi, I was caught up with some work when the courier came, sorry about that. Please try again on Thursday afternoon, 24 December. I’ll make sure I’m available then.',
    { day: 3, slot: 'afternoon' },
  ],
  [
    'I am only at home tomorrow Tuesday 22 December between 5 and 7 pm so please come during that time to deliver it',
    { day: 1, slot: 'evening' },
  ],
  ['Yes but I am only at home between 5 and 7 pm so please come within those hours', { yes: true, slot: 'evening' }, 'confirm'],
  [
    'This is very frustrating, your courier couldn’t even reach me. Please deliver it tomorrow morning, Tuesday, 22 December. It’s COD ₹499, so make sure they bring the parcel.',
    { day: 1, slot: 'morning' },
  ],
  ['I did not refuse the parcel. Please arrange delivery tomorrow, Tuesday, 22 December, in the evening.', { day: 1, slot: 'evening' }],
  ['wrong number i dont know Kavya and this parcel isnt mine', { wrongNumber: true }],
  ['i already paid online while ordering pls check and dont ask me to pay again', { paid: true }],
  [
    'My daughter is getting married this week so the house is locked, we return on Wednesday night, so Thursday before noon would be good',
    { day: 3, slot: 'morning' },
  ],
  ['Is it possible to get it once my shift is over? I reach home by half past seven daily', { slot: 'evening' }],
  ['The guy called while I was driving. I can take it the day after tomorrow, sometime post lunch', { day: 2, slot: 'afternoon' }],
  ['Not today please, I have guests. Tomorrow works, any time before 12', { day: 1, slot: 'morning' }],
  ['I got the parcel yesterday itself, why are you still messaging', { delivered: true }],
  ['You can take it back, my sister already gifted me one', { rto: 'refused' }],
  ['There must be some confusion, neither me nor my family placed this order', { rto: 'not_ordered' }],
  ['I would like to keep the order but please do not ask me for cash, I can only do GPay', { prepaid: true }],
  ['Will you people reduce the price a bit? Otherwise I am not interested', { promise: true }],
  ['Please put me in touch with someone from your office', { human: true }],
  ['Kindly do not send me any further messages on this number', { stop: true }],
  ['Do not send the payment link, I will hand over cash tomorrow afternoon', { noPrepaid: true, day: 1, slot: 'afternoon' }],
  ['Can I check the product before paying?', { question: 'other' }],
  ['No, that is not what I said, make it Wednesday', { no: true, day: 2 }, 'confirm'],
  ['That works for me, thank you so much', { yes: true }, 'confirm'],
  ['Hmm actually my cousin might have ordered it on my phone. Ok send it on Wednesday evening', { day: 2, slot: 'evening' }],
  ['The seal was broken and one shoe was missing so I gave it back to the delivery boy', { damaged: true }],
  // Hinglish
  ['Kal Tuesday 22 December ko main sirf shaam 5 se 7 baje tak ghar par hoon usi time aa jana', { day: 1, slot: 'evening' }],
  [
    'Namaste. Maine parcel lene se mana nahi kiya tha; courier ka note galat hai. Mujhe order chahiye. Kripya kal, Mangalvaar 22 December, shaam ko delivery kar dijiye.',
    { day: 1, slot: 'evening' },
  ],
  ['Galat number hai mujhe Kavya naam ki koi nahi pata aur mera is parcel se koi lena dena nahi hai', { wrongNumber: true }],
  ['bhaiya abhi office mein hoon, saat baje ke baad ghar pahuchungi, aaj hi de jao', { day: 0, slot: 'evening' }],
  ['parcel toh kal hi mil gaya tha mujhe, dobara kyu aa rahe ho', { delivered: true }],
  ['maine website pe hi payment kar diya tha, ab dobara paise nahi dunga', { paid: true }],
  ['link mat bhejna, cash hi dunga, parso dopahar tak aa jana', { noPrepaid: true, day: 2, slot: 'afternoon' }],
  ['beta ne mobile se mangwa liya tha shayad, chalo theek hai budhwar subah de jana', { day: 2, slot: 'morning' }],
  ['kal toh shaadi mein ja rahe hain, uske agle din shaam ko chalega', { day: 2, slot: 'evening' }],
  ['ab iski zaroorat nahi padegi, dukaan se le liya', { rto: 'refused' }],
  ['thoda sasta kar do na bhaiya phir le lunga', { promise: true }],
  ['aage se mujhe kabhi message mat karna', { stop: true }],
  ['haan bas aane se pehle phone kar dena', { yes: true }, 'confirm'],
  ['nahi yaar shaam nahi, subah wala rakho', { no: true, slot: 'morning' }, 'confirm'],
  ['kholke dekh sakte hain kya pehle?', { question: 'other' }],
  // Hindi
  ['माफ़ कीजिए, मैं कॉल नहीं उठा पाई थी। कृपया कल, मंगलवार 22 दिसंबर को शाम में डिलीवरी कर दीजिए। COD ₹499 तैयार रखूँगी।', { day: 1, slot: 'evening' }],
  [
    'जी, मुझे यह ऑर्डर चाहिए। मैंने पार्सल लेने से कभी मना नहीं किया; कूरियर की यह जानकारी गलत है। कृपया इसे कल, मंगलवार 22 दिसंबर, शाम को डिलीवर करें।',
    { day: 1, slot: 'evening' },
  ],
  ['नहीं मैंने वेबसाइट पर पहले ही पेमेंट कर दिया है लिंक मत भेजना pls चेक करके डिलीवरी करवा दो', { paid: true }],
  ['अरे, कल ही पार्सल मिल गया था मुझे। शायद डिलीवरी का अपडेट नहीं हुआ है, इसलिए दोबारा आने की ज़रूरत नहीं है।', { delivered: true }],
  ['मैं Kavya नहीं हूं और इस पार्सल से मेरा कोई लेना देना नहीं है आपका नंबर गलत है', { wrongNumber: true }],
  ['अरे, कल सुबह मेरी मीटिंग है—शाम को आ जाइए, मैं घर पर रहूँगी।', { no: true, slot: 'evening' }, 'confirm'],
  ['हाँ कल मंगलवार 22 दिसंबर को शाम 5 बजे से 7 बजे तक ही घर पर रहूंगी', { yes: true, day: 1, slot: 'evening' }, 'confirm'],
  ['हम लोग गाँव आए हुए हैं, बुधवार रात को लौटेंगे, गुरुवार को दोपहर से पहले भेज दीजिएगा', { day: 3, slot: 'morning' }],
  ['अब इसकी ज़रूरत नहीं रही, बाज़ार से ले लिया है', { rto: 'refused' }],
  ['घर में किसी ने भी यह सामान नहीं मँगवाया है', { rto: 'not_ordered' }],
  ['मेरे पास छुट्टे नहीं हैं, फ़ोन से पैसे दे सकता हूँ क्या', { prepaid: true }],
  ['कुछ पैसे कम हो जाएँ तो रख लूँगा', { promise: true }],
  ['कृपया इस नंबर पर दोबारा संदेश न भेजें', { stop: true }],
  ['परसों शाम ठीक रहेगा, कल तो हम घर पर नहीं होंगे', { day: 2, slot: 'evening' }],
  ['इसमें क्या सामान है और कितने पैसे देने हैं?', { question: 'item' }],
  // Tamil
  ['இன்னைக்கே மாலை ஆறு மணிக்கு அப்புறம் வர சொல்லுங்க நான் வேலை முடிச்சிட்டு வீட்டுக்கு வந்துருவேன்', { day: 0, slot: 'evening' }],
  ['நாளை வேண்டாம்; நான் ஊரில் இருக்க மாட்டேன். டிசம்பர் 23, புதன்கிழமை மாலையில் வரச் சொல்லுங்கள்.', { day: 2, slot: 'evening' }],
  ['அட, இதைப் பத்தி மெசேஜ் வந்திருக்கே 😅 அந்த பார்சல் நேத்தே எனக்குக் கிடைச்சுடுச்சு. திரும்ப வர வேண்டாம்.', { delivered: true }],
  ['வீட்டுல கேட்டுப் பாத்தா என் தம்பிதான் ஆர்டர் பண்ணிருக்கான் போல அதனால ரிட்டர்ன் பண்ணாதீங்க நாளைக்கு சாயங்காலம் டெலிவரி பண்ணுங்க', { day: 1, slot: 'evening' }],
  ['ஆன்லைன்ல பேமெண்ட் பண்ண எனக்கு அவ்வளவா நம்பிக்கை இல்ல, நாளைக்கு மதியம் காசு ரெடியா வெச்சிருப்பேன்', { noPrepaid: true, day: 1, slot: 'afternoon' }],
  ['தவறான நம்பர் இது எனக்கு Kavya யாருன்னே தெரியாது இந்த பார்சல் எனக்கும் சம்பந்தம் இல்ல', { wrongNumber: true }],
  [
    'எனக்கு இந்தப் பார்சல் வேண்டும். நான் பெற மறுக்கவில்லை; அப்படிக் குறிப்பிட்டது தவறு. நாளை மாலை வந்து கொடுங்கள். COD தொகையான ₹499-ஐத் தயாராக வைத்திருக்கிறேன்.',
    { day: 1, slot: 'evening' },
  ],
  ['நான் ஆர்டர் பண்ணும்போதே ஆன்லைன்ல பணம் கட்டிட்டேன், திரும்ப கட்ட மாட்டேன்', { paid: true }],
  ['கடையிலேயே வாங்கிட்டேன், இது இனிமே தேவைப்படாது', { rto: 'refused' }],
  ['இனிமே இந்த நம்பருக்கு மெசேஜ் அனுப்பாதீங்க', { stop: true }],
  ['கொஞ்சம் விலை குறைச்சா வாங்கிக்கிறேன்', { promise: true }],
  ['வியாழக்கிழமை காலைல பத்து மணிக்கு மேல வாங்க', { day: 3, slot: 'morning' }],
  ['உங்க மேனேஜர்கிட்ட பேசணும்', { human: true }],
  // Tamil in Latin letters
  [
    'Vanakkam. Courier call-ai naan thavara vittuvitten, mannikkavum. Naalai, December 22, maalaiyil meendum delivery-ku varavum.',
    { day: 1, slot: 'evening' },
  ],
  ['Naalai enakku vasadhi illai. 23 December, Budhan kizhamai maalaiyil delivery-kku varavum.', { day: 2, slot: 'evening' }],
  [
    'Online payment la enakku konjam nambikkai illa, cash-aa dhaan kuduppen. Innaikku cash ready illa, naalaikku afternoon cash ready-aa vechiruven. Appo parcel deliver panna thirumba varuveengala?',
    { noPrepaid: true, day: 1, slot: 'afternoon' },
  ],
  ['Naan Kavya illa, indha parcel enakku sambandham illa. wrong numberla message pannirukeenga', { wrongNumber: true }],
  [
    'naan order pannumbodhe shop website la online pay panniten, COD nu irukradhu thappu. please verify pannitu redelivery arrange pannunga, marubadiyum payment panna maaten.',
    { paid: true },
  ],
  ['Nethu parcel already receive pannitten, so innikku delivery slot edhuvum thevai illa.', { delivered: true }],
  ['parcel la enna iruku nu sollunga', { question: 'item' }],
  ['idhu enakku vendam, thirupi eduthutu ponga', { rto: 'refused' }],
  ['velai mudinju varuven, naalaikku night 7 manikku mela vaanga', { day: 1, slot: 'evening' }],
  ['inime message anuppadheenga', { stop: true }],
  ['Illa, naalaikku mudiyadhu, budhan kizhamai kaalaila vaanga', { no: true, day: 2, slot: 'morning' }, 'confirm'],
];

/** Written after the reader was finished. The published number is its first run. */
export const UNSEEN: Example[] = [
  // English
  ['Sorry yaar was in a meeting, could you send him again on Wednesday sometime in the morning?', { day: 2, slot: 'morning' }],
  ['My mother will be home the whole day tomorrow so come whenever you like', { day: 1 }],
  ["I've told your guy three times, I did not buy this thing", { rto: 'not_ordered' }],
  ["Please cancel, it took too long and I've picked up another one", { rto: 'refused' }],
  ["Is there a way to pay by PhonePe? I don't keep cash at home", { prepaid: true }],
  ['My husband paid for it when he placed the order, why is it showing COD', { paid: true }],
  ["Rather not today. Thursday evening suits me, or Wednesday evening if that's full", { day: 3, slot: 'evening' }],
  ['who gave you my number and what is this about', { question: 'who' }],
  ['The box was crushed and the screen had a crack so I refused it', { damaged: true }],
  ['Yes please go ahead with that', { yes: true }, 'confirm'],
  ['Nope, make it the afternoon instead', { no: true, slot: 'afternoon' }, 'confirm'],
  ["I'm out of station till the 23rd night, day after that morning works", { day: 3, slot: 'morning' }],
  ['this is not Kavya, she sold me this sim last year', { wrongNumber: true }],
  // Hinglish
  ['bhai kal nahi ho payega, parso aa jao dopahar mein', { day: 2, slot: 'afternoon' }],
  ['mujhe yeh nahi lena ab, wapas le jao', { rto: 'refused' }],
  ['yeh kisne bheja hai maine toh kuch order hi nahi kiya', { rto: 'not_ordered' }],
  ['cash nahi hai mere paas, online le loge kya?', { prepaid: true }],
  ['guruwar ko chutti hai meri, kabhi bhi aa jana us din', { day: 3 }],
  ['aapke delivery wale ne phone hi nahi kiya aur likh diya ki main ghar pe nahi tha, kal subah bhejo', { day: 1, slot: 'morning' }],
  ['manager se baat karao mujhe', { human: true }],
  ['haan theek hai lekin zara 6 baje ke baad aana', { yes: true, slot: 'evening' }, 'confirm'],
  ['roz roz message mat bhejo yaar, band karo yeh', { stop: true }],
  ['didi ne mangaya hoga, ruko... haan usi ka hai, aaj shaam de do', { day: 0, slot: 'evening' }],
  // Hindi
  ['मैं अभी दफ़्तर में हूँ, आज रात आठ बजे के बाद दे सकते हैं?', { day: 0, slot: 'evening' }],
  ['थोड़ी छूट मिल जाए तो अच्छा रहेगा', { promise: true }],
  ['यह पार्सल मेरा नहीं है, मैंने कुछ नहीं मँगाया', { rto: 'not_ordered' }],
  ['ऑर्डर करते समय ही कार्ड से पैसे दे दिए थे', { paid: true }],
  ['कल दोपहर दो से चार के बीच घर पर हूँ', { day: 1, slot: 'afternoon' }],
  ['डिब्बा खुला हुआ था इसलिए मैंने नहीं लिया', { damaged: true }],
  ['किसी इंसान से बात करवाइए', { human: true }],
  ['नहीं, परसों सुबह कर दीजिए', { no: true, day: 2, slot: 'morning' }, 'confirm'],
  ['जी बिल्कुल, यही ठीक है', { yes: true }, 'confirm'],
  // Tamil
  ['நாளைக்கு வீட்ல யாரும் இருக்க மாட்டாங்க, நாளை மறுநாள் மதியம் கொண்டு வாங்க', { day: 2, slot: 'afternoon' }],
  ['இந்த ஆர்டர் நாங்க யாரும் போடல', { rto: 'not_ordered' }],
  ['ஜிபே பண்ணலாமா? கையில காசு இல்ல', { prepaid: true }],
  ['பார்சல் நேத்து சாயங்காலமே வந்துடுச்சு', { delivered: true }],
  ['யார் பேசுறீங்க? எதுக்கு மெசேஜ் பண்றீங்க?', { question: 'who' }],
  ['ஆமாங்க, அதே மாதிரி பண்ணிடுங்க', { yes: true }, 'confirm'],
  ['வேண்டாங்க, ரிட்டர்ன் எடுத்துக்கோங்க', { rto: 'refused' }],
  ['எவ்வளவு பணம் ரெடியா வச்சிருக்கணும்?', { question: 'amount' }],
  // Tamil in Latin letters
  ['Thursday evening 6 to 8 veetla iruppen, appo vaanga', { day: 3, slot: 'evening' }],
  ['cash ready ah illa, GPay link anuppunga', { prepaid: true }],
  ['naan order ye pannala, yaaro thappa pottirukanga', { rto: 'not_ordered' }],
  ['seri seri, adhe time ku vaanga', { yes: true }, 'confirm'],
  ['delivery boy romba rude ah pesinaar, manager number kudunga', { human: true }],
  ['innikku vendam, naalai kaalaila kondu vaanga', { day: 1, slot: 'morning' }],
];
