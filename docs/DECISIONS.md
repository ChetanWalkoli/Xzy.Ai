# xzy.ai — Architecture Decision Record (ADR)

**Document Version:** 1.0  
**Status:** Phase 0 Baseline (Updated through Phase 4)

This document records confirmed architectural decisions, recommended engineering defaults, and unresolved business/legal decisions requiring stakeholder sign-off.

---

## 1. Confirmed Decisions

### ADR-001: Modular Monolith + Separate Worker via Shared Workspace Packages
- **Status:** Confirmed
- **Context:** The platform has an HTTP API, a background AI/email/maintenance worker, and a React frontend. Importing `apps/api/src/*` directly from `apps/worker` creates tight coupling and brittle builds.
- **Chosen Option:** Modular monolith (`apps/api`) + separate `apps/worker` sharing `packages/database`, `packages/ai`, `packages/queues`, `packages/integrations`, `packages/validation`, `packages/shared-types`.
- **Consequences:** All shared backend models and adapters live in `packages/*`; `apps/web` only consumes browser-safe `shared-types`, `validation`, and `api-contracts`.

### ADR-002: Local & Production MongoDB Replica Set (`rs0`) for ACID Transactions
- **Status:** Confirmed
- **Context:** Credit reservation/finalization and payment fulfillment mutate multiple collections atomically.
- **Chosen Option:** Single-node MongoDB replica set `rs0` in Docker Compose (port `27018` locally to avoid host `27017` collision) and Atlas replica set in staging/production.

### ADR-003: Database-Backed Opaque Sessions (Hashed Tokens)
- **Status:** Confirmed
- **Chosen Option:** Opaque random tokens stored as SHA-256 hashes in MongoDB `Sessions`, supporting device listing, selective revocation, and logout-all.

### ADR-004: Input-Word Credit Pricing & Append-Only Ledger
- **Status:** Confirmed
- **Chosen Option:** **1 credit per 100 input words, rounded up** (`Math.ceil(wordCount / 100)`). `CreditTransactions` is strictly append-only. Expiring plan credits are consumed before non-expiring promotional credits.

### ADR-005: Razorpay Orders with 30-Day Prepaid Plans for v1
- **Status:** Confirmed
- **Chosen Option:** Use **Razorpay Orders** for 30-day prepaid plan passes in v1 (implemented in Phase 5).

### ADR-006: BullMQ as Single Humanizer Path + TanStack Query Polling
- **Status:** Confirmed
- **Chosen Option:** Route **all** humanization jobs through BullMQ and use TanStack Query polling (`GET /api/v1/humanizations/:jobId`). No Socket.IO in v1.

### ADR-007: AIProvider Abstraction with Google Gemini
- **Status:** Confirmed
- **Chosen Option:** Isolate Gemini (`@google/genai`) behind `AIProvider` in `packages/ai`.

### ADR-008: Defer AWS S3 in v1
- **Status:** Confirmed
- **Chosen Option:** Store documents/results in MongoDB and omit S3 until file attachments/uploads are introduced.

### ADR-009: Email Infrastructure Moved to Phase 2
- **Status:** Confirmed
- **Chosen Option:** `EmailService` abstraction + local Mailpit SMTP container in Phase 2 (`email-jobs` BullMQ queue).

### ADR-010: Mandatory TOTP MFA for Admin Accounts
- **Status:** Confirmed
- **Chosen Option:** TOTP-based Multi-Factor Authentication is mandatory for all `role === "admin"` accounts.

### ADR-011: Transactional Outbox + Worker Recovery for Humanization Queue
- **Status:** Confirmed (Phase 4)
- **Context:** A MongoDB `rs0` transaction cannot atomically commit a Redis BullMQ publish. If Redis is briefly unavailable after credit reservation, a job could be stranded.
- **Chosen Option:** Write `CreditReservation`, `HumanizationJob` (`PENDING`), and `OutboxEvent` (`PENDING`) inside one MongoDB transaction, publish to BullMQ best-effort immediately, and run `relayPendingOutboxEvents` + `recoverStaleHumanizationJobs` in `apps/worker`.
- **Consequences:** Guaranteed at-least-once queue delivery without double-reserving credits; worker deduplicates by `jobId` and `HumanizationResult`.

---

## 2. Recommended Engineering Defaults (Configurable)

| ID | Topic | Recommended Default | Configurable Via |
|---|---|---|---|
| **REC-001** | Email verification gate | Allow login to dashboard, block Humanizer & Checkout until `emailVerifiedAt != null` | Auth/Middleware policy |
| **REC-002** | Stale job reservation timeout | Sweeper releases `reservedCredits` if job is `PENDING`/`QUEUED`/`PROCESSING` > 5 minutes | `HUMANIZATION_STALE_MS` |
| **REC-003** | Output length drift bounds | Reject Gemini output if empty or `< 0.35x` or `> 2.5x` input word count (>= 15 words) | `packages/ai` validator |
| **REC-004** | Document version cap | Retain last 5 versions on Free, 25 on Pro/Business | `Plans` config |
| **REC-005** | Free-tier max words per job | 500 words (Pro: 2,500; Business: 5,000) | `Plans` config |
| **REC-006** | Custom instructions on Free | Allowed up to 150 chars (Pro/Business: 1,000 chars) | `Plans` config |

---

## 3. Unresolved Business & Legal Decisions (Require Stakeholder Approval)

| ID | Question | Impact | Options |
|---|---|---|---|
| **UNRES-001** | **Final Plan Pricing & Allowances** | Affects `Plans` seed data & Razorpay order amounts | Confirm exact INR (and optional USD) prices and 30-day credit counts for Free, Pro, Business |
| **UNRES-002** | **GST Treatment & Invoicing** | Affects checkout totals, `Payments` schema, and PDF receipts | (A) Prices GST-inclusive (18% extracted on invoice) vs. (B) GST added at checkout; Razorpay receipt vs. custom GSTIN invoice |
| **UNRES-003** | **Monthly Plan Credit Rollover** | Affects `CreditWallets` expiration logic | Configurable via `CREDIT_ROLLOVER_ENABLED` (default `false`) |
| **UNRES-004** | **Refund Policy** | Affects admin refund workflows & Razorpay API usage | Define eligibility window and partial vs. full refunds |
| **UNRES-005** | **Statutory Retention Period** | Affects DPDP deletion & `Payments` / `AuditLogs` TTL | Confirm retention duration (e.g., 8 years under Indian tax/accounting law) |
| **UNRES-007** | **Transactional Email Vendor** | Affects Phase 2/10 production setup | Resend, AWS SES, or Postmark |

| **ADR-013** | **Razorpay Native HTTP Client** | Implemented `RazorpayHttpClient` using Node native `fetch` + Basic Auth + `crypto.timingSafeEqual` in `packages/integrations` rather than adding an unmaintained third-party SDK wrapper | Accepted |
| **ADR-014** | **Paid Plan Overlap Supersession (Option A)** | When a user purchases a paid plan while another plan is active, `PlansService.activatePaidPlanFromPayment` marks the prior `UserPlan` as `superseded`, activates the new 30-day plan at verified fulfillment, and preserves unused credits from the superseded plan until their original `expiresAt` via `CreditGrantModel` + FEFO consumption | APPROVED |

### ADR-014 Approved Policy (`APPROVED` — Option A: Supersede)
- **Plan Activation:** Purchasing a new paid plan immediately marks the previous active `UserPlan` as `superseded` and starts a fresh 30-day `UserPlan` at verified fulfillment (`expiresAt = activatedAt + 30 days`). Remaining days from the superseded plan are not added to the new plan.
- **Credit Preservation & FEFO:** Unused credits from the superseded plan are never deleted, merged, or extended; they remain in their own `CreditGrant` record until their original `expiresAt` and are consumed first under **FEFO (First Expiring, First Out)** ordering (earliest `expiresAt`, then `createdAt`, then `_id`).
- **Promotional Credits:** Promotional grants remain tracked separately with their own expiration rules. No automatic rollover beyond original grant expiration.
- **Unresolved Policies Kept Separate:** GST/invoicing (`UNRES-001`), refund eligibility/credit clawback (`UNRES-004`), final commercial pricing (`UNRES-005`), production email vendor (`UNRES-007`), and statutory data retention remain unresolved.
