# xzy.ai — Dependency-Aware Implementation Plan

**Document Version:** 1.0  
**Status:** Phase 0 Baseline  
**Execution Rule:** Complete, test, and verify each phase sequentially before starting the next.

---

## Phase Overview

```text
Phase 0 (Docs) -> Phase 1 (Monorepo & Docker rs0) -> Phase 2 (Auth & Email) -> Phase 3 (Plans & Credits)
  -> Phase 4 (AI Humanizer) -> Phase 5 (Razorpay Payments) -> Phase 6 (User Dashboard)
  -> Phase 7 (Admin Dashboard) -> Phase 8 (Notifications & Support) -> Phase 9 (Privacy & Prod Readiness)
```

---

## Phase 0 — Architecture and Documentation
- **Objective:** Establish complete, consistent technical & product specifications.
- **Dependencies:** None.
- **Tasks:** Author all 10 documents in `docs/`; audit cross-document consistency and unresolved decisions.
- **Deliverables:** `docs/PRD.md`, `ARCHITECTURE.md`, `DATABASE.md`, `API.md`, `SECURITY.md`, `BILLING.md`, `AI_PIPELINE.md`, `DESIGN_SYSTEM.md`, `IMPLEMENTATION_PLAN.md`, `DECISIONS.md`.
- **Tests:** Manual consistency audit, Mermaid syntax check, endpoint/collection cross-check.
- **Acceptance Criteria / DoD:** All 10 documents exist, contain no contradictions, and user approves Phase 0 before Phase 1 begins.

---

## Phase 1 — Monorepo and Infrastructure
- **Objective:** Set up the `pnpm` workspace, base apps, shared packages, and local Docker infrastructure.
- **Dependencies:** Phase 0 approved.
- **Tasks:**
  - Initialize `pnpm-workspace.yaml`, `tsconfig.base.json`, `packages/eslint-config`, `packages/tsconfig`.
  - Scaffold `apps/web` (React + Vite + TS), `apps/api` (Express + TS + `/api/v1/health`), `apps/worker` (BullMQ entrypoint).
  - Scaffold empty-boundary shared packages (`shared-types`, `validation`, `api-contracts`, `database`, `ai`, `queues`, `integrations`).
  - Create `docker-compose.yml` with **MongoDB Replica Set `rs0`** (plus init script), **Redis**, and **Mailpit** (local SMTP trap).
  - Configure `.env.example`, `.gitignore`, GitHub Actions CI (`lint`, `typecheck`, `test`).
- **Tests:** CI runs `pnpm typecheck`, `pnpm lint`, and `GET /api/v1/health` returns `{ db: "up", redis: "up" }`.
- **Risks:** MongoDB `rs0` failing to initialize on first boot -> mitigate with deterministic healthcheck + init container.
- **DoD:** All 3 apps boot cleanly, `rs0` supports transactions, and CI passes.

---

## Phase 2 — Authentication, Sessions, and Email Infrastructure
- **Objective:** Secure user registration, login, verification, password recovery, session management, and RBAC.
- **Dependencies:** Phase 1.
- **Tasks:**
  - Implement `Users` and `Sessions` models in `packages/database`.
  - Implement `EmailService` abstraction in `packages/integrations` + `email-jobs` BullMQ queue in `apps/worker` (verified against Mailpit locally).
  - Implement Argon2id hashing, opaque SHA-256 session tokens, HTTP-only cookies, CSRF/origin middleware, and Redis rate limiters.
  - Build `/api/v1/auth/*` and `/api/v1/users/me*` endpoints + auth pages in `apps/web`.
- **Tests:** Vitest unit tests (hashing, token generation) + integration tests (register, verify email, login, session list/revoke, logout-all, role guard `403`, rate limit `429`).
- **Risks:** Cross-origin cookie issues -> test cookie flags & CSRF headers explicitly.
- **DoD:** End-to-end auth flows pass with Mailpit email verification and session revocation verified.

---

## Phase 3 — Plans and Credit Engine
- **Objective:** Build the authoritative plan catalog, `UserPlan` assignments, `CreditWallet`, append-only `CreditLedger`, `CreditReservation` lifecycle, and audited admin adjustments **before** the Humanizer.
- **Status:** Completed in Phase 3.
- **Dependencies:** Phase 2.
- **Tasks:**
  - Implement `Plan`, `UserPlan`, `CreditWallet`, `CreditLedger`, `CreditReservation`, `AuditLog` models and `seed-plans.ts` (`free`, `pro`, `business`).
  - Hook registration to initialize Free plan + 100 `PLAN_GRANT` credits atomically (with anti-farming enforcement).
  - Implement `CreditsService` & `PlansService` with `rs0` ACID transactions (`reserveCredits`, `finalizeReservation`, `refundReservation`, `expireReservation`, `adjustCreditsAdmin`).
  - Implement `/api/v1/plans*`, `/api/v1/billing/*`, `/api/v1/credits/*`, `/api/v1/admin/plans*`, `/api/v1/admin/credits/adjust`, and frontend `/pricing`, `/credits`, `/billing`.
- **Tests:** Concurrency integration test (`Promise.all` burst reservations proving `availableCredits >= 0`), idempotency key duplicate test, expiring-first deduction test.
- **Risks:** Race conditions on concurrent deductions -> mitigate with MongoDB `rs0` transactions + atomic `$gte` preconditions.
- **DoD:** Credit engine passes concurrency, idempotency, and refund tests.

---

## Phase 4 — AI Humanizer
- **Objective:** Build the TipTap Humanizer workspace, BullMQ `humanizer-jobs` processing pipeline, `GeminiProvider` adapter, transactional outbox, and history UI.
- **Status:** Completed in Phase 4.
- **Dependencies:** Phase 2 (verified email gate), Phase 3 (credit reservation/finalization).
- **Tasks:**
  - Implement `HumanizationJob`, `HumanizationResult`, and `OutboxEvent` models + indexes in `packages/database`.
  - Build `AIProvider`, `GeminiProvider` (`@google/genai`), `buildHumanizationPrompt`, and `validateHumanizedOutput` in `packages/ai`.
  - Build `/api/v1/humanizations*` endpoints with atomic credit reservation + outbox event creation.
  - Implement `humanizer.processor.ts` & `recovery.processor.ts` in `apps/worker` (bounded retries, timeout, crash recovery, stale job refund, outbox relay).
  - Build `/humanizer` (TipTap editor, settings, TanStack Query polling, copy/edit/compare/cancel) and `/humanizer/history` in `apps/web`.
- **Tests:** Mocked `AIProvider` worker tests (valid output -> credit finalized; invalid/timeout -> bounded retry -> full credit refund), plan word-limit enforcement tests.
- **Risks:** Prompt injection or malformed Gemini output -> mitigate with `<source_text>` delimiters and `OutputValidator`.
- **DoD:** Verified users can humanize text, poll results, compare diffs, save documents, and receive automatic refunds on simulated AI failures.

---

## Phase 5 — Payments (Razorpay Orders)
- **Objective:** Implement 30-day prepaid plan purchases via Razorpay Orders with idempotent verification and webhooks.
- **Dependencies:** Phase 3 (Plans & CreditWallet), `UNRES-001` & `UNRES-002` business sign-off.
- **Tasks:**
  - Implement `Payments` and `WebhookEvents` models.
  - Mount `express.raw()` for `/api/v1/payments/webhooks/razorpay` before `express.json()`.
  - Build `RazorpayClient` in `packages/integrations` and shared idempotent `fulfillPaymentOrder()` service.
  - Implement `/api/v1/payments/*` endpoints + Pricing & Checkout UI in `apps/web`.
- **Tests:** Razorpay sandbox order -> verify signature -> webhook replay test (proving no double-credit) -> invalid signature `400` test.
- **Risks:** Race between client `/verify` and async webhook -> mitigate with MongoDB transaction + `Payment.status !== "captured"` guard.
- **DoD:** Sandbox payments grant 30-day plans and credits exactly once even under simultaneous callback + webhook delivery.

---

## Phase 6 — User Dashboard & Design System Polish (Completed)
- **Objective:** Deliver the complete, responsive user SaaS dashboard using `DESIGN_SYSTEM.md`.
- **Dependencies:** Phases 2–5.
- **Tasks Completed:**
  - Implemented light/dark CSS custom property tokens (`apps/web/src/styles/globals.scss`) and Zustand UI store (`ui.store.ts`).
  - Implemented `DashboardLayout` (`240px` sidebar, `< 768px` mobile drawer, live credits pill, theme toggle, sign-out).
  - Added `DocumentModel`, `/api/v1/documents/*` CRUD, and `/api/v1/dashboard/overview`.
  - Built `/dashboard` (`DashboardOverviewPage`), `/documents` (`DocumentsPage` with delete confirmation modal), "Save as Document" in `HumanizerPage`, and Profile display-name editing in `SecurityPage` (`/security` & `/settings`).
- **Tests:** Vitest (`dashboard-documents.integration.test.ts`, `@xzy/web` component tests) + Playwright E2E (`e2e/dashboard.spec.ts` covering desktop & `390x844` mobile drawer).
- **DoD:** All user dashboard routes responsive, accessible (keyboard/ARIA), and backed by live APIs.

---

## Phase 7 — Admin Dashboard & Analytics (Completed)
- **Objective:** Provide authorized operational, financial, and AI usage controls for administrators.
- **Dependencies:** Phases 3–6.
- **Tasks Completed:**
  - Added read-optimizing indexes on `AuditLogModel` and `HumanizationJobModel`.
  - Implemented `/api/v1/admin/overview`, `/api/v1/admin/analytics`, `/api/v1/admin/users`, `/api/v1/admin/users/:userId`, `/api/v1/admin/users/:userId/status`, `/api/v1/admin/jobs`, and `/api/v1/admin/audit-logs` behind `requireAuth` + `requireRole("admin")` + mandatory TOTP MFA, alongside existing `/admin/plans`, `/admin/credits/adjust`, `/admin/payments`, and `/admin/webhook-events`.
  - Built role/MFA-guarded Admin Console in `apps/web` (`AdminLayout`, `/admin`, `/admin/users`, `/admin/plans`, `/admin/payments`, `/admin/jobs`, `/admin/audit-logs`).
- **Tests:** `admin-dashboard.integration.test.ts` (real MongoDB `rs0` RBAC/MFA, analytics accuracy, user suspension + session revocation, audit logs) + Playwright E2E (`e2e/admin.spec.ts`).
- **DoD:** Admins with verified TOTP MFA can monitor platform KPIs/analytics, manage users/plans/credits, inspect payments/webhooks/AI jobs, and audit all mutations. (`AIConfigurations` excluded per Phase 7 scope; monetary AI cost marked unavailable.)

---

## Phase 8 — Notifications and Customer Support (Completed)
- **Objective:** Implement in-app + email notifications and internal text-only support tickets.
- **Dependencies:** Phase 2 (EmailService), Phase 7 (Admin UI).
- **Tasks Completed:**
  - Added `UserModel.notificationPreferences`, `NotificationModel` (with `dedupeKey` & 90-day TTL), `SupportTicketModel`, and `SupportMessageModel`.
  - Extended `email-jobs` and `maintenance-jobs` BullMQ queues, HTML-escaped notification email templates, and worker hooks (`low_credits`, `job_failed`, `plan_expiring` 3-day delayed reminders).
  - Implemented `/api/v1/notifications/*`, `/api/v1/support/*`, and MFA-protected `/api/v1/admin/support/*` with `isInternalNote` exclusion, ticket reopening rules, and `AuditLogModel` entries.
  - Built `/notifications`, `/support`, `/support/:ticketId`, `/admin/support`, `/admin/support/:ticketId`, unread polling badge, and preference toggles in `apps/web`.
- **Tests:** `notifications-support.integration.test.ts` (API & real MongoDB `rs0`), `notification.processor.test.ts` (worker), and Playwright E2E (`e2e/notifications-support.spec.ts`).
- **DoD:** Users receive deduplicated in-app/email notifications, manage preferences, and use text-only support tickets; admins triage and reply with full audit trails.
- **Tasks:**
  - Implement `Notifications`, `SupportTickets`, `SupportMessages` models.
  - Hook notification triggers (welcome, payment, low credits, job failed, support reply).
  - Build `/api/v1/notifications/*`, `/api/v1/support/*`, and `/api/v1/admin/support/*` + User/Admin UIs.
- **Tests:** `isInternalNote` exclusion test (users never see admin internal notes), notification deduplication test, email delivery retry test.
- **DoD:** Users receive notifications and can create/reply to tickets; admins can triage and resolve them.

---

## Phase 9 — Privacy, DPDP Compliance, and Production Readiness (Engineering Verification Pass — External Release Blockers Remain)
- **Objective:** Implement data export, account deletion/anonymization, monitoring, and full production hardening.
- **Dependencies:** Phases 1–8.
- **Stage B Completed:** Added `DeletionRequestModel`, `/api/v1/privacy/export`, `/api/v1/privacy/deletion-request`, and `deletion.processor.ts` (with reservation refund, personal content hard-deletion/scrubbing, PII anonymization, financial/audit preservation, and recovery sweeper). Verified with `privacy.integration.test.ts` and `deletion.processor.test.ts`. Documented in `docs/PHASE_9_STAGE_B_COMPLETION.md`.
- **Stage C Completed:** Implemented SEC-01 (Redis email-job sensitive-data scrubbing & removal), SEC-02 (explicit `TRUST_PROXY` parser rejecting `"true"`/`"*"`), SEC-03 (global IP + admin read/mutation distributed rate limits exempting health/webhooks), SEC-04 (local normalized disposable email domain/subdomain blocking), and SEC-10 (strict production env validation). Documented in `docs/PHASE_9_STAGE_C_COMPLETION.md`.
- **Stage D Completed:** Built `/privacy` (`PrivacyPage`, `privacyApi`, `apiDownloadBlob`) with personal data JSON export download, deletion request status viewer, privacy info, and password + `"DELETE"` confirmation modal with session-revocation redirect. Verified with `apps/web/src/tests/privacy.test.tsx` and `e2e/privacy.spec.ts`. Documented in `docs/PHASE_9_STAGE_D_COMPLETION.md`.
- **Stage E Completed:** Added production multi-stage non-root Dockerfiles (`Dockerfile.web`, `Dockerfile.api`, `Dockerfile.worker`), `.dockerignore`, `nginx.web.conf`, privacy-minimized Sentry monitoring (`apps/api`, `apps/worker`, `apps/web` with unit tests), CI `docker-verify` workflow job, and 20-section `docs/PRODUCTION_RUNBOOK.md`. Documented in `docs/PHASE_9_STAGE_E_COMPLETION.md`.
- **Stage F & Stage F.1 Completed:** Independent verification audit (`docs/PHASE_9_STAGE_F_AUDIT.md`, `docs/PHASE_9_STAGE_F_COMPLETION.md`) followed by Stage F.1 remediation (`docs/PHASE_9_STAGE_F1_AUDIT.md`, `docs/PHASE_9_STAGE_F1_COMPLETION.md`): test-only E2E rate-limit isolation (8/8 Playwright suites passing), complete cursor-batched privacy export (`creditGrants` + retained/scrubbed `inputText`), lease-safe stale `"processing"` deletion recovery, atomic in-flight deletion scrub guard in `humanizer.processor.ts`, persistent `NotificationDedupeModel` (+ BullMQ v5 `jobId` colon sanitization), read-only historical Redis inventory (170 pre-SEC-01 `verify-*` jobs awaiting cleanup approval), and `docs/UNRESOLVED_HUMANIZATION_RETENTION.md` (`BLOCKED BY PRODUCT / PRIVACY DECISION`).
- **Remaining External Blockers:** Live Razorpay Test Dashboard identical-`razorpayEventId` resend (`UAU0F1H91svy1H`), staging backup/restore drill, cloud provisioning (Atlas, Redis, DNS/HTTPS, Sentry DSNs, Live Razorpay), and unresolved commercial/legal/privacy decisions (`UNRES-001`–`UNRES-005`, `UNRES-007`, Privacy Policy & Grievance Officer).
- **Tasks:**
  - Implement `DeletionRequests` model, `/api/v1/privacy/*`, and `deletion.processor.ts` (session revocation + document/job text deletion + PII anonymization).
  - Integrate Sentry in `apps/api`, `apps/worker`, `apps/web`.
  - Complete Playwright E2E suite for all critical user journeys + security regression tests.
  - Finalize production Dockerfiles, CI/CD deploy workflow, MongoDB Atlas backup verification, and health/graceful-shutdown checks.
- **Tests:** Full Vitest + Playwright E2E + security checklist pass (IDOR, CSRF, webhook replay, negative credits, DPDP deletion).
- **DoD:** Production readiness checklist 100% green.


---

## Phase 5 — Razorpay Payment Integration (Completed)
- Added `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` validation in `apps/api/src/config/env.ts`.
- Implemented `RazorpayGateway`, `RazorpayHttpClient`, constant-time signature verification, and webhook deduplication helpers in `packages/integrations`.
- Added `PaymentModel` and `WebhookEventModel` in `packages/database` with unique/partial-unique indexes and immutable `planSnapshot`.
- Implemented centralized ACID `PaymentFulfillmentService`, `PaymentsService`, `PaymentsController`, `/api/v1/payments/*`, raw-body webhook route, and admin MFA-protected `/api/v1/admin/payments*` + `/api/v1/admin/webhook-events`.
- Integrated Razorpay Checkout (`usePlanCheckout`, `PricingPage`, `BillingPage`, payment history table) in `apps/web`.
- Verified with unit tests (`packages/integrations`), real MongoDB `rs0` integration tests (`apps/api/src/tests/payments.integration.test.ts`), and Playwright E2E tests (`e2e/payments.spec.ts`).
- **ADR-014 (Approved — Option A):** Implemented per-grant credit accounting (`CreditGrantModel`), FEFO consumption ordering, per-grant expiration, and exact per-grant reservation/refund tracking in `CreditsService`.
