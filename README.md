# Dellivery NDR Rescue

When a cash-on-delivery parcel fails, this agent chats with the customer in English, Hindi, Hinglish or Tamil and agrees on a fix: a new slot, a corrected address, online payment or a return. It writes the result to Dellivery's transport system (TMS) exactly once. The NDR desk sees every conversation and can step in.

![A customer writes in Tamil, and the page shows what the system does behind the scenes](docs/img/chat.gif)

- **Try it as a customer:** https://dellivery-ndr-rescue-theta.vercel.app
- **NDR desk:** https://dellivery-ndr-rescue-theta.vercel.app/console, press *Open the demo desk*, or log in with user `ops` and password `ndr-2694dbae72` (test login, sandbox data only)

| Read | For |
|---|---|
| [docs/discovery.md](docs/discovery.md) | Users, process, metrics, scope, risks |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Diagram, data model, trade-offs |
| [docs/runbook.md](docs/runbook.md) | Investigating a wrong booking, keeping it up, week 1 of a rollout |

## Measured

| What | Result | Report |
|---|---|---|
| Whole conversations with an LLM playing the customer: did the TMS end up as the customer wanted? 53 goals in 5 kinds of language, with other customers in every run | 265 of 265 in each of the last two runs | [simulation](docs/simulation.md) |
| Is a single message read exactly right? 4,763 messages that an LLM wrote as customers from known facts, casual and formal, in five kinds of language, read by the rules alone | all of them, kept as a test. The last new sets at first sight: 526 of 540 about the address, 503 of 510 wishes and days with the LLM (467 without) | [check](eval/message-check.ts) |
| "Ok wait", "yes, how much?": is this a yes? New messages, first run | 45 of 46, no wrong yes | [reading check](docs/reading-check.md) |
| The 300 sample conversations | 300 of 300 right, no double booking | [eval report](docs/eval-report.md) |
| 80 parcels against a TMS with 40% lost responses and 15% errors | one booking each | [test](test/tms.test.ts) |
| Messages and AI per rescued parcel | ₹0.90 (target: under ₹10) | [eval report](docs/eval-report.md) |

## Three-minute tour

1. Open the [home page](https://dellivery-ndr-rescue-theta.vercel.app), choose *Address issue* and *தமிழ்*, press *Open the chat*. This creates a real failed delivery in the TMS sandbox.
2. Send `Flat 302, Shanti Apartments, near SBI ATM, 60002`. It rejects the pincode. Send `600020`, then `ஆம்`. *Behind the scenes* shows how the message was read, what the AI was sent, and each TMS update with its key.
3. Press *Open in the NDR desk*. Take over, write something, book a slot, hand it back. The customer's page follows live.
4. Back on the home page, choose *Nobody answers* and just wait: a reminder, then a voice call that rings in the page and speaks, then the desk. One minute instead of two hours.
5. In the console, open *Insights* (what was rescued, and the safety rules checked against the stored data) and *Rules* (tone, languages and allowed actions per brand, valid from the next message).

Also worth a try: `kal nahi, parso shaam ko`, `Give me 20% off or take it back`, `I never ordered this`, `ok wait`, `STOP`.

| The desk's view of a chat | What was rescued |
|---|---|
| ![Console with the list of chats, a Tamil conversation with English below, and the timeline](docs/img/desk.png) | ![Insights with the funnel, reasons, languages and the safety audit](docs/img/insights.png) |

## Run it

Needs Node 22 (22.18 or newer). No database or API key needed: it uses an embedded Postgres and creates its own TMS sandbox account.

```bash
npm install
cp .env.example .env      # set OPS_PASSWORD, and EVAL_HOOKS=1 for the test hooks
npm run dev               # http://localhost:3000
```

[.env.example](.env.example) explains every setting; a test keeps it complete. `DEMO_SEED=60` fills the console with simulated customers. They replay sample conversations against real sandbox parcels and are labelled "Simulated".

| Command | What it does |
|---|---|
| `npm test` | Unit, integration and HTTP tests, with a TMS that fails and loses responses |
| `npm run test:browser` | A customer and the desk in a real browser (needs Chrome) |
| `npm run lint`, `npm run typecheck` | Biome and TypeScript. `npm run format` fixes the style |
| `npm run eval` | The 300 sample conversations, checked against the final TMS state (about 10 s) |
| `npm run eval:messages` | The 4,763 single messages: address, day and wish (free, 5 s) |
| `npm run eval:sim` | The simulated customers (needs an LLM key, about ₹13) |
| `npm run eval:reading` | Single messages, rules alone against rules with the LLM (needs a key, about ₹3) |
| `npm run smoke -- <url>` | Eight customers against a running deployment and the real sandbox |

[Every push](.github/workflows/ci.yml) runs all of it except the two that need a key, and also starts the Docker image under a memory limit and restarts it in the middle of a conversation.

## Test hooks

Enabled with `EVAL_HOOKS=1`.

```
POST /api/eval/conversations                 {"awb", "tms_api_key"}  → {"conversation_id", "messages": [{"text"}]}
POST /api/eval/conversations/{id}/messages   {"text"}                → {"messages": [{"text"}]}
```

The second call returns after all TMS writes are finished. After STOP it returns an empty list, because the customer must not be messaged again.

## Deploy

**Free hosting: Vercel + Supabase.** The app starts on demand on Vercel; Supabase holds the data and triggers the background jobs.

1. Create a Supabase project and copy its *Transaction pooler* connection string and its SSL certificate (*Database settings → SSL configuration*).
2. Import this repo in Vercel and set `DATABASE_URL`, `DATABASE_CA` (the certificate text), `APP_SECRET` (any long random text), `OPS_PASSWORD`, `EVAL_HOOKS=1` and optionally `OPENAI_API_KEY`. For a public demo also `DEMO_SEED=60`, `DEMO_PER_DAY=16`, `DEMO_LOGIN=1` and `BRAND_RESET_MIN=60`. [vercel.json](vercel.json) holds the rest.
3. Start the scheduler with the same `DATABASE_URL`, `DATABASE_CA` and `APP_SECRET`: `node deploy/schedule.ts https://your-app.vercel.app`. Every two minutes it polls for new failures, retries unfinished writes and sends reminders. This step also closes Supabase's public web API for our tables.
4. Check it: `npm run smoke -- https://your-app.vercel.app`.

**Any Docker host** works too, and needs no scheduler. Set the same variables. Without `DATABASE_URL` the app uses an embedded Postgres in `/data`: mount a disk there and allow 1 GB of memory, since it needs about 600 MB while starting, against about 70 MB with a separate Postgres.

An LLM is recommended but optional: set `OPENAI_API_KEY` or `ANTHROPIC_API_KEY`, or point to any OpenAI-compatible server. Without it, or when the daily limit is used up, the rules work alone: messages they cannot read get a clarifying question, and go to the desk after three.

## Feature status

| | Feature | Status |
|---|---|---|
| M1 | Discovery note | Done |
| M2 | TMS client: retries, backoff, rate limit, pagination, idempotency | Done |
| M3 | Conversation agent: five reasons, four languages, confirmation, one reminder, polite close | Done |
| M4 | Write-back and per-shipment timeline | Done |
| M5 | Ops console: live list with filters, chat with English next to the original, takeover, metrics, backlog, export | Done |
| M6 | PII masking, no promises, STOP | Done, with a live audit under *Insights* |
| G1 | Eval harness and ₹ per rescue | Done |
| G2 | Rules per brand (tone, actions, languages), editable in the console | Done |
| Bonus | Outbound voice call for customers who do not reply | Done in the browser: it rings and speaks on the customer's open chat page, in all four languages, answered by buttons or voice. It does not call a phone, because that needs a paid telephony account |
| Bonus | Pincode serviceability check | Done, in the chat and on the home page |
| Bonus | Replies in Hindi and Tamil script | Done |
| – | LLM as second reader | Done, with OpenAI `gpt-6-luna`. The Anthropic and self-hosted options are tested against stub servers only |
| – | Real WhatsApp number | Not built, see scope in the discovery note |

## AI usage log

| Where | How AI was used |
|---|---|
| Building | Claude Code (Claude Opus 5.6) wrote most of the code, tests, message translations and documents from the problem statement, and probed the TMS sandbox to find undocumented behaviour |
| Checking | Tests, the eval harness, simulated customers, live sandbox runs and browser checks were run by Claude Code. Faults that simulated customers found became tests in [test/policy.test.ts](test/policy.test.ts) |
| Product | An LLM reads customer messages into a fixed form, described in [ARCHITECTURE.md](ARCHITECTURE.md#safety). It never writes to a customer |
| Not checked yet | Hindi and Tamil texts have not been reviewed by a native speaker |

## Assumptions

- ₹0.171 per outbound message: WhatsApp utility rate of ₹0.145 plus 18% GST, from published price lists, charged for every message. Change it with `MESSAGE_COST_INR`.
- Same-day cut-off hours are ours, not Dellivery's. See the discovery note.
