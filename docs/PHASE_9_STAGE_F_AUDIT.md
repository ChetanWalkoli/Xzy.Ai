# xzy.ai — Phase 9 Stage F: Independent Verification Audit

**Audit Date:** 2026-12-12  
**Audit Mode:** Verification-only (read-only code/database/Redis inspection + automated/Docker execution; zero production deployments, zero live Razorpay keys, zero policy inventions, zero Git mutations)

---

## 1. Baseline & Git Working Tree Snapshot

### Documentation Baseline Inspected
- `docs/IMPLEMENTATION_PLAN.md` — Present (Phases 1–8 completed; Phase 9 Stages B–E completed, Stage F pending).
- `docs/DECISIONS.md` — Present (ADR-001 through ADR-014; `UNRES-001`–`UNRES-005`, `UNRES-007` preserved).
- `docs/SECURITY.md` — Present (updated through Phase 9 Stage C).
- `docs/PHASE_5_RELEASE_READINESS.md` — Present (documents live Test Mode checkout, cross-event webhook delivery, and deferred identical-`razorpayEventId` resend).
- `docs/PHASE_9_GAP_ANALYSIS.md` — Present (Stage A baseline).
- `docs/PHASE_9_STAGE_B_COMPLETION.md` — **ABSENT** (Stage B summary is recorded in `docs/IMPLEMENTATION_PLAN.md`, but no standalone `PHASE_9_STAGE_B_COMPLETION.md` file exists).
- `docs/PHASE_9_STAGE_C_COMPLETION.md`, `docs/PHASE_9_STAGE_D_COMPLETION.md`, `docs/PHASE_9_STAGE_E_AUDIT.md`, `docs/PHASE_9_STAGE_E_COMPLETION.md`, `docs/PRODUCTION_RUNBOOK.md` — All present.

### Git Status Snapshot (`git status --short`)
Working tree contains uncommitted Phase 9 Stages A–E changes (preserved untouched; no commits, resets, stashes, or discards performed):
- **Modified (27 files):** `.env.example`, `.github/workflows/ci.yml`, `apps/api/package.json`, `apps/api/src/app.ts`, `apps/api/src/config/env.ts`, `apps/api/src/middleware/rate-limit.ts`, `apps/api/src/modules/admin/admin.routes.ts`, `apps/api/src/modules/auth/auth.service.ts`, `apps/api/src/server.ts`, `apps/web/package.json`, `apps/web/src/app/App.tsx`, `apps/web/src/components/DashboardLayout.tsx`, `apps/web/src/lib/api-client.ts`, `apps/web/src/main.tsx`, `apps/worker/package.json`, `apps/worker/src/config/env.ts`, `apps/worker/src/processors/email.processor.ts`, `apps/worker/src/worker.ts`, `docs/IMPLEMENTATION_PLAN.md`, `docs/SECURITY.md`, `packages/api-contracts/src/index.ts`, `packages/database/src/index.ts`, `packages/queues/src/index.ts`, `packages/queues/src/tests/queues.test.ts`, `packages/shared-types/src/index.ts`, `packages/validation/src/index.ts`, `pnpm-lock.yaml`.
- **Untracked (28 files/dirs):** `.dockerignore`, `apps/api/src/modules/privacy/`, `apps/api/src/tests/{privacy.integration,security-hardening.integration,sentry}.test.ts`, `apps/api/src/utils/sentry.ts`, `apps/web/src/features/privacy/`, `apps/web/src/lib/sentry.ts`, `apps/web/src/tests/{privacy.test.tsx,sentry.test.ts}`, `apps/worker/src/processors/deletion.processor.ts`, `apps/worker/src/tests/{deletion.processor,email.sec01,sentry}.test.ts`, `apps/worker/src/utils/`, `docs/PHASE_9_GAP_ANALYSIS.md`, `docs/PHASE_9_STAGE_{C,D,E}_COMPLETION.md`, `docs/PHASE_9_STAGE_E_AUDIT.md`, `docs/PRODUCTION_RUNBOOK.md`, `e2e/privacy.spec.ts`, `infrastructure/docker/{Dockerfile.api,Dockerfile.web,Dockerfile.worker,nginx.web.conf}`, `packages/database/src/models/deletion-request.model.ts`, `packages/validation/src/{disposable-emails.ts,tests/disposable-emails.test.ts}`.

---

## 2. Authentication, Security & Redis Email-Job Audit

- **Auth, Argon2id, Sessions, CSRF/Origin, MFA, RBAC, IDOR:** Independently verified via source inspection (`apps/api/src/app.ts`, `auth.service.ts`, `admin.service.ts`) and real MongoDB `rs0` integration tests (`auth.integration.test.ts` 6/6, `admin-dashboard.integration.test.ts` 3/3, `security-hardening.integration.test.ts` 5/5).
- **SEC-02 (`TRUST_PROXY`), SEC-03 (Global & Admin Rate Limits), SEC-04 (Disposable Emails), SEC-10 (Production Env Fail-Fast):**
  - `parseTrustProxy()` rejects `"true"` and `"*"`.
  - Global IP rate limiter (`120/60s` default) mounts after `/api/v1/health` and Razorpay webhooks; admin read (`60/60s`) and mutation (`30/900s`) limiters use the shared `RateLimitStore`.
  - `disposable-emails.ts` blocks exact domains and subdomains locally (`disposable-emails.test.ts` 4/4).
  - Live Docker fail-fast check confirmed default `NODE_ENV=production` exits `1` without `MFA_ENCRYPTION_KEY` (`api`) and `GEMINI_API_KEY` (`worker`).
- **SEC-01 (Redis Email-Job Sensitive-Data Hygiene — Code vs. Live Local Redis):**
  - **Code (`PASS`):** `packages/queues/src/index.ts` enforces `removeOnComplete: true` on `email-jobs` and `removeOnFail: true` on `verification` and `password_reset` jobs; `apps/worker/src/processors/email.processor.ts` calls `job.updateData(sanitizeEmailJobPayload(job.data))` on success and final-attempt failure while preserving `actionUrl` across intermediate retries, and sanitizes thrown error messages (`email.sec01.test.ts` passed).
  - **Live Local Redis Inspection (`PARTIAL` — Historical Pre-SEC-01 Residue):** Inspecting `xzy-redis` revealed `bull:email-jobs:completed` still contains **171 historical pre-SEC-01 `verify-*` jobs** (`ZCARD = 171`, `failed ZCARD = 0`; oldest timestamp `1796768070034`, newest `1796989654747` — created ~27.5 hours before Stage C). Sample check confirmed `token=` is still present in those pre-SEC-01 entries (`[REDACTED` = `False`). No new post-SEC-01 sensitive jobs were retained. Local dev Redis requires a one-time purge of legacy `bull:email-jobs:*` keys; fresh production Redis is unaffected.
- **Playwright E2E vs. SEC-03 Rate-Limit Interaction (Defect Discovered):**
  - Running all 8 E2E specs sequentially (`pnpm exec playwright test --reporter=list`) produced **5 passed, 3 failed (exit code 1)**.
  - Playwright `error-context.md` for `notifications-support.spec.ts`, `payments.spec.ts`, and `privacy.spec.ts` confirmed all 3 failures showed `alert: Too many requests. Please try again later.` because running all 8 specs consecutively from `::1` in ~44s tripped SEC-03's `120 req/min` global rate limit (and accumulated `rl:auth:register:::1 => count=8`).

---

## 3. Payments & Credit Accounting Audit (ADR-014)

- **Code & Automated Verification (`PASS`):**
  - Inspected `apps/api/src/modules/payments/payment-fulfillment.service.ts`: strict `canTransitionPaymentStatus` guard, server-authoritative amount/currency check, atomic MongoDB `rs0` transaction executing `PaymentModel.findOneAndUpdate` + `PlansService.activatePaidPlanFromPayment` + `AuditLogModel.create`, followed by `payment_success` notification (`dedupeKey: pay-ok:<paymentId>`) and 3-day `schedulePlanExpiryReminder`.
  - Verified passing real-`rs0` integration tests: `payments.integration.test.ts` (7/7), `plans-credits.integration.test.ts` (6/6), `adr014-supersede.integration.test.ts` (3/3), `credit-accounting-audit.integration.test.ts` (4/4), `payment-state-machine.test.ts` (3/3), `payment-recovery.test.ts` (3/3), and `packages/integrations` `razorpay.test.ts` (3/3).
- **Deferred Live Test — Exact Same `razorpayEventId` Resend (`NOT VERIFIED`):**
  - Read-only inspection of local MongoDB `xzy_ai.webhookEvents` confirmed two previously processed Test Mode webhook events:
    1. `UAU0F1H91svy1H` (`payment.captured`, processed `2026-12-10T20:54:19.553Z`)
    2. `UAU0FN3CgLEMCk` (`order.paid`, processed `2026-12-10T20:54:19.859Z`)
  - These proved live cross-event idempotency on `order_UAU02hX1i6kr9n`, while identical-`razorpayEventId` deduplication has only been proven in automated integration tests—not via a manual Razorpay Test Dashboard resend. Classified strictly as **NOT VERIFIED**.

---

## 4. Humanization Pipeline & Data Retention Audit

- **Pipeline Execution & Logging (`PASS`):**
  - Inspected `apps/api/src/modules/humanizations/humanizations.service.ts` and `apps/worker/src/processors/humanizer.processor.ts`.
  - Verified input validation, plan word-limit check, email verification gate, transactional credit reservation + `HumanizationJob` + `OutboxEvent`, BullMQ publish, Gemini error mapping, output validation, cooperative cancellation, crash-recovery from existing `HumanizationResult`, failure refund, and ownership-scoped history/results.
  - Structured logs emit only `jobId`, `userId`, `provider`, `model`, `attempt`, `status`, `errorCode`, and token/duration metrics—never `inputText` or `humanizedText`.
- **Active-Account Job/Result Retention Gap (`PARTIAL` / `BLOCKED BY EXTERNAL DECISION`):**
  - `packages/database/src/models/humanization-job.model.ts` declares `expiresAt: Date | null` and a partial TTL index `{ expiresAt: 1 }` (`expireAfterSeconds: 0`), **but `HumanizationsService.submit()` never populates `expiresAt`** (it remains `null`).
  - `packages/database/src/models/humanization-result.model.ts` has **no `expiresAt` field and no TTL index**.
  - On account deletion, `deletion.processor.ts` deletes `HumanizationResultModel` rows and overwrites `HumanizationJobModel.inputText` with `"[DELETED]"`. However, for active accounts, submitted and humanized text is retained indefinitely without automatic expiration pending `UNRES-005`.

---

## 5. Privacy, Data Export & Account Deletion Audit

Audited `apps/api/src/modules/privacy/privacy.service.ts` and `apps/worker/src/processors/deletion.processor.ts` against all 19 Mongoose models (`packages/database/src/models/`):

- **Verified Working (`PASS`):**
  - Export excludes `passwordHash`, `mfa.secretEncrypted`, `mfa.recoveryCodeHashes`, token hashes, session `tokenHash`, and admin `isInternalNote: true` support messages; ownership-scoped, rate-limited, and audited (`privacy.data.exported`).
  - Deletion requires current password + exact `"DELETE"` confirmation, atomically sets `User.status = "pending_deletion"`, revokes all active sessions, creates `DeletionRequest`, and logs `privacy.deletion.requested`.
  - Worker processor (`deletion.processor.ts`) atomically refunds active `RESERVED` credit reservations, cancels `PENDING`/`QUEUED` jobs, revokes sessions, deletes `documents`, `notifications`, and `humanizationResults`, scrubs `humanizationJobs.inputText` to `"[DELETED]"`, redacts user `supportMessages` and `supportTickets.subject`, anonymizes `User` PII (`name: "Deleted User"`, `email: null`, `status: "anonymized"`), preserves financial/audit collections (`payments`, `creditTransactions`, `creditGrants`, `auditLogs`), and sends a single completion email to the pre-anonymization email address captured before commit (`deletion.processor.test.ts` & `privacy.integration.test.ts` passed).
- **Identified Gaps (`PARTIAL`):**
  1. **Export omits `HumanizationJob.inputText`:** `PrivacyService.exportUserData()` spreads `toHumanizationJobDto(j)` plus `humanizedText`, but `toHumanizationJobDto()` omits `inputText`—meaning users do not receive their originally submitted job texts in the export (even though `inputText` is stored on `humanizationJobs`).
  2. **Export omits `CreditGrantModel` and `CreditReservationModel` details:** Wallet aggregates and `creditLedger` are exported, but per-grant expiration breakdown (`creditGrants`) introduced by ADR-014 is omitted.
  3. **Silent Export Caps:** `exportUserData()` applies hard `.limit(...)` caps (`100` sessions/plans, `500` docs/jobs/results/payments/notifications, `2000` ledger entries, `200` tickets) with no truncation flag or pagination.
  4. **Stale `"processing"` Recovery Gap:** `recoverPendingDeletionRequests()` (`deletion.processor.ts:199-205`) only queries `status: "requested"`. If a worker crashes after setting `status: "processing"` (line 54) and BullMQ exhausts its 3 retries (or Redis loses the job), the recovery sweeper will not automatically re-pick the stuck `"processing"` request.
  5. **Support Admin Replies & Session Metadata:** Admin support replies (`senderRole: "admin"`) are retained unredacted (acceptable operationally, though admins should avoid quoting user PII); revoked `Session` metadata (`ipAddress`, `userAgent`) remains until the 7-day `Session` TTL expires.

---

## 6. Notifications & Customer Support Audit

- **Verified Working (`PASS`):**
  - Ownership enforcement, read/mark-all-read state, preference toggles, `isInternalNote` exclusion from user responses, ticket reopening rules (`waiting_for_user`/`resolved` → `open` on user reply; `closed` blocked for users; admin reopen requires `reason >= 3` chars + immutable `AuditLog`), and mandatory admin MFA verified in `notifications.service.ts`, `support.service.ts`, `notification.processor.ts`, `notifications-support.integration.test.ts` (2/2), and `notification.processor.test.ts`.
  - Plan expiry reminders (`plan_expiring`) verify `status: "active"` and exact `expectedExpiresAtIso` before sending, suppressing reminders for superseded or changed plans.
- **Identified Edge Case (`PARTIAL`):**
  - In `apps/worker/src/processors/notification.processor.ts:44-76`, when a user disables `inAppAll: false` while keeping `emailBilling: true`, `NotificationModel.create` is skipped. Because SEC-01 sets `removeOnComplete: true` on `email-jobs`, BullMQ removes completed `notif-email-${dedupeKey}` job IDs from Redis, so repeated `low_credits` triggers on the same UTC day would not be deduplicated for email-only users.

---

## 7. Admin Dashboard & Analytics Audit

- **Verified Working (`PASS`):**
  - Every `/api/v1/admin/*` route requires `requireAuth` + `requireRole("admin")` + verified TOTP MFA.
  - Self-suspension blocked (`CANNOT_SUSPEND_SELF`); suspension revokes all active sessions atomically and writes immutable `AuditLogModel` records.
  - `AdminService.getOverview()` explicitly returns `aiCost: { available: false, note: "Monetary AI cost is unavailable because no authoritative provider pricing rate table is configured." }`—no fabricated monetary AI costs.
  - `AdminService.getAnalytics()` aggregates via MongoDB pipelines in UTC, distinguishing captured vs. fulfilled payments and consumed vs. expired credits.
  - *Minor future note:* `getAnalytics()` sums `amountInPaise` across all currencies (accurate for v1 INR-only plans; should group by currency if USD is introduced under `UNRES-001`).

---

## 8. Production Infrastructure, Docker & Sentry Audit

- **Docker Images & Runtime (`PASS`):**
  - Fresh Stage F builds succeeded with exit code `0` for `Dockerfile.web`, `Dockerfile.api`, and `Dockerfile.worker`.
  - Non-root verified: `web` (`uid=101(nginx)`), `api` (`uid=1000(node)`), `worker` (`uid=1000(node)`).
  - Live probes & Docker `HEALTHCHECK`: all 3 containers reached `healthy` (`web /healthz -> 200`, `api /api/v1/health -> 200`, `worker /tmp/worker-heartbeat` live).
  - Graceful `SIGTERM` shutdown exited with code `0` on all 3 containers.
  - `.github/workflows/ci.yml` includes `docker-verify` and has **no automatic production deployment**.
- **Docker Size & Dependency Optimization Opportunities (Reported Only — No Unrelated Changes):**
  - `xzy-web`: `74.5MB` (lean Alpine Nginx; Vite client JS bundle is `968 kB` / `286 kB` gzip—route-level `React.lazy` code-splitting would reduce initial bundle size).
  - `xzy-api`: `483MB` (`/app/dist`: `1.1MB`, `/app/node_modules`: `128MB`, largest deps: `@sentry/*` + `sentry` ~63MB, `mongodb` `4.7MB`, `zod` `4.7MB`, `luxon` `4.6MB`). Also `/app/vitest.config.ts` (147B) is harmlessly left in `/app` and can be added to the `rm -rf` cleanup line.
  - `xzy-worker`: `484MB` (`/app/dist`: `196KB`, `/app/node_modules`: `130MB`, includes `@google/genai` `6.4MB`).
- **Sentry Privacy Controls (`PASS`):**
  - Inspected `apps/api/src/utils/sentry.ts`, `apps/worker/src/utils/sentry.ts`, `apps/web/src/lib/sentry.ts`: Sentry v11 `dataCollection` explicitly disables `userInfo`, `cookies`, `httpHeaders`, `httpBodies`, `urlQueryParams`, `genAI.inputs/outputs`, `databaseQueryData`, `queues`, and `stackFrameVariables`; `beforeSend` and `beforeBreadcrumb` redact secrets, cookies, headers, query params, action URLs, emails, and humanization text (7/7 Sentry tests pass).

---

## 9. Backup, Recovery & Operational Readiness Review

Reviewed `docs/PRODUCTION_RUNBOOK.md` (20 sections):
- **Documented in Runbook:** MongoDB Atlas replica set & Continuous Backup/PITR, Redis `noeviction`/HA & BullMQ behavior, worker restarts & outbox relay, stuck job & payment recovery, email delivery setup (`UNRES-007`), Sentry incident triage, secret rotation, immutable SHA container rollback, DPDP account deletion recovery, and quarterly DR procedure.
- **Actually Tested vs. Documented Only:**
  - **Tested locally:** Worker recovery processors (`humanizer.processor.test.ts`, `payment-recovery.test.ts`, `deletion.processor.test.ts`), container health checks, and `SIGTERM` graceful shutdown.
  - **NOT VERIFIED (Documented Only):** Live MongoDB Atlas backup/PITR restore drill, managed Redis failover test, production Sentry DSN ingest verification, live secret rotation drill, and production email SPF/DKIM/DMARC deliverability check.
