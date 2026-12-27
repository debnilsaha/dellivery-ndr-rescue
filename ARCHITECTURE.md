# Architecture

One Node.js app and one Postgres database. It runs as a normal process, or on demand on Vercel, where the database's scheduler triggers the background jobs. TypeScript runs directly on Node 22, and the pages are plain HTML, CSS and JavaScript: there is no build step.

```mermaid
flowchart LR
  TMS[(Dellivery TMS)]
  CRON[Scheduler<br/>timer or pg_cron] -- "poll, retry, remind" --> SVC
  TMS -- "poll" --> IN[Intake<br/>deduplicates by NDR id]
  TMS -. "webhook (hint only)" .-> IN
  IN --> SVC[Orchestrator<br/>service.ts]
  CH[Customer web chat<br/>and browser voice call] <--> SVC
  EV[Eval hooks] <--> SVC
  SVC --> RD[Reader<br/>reader.ts]
  RD --> NLU[Rules<br/>nlu.ts, address.ts]
  RD -. "masked, never<br/>an address" .-> LLM[LLM fills in a form<br/>llm.ts]
  SVC --> POL[Policy<br/>agent.ts]
  POL --> TPL[Fixed templates<br/>i18n.ts]
  SVC --> FU[Silent customers<br/>followup.ts]
  SVC --> OUT[Outbox<br/>writeback.ts]
  OUT -- "Idempotency-Key" --> TMS
  SVC <--> DB[(Postgres)]
  OPS[NDR desk console] <--> SVC
  DB --> INS[Insights and safety audit<br/>insights.ts]
  INS --> OPS
```

| Part | Files in `src/` |
|---|---|
| HTTP: pages, test hooks, webhook, health | `server.ts`, `chat-api.ts` (customer), `ops-api.ts` (desk), `http.ts` |
| One conversation | `service.ts` (ties everything together), `reader.ts`, `nlu.ts`, `address.ts`, `llm.ts`, `agent.ts`, `i18n.ts`, `followup.ts`, `suggest.ts` (reply buttons) |
| Dellivery's TMS | `tms.ts` (client), `writeback.ts` (outbox), `budget.ts` (requests per minute) |
| Around it | `mask.ts` (privacy), `insights.ts` (metrics), `demo.ts` (simulated customers), `db.ts`, `config.ts` |

## One customer message, step by step

1. `service.receive` takes a lock for that shipment, so two quick "yes" messages are handled one after the other. The lock is a row in the database, so this also holds across several app instances.
2. `reader.read` reads the message twice. The rules read all of it: language, day, slot, address, STOP and so on. If it has more than four words, or the rules are unsure, an LLM also gets a masked version and fills in a fixed form.
3. `reader.combine` makes one result: the LLM decides what the customer means, the rules decide what is an address, and an explicit STOP always counts. If the LLM fails, is switched off or has used up its daily budget, the rules decide alone.
4. `agent.decide` applies the policy. It is a function of (state, understanding) with no I/O except the pincode check. It either asks, reads back for confirmation, or says "commit".
5. On commit, `writeback` stores each write with its key, sends it, and records the result.
6. The reply is worded from what the TMS actually answered. "Done" is only said when it is done. Each reply is also stored in English for the desk.

**When is a yes a yes?** Only after a read-back, and only if both readers agree that the customer is ready. "Ok wait", "let me ask at home" and "okay, but who are you?" are answered, and then we ask again. A return needs the words for one: "confirm my refund" is not enough. We [measure this](docs/reading-check.md#is-it-a-yes) separately, because it is the only step that can do harm.

**How is an address read?** By the rules alone. `address.ts` sorts every word: everyday talk, a number, a word like "road", a city. What is no talk forms the address, and the name beside "near" or "ke paas" is the landmark. The reader knows the address in the order, so "47, not 108", "only the street is wrong" or "the rest is correct" change exactly that part. The customer sees the result before it is written.

**No question in circles.** "I will send it later", "ask my wife" and "I don't know the pincode" have their own answers. If the same question would come a fourth time, or five read-backs bring no yes, a person takes over.

## How we test understanding

| Check | What it asks | Runs |
|---|---|---|
| `eval/message-check.ts` | 4,763 single messages that an LLM wrote from known facts, in five kinds of language: is the address, the day or the wish read exactly right? | On every push, free |
| `eval/run.ts` | The 300 sample conversations: is the TMS in the right state at the end? | On every push, free |
| `eval/simulate.ts` | 53 goals in 5 kinds of language, with an LLM that plays the customer and knows only its goal: does it get what it wanted? | Before a release, about ₹13 |
| `eval/reading-check.ts` | Is "ok wait" a yes? The rules alone against the rules with the LLM | Before a release, about ₹3 |

We always measured on messages that the reader had never seen, repaired the causes, and kept the messages as a test. So 100% in the first check only means that nothing got worse. The honest figure is the last new sets at first sight, casual and formal: 526 of 540 messages about the address, and 503 of 510 wishes and days with both readers.

## Customers who stay silent

`followup.nextStep` is a pure function of the conversation, so the scheduler and the open chat page always agree: one reminder after an hour, an hour later one voice call if their chat page is open, then the desk. Nothing goes out between 21:00 and 8:00. The call rings in the page and speaks; answers by button or voice go through the same `receive` as any message. "Nobody answers" on the home page runs the same steps in seconds.

## Why a lost response cannot cause a double booking

- The key is `conversation + number of finished writes + action + hash of the content`, saved **before** the first send. Retries, restarts and repeated turns all produce the same key.
- The content is part of the key because the TMS replays the old answer when a key is reused with different content (we tested this). A changed slot therefore needs a new key.
- Before booking, we read the shipment. If that slot is already booked, we do not write.
- If all retries fail, the write stays `pending`. The customer is told it is not confirmed yet, a worker resends it, and then confirms. After 10 failures the desk is alerted, and retries go on every 10 minutes until the TMS answers. This happened for real on 26 December, when the sandbox refused every write for a while.
- If the customer changes their mind meanwhile, the unsent write is marked `superseded`, so it cannot be applied late.

`test/tms.test.ts` runs 80 shipments with 40% lost responses and 15% random errors, and expects exactly one booking each.

## TMS client

| Concern | What it does |
|---|---|
| Rate limit | Sliding window of 28 a minute per key (limit is 30), counted in the database, so all instances share it. Background work may use two thirds at most, so a customer never waits behind a poll |
| 429 | Waits for `Retry-After`, for every caller of that key |
| 5xx, timeout, dropped connection, unreadable body | Up to 6 tries, exponential backoff with jitter |
| Patience | Errors may cost a customer 45 seconds. Then the write stays in the outbox and the customer is told it is not confirmed yet |
| Other 4xx | Not retried |
| Pagination | Full walk at boot and every 3 hours. In between it reads from the last page backwards, because the TMS appends new events: 2 to 3 requests instead of 40 |

## Data model

| Table | Holds |
|---|---|
| `tenants` | One row per TMS key; the key is AES-256-GCM encrypted |
| `shipments` | The NDR as received, opt-out flag, opt-out identity (hash of the phone number) |
| `conversations` | Source, status, stage and draft (`state` JSON), outcome, attention reason, cost |
| `messages` | Every message: customer, agent or desk; chat or voice; in English too; how it was understood |
| `events` | Append-only timeline per shipment |
| `writes` | Outbox: key, content, status, tries, who asked for it |
| `leases` | Who is working on a shipment or job right now. A lease expires after 30 s unless renewed, so a crash blocks nobody for long |
| `tms_budget` | Times of the TMS requests of the last minute, per key |
| `brands`, `settings` | Rule overrides from the console; which tenant is ours, last poll and last full walk |

Conversation status: `active` → `resolved`, `closed`, `opted_out` or `needs_ops` → `human` → back to `active`.

## Safety

- **Promises:** customers only ever receive templates from `i18n.ts` or text typed by a person. The LLM fills in a form and never writes a sentence, so prompt injection has nothing to say.
- **PII and LLM:** names, phones, pincodes, emails, links and AWBs are masked. While an address is discussed the rule is stricter: only words from a [public list of everyday words](config/everyday-words.txt), times and dates are sent, and everything else becomes `[X]`. So an address cannot reach the LLM, even one we fail to recognise. Each LLM call is in the timeline with the exact prompt.
- **Logs:** every field goes through the same masking, and message text is never logged.
- **STOP:** the word itself acts at once, by rules alone, before any LLM call and also during a human takeover. Longer ways to say it are read by both readers. The local flag is set first, so it works even when the TMS is down. It blocks the agent, reminders, calls and the desk.
- **Live audit:** the console checks six rules against the stored data on every load: no message after STOP, no slot booked twice, no update without a yes, no personal data in AI prompts, no money offered, one reminder at most.
- **Webhook:** unauthenticated by design of the TMS, so the body is only a hint. We re-read the NDR with our own key.
- **Web:** signed session cookies, a strict content security policy without inline scripts, and limits on logins, new demo chats and LLM spending per day.

## The public demo

`demo.ts` keeps the live site alive until the pilot ends: simulated customers with real sandbox parcels answer with lines from the sample conversations, 16 new ones a day. They go through the same agent and the same TMS writes, and are labelled everywhere. Rules that a visitor changes go back to the standard after an hour. `/healthz` reports the TMS connection and the last poll, and [a GitHub workflow](.github/workflows/uptime.yml) checks it every four hours.

## Trade-offs

| Choice | Instead of | Because | The price |
|---|---|---|---|
| Two readers, rules and LLM | One of them alone | The LLM understands unusual phrasing ([measured](docs/reading-check.md)). The rules know addresses and STOP, cost nothing, and still work when the LLM is down | 1 to 3 seconds more per longer message, ₹0.02 each |
| Template replies | Generated replies | No false promises, correct Hindi and Tamil script | Less natural conversation |
| Address parsing by rules only | LLM extraction | Legal does not allow addresses in third-party AI | Odd formats need an extra question; the read-back catches mistakes |
| Locks and request budget as database rows | Postgres advisory locks, Redis | Works through a connection pooler and across instances, nothing extra to run | Two more queries per message |
| Serverless with a 2-minute scheduler | A server that is always on | Free, and no sleeping server to wake | New NDRs and retries can wait up to 2 minutes if the webhook does not arrive |
| Polling in the browser, every 3 seconds while the page is in use and not at all in the background | WebSockets | Simple, and works behind any proxy and on serverless hosts | Small delay |
| Voice call in the browser | Phone call through a telephony provider | Free, works for every evaluator without giving a phone number; the same agent is behind it | It rings only while the customer has the chat open |
| Pages without a framework | React or similar | Nothing to build or update; the whole interface is about 100 KB | We write small helpers ourselves (`public/ui.js`) |
| Opt-out per shipment for sandbox-made NDRs and eval keys | Per phone everywhere | All sandbox-made NDRs share one fake phone number | None for real data, which is per phone |

## Known limits

- Name masking knows the customer's own name and "my name is X", not every name a customer might mention.
- "Rescued" means agreed and written to the TMS, not delivered.
- Real load is capped by the TMS limit at roughly 300 rescues an hour per key.
