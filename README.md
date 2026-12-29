# docpipe

*[Leia em português](README.pt-BR.md)*

LLM document extraction pipeline. It takes a document (PDF or image),
**classifies** its type, **extracts** structured data with an LLM, **validates**
the output and exposes everything through a **documented API**, with a queue,
human review and tests. Production in miniature, not a script.

[![CI](https://github.com/vinicmorandi/docpipe/actions/workflows/ci.yml/badge.svg)](https://github.com/vinicmorandi/docpipe/actions/workflows/ci.yml)

> **Status:** the pipeline is complete, with a demo at `/`, a golden set with
> [versioned results](eval/results/history.md) and E2E tests in CI. Deployment
> is the one item left in stage 4; see the [Roadmap](#roadmap).

![docpipe demo](docs/demo.gif)

## Architecture

```mermaid
flowchart LR
  U[Upload API] --> S[(MinIO / S3)]
  U --> Q[[Queue: RabbitMQ]]
  Q --> W[Worker]
  W --> C[1. Classify<br/>LLM: enum output]
  W --> E[2. Extract<br/>LLM: structured JSON]
  W --> V[3. Validate<br/>Zod: on failure, retry with feedback]
  W --> P[(Postgres via Prisma)]
  W -.infra failure.-> RT[[.retry: TTL + dead-letter]]
  RT -.back.-> Q
  RT -.out of attempts.-> DLQ[[.dlq]]
  API[GET /documents/:id] --> P
  R[POST /documents/:id/review] --> P
```

- **API** (`apps/api`): HTTP + Swagger. Receives uploads, enqueues them, serves status and results.
- **Worker** (`apps/worker`): consumes the queue and runs the pipeline (classify, extract, validate, persist).
- **libs/**: shared code behind isolated ports: `prisma`, `queue` (RabbitMQ, swappable for SQS), `storage` (MinIO, swappable for S3).

## Stack

NestJS · Prisma + PostgreSQL · RabbitMQ · MinIO (S3-compatible) · OpenAI (structured outputs) · Zod · Docker Compose · pnpm.

## Requirements

- Node **22+** (there is an `.nvmrc`; run `nvm use`)
- pnpm (`corepack enable pnpm`)
- Docker + Docker Compose

## Quickstart

```bash
# 1. Local infrastructure (Postgres, RabbitMQ, S3 storage via RustFS)
docker compose up -d

# 2. Dependencies
pnpm install

# 3. Environment variables
cp .env.example .env   # set OPENAI_API_KEY; without it the worker boots,
                       # but every document fails with an explanatory error

# 4. Apply the migrations (the Prisma Client is generated on install)
pnpm prisma:migrate

# 5. Build the demo front end (React/Vite → apps/web/dist, served by the API)
pnpm build:web

# 6. Start the API (demo at http://localhost:3000, Swagger at /api)
pnpm start:dev

# 7. (another terminal) start the worker
pnpm start:worker:dev

# Front-end development with HMR: pnpm dev:web (http://localhost:5173, proxied to the API)
```

Infrastructure endpoints:

| Service | URL |
|---|---|
| **Review desk (upload, document, fields)** | http://localhost:3000 |
| API / Swagger | http://localhost:3000/api |
| Health | http://localhost:3000/health |
| RabbitMQ (dashboard) | http://localhost:15672 — docpipe / docpipe |
| RustFS (S3 console) | http://localhost:9001/rustfs/console/ — docpipe / docpipe123 |

## API

No authentication: this is a demo, and production would put real auth at the
edge. Uploads have per-environment limits, off by default; see
[Demo guardrails](#demo-guardrails).

| Route | What it does |
|---|---|
| `POST /documents` | Upload (multipart, field `file`: PDF/JPEG/PNG/WebP up to 10 MB). Stores it in MinIO, records it in Postgres and enqueues it. Idempotent by sha256: sending the same file again returns the existing record with `deduplicated: true`. |
| `GET /documents` | History (newest first; `?limit=1–100`, default 20), extraction included. |
| `GET /documents/:id` | Status (`QUEUED → PROCESSING → DONE/FAILED`), classified type, extracted data (`extraction.data`), per-field `confidences`, the `needsReview` flag, tokens used and the failure reason (`error`). |
| `GET /documents/:id/file` | The original file, inline, so the review desk can show it next to the extracted fields. |
| `POST /documents/:id/review` | Human correction: validates the body against the **same Zod schema** as the extraction, keeps the original/corrected pair (auditable) and clears `needsReview`. |
| `GET /metrics` | Documents by status and type, pending reviews, total tokens, estimated cost (USD) and DLQ depth. |
| `GET /health` | Liveness plus the demo limits in force (the front end warns before an upload would fail). |

```bash
curl -F "file=@invoice.pdf" http://localhost:3000/documents
# → {"id":"…","status":"QUEUED","deduplicated":false,…}
```

### Demo guardrails

| Env | Default | What it does |
|---|---|---|
| `DEMO_UPLOADS_ENABLED` | `true` | Kill switch: `false` makes `POST /documents` answer 503 |
| `DEMO_RATE_LIMIT_PER_IP_PER_HOUR` | `0` | Uploads per IP per hour (`0` = unlimited) → 429 |
| `DEMO_MAX_UPLOADS_PER_DAY` | `0` | Global daily cap on documents (`0` = unlimited) → 429 |
| `TRUST_PROXY` | `0` | Number of proxies to trust; without it `req.ip` is the load balancer's |

The defaults leave everything open on purpose: local runs, `pnpm eval` and CI
must never hit a cap. The demo deployment is where they get turned on, with
something like `10` per IP per hour and `200` per day. `GET /health` returns the
limits in force.

## Monorepo layout

```
docpipe/
├─ apps/
│  ├─ api/        # HTTP + Swagger (serves the web build at the root)
│  ├─ web/        # demo front end (React + Vite + TS)
│  └─ worker/     # queue consumer (pipeline)
├─ libs/
│  ├─ contracts/  # zod schemas: queue messages + classification + per-type extraction
│  ├─ llm/        # LLM adapter behind a port (OpenAI structured outputs)
│  ├─ prisma/     # PrismaModule/Service
│  ├─ queue/      # queue adapter behind a port (RabbitMQ → SQS)
│  └─ storage/    # storage adapter behind a port (MinIO → S3)
├─ prisma/        # schema + migrations
├─ eval/          # golden set + versioned results of each run
├─ docker-compose.yml
└─ .github/workflows/ci.yml
```

## Scripts

| Command | What it does |
|---|---|
| `pnpm start:dev` | API in watch mode |
| `pnpm start:worker:dev` | Worker in watch mode |
| `pnpm dev:web` | Front end with HMR (Vite, proxied to the API) |
| `pnpm build` | Compiles api + worker |
| `pnpm build:web` | Typecheck + front-end build |
| `pnpm lint` | ESLint (--fix) |
| `pnpm test` | Unit tests (Jest) |
| `pnpm test:e2e` | E2E: API + worker against the Compose infrastructure, with an LLM stub (no API key spent) |
| `pnpm eval` | Runs the golden set against the real pipeline, measures accuracy and records the result (needs API + worker + OPENAI_API_KEY) |
| `pnpm prisma:migrate` | Creates/applies a migration |
| `pnpm prisma:studio` | Database UI |

## Design decisions

1. **Structured output + validation + retry**: the LLM answers under a strict
   JSON Schema (structured outputs), and the answer still goes through the
   type's Zod schema (semantic validation: ISO dates, ISO 4217 currency). If it
   fails, the request is sent **once** more with the validation errors in the
   prompt; if it fails again, the document is `FAILED`. No parsing of loose text.
2. **Idempotency**: the file's sha256 is the unique key (with the P2002 race
   handled); queue redelivery is idempotent too (a `DONE` document is not
   reprocessed).
3. **Cost and observability**: prompt and completion tokens (classification +
   extraction) are summed and stored per document; `GET /metrics` aggregates
   counts, tokens and estimated cost (prices per 1M tokens are configurable).
4. **Confidence**: the LLM returns a `confidence` (0–1) per field; any field
   below `CONFIDENCE_THRESHOLD` (default 0.7) sets `needsReview: true`, which
   human review clears.
5. **Golden set + history**: 13 synthetic documents (no real data) in
   [eval/golden-set.json](eval/golden-set.json); `pnpm eval` generates the PDFs,
   runs the real pipeline, measures field-by-field accuracy and **records the
   result** in [eval/results/](eval/results/history.md). See [Evaluation](#evaluation).
6. **The schema sent to the LLM is not the validation schema**: structured
   output goes without regex or formats (support is uneven in strict mode);
   semantic validation (ISO dates, ISO 4217 currency) runs in our Zod, and its
   failure is what feeds the retry with feedback.
7. **DLQ with backoff**: an infrastructure failure (storage or database down)
   is requeued up to `QUEUE_MAX_ATTEMPTS` times with a `QUEUE_RETRY_DELAY_MS`
   delay, and only then lands in `<queue>.dlq`, with the first and last error in
   the headers; a malformed message goes straight to the DLQ, because
   reprocessing the same payload never changes the result. The delay comes from
   an auxiliary queue with a TTL that dead-letters back to the main one, so the
   main queue **never changes its arguments** and never clashes with queues
   already declared. DLQ depth shows up in `/metrics` and in the demo: an
   invisible terminal queue is a forgotten one.
8. **Public demo guardrails**: the API is open and every upload spends tokens
   from a real key. `POST /documents` (and only it) goes through a per-IP hourly
   limit, a global daily cap and a kill switch. All **off by default** (`0` =
   unlimited) so dev, eval and CI are never blocked: the deployment environment
   turns them on. The per-IP window is in memory on purpose, for a single
   instance; with replicas it becomes Redis, but then it is no longer a demo.
9. **Explicit LLM timeout**: the OpenAI SDK defaults to 10 minutes and 2
   retries; since the worker uses `prefetch(1)`, one hanging request blocks the
   whole queue for up to half an hour. That is exactly what happened in one eval
   run. Now `OPENAI_TIMEOUT_MS` (90s) turns the hang into a failure with a reason.

## What I'd do differently at scale

Batching LLM requests · caching results by hash · multi-tenancy + real auth ·
managed storage and queue (S3 + SQS) · distributed rate limiting (Redis) instead
of the in-memory window. _(discussion, not implemented in v1)_

## Evaluation

`pnpm eval` is the pipeline's quality test: it generates the golden-set PDFs,
sends them through the real API, waits for the worker and compares field by
field with the expected values. Each complete run becomes a file in
`eval/results/` and a line in [eval/results/history.md](eval/results/history.md):

| Date | Model | Prompt | Cases | Fields | Accuracy | Tokens | Cost |
|---|---|---|---|---|---|---|---|
| 2026-08-16 | `gpt-5-mini-2025-08-07` | `8384dc4d` | 13/13 | 104/104 | 100% | 28,176 | US$ 0.0311 |

The `.env.example` default is `gpt-4o-mini`; the recorded run above used
`gpt-5-mini` through `OPENAI_MODEL`.

Two decisions make the number mean something:

- **Every run really reprocesses.** Idempotency by sha256 would make a second
  run just re-read the database, and an eval that doesn't re-run the pipeline
  measures no prompt at all. So the generator injects a PDF comment with the run
  id: it changes the file's hash without changing a single character the model
  reads. (`--reuse` skips that when you only want to re-read the previous result.)
- **The `Prompt` column is the sha256 of
  [prompts.ts](apps/worker/src/processing/prompts.ts)**, where all the
  pipeline's prompts live. Runs with different fingerprints measured different
  prompts, which separates "I improved the prompt" from "the model was in a good
  mood". Partial runs (`--only`) don't go into the history.

## Tests

| Layer | What |
|---|---|
| Unit | Validators, classifier and extractor with a mocked LLM, retry, the DLQ decision, demo limits |
| E2E | `pnpm test:e2e` runs API + worker against **real Postgres, RabbitMQ and S3 storage (RustFS)** (the same `docker compose` as the Quickstart) and swaps only the LLM for a deterministic stub: upload → queue → worker → `DONE`, review, dedup, an out-of-scope type and `/metrics` |
| Eval | The golden set above, against the real model |

E2E runs in CI on every push without spending an OpenAI key. That is the
practical reason the LLM sits behind a port: you can swap just it and exercise
everything else end to end.

> Harness detail: `pnpm test:e2e` calls Jest with `--experimental-vm-modules`
> because Nest's `FileTypeValidator` checks the magic number by dynamically
> importing `file-type` (ESM). Without the flag, the import fails inside Jest's
> VM and **every upload becomes a 422** in a pipeline that works perfectly
> outside it.

## Roadmap

| Stage | Deliverable | Status |
|---|---|---|
| 0 | Setup: monorepo + Compose + API/worker booted + Swagger | ✅ |
| 1 | Upload → S3 → queue (idempotency, worker consuming, unit tests) | ✅ |
| 2 | Worker: classification + extraction + Zod + retry with feedback + persistence (receipt end to end) | ✅ |
| 3 | Two more types, confidence/needs_review, review, `/metrics`, golden set + eval | ✅ |
| 4 | Demo page ✅ · README with GIF ✅ · CI badge ✅ · versioned eval ✅ · E2E in CI ✅ · DLQ ✅ · demo guardrails ✅ · deploy ⬜ | 🔶 |

## License

MIT
