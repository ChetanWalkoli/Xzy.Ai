# xzy.ai — Phase 9 Stage A: Privacy, DPDP & Production Readiness Audit

**Audit Date:** 2026-12-12  
**Status:** Stage A Read-Only Audit Complete (Implementation Pending Approval)  
**Scope:** Personal Data Inventory, DPDP Privacy Workflows, Security Review, Production Infrastructure, and Billing/Payment Readiness.  
*Note: This is an engineering gap analysis, not a legal opinion, compliance certification, or penetration test.*

---

## 1. Personal Data Inventory

| Data Category | Fields Collected | Primary Store | Shared Externally | Evidence |
|---|---|---|---|---|
| **Account Identity & Auth** | `name`, `email`, `emailNormalized`, `passwordHash` (Argon2id), `role`, `status`, `emailVerifiedAt`, `acceptedTermsAt`, `lastLoginAt`, `mfa` (`enabled`, `secretEncrypted`, `recoveryCodeHashes`), `notificationPreferences` | MongoDB `users` | Email address + `name` sent to SMTP/email provider (Mailpit in dev) | `packages/database/src/models/user.model.ts` |
| **Sessions & Metadata** | `userId`, `tokenHash` (SHA-256), `userAgent`, `deviceLabel`, `ipAddress`, `expiresAt`, `revokedAt`, `mfaVerifiedAt` | MongoDB `sessions`; raw opaque token in `HttpOnly` cookie `xzy_session` | None | `packages/database/src/models/session.model.ts`, `apps/api/src/middleware/auth.ts` |
| **User Content (Documents)** | `title`, `originalText`, `humanizedText`, `wordCount`, `tone`, `style`, `strength`, `sourceJobId` | MongoDB `documents` | None (derived from humanization) | `packages/database/src/models/document.model.ts` |
| **AI Humanization Jobs & Results** | `inputText`, `inputWordCount`, `settings`, `humanizedText`, `outputWordCount`, `provider`, `model`, `inputTokens`, `outputTokens`, `errorCode` | MongoDB `humanizationJobs`, `humanizationResults`; Redis BullMQ stores `{ jobId, userId }` only | `inputText` & settings sent to **Google Gemini API** (`@google/genai`) | `packages/database/src/models/humanization-job.model.ts`, `humanization-result.model.ts`, `packages/queues/src/index.ts`, `packages/ai/src/gemini.provider.ts` |
| **Payments & Plans** | `userId`, `planId`, `internalOrderId`, `razorpayOrderId`, `razorpayPaymentId`, `amountInPaise`, `currency`, `status`, `fulfillmentStatus`, `refundedAmountInPaise`, `planSnapshot` (no card/UPI data stored) | MongoDB `payments`, `userPlans`, `webhookEvents`, `creditWallets`, `creditGrants`, `creditLedger`, `creditReservations` | Order metadata (`amount`, `currency`, `receipt`, `notes`) sent to **Razorpay API**; customer enters payment instrument directly in Razorpay Checkout | `packages/database/src/models/payment.model.ts`, `packages/integrations/src/razorpay.ts` |
| **Support Tickets & Messages** | `userId`, `ticketNumber`, `category`, `subject`, `body`, `senderId`, `senderRole`, `isInternalNote` | MongoDB `supportTickets`, `supportMessages` | Ticket subject/number sent in `support_reply` emails | `packages/database/src/models/support-ticket.model.ts`, `support-message.model.ts` |
| **Notifications & Email Jobs** | `userId`, `type`, `title`, `message`, `actionUrl`, `isRead`; email payload (`to`, `recipientName`, `actionUrl`, `eventSummary`) | MongoDB `notifications`; Redis BullMQ `email-jobs` | Sent to SMTP/email provider | `packages/database/src/models/notification.model.ts`, `packages/queues/src/index.ts` |
| **Admin Audit Logs** | `actorId`, `actorRole`, `action`, `targetType`, `targetId`, `reason`, `metadata`, `ipAddress`, `createdAt` | MongoDB `auditLogs` | None | `packages/database/src/models/audit-log.model.ts` |
| **Logs & Error Monitoring** | Structured JSON logs (`jobId`, `userId`, `provider`, `status`, `errorCode`); Sentry not installed | stdout/stderr | None currently (Sentry pending) | `apps/worker/src/processors/humanizer.processor.ts`, `apps/api/src/server.ts` |

---

## 2. Data Lifecycle & Retention Map

| Collection / Store | Current Retention / Cleanup | Documented Target (`docs/DATABASE.md`, `docs/SECURITY.md`) | Status |
|---|---|---|---|
| `sessions` | TTL index `{ expiresAt: 1 }` (`expireAfterSeconds: 0`) + explicit `expiresAt > now` & `revokedAt: null` checks | Auto-expire + immediate revocation on logout/suspension/deletion | **PASS** (`session.model.ts:39-40`) |
| `notifications` | 90-day TTL index `{ expiresAt: 1 }` (`expireAfterSeconds: 0`) | Auto-expire at 90d; hard-delete on account deletion | **PARTIAL** (TTL exists; deletion hook missing) |
| `documents` | Retained indefinitely; user can delete manually | Hard-delete on DPDP account deletion | **PARTIAL** (manual delete exists; bulk account deletion missing) |
| `humanizationJobs` & `humanizationResults` | Partial TTL index exists on `humanizationJobs.expiresAt`, but `HumanizationsService` never sets `expiresAt`; `humanizationResults` has no TTL | Scrub `inputText` / `humanizedText` on account deletion; define retention window | **FAIL** (`humanizations.service.ts` never populates `expiresAt`; no scrub processor) |
| `users` | `status` enum supports `"pending_deletion"` and `"anonymized"`, `email`/`emailNormalized` nullable (`partialFilterExpression`) | Anonymize PII (`name`, `email`, `passwordHash`, `mfa`) on deletion completion | **PARTIAL** (schema ready in `user.model.ts:44-53`; no workflow/processor) |
| `payments`, `creditLedger`, `creditGrants`, `auditLogs` | Immutable append-only retention | Retain anonymized for statutory period (`UNRES-005` unresolved) | **PARTIAL** (immutable; statutory retention period unresolved) |
| `supportTickets`, `supportMessages` | Retained indefinitely | Anonymize or delete per retention policy on account deletion | **FAIL** (no deletion/anonymization handler) |
| `webhookEvents` | Retained indefinitely | Retain 90+ days for payment reconciliation | **PASS** (retained; optional archive policy later) |
| Redis BullMQ `email-jobs` | `removeOnComplete: 500`, `removeOnFail: 1000` | Do not retain raw verification/reset `actionUrl` tokens in Redis | **FAIL** (`packages/queues/src/index.ts:55-56`) |
| `deletionRequests` | Model does not exist | Track DPDP deletion lifecycle & compliance proof | **FAIL** (missing from `packages/database`) |

---

## 3. Privacy & DPDP Gap Analysis

| Capability | Status | Findings & Evidence |
|---|---|---|
| **Data Export (`GET /api/v1/privacy/export`)** | **FAIL** | Not implemented in `apps/api`, `packages/api-contracts`, or `apps/web` (`docs/API.md:149`). |
| **Account Deletion Request (`POST /api/v1/privacy/deletion-request`, `GET /api/v1/privacy/deletion-request`)** | **FAIL** | `DeletionRequestModel` missing; no password + `"DELETE"` confirmation endpoint or UI (`docs/API.md:150-151`, `docs/DATABASE.md:368-381`). |
| **Background Deletion & Anonymization (`deletion.processor.ts`)** | **FAIL** | No BullMQ job or processor to revoke sessions, hard-delete `documents`/`notifications`, scrub `humanizationJobs`/`humanizationResults` text, anonymize `users` PII, and handle `supportTickets`/`supportMessages` while preserving anonymized `payments`/`creditLedger`/`auditLogs`. |
| **Consent & Privacy Preferences** | **PARTIAL** | `acceptedTermsAt` recorded on registration (`user.model.ts:60`) and `notificationPreferences` implemented in Phase 8 (`notifications.routes.ts`). No dedicated Privacy Settings page/tab (`/privacy` or `/settings`) exposing Terms acceptance timestamp, data export, or account deletion. |
| **Session Revocation** | **PASS** | Individual revocation, logout-all, password-change rotation, and admin suspension revocation all work and are tested (`auth.service.ts`, `admin.service.ts`). |
| **AI Provider Data Governance (Gemini)** | **NOT VERIFIED** | `docs/SECURITY.md:87` requires paid Gemini API tier (prompts not used for training) in production. Local dev uses configured `GEMINI_API_KEY`; production billing tier cannot be verified from repo code. |

---

## 4. Security Findings (With Severity)

| # | Area | Severity | Status | Evidence & Details |
|---|---|---|---|---|
| **SEC-01** | **Raw auth tokens retained in Redis `email-jobs`** | **High** | **FAIL** | `packages/queues/src/index.ts:55-56` configures `removeOnComplete: 500, removeOnFail: 1000` on `email-jobs`. Completed/failed `verification` and `password_reset` jobs retain `actionUrl` (containing raw one-time tokens) and user emails in Redis memory. Recommend `removeOnComplete: true` and short retention or token scrubbing on failure. |
| **SEC-02** | **Missing `trust proxy` configuration** | **Medium** | **FAIL** | `apps/api/src/app.ts` does not call `app.set("trust proxy", ...)`. Behind a production reverse proxy (Render/Cloudflare/Nginx), `req.ip` resolves to proxy IP, collapsing IP-based rate limits and logging proxy IP in `AuditLogModel.ipAddress` and `SessionModel.ipAddress`. |
| **SEC-03** | **No global API rate limiter or admin rate limiter** | **Medium** | **PARTIAL** | `docs/SECURITY.md:42` specifies global `120 req/min` per IP. Currently `auth`, `billing`, `humanizations`, `payments`, `documents`, and `support` have route limiters (`apps/api/src/app.ts:196-220`), but `/admin/*`, `/notifications/*`, `/users/*`, `/dashboard/*`, and global routes have no rate limit. |
| **SEC-04** | **Disposable email domain blocklist missing** | **Low** | **PARTIAL** | `docs/SECURITY.md:50` specifies blocking known throwaway email domains at registration; email verification gate & IP rate limiting are active, but no disposable-domain filter exists in `auth.service.ts` / `packages/validation`. |
| **SEC-05** | **Authentication, Argon2id, Opaque Sessions, CSRF & Origin** | **Info** | **PASS** | Argon2id configurable (`env.ts:24-26`, default 64 MiB/3 iter), SHA-256 hashed opaque session tokens (`auth.ts:30`), `HttpOnly` cookies, constant-time CSRF (`csrf.ts`), explicit CORS allowlist (no wildcard). |
| **SEC-06** | **Admin Authorization & Mandatory TOTP MFA** | **Info** | **PASS** | `requireRole("admin")` enforces `role === "admin"` AND `mfaVerified` (`auth.ts:63-87`), rejecting non-admins (`403 FORBIDDEN`) and unverified admins (`403 MFA_REQUIRED`). Verified in `admin-dashboard.integration.test.ts` and `notifications-support.integration.test.ts`. |
| **SEC-07** | **IDOR & Mass Assignment Protection** | **Info** | **PASS** | Documents, humanizations, payments, notifications, and support tickets scope queries by `userId` (`404` on foreign IDs). `isInternalNote: true` messages are excluded from user support responses (`support.service.ts:106`). Registration/profile schemas strip/forbid `role`. |
| **SEC-08** | **Secret Isolation & Frontend XSS** | **Info** | **PASS** | Zero `dangerouslySetInnerHTML`, `localStorage`, `sessionStorage`, `GEMINI_API_KEY`, or `RAZORPAY_KEY_SECRET` references in `apps/web/src/`. Production startup rejects default `MFA_ENCRYPTION_KEY` (`api/src/config/env.ts:45-50`) and empty `GEMINI_API_KEY` (`worker/src/config/env.ts:46-48`). |
| **SEC-09** | **Payment Webhook Signature & Raw Body** | **Info** | **PASS** | `express.raw()` mounted before `express.json()` on `/api/v1/payments/webhook` and `/api/v1/webhooks/razorpay` (`app.ts:107-111`), verified with `crypto.timingSafeEqual` (`packages/integrations/src/razorpay.ts`). |
| **SEC-10** | **Production `COOKIE_SECURE` & `ALLOWED_ORIGINS` validation** | **Medium** | **PARTIAL** | `apps/api/src/config/env.ts` rejects default `MFA_ENCRYPTION_KEY` in production, but does not enforce `COOKIE_SECURE=true`, HTTPS `WEB_BASE_URL`/`ALLOWED_ORIGINS`, or non-empty `RAZORPAY_*` / `SMTP_*` credentials when `NODE_ENV=production`. |
| **SEC-11** | **Dependency Vulnerability Audit (`pnpm audit`)** | **Medium** | **NOT VERIFIED** | Not yet integrated into `.github/workflows/ci.yml` or audited in this read-only pass. |

---

## 5. Production Infrastructure Checklist

| Area | Status | Evidence & Notes |
|---|---|---|
| **Production Dockerfiles (`api`, `worker`, `web`)** | **FAIL** | Only local dev `docker-compose.yml` exists (`mongo:8.0`, `redis:7-alpine`, `mailpit`). No multi-stage production `Dockerfile`s or non-root container definitions exist. |
| **CI Workflow (`.github/workflows/ci.yml`)** | **PASS** | Runs `docker compose config --quiet`, `pnpm build`, `pnpm typecheck`, `pnpm lint`, boots `mongo` + `rs0`, and runs `pnpm test` on PR/push. |
| **CD / Production Deployment Workflow** | **FAIL** | No staging/production deployment workflow or infrastructure-as-code manifests exist. |
| **Sentry Error Monitoring** | **FAIL** | `SENTRY_DSN` appears only in `.env.example:47`; `@sentry/node` and `@sentry/react` are not installed or wired in `apps/api`, `apps/worker`, or `apps/web`. |
| **Health Checks & Graceful Shutdown** | **PASS** | `GET /api/v1/health` checks MongoDB + Redis (`200` / `503`); both `apps/api/src/server.ts` and `apps/worker/src/worker.ts` handle `SIGINT`/`SIGTERM`. *(Note: verify `maintenanceQueue.close()` is included in `api/src/server.ts` shutdown.)* |
| **Queue Recovery & Outbox** | **PASS** | `relayPendingOutboxEvents`, `recoverStaleHumanizationJobs`, and `reconcilePendingPayments` run in `apps/worker/src/worker.ts`. |
| **MongoDB Atlas (Production Replica Set + Backups)** | **NOT VERIFIED** | Local `rs0` verified; production Atlas cluster, TLS, IP allowlist, automated backups, and restore drill are not provisioned or tested. |
| **Production Redis (Auth + TLS)** | **NOT VERIFIED** | `createRedisConnection(redisUrl)` supports `rediss://` URLs; production managed Redis with password + TLS is not provisioned. |
| **Production Email Provider (`UNRES-007`)** | **FAIL** | Only local Mailpit SMTP defaults exist; production vendor (Resend/SES/Postmark), SPF/DKIM/DMARC DNS records, and credentials are unresolved/unconfigured. |
| **Domain, DNS, HTTPS & Secure Cookies** | **NOT VERIFIED** | Cookie config is env-driven (`COOKIE_DOMAIN`, `COOKIE_SECURE`, `COOKIE_SAME_SITE`), but production domain/TLS topology is not provisioned. |

---

## 6. Billing & Payment Readiness

| Item | Status | Evidence & Details |
|---|---|---|
| **Razorpay Test/Live Key Separation** | **PASS** | Backend-only env vars (`apps/api/src/config/env.ts:35-37`); local `.env` verified `rzp_test_*`; zero secrets in `apps/web`. |
| **Raw-Body HMAC Webhook Verification** | **PASS** | Verified in code (`app.ts:107-111`), automated tests (`payments.integration.test.ts`), and live Test Mode (`payment.captured` + `order.paid` in `PHASE_5_RELEASE_READINESS.md:59`). |
| **Cross-Event Idempotency & Reconciliation** | **PASS** | Live `payment.captured` + `order.paid` on `order_UAU02hX1i6kr9n` produced exactly 1 `UserPlan` and 1 `CreditGrant`; worker `reconcilePendingPayments` verified in `payment-recovery.test.ts`. |
| **Live Identical-`eventId` Duplicate Webhook Resend** | **NOT VERIFIED** | **Previously deferred item (`docs/PHASE_5_RELEASE_READINESS.md:60`):** Automated identical-`eventId` deduplication passed in `payments.integration.test.ts`, and live cross-event (`order.paid` + `payment.captured`) passed, **but resending the exact same `razorpayEventId` from Razorpay Test Dashboard was explicitly marked `NOT TESTED`**. Must be executed before live launch. |
| **ADR-014 Supersession & FEFO Accounting** | **PASS** | Approved Option A implemented and verified in `adr014-supersede.integration.test.ts`, `credit-accounting-audit.integration.test.ts`, and live Test Mode (`PHASE_5_RELEASE_READINESS.md:61`). |
| **Legacy Credit Grant Migration (`backfill-credit-grants.ts`)** | **PASS** | Dry-run default, `--allow-production` guard, transactional idempotent backfill verified locally (`PHASE_5_RELEASE_READINESS.md:24-45`). |
| **Refund Policy & Credit Clawback (`UNRES-004`)** | **FAIL (Policy Unresolved)** | Webhook `refund.created`/`refund.processed` updates `PaymentModel.refundedAmountInPaise` and status, but live refund initiation and credit clawback rules remain intentionally unimplemented pending `UNRES-004`. |
| **Commercial Pricing & GST/Invoicing (`UNRES-001`, `UNRES-002`)** | **FAIL (Policy Unresolved)** | Database plans hold development placeholder prices; GST inclusivity/rate and GSTIN invoicing remain unresolved. |

---

## 7. Legal & Commercial Decisions Required (From `docs/DECISIONS.md`)

1. **`UNRES-001` — Final Commercial Plan Pricing & Credit Allowances:** Replace placeholder dev pricing before live Razorpay activation.
2. **`UNRES-002` — GST Treatment & Invoicing:** Decide GST-inclusive vs. GST-exclusive checkout and invoice generation format.
3. **`UNRES-003` — Plan Credit Rollover Policy:** Currently defaults to `CREDIT_ROLLOVER_ENABLED=false`; confirm commercial policy.
4. **`UNRES-004` — Refund Eligibility & Credit Clawback Policy:** Define refund window, partial vs. full refund handling, and credit clawback/plan deactivation rules.
5. **`UNRES-005` — Statutory Data Retention Duration:** Confirm retention period for anonymized `payments`, `creditLedger`, `auditLogs`, and `deletionRequests` (e.g., 8 years under Indian tax/accounting law) and retention window for `humanizationJobs`/`humanizationResults` text.
6. **`UNRES-007` — Production Transactional Email Vendor:** Select Resend, AWS SES, or Postmark and configure SPF/DKIM/DMARC.
7. **DPDP Legal Notice & Privacy Policy / Terms Text:** Publish final Privacy Policy, Terms of Service, and Grievance Officer contact details required under India's DPDP Act before public launch.

---

## 8. Proposed Phase 9 Implementation Stages (Engineering Scope)

- **Stage B — Privacy & DPDP Backend + Worker:**
  - Add `DeletionRequestModel` (`deletionRequests`), shared DTOs/schemas/routes (`/api/v1/privacy/export`, `/api/v1/privacy/deletion-request`).
  - Implement `PrivacyService` (password + `"DELETE"` verification, immediate session revocation, `status = "pending_deletion"`, `AuditLogModel` record, streamed JSON data export scoped to `userId`).
  - Implement `deletion.processor.ts` on `maintenance-jobs` (hard-delete `documents` & `notifications`, scrub `humanizationJobs.inputText` & `humanizationResults.humanizedText` to `"[DELETED]"` or remove results, anonymize `users` PII and `supportTickets`/`supportMessages` user references, preserve anonymized `payments`/`creditLedger`/`auditLogs`, mark `DeletionRequest.status = "completed"`, send confirmation email).
- **Stage C — Security Hardening:**
  - Fix **SEC-01**: configure `email-jobs` `removeOnComplete: true` and `removeOnFail: { count: 100, age: 3600 }` (or strip raw `actionUrl` on error) so auth tokens do not persist in Redis.
  - Fix **SEC-02**: add configurable `TRUST_PROXY` (`app.set("trust proxy", ...)`) in `apps/api`.
  - Fix **SEC-03**: add global API IP rate limiter (`120 req/min`, configurable) + admin route rate limiter.
  - Fix **SEC-10**: tighten production env validation (`COOKIE_SECURE=true` check / warning or guard, `SENTRY_DSN`, `maintenanceQueue.close()` in `apps/api/src/server.ts`).
  - Optional: add configurable disposable email domain blocklist (**SEC-04**).
- **Stage D — Frontend Privacy Settings UI:**
  - Add Privacy tab/page (`/privacy` linked from `DashboardLayout` and `/security`): download personal data JSON export, view terms acceptance timestamp, and request account deletion (password + `"DELETE"` confirmation modal).
- **Stage E — Observability & Production Packaging:**
  - Integrate `@sentry/node` (API & worker, with PII/header/body scrubbing) and `@sentry/react` (web, gated by `SENTRY_DSN` / `VITE_SENTRY_DSN`).
  - Add production multi-stage Dockerfiles (`infrastructure/docker/Dockerfile.api`, `Dockerfile.worker`, `Dockerfile.web`) running as non-root user + `docker-compose.prod.yml` template + backup/restore runbook (`docs/OPERATIONS_RUNBOOK.md`).
- **Stage F — Verification & Quality Gates:**
  - Add `privacy.integration.test.ts` (real `rs0` export, deletion request, session revocation, deletion processor scrubbing/anonymization, anonymized financial record preservation), security regression tests (IDOR, CSRF, rate limit, MFA, token hygiene), and `e2e/privacy.spec.ts`.
  - Run all quality gates (`pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm exec playwright test --reporter=list`, `docker compose config --quiet`) + `pnpm audit`.

---

## 9. Risks & Dependencies
- **Data Deletion vs. Active Jobs/Payments:** If a user requests deletion while a humanization job is `QUEUED`/`PROCESSING` or a payment is `PENDING`, the deletion processor must avoid corrupting financial ledger/reservation integrity (refund/release active reservations cleanly or preserve anonymized financial rows).
- **Sentry PII Leakage:** Naive Sentry integration can capture request cookies, `inputText`, or emails; must explicitly set `sendDefaultPii: false` and scrub `Cookie`, `Authorization`, `X-CSRF-Token`, and request bodies in `beforeSend`.
- **Legal Sign-Off Dependency:** Engineering can complete DPDP tooling, Sentry, security hardening, and Dockerfiles, but production launch still depends on stakeholder sign-off of `UNRES-001` through `UNRES-007`.

---

## 10. Final Production Blockers

1. **DPDP Export & Account Deletion Not Implemented** (`GET /privacy/export`, `POST /privacy/deletion-request`, `deletion.processor.ts`, Privacy UI).
2. **High-Severity Redis Token Hygiene (`SEC-01`)** — `email-jobs` retains raw verification/reset `actionUrl` tokens in Redis.
3. **Production Proxy & Rate-Limit Hardening (`SEC-02`, `SEC-03`, `SEC-10`)** — missing `trust proxy`, global rate limit, and strict production env checks.
4. **No Production Dockerfiles, Deployment Config, or Sentry Monitoring.**
5. **Previously Deferred Live Razorpay Duplicate Same-`eventId` Webhook Resend (`NOT TESTED`).**
6. **Unresolved Business & Legal Decisions (`UNRES-001`–`UNRES-005`, `UNRES-007`, DPDP Privacy Policy/Grievance Officer).**
7. **Unprovisioned Production Infrastructure** (MongoDB Atlas + backups/restore drill, managed TLS Redis, production email vendor + DNS, domain/HTTPS).
