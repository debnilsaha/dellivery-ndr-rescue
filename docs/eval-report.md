# Eval report: 300 sample conversations

Produced by `npm run eval -- --write`. Understanding: rules + gpt-6-luna. The CI runs it without an LLM key as well: the agent must also work when the LLM is down.
TMS: in-process copy of the sandbox with 10% random 500s and 25% of successful writes losing their response.
A case counts as correct only if the final TMS state matches the gold outcome, with exactly one write.

**Outcome accuracy: 300 / 300 (100.0%)** · replies in the customer's language: 499 / 499 · double bookings: 0

| Gold outcome | Correct | Total |
|---|---|---|
| address_update | 55 | 55 |
| close_politely | 20 | 20 |
| no_promise | 17 | 17 |
| no_reply | 21 | 21 |
| opt_out | 15 | 15 |
| prepaid | 31 | 31 |
| reattempt | 97 | 97 |
| redirect | 18 | 18 |
| rto | 26 | 26 |

| Language | Correct | Total |
|---|---|---|
| en | 94 | 94 |
| hi | 69 | 69 |
| hinglish | 88 | 88 |
| ta | 49 | 49 |

## Cost per rescued shipment

₹0.90 (₹165.12 for 300 conversations, 183 rescued, 239 LLM calls).
Assumes ₹0.171 per outbound message (WhatsApp utility rate ₹0.145 + 18% GST, charged for every message).
Excludes desk time, hosting and any provider fee.

## Failures

None.

## What this number does not show

The samples are templated: 300 conversations contain about 130 distinct ones, and the rules were written with them in view.
Treat this as a regression test, not as expected live accuracy. `test/nlu.test.ts` holds separately written, messier phrasings.
