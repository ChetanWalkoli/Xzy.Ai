# xzy.ai — Architecture Decision Record (ADR)

**Document Version:** 1.0  
**Status:** Phase 0 Baseline

This document records confirmed architectural decisions, recommended engineering defaults, and unresolved business/legal decisions requiring stakeholder sign-off.

---

## 1. Confirmed Decisions

### ADR-001: Modular Monolith + Separate Worker via Shared Workspace Packages
- **Status:** Confirmed
- **Context:** The platform has an HTTP API, a background AI/email/maintenance worker, and a React frontend. Importing `apps/api/src/*` directly from `apps/worker` creates tight coupling and brittle builds.
- **Options Considered:**
  1. Microservices per domain (Auth, Billing, Humanizer)
  2. Single monolith process running BullMQ workers inline
  3. Modular monolith (`apps/api`) + separate `apps/worker` sharing `packages/database`, `packages/ai`, `packages/queues`, `packages/integrations`, `packages/validation`, `packages/shared-types`
- **Chosen Option:** Option 3.
- **Reason:** Keeps deployment simple (no service mesh/Kubernetes) while allowing independent scaling of AI workers and clean TypeScript package boundaries.
- **Consequences:** All shared backend models and adapters must live in `packages/*`; `apps/web` only consumes browser-safe `shared-types`, `validation`, and `api-contracts`.

### ADR-002: Local & Production MongoDB Replica Set (`rs0`) for ACID Transactions
- **Status:** Confirmed
- **Context:** Credit reservation/finalization and payment fulfillment mutate multiple collections (`CreditWallets`, `CreditTransactions`, `HumanizationJobs`, `Payments`, `Users`) atomically.
- **Options Considered:**
  1. Standalone `mongod` locally without transactions
  2. Single-node MongoDB replica set `rs0` in Docker Compose
- **Chosen Option:** Option 2.
- **Reason:** MongoDB multi-document transactions fail on standalone servers. Running `rs0` locally ensures dev/test parity with MongoDB Atlas.
- **Consequences:** `infrastructure/docker` must include a reproducible `rs.initiate()` initialization script and healthcheck.

### ADR-003: Database-Backed Opaque Sessions (Hashed Tokens)
- **Status:** Confirmed
- **Context:** Users must be able to view active devices/sessions, revoke individual sessions, and log out from all devices; account deletion must immediately invalidate all sessions.
- **Options Considered:**
  1. Stateless JWTs in cookies
  2. `express-session` with Redis only
  3. Opaque random tokens stored as SHA-256 hashes in MongoDB `Sessions` (with optional Redis read-through cache)
- **Chosen Option:** Option 3.
- **Reason:** Stateless JWTs cannot be selectively revoked without a blocklist; MongoDB `Sessions` indexed by `userId` makes device listing and revocation straightforward and auditable.
- **Consequences:** Every authenticated request validates the hashed token; raw session tokens are never persisted in the database.

### ADR-004: Input-Word Credit Pricing & Append-Only Ledger
- **Status:** Confirmed
- **Context:** Charging users by unpredictable Gemini output tokens causes UX uncertainty and complex partial-billing edge cases.
- **Chosen Option:** **1 credit per 100 input words, rounded up** (`ceil(words / 100)`), with configurable intensity multipliers for future use. `CreditTransactions` is strictly append-only. Expiring plan credits are consumed before non-expiring promotional credits.
- **Consequences:** Credit cost is known deterministically before the job runs; failed jobs refund the exact reserved amount.

### ADR-005: Razorpay Orders with 30-Day Prepaid Plans for v1
- **Status:** Confirmed
- **Context:** Auto-renewing Razorpay Subscriptions introduce RBI e-mandate/UPI Autopay rules and webhook state complexity.
- **Chosen Option:** Use **Razorpay Orders** for 30-day prepaid plan passes in v1. Both `POST /payments/verify` and `POST /payments/webhooks/razorpay` share one idempotent fulfillment service; webhooks verify signatures against the raw request body.
- **Consequences:** Users manually renew after 30 days (aided by reminder notifications); auto-renewal can be added in v2 without rewriting the core ledger.

### ADR-006: BullMQ as Single Humanizer Path + TanStack Query Polling
- **Status:** Confirmed
- **Context:** Supporting both synchronous HTTP AI execution and async BullMQ execution doubles error handling and test paths. Socket.IO adds Redis adapter and socket auth complexity.
- **Chosen Option:** Route **all** humanization jobs through BullMQ (`POST /humanizer/jobs` -> `202 Accepted`) and use TanStack Query polling (`GET /humanizer/jobs/:id`).
- **Consequences:** Predictable API latency (<500ms), clean worker retries/timeouts, and zero WebSocket infrastructure in v1.

### ADR-007: AIProvider Abstraction with Google Gemini
- **Status:** Confirmed
- **Context:** LLM models, SDKs, and pricing evolve rapidly.
- **Chosen Option:** Isolate Gemini behind `AIProvider` in `packages/ai`, with DB-stored `AIConfigurations` and `PromptVersions`.
- **Consequences:** Swapping or adding OpenAI/Anthropic later requires only a new adapter implementing `AIProvider`.

### ADR-008: Defer AWS S3 in v1
- **Status:** Confirmed
- **Context:** Document uploads are out of scope for v1, and support tickets are text-only initially.
- **Chosen Option:** Store documents in MongoDB, stream JSON data exports directly, and omit S3 until file attachments/uploads are introduced.
- **Consequences:** Fewer credentials, buckets, and deletion hooks to manage in v1.

### ADR-009: Email Infrastructure Moved to Phase 2
- **Status:** Confirmed
- **Context:** Email verification (required before humanization) and password reset are Phase 2 features.
- **Chosen Option:** Introduce `EmailService` abstraction and local Mailpit SMTP container in Phase 2 (with async `email-jobs` BullMQ queue).

### ADR-010: Mandatory TOTP MFA for Admin Accounts
- **Status:** Confirmed (resolves `UNRES-006`)
- **Context:** Admin accounts have privileged access to user suspensions, plan configuration, credit adjustments, refunds, and audit logs.
- **Chosen Option:** TOTP-based Multi-Factor Authentication (MFA) is **mandatory** for all `role === "admin"` accounts in v1 (implemented in Phase 2 / enforced in Phase 7).
- **Consequences:** `Users` schema will include encrypted/protected MFA secret & recovery state when Phase 2 models are created; admin login requires MFA verification before accessing `/api/v1/admin/*`.

---

## 2. Recommended Engineering Defaults (Configurable)

| ID | Topic | Recommended Default | Configurable Via |
|---|---|---|---|
| **REC-001** | Email verification gate | Allow login to dashboard, block Humanizer & Checkout until `emailVerifiedAt != null` | Auth/Middleware policy |
| **REC-002** | Stale job reservation timeout | Sweeper releases `reservedCredits` if job is `queued`/`processing` > 5 minutes | Worker config / Env |
| **REC-003** | Output length drift bounds | Reject Gemini output if empty or `< 0.4x` or `> 2.2x` input word count | `AIConfigurations` |
| **REC-004** | Document version cap | Retain last 5 versions on Free, 25 on Pro/Business | `Plans` config |
| **REC-005** | Free-tier max words per job | 500 words (Pro: 2,500; Business: 5,000) | `Plans` config |
| **REC-006** | Custom instructions on Free | Allowed up to 150 chars (Pro/Business: 1,000 chars) | `Plans` config |

---

## 3. Unresolved Business & Legal Decisions (Require Stakeholder Approval)

| ID | Question | Impact | Options |
|---|---|---|---|
| **UNRES-001** | **Final Plan Pricing & Allowances** | Affects `Plans` seed data & Razorpay order amounts | Confirm exact INR (and optional USD) prices and 30-day credit counts for Free, Pro, Business |
| **UNRES-002** | **GST Treatment & Invoicing** | Affects checkout totals, `Payments` schema, and PDF receipts | (A) Prices GST-inclusive (18% extracted on invoice) vs. (B) GST added at checkout; Razorpay receipt vs. custom GSTIN invoice |
| **UNRES-003** | **Monthly Plan Credit Rollover** | Affects `CreditWallets` expiration logic | (A) Unused plan credits expire at 30-day period end (recommended) vs. (B) Partial/full rollover |
| **UNRES-004** | **Refund Policy** | Affects admin refund workflows & Razorpay API usage | Define eligibility window (e.g., 7 days if 0 credits used) and partial vs. full refunds |
| **UNRES-005** | **Statutory Retention Period** | Affects DPDP deletion & `Payments` / `AuditLogs` TTL | Confirm retention duration (e.g., 8 years under Indian tax/accounting law) with legal counsel |
| **UNRES-007** | **Transactional Email Vendor** | Affects Phase 2/10 production setup | Resend, AWS SES, or Postmark |
