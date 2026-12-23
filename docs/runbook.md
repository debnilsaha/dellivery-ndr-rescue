# Runbook and rollout

## "You booked the wrong day": how to investigate

1. Open the console, search the AWB, read the chat next to the timeline.
2. Find **Customer confirmed** in the timeline. It holds the exact day and slot the customer said yes to.
3. Compare it with **TMS updated** (what we sent, how many tries, by whom) and press **Compare with live TMS** (what the courier sees).

| What you see | Meaning | Fix |
|---|---|---|
| Confirmed ≠ what the customer wrote | The agent misread, and the customer agreed to a wrong read-back | Take over, apologise, rebook. Add the sentence to `test/nlu.test.ts`, then fix it |
| Confirmed = sent ≠ live TMS | Someone changed it in the TMS later | Look at the TMS timeline for a second entry |
| Two `REATTEMPT_SCHEDULED` entries, one key each | The customer changed their mind (allowed once), or desk and agent both booked | Check `by` in the timeline |
| Two entries, same key | The TMS did not honour the key | Karan's team, with the key from the timeline |

Stop everything quickly: `BACKGROUND_JOBS=0` stops polling, reminders and retries. Taking "Book slot" away from a brand under *Brand rules* works at once, without a deploy.

## Common situations

| Symptom | What is happening |
|---|---|
| "TMS updates: N waiting" does not fall | The TMS is down. Writes are safe in the outbox and are resent every few seconds with the same key |
| New NDRs arrive a minute late | The webhook was dropped; the poller caught it |
| Agent answers "I did not understand" often | Filter by *Needs desk*, read the cases, extend the rules or switch the LLM on |

## Week 1 of a real rollout

Two brands, one of them mostly Tamil, 10% of their NDRs on day 1. A matching 10% stays with the desk as the control group.

| Every day we look at | We stop and fix if |
|---|---|
| Double bookings, messages after STOP, promises | more than 0 |
| 50 chats read by the desk: was the outcome right? | below 95% |
| Contacted within 30 minutes | below 95% |
| Reply rate, by language and reason | a language is 10 points below the others |
| Re-attempts booked that were really delivered | below the control group |
| Handed to desk | above 30% |
| Cost per rescue | above ₹10 |

The number that matters most is **delivered re-attempts compared with the control group**. Booked slots alone can look good while parcels still come back.
