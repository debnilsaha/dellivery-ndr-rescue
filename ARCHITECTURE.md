# Architecture

One Node.js app and one Postgres database. It runs as a normal process, or on demand on Vercel, where the database's scheduler triggers the background jobs. TypeScript runs directly on Node 22; only Vercel compiles it.

```mermaid
flowchart LR
  TMS[(Dellivery TMS)]
  CRON[Scheduler<br/>timer or pg_cron] -- "poll, retry, remind" --> SVC
  TMS -- "poll" --> IN[Intake<br/>deduplicates by NDR id]
  TMS -. "webhook (hint only)" .-> IN
  IN --> SVC[Orchestrator<br/>service.ts]
  CH[Customer web chat<br/>and browser voice call] <--> SVC
  EV[Eval hooks] <--> SVC
  SVC --> NLU[Rules<br/>nlu.ts, address.ts]
  NLU -. "unclear, masked,<br/>no address text" .-> LLM[LLM classifier<br/>llm.ts]
  SVC --> POL[Policy<br/>agent.ts]
  POL --> TPL[Fixed templates<br/>i18n.ts]
  SVC --> OUT[Outbox<br/>writeback.ts]
  OUT -- "Idempotency-Key" --> TMS
  SVC <--> DB[(Postgres)]
  OPS[Ops console] <--> SVC
```

## One customer message, step by step

1. `service.receive` takes a lock for that shipment, so two quick "yes" messages are handled one after the other. The lock is a row in the database, so this also holds across several app instances.
2. `nlu.understand` reads the message with rules: language, day, slot, address, refusal, STOP, abuse and so on.
3. If the rules find nothing, or a contradiction, the text is masked and an LLM classifies it into a fixed schema. Optional.
4. `agent.decide` applies the policy. It is a function of (state, understanding) with no I/O except the pincode check. It either asks, reads back for confirmation, or says "commit".
5. On commit, `writeback` stores each write with its key, sends it, and records the result.
6. The reply is worded from what the TMS actually answered. "Done" is only said when it is done.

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
| Rate limit | Sliding window of 28 a minute per key (limit is 30). Customer-facing calls overtake background ones, which may use two thirds at most |
| 429 | Waits for `Retry-After`, for every caller of that key |
| 5xx, timeout, dropped connection, unreadable body | Up to 6 tries, exponential backoff with jitter |
| Other 4xx | Not retried |
| Pagination | Full walk at boot and every 3 hours. In between it reads from the last page backwards, because the TMS appends new events: 2 to 3 requests instead of 40 |

## Data model

| Table | Holds |
|---|---|
| `tenants` | One row per TMS key; the key is AES-256-GCM encrypted |
| `shipments` | The NDR as received, opt-out flag, opt-out identity (hash of the phone number) |
| `conversations` | Status, stage and draft (`state` JSON), outcome, attention reason, cost |
| `messages` | Every message: customer, agent or desk; chat or voice |
| `events` | Append-only timeline per shipment |
| `writes` | Outbox: key, content, status, tries, who asked for it |
| `leases` | Who is working on a shipment or job right now. A lease expires after 30 s unless renewed, so a crash blocks nobody for long |
| `brands`, `settings` | Rule overrides from the console; which tenant is ours, last full sync |

Conversation status: `active` → `resolved`, `closed`, `opted_out` or `needs_ops` → `human` → back to `active`.

## Safety

- **Promises:** customers only ever receive templates from `i18n.ts` or text typed by a person. The LLM returns labels, never sentences, so prompt injection has nothing to say.
- **PII and LLM:** names, phones, pincodes, emails, links and AWBs are masked. If a message contains address text, or an address is being collected, it is not sent at all. Each LLM call is in the timeline with the exact masked prompt.
- **Logs:** every field goes through the same masking, and message text is never logged.
- **STOP:** checked before anything else, by rules only, also during a human takeover. The local flag is set first, so it works even when the TMS is down. It blocks the agent, reminders, calls and the desk.
- **Webhook:** unauthenticated by design of the TMS, so the body is only a hint. We re-read the NDR with our own key.

## Trade-offs

| Choice | Instead of | Because | The price |
|---|---|---|---|
| Rules first, LLM second | LLM for everything | Free, instant, testable, and most messages never leave our server | Rules need upkeep; unusual phrasing relies on the LLM or a second question |
| Template replies | Generated replies | No false promises, correct Hindi and Tamil script | Less natural conversation |
| Address parsing by rules only | LLM extraction | Legal does not allow addresses in third-party AI | Odd formats need an extra question; the read-back catches mistakes |
| Locks as database rows | Postgres advisory locks, Redis | Works through a connection pooler and across instances, nothing extra to run | Two more queries per message |
| Rate limiter in memory | Shared limiter | One instance serves this load | Two instances can exceed 30 requests a minute together; the TMS then answers 429 and we wait as told |
| Serverless with a 2-minute scheduler | A server that is always on | Free, and no sleeping server to wake | New NDRs and retries can wait up to 2 minutes if the webhook does not arrive |
| Polling in the browser (2.5 to 4 s) | WebSockets | Simple, and works behind any proxy | Small delay |
| Voice call in the browser | Phone call through a telephony provider | No provider account in five days; same agent behind it | It rings only when the customer has the chat open |
| Opt-out per shipment for sandbox-made NDRs and eval keys | Per phone everywhere | All sandbox-made NDRs share one fake phone number | None for real data, which is per phone |

## Known limits

- Name masking knows the customer's own name and "my name is X", not every name a customer might mention.
- "Rescued" means agreed and written to the TMS, not delivered.
- Real load is capped by the TMS limit at roughly 300 rescues an hour per key.
