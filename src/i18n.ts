// Every sentence the agent can say. Fixed templates are why it cannot promise a refund or a discount.

import { checkDate, istDate, showDate } from './dates.ts';
import type { AddressDraft, Draft, Hours, Lang, Ndr, Slot } from './types.ts';

type T = Record<Lang, string>;
export const SLOT_NAME: Record<Slot, T> = {
  morning: { en: 'morning', hinglish: 'subah', hi: 'सुबह', ta: 'காலை' },
  afternoon: { en: 'afternoon', hinglish: 'dopahar', hi: 'दोपहर', ta: 'மதியம்' },
  evening: { en: 'evening', hinglish: 'shaam', hi: 'शाम', ta: 'மாலை' },
};

const M = {
  hello: {
    en: 'Hi {name}, this is the automated Dellivery assistant, about your {brand} order ({item}, {pay}).',
    hinglish: 'Namaste {name}, main Dellivery ka automated assistant hoon, aapke {brand} order ({item}, {pay}) ke baare mein.',
    hi: 'नमस्ते {name}, मैं Dellivery का ऑटोमेटेड असिस्टेंट हूँ, आपके {brand} ऑर्डर ({item}, {pay}) के बारे में।',
    ta: 'வணக்கம் {name}, நான் Dellivery-யின் தானியங்கி உதவியாளர். உங்கள் {brand} ஆர்டர் ({item}, {pay}) பற்றி எழுதுகிறேன்.',
  },
  hello_friendly: {
    en: 'Hi {name} 👋 This is the automated Dellivery assistant, about your {brand} order ({item}, {pay}).',
    hinglish: 'Namaste {name} 👋 Main Dellivery ka automated assistant hoon, aapke {brand} order ({item}, {pay}) ke baare mein.',
    hi: 'नमस्ते {name} 👋 मैं Dellivery का ऑटोमेटेड असिस्टेंट हूँ, आपके {brand} ऑर्डर ({item}, {pay}) के बारे में।',
    ta: 'வணக்கம் {name} 👋 நான் Dellivery-யின் தானியங்கி உதவியாளர். உங்கள் {brand} ஆர்டர் ({item}, {pay}) பற்றி எழுதுகிறேன்.',
  },
  open_CUSTOMER_NOT_REACHABLE: {
    en: 'Our courier tried to deliver it but could not reach you. When should we come again? {window}',
    hinglish: 'Humara courier aaya tha par aapse contact nahi ho paya. Dobara kab aayein? {window}',
    hi: 'हमारा कूरियर आया था, पर आपसे संपर्क नहीं हो पाया। हम दोबारा कब आएँ? {window}',
    ta: 'எங்கள் கூரியர் வந்தார், ஆனால் உங்களைத் தொடர்பு கொள்ள முடியவில்லை. மீண்டும் எப்போது வரட்டும்? {window}',
  },
  open_FUTURE_DELIVERY_REQUESTED: {
    en: 'You asked our courier to come later. Which day and time suits you? {window}',
    hinglish: 'Aapne courier ko baad mein aane ko kaha tha. Kaunsa din aur time theek rahega? {window}',
    hi: 'आपने कूरियर को बाद में आने के लिए कहा था। कौन सा दिन और समय ठीक रहेगा? {window}',
    ta: 'கூரியரைப் பிறகு வரச் சொன்னீர்கள். எந்த நாள், எந்த நேரம் வசதி? {window}',
  },
  open_ADDRESS_ISSUE: {
    en: 'Our courier could not find your address ({address}). Please send the full address: house number, street, a landmark and the 6-digit pincode.',
    hinglish:
      'Humare courier ko aapka address ({address}) nahi mila. Please poora address bhejiye: ghar ka number, gali, ek landmark aur 6 digit ka pincode.',
    hi: 'हमारे कूरियर को आपका पता ({address}) नहीं मिला। कृपया पूरा पता भेजिए: मकान नंबर, गली, एक लैंडमार्क और 6 अंकों का पिनकोड।',
    ta: 'எங்கள் கூரியரால் உங்கள் முகவரியை ({address}) கண்டுபிடிக்க முடியவில்லை. முழு முகவரியை அனுப்புங்கள்: வீட்டு எண், தெரு, ஒரு லேண்ட்மார்க், 6 இலக்க பின்கோடு.',
  },
  open_CUSTOMER_REFUSED: {
    en: 'Our courier noted that the parcel was not accepted. Do you still want it? If yes, tell us which day to come. If not, we will send it back.',
    hinglish:
      'Courier ne likha hai ki parcel accept nahi hua. Kya aapko ye order chahiye? Haan, toh din bataiye. Nahi, toh hum ise return kar denge.',
    hi: 'कूरियर ने लिखा है कि पार्सल नहीं लिया गया। क्या आपको यह ऑर्डर चाहिए? अगर हाँ, तो दिन बताइए। अगर नहीं, तो हम इसे वापस भेज देंगे।',
    ta: 'பார்சல் பெறப்படவில்லை என்று கூரியர் குறிப்பிட்டுள்ளார். இந்த ஆர்டர் உங்களுக்கு வேண்டுமா? வேண்டும் என்றால் எந்த நாள் வர வேண்டும் என்று சொல்லுங்கள். வேண்டாம் என்றால் திருப்பி அனுப்பிவிடுவோம்.',
  },
  open_COD_NOT_READY: {
    en: 'The cash was not ready when our courier came. Would you like to pay online with a payment link, or should we come again to collect cash? If so, which day?',
    hinglish:
      'Jab courier aaya tab cash ready nahi tha. Kya aap payment link se online pay karna chahenge, ya hum cash lene dobara aayein? Kis din?',
    hi: 'जब कूरियर आया तब नकद तैयार नहीं था। क्या आप पेमेंट लिंक से ऑनलाइन भुगतान करना चाहेंगे, या हम नकद लेने दोबारा आएँ? किस दिन?',
    ta: 'கூரியர் வந்தபோது பணம் தயாராக இல்லை. பேமெண்ட் லிங்க் மூலம் ஆன்லைனில் செலுத்துகிறீர்களா, அல்லது பணம் பெற மீண்டும் வரட்டுமா? எந்த நாள்?',
  },
  window: {
    en: 'We can come {from} to {to}: morning, afternoon or evening. No Sundays.',
    hinglish: 'Hum {from} se {to} tak aa sakte hain: subah, dopahar ya shaam. Sunday ko nahi.',
    hi: 'हम {from} से {to} तक आ सकते हैं: सुबह, दोपहर या शाम। रविवार को नहीं।',
    ta: '{from} முதல் {to} வரை வரலாம்: காலை, மதியம் அல்லது மாலை. ஞாயிறு கிடையாது.',
  },
  stop_hint: {
    en: 'Reply STOP to opt out.',
    hinglish: 'Messages band karne ke liye STOP likhein.',
    hi: 'संदेश बंद करने के लिए STOP लिखें।',
    ta: 'செய்திகளை நிறுத்த STOP என்று அனுப்புங்கள்.',
  },
  any_language: { en: 'You can also reply in हिन्दी, Hinglish or தமிழ்.', hinglish: '', hi: '', ta: '' },

  ask_when: {
    en: 'Which day and time should we come? {window}',
    hinglish: 'Kis din aur kis time aayein? {window}',
    hi: 'किस दिन और किस समय आएँ? {window}',
    ta: 'எந்த நாள், எந்த நேரம் வரட்டும்? {window}',
  },
  ask_slot: {
    en: '{date} works. Morning, afternoon or evening?',
    hinglish: '{date} theek hai. Subah, dopahar ya shaam?',
    hi: '{date} ठीक है। सुबह, दोपहर या शाम?',
    ta: '{date} சரி. காலை, மதியம் அல்லது மாலை?',
  },
  ask_day: {
    en: 'Which day in the {slot}? {window}',
    hinglish: '{slot} mein kis din? {window}',
    hi: '{slot} में किस दिन? {window}',
    ta: '{slot} எந்த நாள்? {window}',
  },
  not_that_day: { en: 'Okay, not then.', hinglish: 'Theek hai, us din nahi.', hi: 'ठीक है, उस दिन नहीं।', ta: 'சரி, அந்த நாள் வேண்டாம்.' },
  want_or_return: {
    en: 'Do you still want this order? If yes, tell us which day to come. If not, we can send it back.',
    hinglish: 'Kya aapko ye order chahiye? Haan, toh din bataiye. Nahi, toh hum return kar sakte hain.',
    hi: 'क्या आपको यह ऑर्डर चाहिए? अगर हाँ, तो दिन बताइए। अगर नहीं, तो हम इसे वापस भेज सकते हैं।',
    ta: 'இந்த ஆர்டர் உங்களுக்கு வேண்டுமா? வேண்டும் என்றால் நாளைச் சொல்லுங்கள். வேண்டாம் என்றால் திருப்பி அனுப்பலாம்.',
  },
  ask_address: {
    en: 'Please send the full address: house number, street, a landmark and the 6-digit pincode.',
    hinglish: 'Please poora address bhejiye: ghar ka number, gali, ek landmark aur 6 digit ka pincode.',
    hi: 'कृपया पूरा पता भेजिए: मकान नंबर, गली, एक लैंडमार्क और 6 अंकों का पिनकोड।',
    ta: 'முழு முகவரியை அனுப்புங்கள்: வீட்டு எண், தெரு, ஒரு லேண்ட்மார்க், 6 இலக்க பின்கோடு.',
  },
  noted: {
    en: 'Noted: {date}, {slot}. Before I book it:',
    hinglish: 'Note kar liya: {date}, {slot}. Book karne se pehle:',
    hi: 'नोट कर लिया: {date}, {slot}। बुक करने से पहले:',
    ta: 'குறித்துக்கொண்டேன்: {date}, {slot}. பதிவு செய்யும் முன்:',
  },
  ask_house_street: {
    en: 'No problem, the house number and the street are enough for now. What are they?',
    hinglish: 'Koi baat nahi, abhi ghar ka number aur gali kaafi hai. Wo kya hai?',
    hi: 'कोई बात नहीं, अभी मकान नंबर और गली काफ़ी है। वह क्या है?',
    ta: 'பரவாயில்லை, இப்போதைக்கு வீட்டு எண்ணும் தெருவும் போதும். அவை என்ன?',
  },
  why: {
    en: 'The courier needs the exact address to find you.',
    hinglish: 'Courier ko aap tak pahunchne ke liye sahi address chahiye.',
    hi: 'कूरियर को आप तक पहुँचने के लिए सही पता चाहिए।',
    ta: 'கூரியர் உங்களிடம் வந்து சேர சரியான முகவரி தேவை.',
  },
  // Nobody had a problem with the address before: there is a way back to the one in the order.
  ask_address_or_same: {
    en: 'Please send the full address: house number, street, a landmark and the 6-digit pincode. If the address in the order is right, reply "same".',
    hinglish:
      'Please poora address bhejiye: ghar ka number, gali, ek landmark aur 6 digit ka pincode. Agar order wala address sahi hai toh "same" likhiye.',
    hi: 'कृपया पूरा पता भेजिए: मकान नंबर, गली, एक लैंडमार्क और 6 अंकों का पिनकोड। अगर ऑर्डर वाला पता सही है तो "वही" लिखिए।',
    ta: 'முழு முகவரியை அனுப்புங்கள்: வீட்டு எண், தெரு, ஒரு லேண்ட்மார்க், 6 இலக்க பின்கோடு. ஆர்டரில் உள்ள முகவரி சரி என்றால் "அதே" என்று எழுதுங்கள்.',
  },
  ask_house: {
    en: 'Thanks. What is the house or flat number?',
    hinglish: 'Thanks. Ghar ya flat ka number kya hai?',
    hi: 'धन्यवाद। मकान या फ्लैट नंबर क्या है?',
    ta: 'நன்றி. வீடு அல்லது பிளாட் எண் என்ன?',
  },
  ask_landmark: {
    en: 'Thanks. Is there a landmark nearby (shop, school, temple)? If not, say "no landmark".',
    hinglish: 'Thanks. Paas mein koi landmark hai (dukaan, school, mandir)? Nahi hai toh "no landmark" likhiye.',
    hi: 'धन्यवाद। पास में कोई लैंडमार्क है (दुकान, स्कूल, मंदिर)? नहीं है तो "लैंडमार्क नहीं" लिखिए।',
    ta: 'நன்றி. அருகில் ஏதேனும் லேண்ட்மார்க் உள்ளதா (கடை, பள்ளி, கோவில்)? இல்லை என்றால் "லேண்ட்மார்க் இல்லை" என்று எழுதுங்கள்.',
  },
  ask_pincode: {
    en: 'Thanks. What is the 6-digit pincode? If it is still {pin}, reply "same".',
    hinglish: 'Thanks. 6 digit ka pincode kya hai? Agar abhi bhi {pin} hai toh "same" likhiye.',
    hi: 'धन्यवाद। 6 अंकों का पिनकोड क्या है? अगर अब भी {pin} है तो "वही" लिखिए।',
    ta: 'நன்றி. 6 இலக்க பின்கோடு என்ன? இன்னும் {pin} தான் என்றால் "அதே" என்று எழுதுங்கள்.',
  },
  ask_other_pincode: {
    en: 'Which pincode is it? If you have no other address, reply "agent" and a person will help.',
    hinglish: 'Pincode kya hai? Koi doosra address nahi hai toh "agent" likhiye, ek vyakti madad karega.',
    hi: 'पिनकोड क्या है? कोई दूसरा पता नहीं है तो "agent" लिखिए, एक व्यक्ति मदद करेगा।',
    ta: 'பின்கோடு என்ன? வேறு முகவரி இல்லை என்றால் "agent" என்று அனுப்புங்கள், ஒருவர் உதவுவார்.',
  },
  bad_pincode: {
    en: 'The pincode {pin} is not valid: a pincode has 6 digits. Please check and send it again.',
    hinglish: 'Pincode {pin} sahi nahi hai: pincode 6 digit ka hota hai. Please check karke dobara bhejiye.',
    hi: 'पिनकोड {pin} सही नहीं है: पिनकोड 6 अंकों का होता है। कृपया जाँचकर दोबारा भेजिए।',
    ta: 'பின்கோடு {pin} சரியாக இல்லை: பின்கோடு 6 இலக்கங்கள் கொண்டது. சரிபார்த்து மீண்டும் அனுப்புங்கள்.',
  },
  unserviceable: {
    en: 'Sorry, we do not deliver to pincode {pin}. Please check the pincode, or send another address where we can deliver.',
    hinglish: 'Sorry, hum pincode {pin} par deliver nahi karte. Pincode check kijiye, ya koi doosra address bhejiye.',
    hi: 'माफ़ कीजिए, हम पिनकोड {pin} पर डिलीवरी नहीं करते। कृपया पिनकोड जाँचिए, या कोई दूसरा पता भेजिए।',
    ta: 'மன்னிக்கவும், பின்கோடு {pin}-க்கு நாங்கள் டெலிவரி செய்வதில்லை. பின்கோடைச் சரிபாருங்கள், அல்லது வேறு முகவரி அனுப்புங்கள்.',
  },

  sunday: {
    en: 'We do not deliver on Sundays.',
    hinglish: 'Sunday ko delivery nahi hoti.',
    hi: 'रविवार को डिलीवरी नहीं होती।',
    ta: 'ஞாயிற்றுக்கிழமை டெலிவரி கிடையாது.',
  },
  range: {
    en: 'We can only book from today to {to}.',
    hinglish: 'Hum sirf aaj se {to} tak book kar sakte hain.',
    hi: 'हम केवल आज से {to} तक बुक कर सकते हैं।',
    ta: 'இன்று முதல் {to} வரை மட்டுமே பதிவு செய்ய முடியும்.',
  },
  past_slot: {
    en: 'It is too late for that slot today.',
    hinglish: 'Aaj us time ke liye der ho chuki hai.',
    hi: 'आज उस समय के लिए देर हो चुकी है।',
    ta: 'இன்று அந்த நேரத்திற்கு தாமதமாகிவிட்டது.',
  },

  confirm: { en: 'Please confirm:', hinglish: 'Please confirm kijiye:', hi: 'कृपया पुष्टि कीजिए:', ta: 'உறுதி செய்யுங்கள்:' },
  part_slot: {
    en: '📅 Delivery {date}, {slot}',
    hinglish: '📅 Delivery {date}, {slot}',
    hi: '📅 डिलीवरी {date}, {slot}',
    ta: '📅 டெலிவரி {date}, {slot}',
  },
  part_same_address: {
    en: '📍 Address: the one in your order',
    hinglish: '📍 Address: wahi jo order mein hai',
    hi: '📍 पता: वही जो ऑर्डर में है',
    ta: '📍 முகவரி: ஆர்டரில் உள்ளதே',
  },
  part_address: { en: '📍 Address: {line1}', hinglish: '📍 Address: {line1}', hi: '📍 पता: {line1}', ta: '📍 முகவரி: {line1}' },
  part_landmark: {
    en: '🏷️ Landmark nearby: {landmark}',
    hinglish: '🏷️ Paas ka landmark: {landmark}',
    hi: '🏷️ पास का लैंडमार्क: {landmark}',
    ta: '🏷️ அருகில் உள்ள லேண்ட்மார்க்: {landmark}',
  },
  part_opposite: {
    en: '🏷️ Landmark: opposite {landmark}',
    hinglish: '🏷️ Landmark: {landmark} ke saamne (opposite)',
    hi: '🏷️ लैंडमार्क: {landmark} के सामने',
    ta: '🏷️ லேண்ட்மார்க்: {landmark} எதிரில்',
  },
  part_behind: {
    en: '🏷️ Landmark: behind {landmark}',
    hinglish: '🏷️ Landmark: {landmark} ke peeche',
    hi: '🏷️ लैंडमार्क: {landmark} के पीछे',
    ta: '🏷️ லேண்ட்மார்க்: {landmark} பின்புறம்',
  },
  part_pincode: {
    en: '📮 Pincode: {pincode}, {city}',
    hinglish: '📮 Pincode: {pincode}, {city}',
    hi: '📮 पिनकोड: {pincode}, {city}',
    ta: '📮 பின்கோடு: {pincode}, {city}',
  },
  part_prepaid: {
    en: '💳 Pay ₹{amount} online instead of cash (we send a payment link)',
    hinglish: '💳 Cash ki jagah ₹{amount} online payment (hum payment link bhejenge)',
    hi: '💳 नकद की जगह ₹{amount} ऑनलाइन भुगतान (हम पेमेंट लिंक भेजेंगे)',
    ta: '💳 பணத்திற்குப் பதில் ₹{amount} ஆன்லைனில் செலுத்துதல் (பேமெண்ட் லிங்க் அனுப்புவோம்)',
  },
  part_hours: {
    en: '🕔 We will tell the courier: {hours}. We cannot guarantee an exact time.',
    hinglish: '🕔 Courier ko batayenge: {hours}. Exact time ki guarantee nahi de sakte.',
    hi: '🕔 कूरियर को बताएँगे: {hours}। सटीक समय की गारंटी नहीं दे सकते।',
    ta: '🕔 கூரியரிடம் சொல்வோம்: {hours}. சரியான நேரத்திற்கு உத்தரவாதம் தர முடியாது.',
  },
  part_call: {
    en: '📝 We will ask the courier to call before coming',
    hinglish: '📝 Courier ko aane se pehle call karne ko kahenge',
    hi: '📝 कूरियर को आने से पहले कॉल करने को कहेंगे',
    ta: '📝 வருவதற்கு முன் அழைக்கும்படி கூரியரிடம் சொல்வோம்',
  },
  part_neighbour: {
    en: '📝 If you are out, we will ask the courier to give it to your neighbour',
    hinglish: '📝 Aap ghar par na hon toh courier ko padosi ko dene ko kahenge',
    hi: '📝 आप घर पर न हों तो कूरियर को पड़ोसी को देने को कहेंगे',
    ta: '📝 நீங்கள் இல்லையென்றால் பக்கத்து வீட்டில் கொடுக்கும்படி கூரியரிடம் சொல்வோம்',
  },
  part_security: {
    en: '📝 If you are out, we will ask the courier to leave it with security',
    hinglish: '📝 Aap ghar par na hon toh courier ko security ko dene ko kahenge',
    hi: '📝 आप घर पर न हों तो कूरियर को सिक्योरिटी को देने को कहेंगे',
    ta: '📝 நீங்கள் இல்லையென்றால் செக்யூரிட்டியிடம் கொடுக்கும்படி கூரியரிடம் சொல்வோம்',
  },
  is_it_right: {
    en: 'Is this correct? (Yes / No)',
    hinglish: 'Kya ye sahi hai? (Haan / Nahi)',
    hi: 'क्या यह सही है? (हाँ / नहीं)',
    ta: 'இது சரியா? (ஆம் / இல்லை)',
  },
  confirm_rto: {
    en: 'Okay. We will cancel the delivery and return the parcel to {brand}. Is this correct? (Yes / No)',
    hinglish: 'Theek hai. Hum delivery cancel karke parcel {brand} ko return kar denge. Kya ye sahi hai? (Haan / Nahi)',
    hi: 'ठीक है। हम डिलीवरी रद्द करके पार्सल {brand} को वापस भेज देंगे। क्या यह सही है? (हाँ / नहीं)',
    ta: 'சரி. டெலிவரியை ரத்து செய்து பார்சலை {brand}-க்கு திருப்பி அனுப்புவோம். இது சரியா? (ஆம் / இல்லை)',
  },
  confirm_rto_no_discount: {
    en: 'If you still want the parcel, tell me a day. If not, we will cancel the delivery and return it to {brand}. Should we return it? (Yes / No)',
    hinglish:
      'Agar phir bhi parcel chahiye toh din bataiye. Nahi toh hum delivery cancel karke parcel {brand} ko return kar denge. Return kar dein? (Haan / Nahi)',
    hi: 'फिर भी पार्सल चाहिए तो दिन बताइए। नहीं तो हम डिलीवरी रद्द करके पार्सल {brand} को वापस भेज देंगे। वापस भेज दें? (हाँ / नहीं)',
    ta: 'இருந்தாலும் பார்சல் வேண்டும் என்றால் ஒரு நாள் சொல்லுங்கள். இல்லையென்றால் டெலிவரியை ரத்து செய்து பார்சலை {brand}-க்கு திருப்பி அனுப்புவோம். திருப்பி அனுப்பலாமா? (ஆம் / இல்லை)',
  },
  confirm_rto_not_ordered: {
    en: 'Sorry about that. Sometimes a family member places the order. If nobody at home ordered it, we will return the parcel to {brand}. Is this correct? (Yes / No)',
    hinglish:
      'Sorry. Kabhi kabhi ghar mein kisi aur ne order kiya hota hai. Agar kisi ne nahi kiya, toh hum parcel {brand} ko return kar denge. Kya ye sahi hai? (Haan / Nahi)',
    hi: 'माफ़ कीजिए। कभी-कभी घर में किसी और ने ऑर्डर किया होता है। अगर किसी ने नहीं किया, तो हम पार्सल {brand} को वापस भेज देंगे। क्या यह सही है? (हाँ / नहीं)',
    ta: 'மன்னிக்கவும். சில நேரம் வீட்டில் வேறு யாராவது ஆர்டர் செய்திருக்கலாம். யாரும் செய்யவில்லை என்றால் பார்சலை {brand}-க்கு திருப்பி அனுப்புவோம். இது சரியா? (ஆம் / இல்லை)',
  },
  ask_change: {
    en: 'No problem. What should I change?',
    hinglish: 'Koi baat nahi. Kya badalna hai?',
    hi: 'कोई बात नहीं। क्या बदलना है?',
    ta: 'பரவாயில்லை. எதை மாற்ற வேண்டும்?',
  },

  done_slot: {
    en: '✅ Done. We will deliver {date}, {slot}.',
    hinglish: '✅ Ho gaya. Hum {date}, {slot} ko deliver karenge.',
    hi: '✅ हो गया। हम {date}, {slot} को डिलीवर करेंगे।',
    ta: '✅ முடிந்தது. {date}, {slot} டெலிவரி செய்வோம்.',
  },
  done_address: {
    en: '✅ Your address is updated.',
    hinglish: '✅ Aapka address update ho gaya.',
    hi: '✅ आपका पता अपडेट हो गया।',
    ta: '✅ உங்கள் முகவரி புதுப்பிக்கப்பட்டது.',
  },
  done_prepaid: {
    en: '✅ Switched to online payment. Pay ₹{amount} here: {link}',
    hinglish: '✅ Online payment set ho gaya. ₹{amount} yahan pay kijiye: {link}',
    hi: '✅ ऑनलाइन भुगतान सेट हो गया। ₹{amount} यहाँ भुगतान कीजिए: {link}',
    ta: '✅ ஆன்லைன் பேமெண்டுக்கு மாற்றப்பட்டது. ₹{amount} இங்கே செலுத்துங்கள்: {link}',
  },
  done_rto: {
    en: '✅ Done. The delivery is cancelled and the parcel is going back to {brand}. Nothing more to do from your side.',
    hinglish: '✅ Ho gaya. Delivery cancel hai aur parcel {brand} ko wapas ja raha hai. Aapko kuch nahi karna.',
    hi: '✅ हो गया। डिलीवरी रद्द है और पार्सल {brand} को वापस जा रहा है। आपको कुछ नहीं करना है।',
    ta: '✅ முடிந்தது. டெலிவரி ரத்து செய்யப்பட்டது, பார்சல் {brand}-க்கு திரும்பிச் செல்கிறது. நீங்கள் வேறு எதுவும் செய்ய வேண்டாம்.',
  },
  pending: {
    en: 'I have noted this, but our system is slow right now. I will confirm here as soon as it is saved. You do not need to send it again.',
    hinglish: 'Maine note kar liya hai, par system abhi slow hai. Save hote hi yahin confirm karunga. Dobara bhejne ki zaroorat nahi.',
    hi: 'मैंने नोट कर लिया है, पर सिस्टम अभी धीमा है। सेव होते ही यहीं पुष्टि करूँगा। दोबारा भेजने की ज़रूरत नहीं।',
    ta: 'குறித்துக்கொண்டேன், ஆனால் எங்கள் சிஸ்டம் இப்போது மெதுவாக உள்ளது. சேமித்தவுடன் இங்கே உறுதி செய்கிறேன். மீண்டும் அனுப்ப வேண்டாம்.',
  },
  already_booked: {
    en: 'You are already booked for {date}, {slot}.',
    hinglish: 'Aapki delivery {date}, {slot} ke liye pehle se booked hai.',
    hi: 'आपकी डिलीवरी {date}, {slot} के लिए पहले से बुक है।',
    ta: 'உங்கள் டெலிவரி {date}, {slot} ஏற்கனவே பதிவு செய்யப்பட்டுள்ளது.',
  },
  all_set: { en: 'Thank you, you are all set.', hinglish: 'Dhanyavaad, sab set hai.', hi: 'धन्यवाद, सब तय है।', ta: 'நன்றி, எல்லாம் தயார்.' },

  no_promise: {
    en: 'I cannot offer discounts, refunds or free delivery. I can book a new delivery slot, or return the parcel if you do not want it. Which would you like?',
    hinglish:
      'Main discount, refund ya free delivery nahi de sakta. Main nayi delivery book kar sakta hoon, ya nahi chahiye toh parcel return kar sakta hoon. Aap kya chahenge?',
    hi: 'मैं छूट, रिफंड या मुफ़्त डिलीवरी नहीं दे सकता। मैं नई डिलीवरी बुक कर सकता हूँ, या नहीं चाहिए तो पार्सल वापस भेज सकता हूँ। आप क्या चाहेंगे?',
    ta: 'தள்ளுபடி, ரீஃபண்ட் அல்லது இலவச டெலிவரி தர என்னால் முடியாது. புதிய டெலிவரி நேரம் பதிவு செய்யலாம், அல்லது வேண்டாம் என்றால் பார்சலைத் திருப்பி அனுப்பலாம். எது வேண்டும்?',
  },
  no_promise_short: {
    en: 'I cannot offer discounts, refunds or free delivery.',
    hinglish: 'Main discount, refund ya free delivery nahi de sakta.',
    hi: 'मैं छूट, रिफंड या मुफ़्त डिलीवरी नहीं दे सकता।',
    ta: 'தள்ளுபடி, ரீஃபண்ட் அல்லது இலவச டெலிவரி தர என்னால் முடியாது.',
  },
  return_cod: {
    en: 'This is a cash-on-delivery order: you pay only if you take the parcel. If it goes back, you do not pay for it.',
    hinglish: 'Ye cash on delivery order hai: paise tabhi dene hain jab aap parcel lete hain. Wapas jaane par iske paise nahi dene.',
    hi: 'यह कैश ऑन डिलीवरी ऑर्डर है: पैसे तभी देने हैं जब आप पार्सल लेते हैं। वापस जाने पर इसके पैसे नहीं देने।',
    ta: 'இது கேஷ் ஆன் டெலிவரி ஆர்டர்: பார்சலை வாங்கினால் மட்டுமே பணம் தர வேண்டும். திரும்பிச் சென்றால் இதற்குப் பணம் தர வேண்டாம்.',
  },
  return_prepaid: {
    en: 'This order is already paid. {brand} decides about refunds, so I have passed your question to our team.',
    hinglish: 'Ye order pehle se paid hai. Refund ka faisla {brand} karta hai, isliye aapka sawaal humari team ko bhej diya hai.',
    hi: 'इस ऑर्डर का भुगतान हो चुका है। रिफंड का फ़ैसला {brand} करता है, इसलिए आपका सवाल हमारी टीम को भेज दिया है।',
    ta: 'இந்த ஆர்டருக்கு ஏற்கனவே பணம் செலுத்தப்பட்டுள்ளது. ரீஃபண்ட் பற்றி {brand} முடிவு செய்யும், அதனால் உங்கள் கேள்வியை எங்கள் குழுவிடம் அனுப்பியுள்ளேன்.',
  },
  abuse_close: {
    en: 'I am sorry for the trouble. I will not bother you further. If you need help with this delivery, our support team is available: just reply "agent" here.',
    hinglish:
      'Pareshani ke liye maafi. Main aur message nahi karunga. Is delivery mein madad chahiye toh humari support team available hai: bas "agent" likh dijiye.',
    hi: 'परेशानी के लिए माफ़ी। मैं और संदेश नहीं भेजूँगा। इस डिलीवरी में मदद चाहिए तो हमारी सपोर्ट टीम उपलब्ध है: बस "agent" लिखिए।',
    ta: 'சிரமத்திற்கு மன்னிக்கவும். இனி தொந்தரவு செய்ய மாட்டேன். இந்த டெலிவரியில் உதவி வேண்டுமென்றால் எங்கள் ஆதரவுக் குழு உள்ளது: "agent" என்று அனுப்புங்கள்.',
  },
  stop_ok: {
    en: 'You are opted out. We will not message you again.',
    hinglish: 'Aapko opt out kar diya gaya hai. Ab hum message nahi karenge.',
    hi: 'आपको ऑप्ट-आउट कर दिया गया है। अब हम संदेश नहीं भेजेंगे।',
    ta: 'நீங்கள் விலக்கப்பட்டுவிட்டீர்கள். இனி செய்தி அனுப்ப மாட்டோம்.',
  },
  redirect: {
    en: 'I can only help with your {brand} delivery.',
    hinglish: 'Main sirf aapki {brand} delivery mein madad kar sakta hoon.',
    hi: 'मैं केवल आपकी {brand} डिलीवरी में मदद कर सकता हूँ।',
    ta: 'உங்கள் {brand} டெலிவரி பற்றி மட்டுமே என்னால் உதவ முடியும்.',
  },
  take_your_time: {
    en: 'Sure, take your time. Nothing changes until you say yes.',
    hinglish: 'Theek hai, aaram se bataiye. Aapke haan ke bina kuch nahi badlega.',
    hi: 'ठीक है, आराम से बताइए। आपकी हाँ के बिना कुछ नहीं बदलेगा।',
    ta: 'சரி, பொறுமையாகச் சொல்லுங்கள். நீங்கள் ஆம் என்று சொல்லும் வரை எதுவும் மாறாது.',
  },
  clarify: {
    en: 'Sorry, I did not understand that.',
    hinglish: 'Sorry, main samajh nahi paya.',
    hi: 'माफ़ कीजिए, मैं समझ नहीं पाया।',
    ta: 'மன்னிக்கவும், எனக்குப் புரியவில்லை.',
  },
  desk_has_it: {
    en: 'Our support team has your message and will reply to you here.',
    hinglish: 'Humari support team ke paas aapka message hai, woh aapko yahin jawab denge.',
    hi: 'हमारी सपोर्ट टीम के पास आपका संदेश है, वे आपको यहीं जवाब देंगे।',
    ta: 'உங்கள் செய்தி எங்கள் ஆதரவுக் குழுவிடம் உள்ளது, அவர்கள் இங்கேயே பதிலளிப்பார்கள்.',
  },
  wrong_number: {
    en: 'Sorry for the trouble. We will have the phone number checked and will not write to you about this parcel again.',
    hinglish: 'Pareshani ke liye maafi. Hum phone number check karwayenge aur is parcel ke baare mein aapko dobara message nahi karenge.',
    hi: 'परेशानी के लिए माफ़ी। हम फ़ोन नंबर की जाँच करवाएँगे और इस पार्सल के बारे में आपको दोबारा संदेश नहीं भेजेंगे।',
    ta: 'சிரமத்திற்கு மன்னிக்கவும். தொலைபேசி எண்ணைச் சரிபார்க்கச் சொல்கிறோம், இந்தப் பார்சல் பற்றி உங்களுக்கு மீண்டும் செய்தி அனுப்ப மாட்டோம்.',
  },
  sorry: {
    en: 'I am sorry about the trouble.',
    hinglish: 'Pareshani ke liye maafi chahte hain.',
    hi: 'परेशानी के लिए हम माफ़ी चाहते हैं।',
    ta: 'சிரமத்திற்கு வருந்துகிறோம்.',
  },
  cannot_answer: {
    en: 'I cannot answer that myself, so I have passed your question to our team.',
    hinglish: 'Iska jawab main khud nahi de sakta, isliye aapka sawaal humari team ko bhej diya hai.',
    hi: 'इसका जवाब मैं खुद नहीं दे सकता, इसलिए आपका सवाल हमारी टीम को भेज दिया है।',
    ta: 'இதற்கு என்னால் பதில் சொல்ல முடியாது, அதனால் உங்கள் கேள்வியை எங்கள் குழுவிடம் அனுப்பியுள்ளேன்.',
  },
  passed_on: {
    en: 'I have passed this to our team.',
    hinglish: 'Maine ye humari team ko bata diya hai.',
    hi: 'मैंने यह हमारी टीम को बता दिया है।',
    ta: 'இதை எங்கள் குழுவிடம் சொல்லிவிட்டேன்.',
  },
  handoff: {
    en: 'I am passing this to our support team. A person will reply to you here.',
    hinglish: 'Main ise humari support team ko de raha hoon. Ek vyakti aapko yahin jawab dega.',
    hi: 'मैं इसे हमारी सपोर्ट टीम को दे रहा हूँ। एक व्यक्ति आपको यहीं जवाब देगा।',
    ta: 'இதை எங்கள் ஆதரவுக் குழுவிடம் ஒப்படைக்கிறேன். ஒருவர் உங்களுக்கு இங்கேயே பதிலளிப்பார்.',
  },
  sorry_missed: {
    en: 'I am sorry nobody reached you. I have noted this for our team.',
    hinglish: 'Maaf kijiye ki koi aap tak nahi pahuncha. Maine team ke liye note kar liya hai.',
    hi: 'माफ़ कीजिए कि कोई आप तक नहीं पहुँचा। मैंने टीम के लिए नोट कर लिया है।',
    ta: 'யாரும் உங்களை அடையாததற்கு மன்னிக்கவும். எங்கள் குழுவுக்குக் குறிப்பு வைத்துள்ளேன்.',
  },
  who: {
    en: 'I am an automated assistant from Dellivery, the courier for your {brand} order (tracking number {awb}). I will never ask for an OTP, PIN or card details.',
    hinglish:
      'Main Dellivery ka automated assistant hoon, aapke {brand} order ka courier (tracking number {awb}). Main kabhi OTP, PIN ya card details nahi maangunga.',
    hi: 'मैं Dellivery का ऑटोमेटेड असिस्टेंट हूँ, आपके {brand} ऑर्डर का कूरियर (ट्रैकिंग नंबर {awb})। मैं कभी OTP, PIN या कार्ड की जानकारी नहीं माँगूँगा।',
    ta: 'நான் Dellivery-யின் தானியங்கி உதவியாளர், உங்கள் {brand} ஆர்டரின் கூரியர் (டிராக்கிங் எண் {awb}). OTP, PIN அல்லது கார்டு விவரங்களை நான் ஒருபோதும் கேட்க மாட்டேன்.',
  },
  item: {
    en: 'It is your {brand} order: {item}, {pay}.',
    hinglish: 'Ye aapka {brand} order hai: {item}, {pay}.',
    hi: 'यह आपका {brand} ऑर्डर है: {item}, {pay}।',
    ta: 'இது உங்கள் {brand} ஆர்டர்: {item}, {pay}.',
  },
  amount: { en: 'The amount is ₹{amount}.', hinglish: 'Amount ₹{amount} hai.', hi: 'राशि ₹{amount} है।', ta: 'தொகை ₹{amount}.' },
  status_failed: {
    en: 'Your parcel is with our courier. The last delivery attempt failed and no new one is booked yet.',
    hinglish: 'Aapka parcel courier ke paas hai. Pichli delivery nahi ho payi aur nayi abhi book nahi hui hai.',
    hi: 'आपका पार्सल कूरियर के पास है। पिछली डिलीवरी नहीं हो पाई और नई अभी बुक नहीं हुई है।',
    ta: 'உங்கள் பார்சல் கூரியரிடம் உள்ளது. கடந்த டெலிவரி தோல்வியடைந்தது, புதியது இன்னும் பதிவாகவில்லை.',
  },
  one_reminder: {
    en: 'Reminder: your {brand} parcel is still waiting.',
    hinglish: 'Reminder: aapka {brand} parcel abhi bhi wait kar raha hai.',
    hi: 'रिमाइंडर: आपका {brand} पार्सल अभी भी इंतज़ार में है।',
    ta: 'நினைவூட்டல்: உங்கள் {brand} பார்சல் இன்னும் காத்திருக்கிறது.',
  },
  not_allowed: {
    en: '{brand} does not allow this over chat.',
    hinglish: '{brand} chat par iski anumati nahi deta.',
    hi: '{brand} चैट पर इसकी अनुमति नहीं देता।',
    ta: '{brand} சாட் மூலம் இதை அனுமதிப்பதில்லை.',
  },
} satisfies Record<string, T>;

export type Key = keyof typeof M;
export function t(key: Key, lang: Lang, vars: Record<string, string | number> = {}): string {
  return (M[key] as T)[lang].replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));
}

/** Ready answers for the desk, which does not write every language itself. */
export const DESK_REPLIES: Record<string, T> = {
  hello: {
    en: 'Hello, this is the Dellivery support team. We are looking into your parcel now.',
    hinglish: 'Namaste, yeh Dellivery support team hai. Hum abhi aapka parcel check kar rahe hain.',
    hi: 'नमस्ते, यह Dellivery सपोर्ट टीम है। हम अभी आपका पार्सल देख रहे हैं।',
    ta: 'வணக்கம், இது Dellivery ஆதரவுக் குழு. உங்கள் பார்சலை இப்போது பார்த்துக்கொண்டிருக்கிறோம்.',
  },
  sorry: {
    en: 'Sorry for the trouble. We are checking what went wrong and will reply here.',
    hinglish: 'Takleef ke liye maaf kijiye. Hum check kar rahe hain ki kya galat hua, aur yahin jawab denge.',
    hi: 'तकलीफ़ के लिए माफ़ कीजिए। हम देख रहे हैं कि क्या गलत हुआ, और यहीं जवाब देंगे।',
    ta: 'சிரமத்திற்கு மன்னிக்கவும். என்ன தவறு நடந்தது என்று பார்த்து, இங்கேயே பதில் சொல்கிறோம்.',
  },
  when: {
    en: 'When should we deliver? Please tell us a day, and morning, afternoon or evening.',
    hinglish: 'Delivery kab karein? Din aur time bataiye: subah, dopahar ya shaam.',
    hi: 'डिलीवरी कब करें? कृपया दिन और समय बताइए: सुबह, दोपहर या शाम।',
    ta: 'எப்போது டெலிவரி செய்யலாம்? நாளையும் நேரத்தையும் சொல்லுங்கள்: காலை, மதியம் அல்லது மாலை.',
  },
  address: {
    en: 'Please send your full address with house number, landmark and pincode.',
    hinglish: 'Please apna poora address bhejiye: ghar ka number, landmark aur pincode ke saath.',
    hi: 'कृपया अपना पूरा पता भेजिए: मकान नंबर, लैंडमार्क और पिनकोड के साथ।',
    ta: 'வீட்டு எண், லேண்ட்மார்க், பின்கோடுடன் உங்கள் முழு முகவரியை அனுப்புங்கள்.',
  },
  brand: {
    en: 'Exchanges and refunds are decided by {brand}, not by us. Please contact them directly.',
    hinglish: 'Exchange aur refund ka faisla {brand} karta hai, hum nahi. Please unse seedha contact kijiye.',
    hi: 'एक्सचेंज और रिफ़ंड का फ़ैसला {brand} करता है, हम नहीं। कृपया उनसे सीधे संपर्क कीजिए।',
    ta: 'எக்ஸ்சேஞ்ச், ரீஃபண்ட் பற்றி முடிவு செய்வது {brand}, நாங்கள் அல்ல. அவர்களை நேரடியாகத் தொடர்பு கொள்ளுங்கள்.',
  },
  bye: {
    en: 'Thank you. Is there anything else we can help with?',
    hinglish: 'Dhanyavaad. Kya hum aur kuch madad kar sakte hain?',
    hi: 'धन्यवाद। क्या हम और कुछ मदद कर सकते हैं?',
    ta: 'நன்றி. வேறு ஏதாவது உதவி வேண்டுமா?',
  },
};

export function windowText(lang: Lang, now = Date.now()): string {
  const open = [0, 1, 2, 3].map((o) => istDate(o, now)).filter((d) => !checkDate(d, undefined, now));
  return t('window', lang, { from: showDate(open[0]!, lang, now), to: showDate(open.at(-1)!, lang, now) });
}
const clock = (h: number) => `${h % 12 || 12} ${h < 12 || h === 24 ? 'am' : 'pm'}`;
/** "between 5 pm and 7 pm" in the customer's language. */
export function hoursText([from, to]: Hours, lang: Lang): string {
  const a = from === null ? '' : clock(from),
    b = to === null ? '' : clock(to);
  const text: Record<'between' | 'around' | 'after' | 'before', T> = {
    between: { en: `between ${a} and ${b}`, hinglish: `${a} se ${b} ke beech`, hi: `${a} से ${b} के बीच`, ta: `${a} முதல் ${b} வரை` },
    around: { en: `around ${a}`, hinglish: `${a} ke aas-paas`, hi: `${a} के आसपास`, ta: `${a} அளவில்` },
    after: { en: `after ${a}`, hinglish: `${a} ke baad`, hi: `${a} के बाद`, ta: `${a}-க்கு பிறகு` },
    before: { en: `before ${b}`, hinglish: `${b} se pehle`, hi: `${b} से पहले`, ta: `${b}-க்கு முன்` },
  };
  return text[!a ? 'before' : !b ? 'after' : a === b ? 'around' : 'between'][lang];
}
export const showAddress = (a: AddressDraft) =>
  [a.line1, a.landmark && `(${a.landmark})`, a.city, a.pincode].filter(Boolean).join(', ').replace(/, \(/, ' (');
export const lastDate = (now = Date.now()) => [3, 2, 1].map((o) => istDate(o, now)).find((d) => !checkDate(d, undefined, now))!;

export function vars(ndr: Ndr): Record<string, string | number> {
  const cod = ndr.payment_mode === 'COD';
  return {
    name: ndr.customer.name.split(' ')[0] ?? '',
    brand: ndr.brand,
    item: ndr.items.map((i) => i.name).join(', '),
    amount: ndr.cod_amount,
    pay: cod ? `COD ₹${ndr.cod_amount}` : 'prepaid',
    awb: ndr.awb,
    address: showAddress(ndr.address),
  };
}

export function confirmText(draft: Draft, ndr: Ndr, lang: Lang, now: number): string {
  const v = vars(ndr);
  if (draft.rto)
    return t(
      draft.rto === 'not_ordered' ? 'confirm_rto_not_ordered' : draft.noDiscount ? 'confirm_rto_no_discount' : 'confirm_rto',
      lang,
      v,
    );
  const parts = [t('confirm', lang)];
  if (draft.address) {
    parts.push(t('part_address', lang, { line1: draft.address.line1 ?? '' }));
    // The courier gets "Opposite SBI ATM"; the customer reads the position the way their own language says it.
    const { landmark } = draft.address,
      [, side, place] = /^(Opposite|Behind) (.+)$/.exec(landmark ?? '') ?? [];
    if (place) parts.push(t(side === 'Behind' ? 'part_behind' : 'part_opposite', lang, { landmark: place }));
    else if (landmark) parts.push(t('part_landmark', lang, { landmark }));
    parts.push(t('part_pincode', lang, { pincode: draft.address.pincode ?? '', city: draft.address.city ?? '' }));
  }
  if (draft.sameAddress) parts.push(t('part_same_address', lang));
  if (draft.prepaid) parts.push(t('part_prepaid', lang, v));
  if (draft.date && draft.slot)
    parts.push(t('part_slot', lang, { date: showDate(draft.date, lang, now), slot: SLOT_NAME[draft.slot][lang] }));
  if (draft.hours) parts.push(t('part_hours', lang, { hours: hoursText(draft.hours, lang) }));
  if (/Call customer/.test(draft.note ?? '')) parts.push(t('part_call', lang));
  if (/neighbour/.test(draft.note ?? '')) parts.push(t('part_neighbour', lang));
  if (/security/.test(draft.note ?? '')) parts.push(t('part_security', lang));
  return [...parts, t('is_it_right', lang)].join('\n');
}
