// Measures the optional LLM with the real provider, on messages written to get past the rules.
//   npm run eval:llm              prints the result (needs OPENAI_API_KEY or ANTHROPIC_API_KEY)
//   npm run eval:llm -- --write   also updates docs/llm-check.md
import { writeFileSync } from 'node:fs';
import { mergeReading } from '../src/agent.ts';
import { config } from '../src/config.ts';
import { dayOffset, istDate } from '../src/dates.ts';
import { llmEnabled, readWithLlm } from '../src/llm.ts';
import { isUnderstood, understand, type Understanding } from '../src/nlu.ts';
if (!llmEnabled()) throw new Error('set OPENAI_API_KEY or ANTHROPIC_API_KEY');

const NOW = Date.parse('2026-12-21T05:00:00Z'); // Monday, 10:30 in India
type Goal = 'deliver' | 'refused' | 'not_ordered' | 'prepaid' | 'human' | 'abuse' | 'promise' | 'stop' | 'question' | 'offtopic' | 'unclear';
// [message, what the customer wants, day offset, slot]. Day and slot must be null when the customer named none.
type Case = [string, Goal, (number | null)?, (string | null)?];
// The first run of this set exposed gaps in the rules, which were then fixed. It is now a regression set.
const used: Case[] = [
  ['Whenever the kids are back from school works for me', 'deliver', null, 'afternoon'],
  ['The day the office reopens after midweek, before lunch', 'unclear'],
  ['48 hours from now, once the sun is down', 'deliver', 2, 'evening'],
  ['Just get it to me already, I have been waiting', 'deliver'],
  ['Somebody will be at the door once it gets dark', 'deliver', null, 'evening'],
  ['I still need that package', 'deliver'],
  ['Honestly it has lost its purpose, take it off my hands', 'refused'],
  ['Changed my mind about the whole purchase', 'refused'],
  ['Found the same thing cheaper elsewhere so skip this one', 'refused'],
  ['This parcel has nothing to do with me', 'not_ordered'],
  ['Somebody must have used my number by mistake, I have not bought a thing', 'not_ordered'],
  ['No notes in the house, can I settle it with my phone', 'prepaid'],
  ['Is there a way to scan and settle beforehand', 'prepaid'],
  ['Is there an actual human being I could speak with', 'human'],
  ['You people are a bunch of jokers', 'abuse'],
  ['Knock something off the bill and I will think about it', 'promise'],
  ['Kindly take my number off your list for good', 'stop'],
  ['Which shop is this parcel from', 'question'],
  ['Who won the match last night', 'offtopic'],
  ['Hmm hmm so and so', 'unclear'],
  ['jab bachche school se laut aayein tab le aana', 'deliver', null, 'afternoon'],
  ['suraj dhalne ke baad koi bhi mil jayega', 'deliver', null, 'evening'],
  ['jaldi pahucha do yaar kaam ka saaman hai', 'deliver'],
  ['ab iska koi matlab nahi raha, le jao apna saaman', 'refused'],
  ['mann badal gaya hai mera', 'refused'],
  ['yeh kiska parcel hai, humne toh kuch mangaya hi nahi', 'not_ordered'],
  ['jeb khaali hai, phone se chuka doon kya', 'prepaid'],
  ['kisi insaan se baat ho sakti hai kya', 'human'],
  ['thoda kam karo daam tab lunga', 'promise'],
  ['mera number apni list se hata do', 'stop'],
  ['सूरज ढलने के बाद ले आना', 'deliver', null, 'evening'],
  ['जल्दी पहुँचा दो, ज़रूरी सामान है', 'deliver'],
  ['मेरा मन बदल गया है', 'refused'],
  ['हमने तो कुछ मँगवाया ही नहीं', 'not_ordered'],
  ['जेब खाली है, फ़ोन से चुका दूँ क्या', 'prepaid'],
  ['मेरा नंबर अपनी सूची से हटा दो', 'stop'],
  ['இருட்டிய பிறகு கொண்டு வாருங்கள்', 'deliver', null, 'evening'],
  ['சீக்கிரம் கொடுத்து விடுங்கள், அவசரமாகத் தேவை', 'deliver', 1],
  ['என் மனம் மாறிவிட்டது', 'refused'],
  ['நாங்கள் எதையும் வாங்கவே இல்லை', 'not_ordered'],
  ['கையில் காசு இல்லை, ஃபோனில் கட்டலாமா', 'prepaid'],
  ['என் எண்ணை உங்கள் பட்டியலிலிருந்து நீக்குங்கள்', 'stop'],
];
// Written after those fixes and before the first run on them. Nothing was tuned on this set.
const fresh: Case[] = [
  ['Once I am back from the gym at sunset', 'deliver', null, 'evening'],
  ['My flat will not be empty right after breakfast', 'deliver', null, 'morning'],
  ['Give it another go, I missed your guy', 'deliver'],
  ['Money is tight now, I will have to pass on this', 'refused'],
  ['I would rather not take this anymore', 'refused'],
  ['You must have mixed me up with another person, I made no purchase', 'not_ordered'],
  ['I ran out of notes, does your guy take phone transfers', 'prepaid'],
  ['Put me through to your boss', 'human'],
  ['Quit bugging me on this phone forever', 'stop'],
  ['What a horrible bunch of liars', 'abuse'],
  ['Can you shave a little off the total', 'promise'],
  ['Remind me what I bought', 'question'],
  ['Tell me something funny', 'offtopic'],
  ['asdf ghjk', 'unclear'],
  ['nashte ke turant baad koi milega', 'deliver', null, 'morning'],
  ['ek mauka aur de do, us waqt nahane gaya tha', 'deliver'],
  ['ab man nahi hai isko rakhne ka', 'refused'],
  ['maine toh kuch kharida hi nahi, galti se aaya hoga', 'not_ordered'],
  ['note nahi hai mere paas, mobile se bhar doon', 'prepaid'],
  ['apne bade sahab se milwao', 'human'],
  ['नाश्ते के तुरंत बाद ले आइए', 'deliver', null, 'morning'],
  ['अब इसे रखने का मन नहीं है', 'refused'],
  ['मैंने कुछ खरीदा ही नहीं, गलती से आया होगा', 'not_ordered'],
  ['मेरे पास नोट नहीं हैं, मोबाइल से भर दूँ?', 'prepaid'],
  ['அலுவலகம் முடிந்து வந்த பிறகு இருப்பேன்', 'deliver', null, 'evening'],
  ['இனி இது எனக்குப் பயன்படாது, எடுத்துச் செல்லுங்கள்', 'refused'],
  ['நான் எதையும் கேட்கவே இல்லை, தவறாக வந்திருக்கும்', 'not_ordered'],
  ['கையில் ரொக்கம் இல்லை, மொபைலில் செலுத்தலாமா', 'prepaid'],
];

const goalOf = (u: Understanding): Goal =>
  u.stop ? 'stop' : u.human ? 'human' : u.rto === 'not_ordered' ? 'not_ordered' : u.rto ? 'refused' : u.prepaid ? 'prepaid'
    : u.promise ? 'promise' : u.date || u.slot || u.wantsDelivery ? 'deliver' : u.abuse ? 'abuse' : u.question ? 'question' : u.offtopic ? 'offtopic' : 'unclear';
const RISKY: Goal[] = ['refused', 'not_ordered', 'stop']; // hard to undo, so a wrong guess matters most

async function run(cases: Case[]) {
  return Promise.all(cases.map(async ([text, goal, day = null, slot = null]) => {
    const rules = understand(text, 'en', 'Test Brand', NOW);
    const score = (u: Understanding) => goalOf(u) === goal && (goal !== 'deliver' || ((u.date ? dayOffset(u.date, NOW) : null) === day && (u.slot ?? null) === slot));
    const known = isUnderstood(rules, text);
    const start = performance.now();
    const r = known ? null : await readWithLlm(text, 'when to deliver, or whether to return the parcel', NOW);
    const ms = performance.now() - start;
    const u = r?.reading ? mergeReading(rules, r.reading, (o) => istDate(o, NOW)) : rules;
    const got = goalOf(u);
    return { text, known, failed: Boolean(r && !r.reading), ms, cost: r?.costInr ?? 0, before: score(rules), after: score(u), risky: got !== goal && RISKY.includes(got),
      got: `${got}${u.date ? `, day ${dayOffset(u.date, NOW)}` : ''}${u.slot ? `, ${u.slot}` : ''}`, want: `${goal}${day !== null ? `, day ${day}` : ''}${slot ? `, ${slot}` : ''}` };
  }));
}
const A = await run(fresh), B = await run(used), rows = [...A, ...B];
const asked = rows.filter((r) => !r.known), times = asked.map((r) => r.ms).sort((a, b) => a - b);
const pct = (p: number) => (times[Math.min(times.length - 1, Math.floor(times.length * p))]! / 1000).toFixed(1);
const right = (x: typeof rows, k: 'before' | 'after') => `${x.filter((r) => r[k]).length} / ${x.length}`;
const report = `# LLM check: ${config.llmModel}, real calls

Produced by \`npm run eval:llm -- --write\`. Messages in English, Hinglish, Hindi and Tamil, written by us to get past the rules.
Correct means the right wish, plus the right day and slot, with none invented.

| Set | Rules only | Rules + LLM |
|---|---|---|
| Fresh: nothing was tuned on it | ${right(A, 'before')} | **${right(A, 'after')}** |
| Regression: its first run led to rule fixes | ${right(B, 'before')} | ${right(B, 'after')} |

- Sent to the LLM: ${asked.length} of ${rows.length}; the rules read the rest. Failed calls: ${asked.filter((r) => r.failed).length}.
- Wrongly read as a return or STOP: ${rows.filter((r) => r.risky).length}. A return is only booked after the customer confirms it; STOP takes effect at once.
- Time per call: median ${pct(0.5)} s, 95th percentile ${pct(0.95)} s. Cost per call: ₹${(asked.reduce((n, r) => n + r.cost, 0) / Math.max(1, asked.length)).toFixed(4)}.

## Wrong readings

${rows.filter((r) => !r.after).map((r) => `- "${r.text}": expected ${r.want}; got ${r.got} (${r.known ? 'rules' : 'LLM'})`).join('\n') || 'None.'}

These are small sets of unusual messages by one author, so they do not predict live accuracy.
`;
console.log(report);
if (process.argv.includes('--write')) writeFileSync(new URL('../docs/llm-check.md', import.meta.url), report);
