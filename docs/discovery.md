# Discovery note: NDR rescue pilot

For Ritu Malhotra (Head of Last-Mile Operations). Sources: client brief, kick-off call, 2,000 sandbox NDR events, 300 sample conversations, and a day of probing the TMS sandbox.

## The problem

About 18% of cash-on-delivery parcels fail on the first attempt. The desk reaches about 35% of those customers, usually after the courier has already marked the parcel for return. Each return costs the brand ₹150 to ₹200, and brands are leaving over it.

**What we will do:** message every customer within 30 minutes of the failed attempt, in their language, agree on a fix, and put it in the TMS before the courier's next run.

## Users

| Who | What they need |
|---|---|
| Customers | A quick fix in English, Hindi, Hinglish or Tamil, and no spam |
| NDR desk (Fatima, 40 people) | Only the cases that need a person, with the full history, and a way to step in |
| Ops head (Ritu) | How many parcels were rescued, how fast, at what cost |
| TMS team (Karan) | A client that respects 30 requests a minute and never books twice |
| Brands | No promises made in their name |

## Today's process

Courier marks a failure → TMS creates an NDR → the desk calls from a spreadsheet → the outcome is typed into the TMS, often too late.

What the 2,000 events show: 38% not reachable, 23% address problem, 14% asked for later, 13% refused, 12% no cash. Half are already on attempt 2, so there may be no third chance. 31% have no language on file, so the agent must detect it from the reply.

## Success metrics

| Metric | Today | Target (4 weeks) | How we measure it |
|---|---|---|---|
| RTO rate, pilot brands | 31% | below 24% | TMS final status, against brands not in the pilot |
| Re-attempt success | not known, measure in week 1 | above 70% | Delivered ÷ re-attempts booked by the agent |
| Median time to resolve | not known, measure in week 1 | under 2 hours | Failed attempt → confirmed fix in TMS |
| Contacted within 30 minutes | – | above 95% | Failed attempt → first message |
| Cost per rescued parcel | desk time, not tracked | under ₹10 | Messages + LLM ÷ rescued |
| Double bookings, broken promises, messages after STOP | – | 0 | Daily audit query |

The console's "rescued %" means *a fix the customer confirmed is in the TMS*. It is an early signal. Only the courier's delivery scan proves a rescue, and the sandbox does not have one.

## Scope

**In:** the five failure reasons; new slot, corrected address with pincode check, landmark, switch to online payment, confirmed return; one reminder; STOP; desk console with takeover; rules per brand.

**Out, and why:**
- *Real WhatsApp number.* Business verification and template approval take longer than five days. The web chat uses the same message flow.
- *Refunds, discounts, exchanges, complaints.* Policy, or the brand's job. They go to the desk or are declined.
- *Predicting RTO before dispatch, and courier routing.* Useful later; needs delivery history we do not have.
- *Languages beyond the four.* They are detected and handed to the desk.

## What we decided where the brief was unclear

| Question | Our choice | Please confirm |
|---|---|---|
| Address or payment fixed, but no slot chosen | Write the fix, then ask for a slot. Never invent one. | Ritu |
| Customer changes a booked slot | One change allowed, then a person decides | Ritu, Karan |
| "Today" | Morning until 11:00, afternoon until 15:00, evening until 20:00 | Courier ops |
| STOP | Applies to the phone number, so to all its parcels | Legal |
| Voice call after silence | Only when the desk presses "Call": Ritu asked for one reminder and no more | Ritu |
| NDRs older than an hour at go-live | Wait in a backlog; the desk releases them in batches | Fatima |

## Risks

| Risk | What we do about it |
|---|---|
| TMS applies a write but the reply is lost, so a retry books twice | Idempotency key saved before sending and reused on every retry; check the TMS before booking |
| 30 requests a minute is a hard ceiling | About 5 requests per rescue, so roughly 300 rescues an hour. **Too low for all 2,000 brands: Karan needs to raise it before full rollout.** |
| The agent misreads a customer | Nothing is written without a "yes" to a read-back; three misunderstandings go to the desk |
| Customer data reaches an AI vendor | Rules handle most messages; the rest are masked first; address text is never sent |
| Fake "customer unavailable" by couriers | Logged as "customer disputes attempt" for Ritu's team |
| Customers think it is a scam | Says it is automated, names brand and item, never asks for an OTP |
