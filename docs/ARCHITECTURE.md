# xzy.ai — Technical Architecture

**Document Version:** 1.0  
**Status:** Phase 0 Baseline  
**Architecture Style:** Modular Monolith + Independently Deployable Background Worker (`pnpm` Monorepo)

---

## 1. System Architecture Overview

xzy.ai is built as a **TypeScript modular monolith** with two deployable backend runtimes (`apps/api` and `apps/worker`) and a React SPA (`apps/web`), backed by MongoDB (Replica Set `rs0`), Redis, BullMQ, Google Gemini, and Razorpay.

- **No microservices or Kubernetes in v1.**
- **No direct cross-app imports:** `apps/api` and `apps/worker` share domain models, AI adapters, queue definitions, email abstractions, and validation schemas exclusively through workspace packages under `packages/`.
- **Single AI execution path:** All humanization jobs run through BullMQ; frontend tracks progress via TanStack Query polling (no Socket.IO in v1).
- **Deferred storage:** AWS S3 is omitted in v1; documents live in MongoDB and exports stream directly.

```mermaid
flowchart TB
    User["User Browser (React + Vite + TipTap + TanStack Query + Zustand)"]
    API["apps/api (Express + TypeScript REST API /api/v1)"]
    Worker["apps/worker (BullMQ Background Worker)"]
    Redis["Redis (BullMQ Queues + Rate Limiting + Session Cache)"]
    Mongo["MongoDB Replica Set rs0 (Authoritative State + ACID Transactions)"]
    Gemini["Google Gemini API (via AIProvider Abstraction)"]
    Razorpay["Razorpay Orders & Webhooks"]
    Email["Transactional Email Provider (via EmailService Abstraction)"]
    Sentry["Sentry Error Monitoring"]

    User -->|"HTTPS / JSON + HTTP-Only Cookie"| API
    User -->|"Razorpay Checkout SDK"| Razorpay
    Razorpay -->|"Webhook (Raw Body + HMAC)"| API

    API -->|"ACID Transactions / Queries"| Mongo
    API -->|"Enqueue Jobs / Rate Limits / Cache"| Redis
    API -->|"Sync Auth/Alert Emails or Enqueue"| Email

    Redis -->|"Dequeue Jobs"| Worker
    Worker -->|"AIProvider.generateText()"| Gemini
    Worker -->|"Finalize Credits / Save Result"| Mongo
    Worker -->|"Send Email Jobs"| Email

    API -.->|"Errors & Traces"| Sentry
    Worker -.->|"Errors & Traces"| Sentry
```

---

## 2. Monorepo & Package Boundaries

```text
xzy-ai/
├── apps/
│   ├── web/                  # React + Vite + TypeScript + SCSS Modules + TipTap
│   ├── api/                  # Express HTTP API, controllers, routes, middleware
│   └── worker/               # BullMQ workers & scheduled cron/sweeper jobs
├── packages/
│   ├── shared-types/         # Pure TS interfaces, enums, DTOs (browser-safe)
│   ├── validation/           # Shared Zod schemas (browser & Node safe)
│   ├── api-contracts/        # Typed request/response contracts
│   ├── database/             # Mongoose connection, schemas, models, repositories, transactions
│   ├── ai/                   # AIProvider interface, GeminiProvider, prompt registry, output validator
│   ├── queues/               # BullMQ queue names, job payloads, Redis connection factory
│   ├── integrations/         # Razorpay client/signature helpers, EmailService abstraction
│   ├── eslint-config/        # Shared ESLint rules
│   └── tsconfig/             # Shared TS compiler bases
├── infrastructure/
│   └── docker/               # MongoDB rs0 init scripts, Dockerfiles
└── docs/                     # Phase 0 architecture & product specs
```

### Dependency Rules
1. `apps/web` may import only from `packages/shared-types`, `packages/validation`, and `packages/api-contracts`. **Never** import `database`, `ai`, `queues`, or `integrations`.
2. `apps/api` and `apps/worker` may import from all `packages/*`, but **never** from each other's `src/` directories.
3. `packages/database` must not contain Express HTTP objects (`req`, `res`).
4. `packages/ai` must not import Mongoose models directly; it accepts clean `AIRequest` inputs and returns `AIResponse` + token/cost metadata.

---

## 3. Application Responsibilities

### 3.1 `apps/web` (Frontend SPA)
- **State:** Zustand for ephemeral UI/editor state; TanStack Query for server state, caching, and job status polling (`refetchInterval`).
- **Editor:** TipTap rich-text editor with plain-text/paragraph extraction for humanization and word-level diff view for comparison.
- **Security boundary:** Never computes authoritative credits, prices, or entitlements; treats all client checks as UX hints only.

### 3.2 `apps/api` (Modular Monolith HTTP Server)
- Hosts `/api/v1/*` REST endpoints organized by domain module (`auth`, `users`, `plans`, `credits`, `humanizer`, `documents`, `payments`, `notifications`, `support`, `privacy`, `admin`, `health`).
- Handles authentication, RBAC (`user` / `admin`), Zod validation, rate limiting, CSRF/origin checks, credit reservation, BullMQ job enqueueing, Razorpay order creation, and raw-body webhook verification.
- Controllers remain thin: parse/validate -> call service -> format response.

### 3.3 `apps/worker` (Background Processor)
- Runs independently from `apps/api` and scales horizontally.
- **Queues:**
  - `humanizer-jobs`: Executes Gemini calls, validates output, finalizes or refunds credits, saves job results, triggers failure notifications.
  - `email-jobs`: Sends verification, password reset, payment, and support emails with bounded retries.
  - `maintenance-jobs` (repeatable/cron):
    - **Stale Reservation Sweeper** (every 2–5 min): Recovers `HumanizationJobs` stuck in `queued`/`processing` beyond timeout and releases orphaned `reservedCredits`.
    - **Plan & Credit Expiration Sweeper** (hourly/daily): Expires 30-day plan credits past `expiresAt` and records expiration ledger entries.
    - **Deletion Processor**: Executes scheduled hard-deletions and PII anonymization.

---

## 4. Core Lifecycles

### 4.1 Request Lifecycle (API)
1. Request enters Express -> `Helmet` -> `CORS` -> Request ID & structured logger.
2. **Webhook exception:** `/api/v1/payments/webhooks/razorpay` uses `express.raw({ type: "application/json" })` *before* `express.json()`.
3. Global `express.json({ limit: "1mb" })` -> Cookie parser.
4. Rate limiter (Redis-backed, per-IP and per-user).
5. Auth middleware hashes opaque session cookie (`SHA-256`), checks Redis/MongoDB `Sessions` (non-revoked, non-expired, user `active`).
6. Origin/CSRF check on state-mutating cookie-authenticated routes.
7. Zod validation middleware (`packages/validation`) -> Controller -> Service -> MongoDB/Redis.
8. Centralized error middleware maps domain errors to standard JSON error envelopes and reports unexpected 5xx errors to Sentry.

### 4.2 Humanization Workflow

```mermaid
sequenceDiagram
    actor U as User (TipTap UI)
    participant API as apps/api
    participant DB as MongoDB (rs0)
    participant Q as Redis / BullMQ
    participant W as apps/worker
    participant AI as Gemini (AIProvider)

    U->>API: POST /api/v1/humanizer/jobs (text, tone, level, intensity, idempotencyKey)
    API->>API: Auth + Email Verified + Plan Word Cap + Zod Validation
    API->>DB: Start Transaction: Check availableCredits >= estimatedCredits
    API->>DB: Reserve credits (available -= N, reserved += N) + Create HumanizationJob (status: queued)
    API->>Q: Enqueue jobId to humanizer-jobs
    API-->>U: 202 Accepted { jobId, status: "queued", reservedCredits }

    loop TanStack Query Polling
        U->>API: GET /api/v1/humanizer/jobs/:id
        API-->>U: { status: "processing" | "completed" | "failed" }
    end

    Q->>W: Deliver jobId
    W->>DB: Mark job "processing" (guard: only if currently "queued")
    W->>AI: generateText(promptVersion, sanitizedInput, config)
    alt Valid AI Output
        AI-->>W: rewrittenText + token usage
        W->>W: Output Validator (non-empty, length ratio, no leakage)
        W->>DB: Transaction: Settle reservedCredits, write CreditTransaction + UsageRecord, mark job "completed"
    else AI Error / Timeout / Invalid Output (after bounded retries)
        W->>DB: Transaction: Release reservedCredits back to availableCredits, write refund CreditTransaction, mark job "failed"
    end
```

### 4.3 Credit Reservation & Finalization State Machine

```mermaid
stateDiagram-v2
    [*] --> Reserved: "Job created (available -= N, reserved += N)"
    Reserved --> Finalized: "Job completed (reserved -= N, ledger: debit)"
    Reserved --> Released: "Job failed / cancelled / stale timeout (reserved -= N, available += N, ledger: release)"
    Finalized --> [*]
    Released --> [*]
```

### 4.4 Payment Workflow (Razorpay Orders — 30-Day Prepaid)

```mermaid
sequenceDiagram
    actor U as User
    participant API as apps/api
    participant RP as Razorpay
    participant DB as MongoDB (rs0)

    U->>API: POST /api/v1/payments/orders { planId, idempotencyKey }
    API->>DB: Load authoritative Plan price (INR)
    API->>RP: Create Razorpay Order (amount in paise, receipt)
    RP-->>API: razorpayOrderId
    API->>DB: Save Payment (status: "created", razorpayOrderId)
    API-->>U: { orderId, amount, currency, keyId }

    U->>RP: Complete Checkout (UPI / Card / Netbanking)
    RP-->>U: { razorpay_order_id, razorpay_payment_id, razorpay_signature }

    par Client Verification
        U->>API: POST /api/v1/payments/verify
        API->>API: Verify HMAC-SHA256 signature
        API->>DB: Idempotent Fulfillment Service (keyed by providerPaymentId)
    and Server Webhook
        RP->>API: POST /api/v1/payments/webhooks/razorpay (raw body)
        API->>API: Verify X-Razorpay-Signature on raw bytes
        API->>DB: Insert WebhookEvent (unique eventId for idempotency)
        API->>DB: Idempotent Fulfillment Service (keyed by providerPaymentId)
    end

    Note over DB: Transaction: Payment -> captured, Grant 30-day Plan on User, CreditWallet += planCredits, append CreditTransaction
```

---

## 5. Error-Handling Architecture

- **Typed Domain Errors:** `AppError` base class with `statusCode`, `code` (e.g., `INSUFFICIENT_CREDITS`, `EMAIL_NOT_VERIFIED`, `INVALID_SIGNATURE`), `isOperational`, and optional `details`.
- **No silent swallowing:** Caught errors in workers must either trigger a bounded BullMQ retry or transition the job to `failed`, release credits, and log to Sentry.
- **Client-safe responses:** Never leak stack traces, MongoDB queries, or provider API keys in HTTP responses.

---

## 6. Environments & Deployment Architecture

| Environment | Purpose | Database & Redis | External Providers |
|---|---|---|---|
| **Development** | Local engineering | Docker Compose: MongoDB `rs0` + Redis + Mailpit | Gemini dev key, Razorpay **Test** mode |
| **Staging** | Pre-release QA & E2E | Managed MongoDB Atlas (M0/M10) + Managed Redis | Gemini staging key, Razorpay **Test** mode |
| **Production** | Live commercial SaaS | MongoDB Atlas (Replica Set + automated backups) + Managed Redis (TLS + auth) | Gemini paid tier (non-training), Razorpay **Live** mode |

### Hosting Topology (v1)
- **Web (`apps/web`):** Vercel (static Vite build).
- **API (`apps/api`):** Render / AWS ECS or EC2 container with health checks (`GET /api/v1/health`) and graceful SIGTERM shutdown.
- **Worker (`apps/worker`):** Separate Render / AWS container service draining BullMQ jobs gracefully on SIGTERM.
- **Domain strategy:** Serve web on `xzy.ai` and API on `api.xzy.ai` so cookies share `.xzy.ai` cleanly.
