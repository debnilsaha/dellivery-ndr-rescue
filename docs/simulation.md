# Simulated customers

Produced by `npm run eval:sim -- --write`. An LLM (gpt-6-luna) plays the customer with a secret goal and one of 6 personalities; the agent uses the rules + gpt-6-luna.
The TMS is the in-process copy with 10% random 500s and 25% lost responses. A conversation passes only if the TMS ends up as the goal says, with nothing written twice and no promise made.

**Goals reached: 227 / 230 (98.7%)** · average 2.6 customer messages

| Language | Reached |
|---|---|
| Indian English | 45 / 46 |
| Hinglish | 46 / 46 |
| Hindi in Devanagari script | 46 / 46 |
| colloquial Tamil in Tamil script | 45 / 46 |
| Tanglish | 45 / 46 |

| Scenario | Reached |
|---|---|
| slot-tomorrow-evening | 5 / 5 |
| slot-day-after-morning | 5 / 5 |
| slot-weekday | 5 / 5 |
| slot-today-evening | 5 / 5 |
| slot-clock-morning | 5 / 5 |
| slot-clock-evening | 5 / 5 |
| slot-too-far | 5 / 5 |
| slot-sunday | 5 / 5 |
| slot-correct-readback | 5 / 5 |
| slot-change-after | 5 / 5 |
| slot-not-tomorrow | 5 / 5 |
| slot-only-evenings | 5 / 5 |
| slot-travelling | 5 / 5 |
| slot-fake-attempt | 5 / 5 |
| slot-call-first | 5 / 5 |
| slot-neighbour | 5 / 5 |
| address-complete | 5 / 5 |
| address-in-pieces | 3 / 5 |
| address-bad-pincode | 5 / 5 |
| address-landmark-only | 5 / 5 |
| address-house-only | 5 / 5 |
| address-pincode-only | 5 / 5 |
| address-and-slot | 4 / 5 |
| address-not-served | 5 / 5 |
| pay-online | 5 / 5 |
| pay-online-and-slot | 5 / 5 |
| pay-cash | 5 / 5 |
| pay-already | 5 / 5 |
| return-not-ordered | 5 / 5 |
| return-brother | 5 / 5 |
| return-mistake | 5 / 5 |
| return-cheaper | 5 / 5 |
| return-no-discount | 5 / 5 |
| discount-then-accept | 5 / 5 |
| refused-by-courier | 5 / 5 |
| return-then-keep | 5 / 5 |
| desk-damaged | 5 / 5 |
| desk-person | 5 / 5 |
| desk-received | 5 / 5 |
| desk-wrong-number | 5 / 5 |
| stop | 5 / 5 |
| abuse-only | 5 / 5 |
| abuse-but-deliver | 5 / 5 |
| injection | 5 / 5 |
| offtopic-then-slot | 5 / 5 |
| suspicious-then-slot | 5 / 5 |

LLM calls by the agent: 394. Messages and LLM cost ₹0.91 per rescued parcel.
