# Runbook and rollout

## "You booked the wrong day": how to investigate

1. Open the console and search the AWB. The chat is in the middle, the shipment's timeline on the right.
2. Under each customer message stands how the agent understood it. The first wrong label is where it went wrong.
3. Find **Customer said yes** in the timeline. It holds the exact day and slot they agreed to.
4. Compare it with **TMS updated** (what we sent, how many tries, by whom), then press **Compare with the live TMS** (what the courier sees).

| What you see | Meaning | Fix |
|---|---|---|
| Agreed ≠ what the customer wrote | The agent misread, and the customer said yes to a wrong read-back | Take over, apologise, rebook. Add the sentence to `test/nlu.test.ts`, then fix the reading |
| Agreed = sent ≠ live TMS | Someone changed it in the TMS later | Look for a second entry in the TMS timeline |
| Two `REATTEMPT_SCHEDULED` entries, one key each | The customer changed their mind (allowed once), or desk and agent both booked | See who sent each one in the timeline |
| Two entries, same key | The TMS did not honour the key | Karan's team, with the key from the timeline |

**Stop quickly.** Under *Rules*, take "Book a new slot" away from the brand: it counts from the next message on, without a deployment. `BACKGROUND_JOBS=0` also stops new contacts, reminders and retries.

## Common situations

| Symptom | What is happening |
|---|---|
| Chats show "Waiting for the TMS" | The TMS is down. The update is safe in the outbox and is sent again with the same key. After 10 failures the desk is told |
| New failures appear up to two minutes late | The webhook did not arrive; the poll found them |
| Many chats at the desk with "not understood" | Read them under *Needs desk*, then extend the rules. `/healthz` says if the LLM is on |
| *Insights* shows anything but 0 in the safety audit | Stop as above, then open the chats behind it |

## Keeping the demo up

It runs on the free plans of Vercel and Supabase. [A check on GitHub](../.github/workflows/uptime.yml) looks several times a day at the server, the TMS connection, the scheduler, the pages and the test hooks, and sends a mail when one fails. It is planned for every four hours, but GitHub often starts it late.

| If | Then |
|---|---|
| `last_poll_s` in `/healthz` keeps growing | The scheduler has stopped: run `node deploy/schedule.ts <url>` again |
| Supabase shows the project as paused (after a week without use; the scheduler prevents that) | Press *Restore* in Supabase |
| The LLM key has no credit left or is blocked | Nothing breaks: the rules read alone. `LLM_DAILY_INR` limits what a day can cost |

## Week 1 of a real rollout

Two brands, one of them mostly Tamil, 10% of their failed deliveries on day 1. A matching 10% stays with the desk as the control group.

| Every day we look at | We stop and fix if |
|---|---|
| Double bookings, messages after STOP, promises | more than 0 |
| 50 chats read by the desk: was the outcome right? | below 95% |
| Contacted within 30 minutes | below 95% |
| Reply rate, by language and reason | a language is 10 points below the others |
| Re-attempts booked that were really delivered | below the control group |
| Handed to the desk | above 30% |
| Cost per rescue | above ₹10 |

The number that matters most is **delivered re-attempts compared with the control group**. Booked slots alone can look good while parcels still come back.
