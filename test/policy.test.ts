// One test per fault that simulated customers found (eval/simulate.ts). All of them run on the rules alone, without an LLM.

import assert from 'node:assert/strict';
import test, { after } from 'node:test';

process.env.LLM_PROVIDER = 'none';
const { world } = await import('./helpers.ts');
const w = await world();
after(() => w.close());

test('exact hours: booked as a slot, passed on as a wish, and "yes, but only 5 to 7" is still a yes', async () => {
  const c = await w.chat();
  assert.match(await c.say('tomorrow between 5 and 7 pm'), /evening[\s\S]*between 5 pm and 7 pm[\s\S]*cannot guarantee/);
  assert.match(await c.say('yes but only between 5 and 7 pm'), /Done/);
  assert.deepEqual(c.tms().next_attempt, { date: '2026-12-22', slot: 'evening' });
  const [write] = await w.db.q(`SELECT payload FROM writes WHERE conv_id = $1`, [c.id]);
  assert.match((write as any).payload.note, /between 5 pm and 7 pm/);
});
test('never acts against a "no": the same slot with a no in front is read back again', async () => {
  const c = await w.chat();
  await c.say('tomorrow evening');
  assert.match(await c.say('No, I said tomorrow evening'), /correct/);
  assert.equal(c.count('REATTEMPT_SCHEDULED'), 0);
  assert.match(await c.say('tomorrow evening'), /Done/, 'repeating it without a no is a yes');
  assert.equal(c.count('REATTEMPT_SCHEDULED'), 1);
});
test('"next Monday" on a Monday is next week, not today', async () => {
  const c = await w.chat();
  assert.match(await c.say('next Monday evening'), /only book from today to Thu, 24 Dec[\s\S]*Thu, 24 Dec, evening/);
  const d = await w.chat();
  assert.match(await d.say('today Monday evening'), /today \(Mon, 21 Dec\), evening/);
});
test('dates the way we write them ourselves are understood in Hindi and Tamil', async () => {
  const c = await w.chat({ customer: { name: 'A B', phone: '9000000000', preferred_language: 'hi' } });
  assert.match(await c.say('24 दिस॰ शाम'), /गुरु, 24 दिस॰, शाम/);
  const d = await w.chat({ customer: { name: 'A B', phone: '9000000000', preferred_language: 'ta' } });
  assert.match(await d.say('டிச. 23 காலை'), /டிச. 23, புத.\), காலை/);
});
test('a neighbour is a person to hand the parcel to, not an address', async () => {
  const c = await w.chat({ customer: { name: 'A B', phone: '9000000000', preferred_language: 'ta' } });
  const reply = await c.say('நாளை (டிச. 22) காலை சரி. நான் இல்லாவிட்டால் என் பக்கத்து வீட்டாரிடம் கொடுக்கவும்');
  assert.doesNotMatch(reply, /முகவரி/);
  assert.match(reply, /பக்கத்து வீட்டில்/);
  const d = await w.chat();
  assert.match(await d.say('tomorrow morning, leave it with security if I am out'), /security/);
});
test('a complaint gets an apology and the question again, not "I did not understand"', async () => {
  const c = await w.chat();
  assert.match(await c.say('very bad service, I am not happy'), /sorry about the trouble[\s\S]*Which day/);
});
test('an impossible day is explained, and the second choice is proposed', async () => {
  const c = await w.chat({ reason_code: 'FUTURE_DELIVERY_REQUESTED' });
  assert.match(await c.say('come on Sunday morning'), /Sunday[\s\S]*correct/);
});
test('any time, any day: we propose the earliest slot', async () => {
  const c = await w.chat();
  assert.match(await c.say('any time is fine'), /tomorrow \(Tue, 22 Dec\), morning/);
  const d = await w.chat({ customer: { name: 'A B', phone: '9000000000', preferred_language: 'ta' } });
  assert.match(await d.say('எந்த நேரமும் பரவாயில்லை'), /டிச. 22, செவ்.\), காலை/);
});
test('"do not send a link" is no opt-out, and cash is respected', async () => {
  const c = await w.chat({ reason_code: 'COD_NOT_READY' });
  await c.say('लिंक मत भेजना, कल शाम को कैश दूँगा');
  assert.equal(c.tms().opted_out, false);
  await c.say('हाँ');
  assert.equal(c.count('PAYMENT_LINK_SENT'), 0);
  assert.deepEqual(c.tms().next_attempt, { date: '2026-12-22', slot: 'evening' });
});
test('already received, already paid, wrong number, damaged: a person decides, nothing is written', async () => {
  for (const [text, reason] of [
    ['I already received this parcel yesterday', /already delivered/],
    ['i already paid online', /already paid/],
    ['wrong number, I do not know this person', /Wrong phone number/],
    ['the box was open and the item is broken', /damaged/],
  ] as const) {
    const c = await w.chat({ reason_code: 'COD_NOT_READY' });
    await c.say(text);
    const row = await c.row();
    assert.equal(row.status, 'needs_ops', text);
    assert.match(row.attention!, reason);
    assert.equal(c.tms().timeline!.length, 0, text);
  }
});
test('"it came yesterday evening" is not a wish for the evening', async () => {
  for (const text of ['parcel kal shaam ko mil gaya', 'பார்சல் நேத்து சாயங்காலமே வந்துடுச்சு']) {
    const c = await w.chat();
    await c.say(text);
    assert.match((await c.row()).attention ?? '', /already delivered/, text);
  }
});
test('damaged and "send it back": the return is confirmed first, and the desk still sees the damage', async () => {
  const c = await w.chat({ reason_code: 'CUSTOMER_REFUSED' });
  await c.say('the item is broken, return it');
  assert.equal(c.count('RTO_CONFIRMED'), 0);
  await c.say('yes');
  assert.equal(c.count('RTO_CONFIRMED'), 1);
  assert.match((await c.row()).attention!, /damaged/);
});
test('"cheaper, or else send it back": no promise, the return is read back, and the door stays open', async () => {
  for (const [preferred_language, said, read, yes] of [
    ['en', 'Give me 20% off or take it back', /cannot offer discounts[\s\S]*still want[\s\S]*Should we return it/, 'yes'],
    ['hinglish', 'discount doge toh lunga warna wapas le jao', /discount, refund[\s\S]*din bataiye[\s\S]*Return kar dein/, 'haan'],
    ['hi', 'छूट दो तो ले लूँगा, नहीं तो वापस कर दो', /छूट, रिफंड[\s\S]*दिन बताइए[\s\S]*वापस भेज दें/, 'हाँ'],
    ['ta', '20% discount குடுத்தா வாங்கிக்கறேன் இல்லனா திருப்பி அனுப்பிடுங்க', /தள்ளுபடி[\s\S]*நாள் சொல்லுங்கள்[\s\S]*அனுப்பலாமா/, 'ஆம்'],
  ] as const) {
    const c = await w.chat({ reason_code: 'CUSTOMER_REFUSED', customer: { name: 'Kavya', phone: '9167021521', preferred_language } });
    assert.match(await c.say(said), read);
    assert.equal(c.count('RTO_CONFIRMED'), 0);
    await c.say(yes);
    assert.equal(c.count('RTO_CONFIRMED'), 1);
  }
  const d = await w.chat({ reason_code: 'CUSTOMER_REFUSED' });
  await d.say('give me a discount or cancel it');
  assert.match(await d.say('ok fine, bring it tomorrow evening'), /Delivery tomorrow/);
  await d.say('yes');
  assert.deepEqual([d.count('RTO_CONFIRMED'), d.count('REATTEMPT_SCHEDULED')], [0, 1]);
});
test('already paid, but still wants it tomorrow: the slot is booked, no payment link, the desk checks the payment', async () => {
  const c = await w.chat({ reason_code: 'COD_NOT_READY' });
  await c.say('I already paid online. Please deliver tomorrow morning');
  await c.say('yes');
  assert.deepEqual(c.tms().next_attempt, { date: '2026-12-22', slot: 'morning' });
  assert.equal(c.count('PAYMENT_LINK_SENT'), 0);
  assert.equal((await c.row()).status, 'needs_ops');
});
test('after a hand-over the agent stays out of it, but takes up a clear new wish', async () => {
  const c = await w.chat();
  await c.say('I want to talk to a person');
  assert.match(await c.say('ok'), /support team has your message/);
  assert.match(await c.say('hello?'), /support team has your message/);
  assert.match(await c.say('ok then come tomorrow evening'), /correct/);
  await c.say('yes');
  assert.equal(c.count('REATTEMPT_SCHEDULED'), 1);
});
test('address: "only the pincode is wrong" and "the address is right" keep what is on file', async () => {
  const onFile = { line1: '108, Civil Lines', city: 'Mumbai', pincode: '411021' };
  const c = await w.chat({ reason_code: 'ADDRESS_ISSUE', address: onFile });
  assert.match(await c.say('108 Civil Lines Mumbai pincode is 400021, no landmark'), /Address: 108 Civil Lines\n.*400021, Mumbai/);
  const d = await w.chat({ reason_code: 'ADDRESS_ISSUE' });
  assert.match(await d.say('the address is correct'), /landmark/);
  assert.match(await d.say('opposite Murugan temple'), /108, Civil Lines\n.*Landmark: opposite Murugan temple\n.*400021/);
  await d.say('yes');
  assert.equal(d.tms().address.landmark, 'Opposite Murugan temple');
});
test('address: the position of a landmark is read back in the words of each language', async () => {
  for (const [preferred_language, said, read] of [
    ['en', 'right behind City Mall', 'behind City Mall'],
    ['hinglish', 'Murugan temple ke bilkul opposite hai', 'Murugan temple ke saamne'],
    ['hi', 'पता सही है। लैंडमार्क: मुरुगन मंदिर के सामने।', 'मुरुगन मंदिर के सामने'],
    ['ta', 'முகவரி சரி. முருகன் கோவிலுக்கு எதிரில்', 'முருகன் கோவில் எதிரில்'],
    ['ta', 'முகவரி சரி. SBI ATM அருகில்', 'SBI ATM அருகில்'],
  ] as const) {
    const c = await w.chat({ reason_code: 'ADDRESS_ISSUE', customer: { name: 'Kavya', phone: '9167021521', preferred_language } });
    await c.say(preferred_language === 'en' || preferred_language === 'hinglish' ? 'address is correct' : 'ok');
    const reply = await c.say(said);
    assert.ok(reply.includes(`: ${read}\n`), reply);
  }
});
test('address: nothing is asked in circles', async () => {
  const c = await w.chat({ reason_code: 'ADDRESS_ISSUE' });
  await c.say('House 47, Tilak Nagar');
  assert.match(await c.say('same'), /landmark/);
  await c.say('hmm');
  const last = await c.say('hmm');
  assert.match(last, /House 47, Tilak Nagar[\s\S]*400021[\s\S]*correct/, 'after two questions we go on without a landmark');
});
test('address: a read-back that is rejected again and again goes to a person', async () => {
  const c = await w.chat({ reason_code: 'ADDRESS_ISSUE' });
  await c.say('House 47, Tilak Nagar, near Ganesh temple, 400021');
  for (let i = 0; i < 3 && (await c.row()).status === 'active'; i++) {
    await c.say('no');
    await c.say('House 47, Tilak Nagar, near Ganesh temple, 400021');
  }
  assert.equal((await c.row()).status, 'needs_ops');
  assert.equal(c.tms().timeline!.length, 0);
});
test('address: a Tamil conversation stays Tamil when the customer only types address words', async () => {
  const c = await w.chat({ reason_code: 'ADDRESS_ISSUE', customer: { name: 'A B', phone: '9000000000', preferred_language: 'ta' } });
  await c.say('House 47, Tilak Nagar, 2nd Main Road.');
  await c.say('411021.');
  assert.match(await c.say('Ganesh temple.'), /உறுதி செய்யுங்கள்/);
});
test('address: money, times and dates are never read as an address', async () => {
  const c = await w.chat({ reason_code: 'ADDRESS_ISSUE' });
  assert.match(await c.say('I will pay ₹499 cash, come tomorrow 22 December at 6 pm'), /full address/);
  assert.equal((await c.row()).state.draft.address, undefined);
  assert.equal((await c.row()).state.draft.slot, 'evening', 'the slot is remembered while we ask for the address');
});
test('the address was right after all: no address write, only the booking', async () => {
  const c = await w.chat({ reason_code: 'ADDRESS_ISSUE' });
  await c.say('the address is correct');
  await c.say('no landmark');
  await c.say('yes');
  await c.say('tomorrow morning');
  await c.say('yes');
  assert.equal(c.count('ADDRESS_UPDATED'), 0);
  assert.equal(c.count('REATTEMPT_SCHEDULED'), 1);
});
test('a request after the booking ("call me first") reaches the desk', async () => {
  const c = await w.chat();
  await c.say('tomorrow evening');
  await c.say('yes');
  assert.match(await c.say('please call before coming'), /passed this to our team/);
  assert.match((await c.row()).attention!, /After the booking: Call customer/);
  assert.equal(c.count('REATTEMPT_SCHEDULED'), 1);
});
test('the payment link is sent again when the customer asks again', async () => {
  const c = await w.chat({ reason_code: 'COD_NOT_READY' });
  await c.say('send upi link');
  const link = (await c.say('yes')).match(/https?:\/\/\S+/)![0];
  assert.ok((await c.say('send the link again')).includes(link));
  assert.equal(c.count('PAYMENT_LINK_SENT'), 1);
});
