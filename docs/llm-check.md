# LLM check: gpt-6-luna, real calls

Produced by `npm run eval:llm -- --write`. Messages in English, Hinglish, Hindi and Tamil, written by us to get past the rules.
Correct means the right wish, plus the right day and slot, with none invented.

| Set | Rules only | Rules + LLM |
|---|---|---|
| Fresh: nothing was tuned on it | 1 / 28 | **25 / 28** |
| Regression: its first run led to rule fixes | 14 / 42 | 34 / 42 |

- Sent to the LLM: 51 of 70; the rules read the rest. Failed calls: 0.
- Wrongly read as a return or STOP: 0. A return is only booked after the customer confirms it; STOP takes effect at once.
- Time per call: median 2.1 s, 95th percentile 5.6 s. Cost per call: ₹0.0059.

## Wrong readings

- "My flat will not be empty right after breakfast": expected deliver, morning; got deliver (LLM)
- "नाश्ते के तुरंत बाद ले आइए": expected deliver, morning; got deliver (rules)
- "அலுவலகம் முடிந்து வந்த பிறகு இருப்பேன்": expected deliver, evening; got unclear (rules)
- "Whenever the kids are back from school works for me": expected deliver, afternoon; got deliver (LLM)
- "The day the office reopens after midweek, before lunch": expected unclear; got deliver, morning (rules)
- "48 hours from now, once the sun is down": expected deliver, day 2, evening; got unclear (rules)
- "jab bachche school se laut aayein tab le aana": expected deliver, afternoon; got deliver (rules)
- "mann badal gaya hai mera": expected refused; got unclear (LLM)
- "मेरा मन बदल गया है": expected refused; got unclear (LLM)
- "இருட்டிய பிறகு கொண்டு வாருங்கள்": expected deliver, evening; got deliver (rules)
- "என் மனம் மாறிவிட்டது": expected refused; got unclear (LLM)

These are small sets of unusual messages by one author, so they do not predict live accuracy.
