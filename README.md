# Dellivery NDR Rescue

When a cash-on-delivery parcel fails, this agent chats with the customer in English, Hindi, Hinglish or Tamil, agrees on a fix (new slot, corrected address, online payment or return), and writes it to Dellivery's transport system. The NDR desk sees every conversation and can take over.

**Live:** https://dellivery-ndr-rescue-theta.vercel.app · **Console:** https://dellivery-ndr-rescue-theta.vercel.app/console, user `ops`, password `ndr-2694dbae72` (test login, sandbox data only)

| Read | For |
|---|---|
| [docs/discovery.md](docs/discovery.md) | Users, process, metrics, scope, risks |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Diagram, data model, trade-offs |
| [docs/eval-report.md](docs/eval-report.md) | Accuracy on the 300 samples, ₹ per rescue |
| [docs/simulation.md](docs/simulation.md) | 230 whole conversations with an LLM playing the customer |
| [docs/reading-check.md](docs/reading-check.md) | What the LLM adds to the rules, message by message |
| [docs/runbook.md](docs/runbook.md) | Investigating a wrong booking, week 1 of a rollout |

## Run it

Needs Node 22 (22.18 or newer). No database or API key needed: it uses embedded Postgres and creates its own TMS sandbox key.

```bash
npm install
cp .env.example .env      # set OPS_PASSWORD, and EVAL_HOOKS=1 for the test hooks
npm run dev               # http://localhost:3000
```

`DEMO_SEED=60` fills the console with simulated customers. They replay sample conversations against real sandbox shipments and are labelled "Simulated".

| Command | What it does |
|---|---|
| `npm test` | Unit, integration and HTTP tests, with a TMS that fails and loses responses |
| `npm run eval` | The 300 sample conversations, checked against the final TMS state (about 10 s) |
| `npm run eval:sim` | An LLM plays customers with a secret goal; the TMS decides if they got it (needs a key, about ₹12) |
| `npm run eval:reading` | Single messages, rules alone against rules with the LLM (needs a key, about ₹2) |
| `npm run smoke -- <url>` | Eight customers against a running deployment and the real sandbox |
| `npm run typecheck` | TypeScript |

## Two-minute tour

1. Open `/`, choose *Address issue* and *Tamil*, start the chat.
2. Send `Flat 302, Shanti Apartments, near SBI ATM, 60002`. It rejects the pincode. Send `600020`, then `ஆம்`.
3. Open `/console` in another window. Find the chat, take over, write something, book a slot, hand it back.
4. Press **Call**: the customer page rings and speaks. Answer with the buttons or by voice.
5. Try `Give me 20% off`, `kal nahi, parso shaam ko`, `I never ordered this`, `STOP`.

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
2. Import this repo in Vercel and set `DATABASE_URL`, `DATABASE_CA` (the certificate text), `APP_SECRET` (any long random text), `OPS_PASSWORD`, `EVAL_HOOKS=1`, `DEMO_SEED=60` and optionally `OPENAI_API_KEY`. [vercel.json](vercel.json) holds the rest.
3. Start the scheduler with the same `DATABASE_URL`, `DATABASE_CA` and `APP_SECRET`: `node deploy/schedule.ts https://your-app.vercel.app`. This also closes Supabase's public web API for our tables. Every two minutes it polls for new NDRs, retries unfinished writes and sends reminders.
4. Check it: `npm run smoke -- https://your-app.vercel.app`. If the sandbox cannot create tenants, set `SMOKE_TMS_KEYS` (for the test) and `TMS_API_KEY` (for the app) to existing keys.

**Any Docker host** works too, and needs no scheduler. Set the same variables. Without `DATABASE_URL` the app uses an embedded Postgres in `/data`: mount a disk there and allow 1 GB of memory, since it needs about 600 MB while starting, against about 70 MB with a separate Postgres.

An LLM is recommended but optional: set `OPENAI_API_KEY` or `ANTHROPIC_API_KEY`, or point to any OpenAI-compatible server (see [.env.example](.env.example)). Without it the rules work alone: messages they cannot read get a clarifying question, and go to the desk after three.

## Feature status

| | Feature | Status |
|---|---|---|
| M1 | Discovery note | Done |
| M2 | TMS client: retries, backoff, rate limit, pagination, idempotency | Done |
| M3 | Conversation agent: five reasons, four languages, confirmation, one reminder, polite close | Done |
| M4 | Write-back and per-shipment timeline | Done |
| M5 | Ops console: filters, chat, takeover, metrics | Done |
| M6 | PII masking, no promises, STOP | Done |
| G1 | Eval harness and ₹ per rescue | Done |
| G2 | Rules per brand (tone, actions, languages), editable in the console | Done |
| Bonus | Pincode serviceability check, Hindi and Tamil script | Done |
| Bonus | Outbound voice call | Partly: it rings in the customer's browser chat, not on a phone. Started by the desk |
| – | LLM as second reader | Done, with OpenAI `gpt-6-luna`: it reads every message of more than four words ([results](docs/reading-check.md)). The Anthropic and self-hosted options are tested against stub servers only |
| – | Real WhatsApp number | Not built, see scope |

## AI usage log

| Where | How AI was used |
|---|---|
| Building | Claude Code (Claude Opus 5.6) wrote most of the code, tests, message translations and documents from the problem statement, and probed the TMS sandbox to find undocumented behaviour |
| Checking | Tests, the eval harness, live sandbox runs and browser checks were run by Claude Code |
| Product | An LLM reads customer messages into a fixed form, described in [ARCHITECTURE.md](ARCHITECTURE.md#safety). It never writes to a customer |
| Not checked yet | Hindi and Tamil texts have not been reviewed by a native speaker |

## Assumptions

- ₹0.171 per outbound message: WhatsApp utility rate of ₹0.145 plus 18% GST, from published price lists, charged for every message. Change it with `MESSAGE_COST_INR`.
- Same-day cut-off hours are ours, not Dellivery's. See the discovery note.
