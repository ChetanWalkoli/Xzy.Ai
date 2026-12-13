# xzy.ai — Post-Stage B Final Release Gap Audit

**Audit Date:** 2026-12-13 (Updated after Stage G & Stage H remediation)  
**Repository:** `C:\Users\Chetan\OneDrive\Desktop\XZY` (Branch: `main`, base commit `5621909` + Stage G & Stage H remediation changes)  
**Audit Mode:** Post-Stage H status update reflecting verified remediation of `CODE-01`–`CODE-04` (`docs/PHASE_10_STAGE_G_COMPLETION.md`) and all 27 production dependency advisories (`docs/PHASE_11_DEPENDENCY_SECURITY_COMPLETION.md`).

---

## Executive Verdicts

| Dimension | Verdict | Rationale |
|---|---|---|
| **Engineering Readiness** | **`ENGINEERING READY`** | All core platform phases (0–9, Stage F.1, Frontend Redesign, Auth Stage B), all four Stage G remediation items (`CODE-01`–`CODE-04`), and Stage H production dependency security remediation (`mongoose@9.13.4`/`mongodb@7.9.1`, `nodemailer@10.6.6`, `zod@4.6.7`, `@google/genai@3.9.0`; `pnpm audit --prod` = **0 known vulnerabilities**) are complete and verified (`32/32` Vitest files / `120/120` tests, `8/8` Playwright E2E suites, production Docker builds). |
| **Production-Launch Readiness** | **`NOT READY` (BLOCKED)** | Launch remains blocked by unprovisioned cloud infrastructure (MongoDB Atlas, TLS Redis `noeviction`, HTTPS hosting/DNS, Sentry DSNs, transactional email vendor), unexecuted manual verifications (live Razorpay identical-`eventId` resend for `UAU0F1H91svy1H`, Atlas backup/PITR restore drill, local Redis pre-SEC-01 cleanup), unresolved business/legal decisions (`UNRES-001`–`UNRES-005`, `UNRES-007`), and missing published Privacy Policy, Terms of Service, and DPDP Grievance Officer pages. |

---

## 1. Completed and Verified Engineering Work

| Item | Status | Evidence from Repository | File / Doc References | Required Next Action | Action Type |
|---|---|---|---|---|---|
| **Monorepo, Modular Monolith & Shared Packages** | **PASS** | `apps/api`, `apps/worker`, `apps/web` sharing `packages/*`; `pnpm build`, `typecheck`, `lint` pass cleanly (exit `0`). | `docs/ARCHITECTURE.md`, `docs/DECISIONS.md` (`ADR-001`), `package.json` | None. | None |
| **Authentication, Sessions, CSRF, Origin & Admin TOTP MFA** | **PASS** | Argon2id hashing, SHA-256 opaque sessions, `HttpOnly` cookie, constant-time CSRF, strict origin allowlist, mandatory admin TOTP MFA, disposable email blocking (`SEC-04`), and trusted proxy parsing (`SEC-02`). | `apps/api/src/modules/auth/`, `apps/api/src/middleware/csrf.ts`, `apps/api/src/config/env.ts:22-65`, `apps/api/src/tests/auth.integration.test.ts` | None. | None |
| **Plans, Credit Wallet, Append-Only Ledger & Approved ADR-014 (Option A)** | **PASS** | Per-grant `CreditGrantModel`, FEFO consumption, atomic supersession preserving unused prior credits until original expiry, per-grant reservation/finalization/refund, and idempotent legacy backfill script (`backfill-credit-grants.ts`). | `docs/DECISIONS.md:88-94`, `docs/PHASE_5_RELEASE_READINESS.md:24-45`, `apps/api/src/modules/credits/credits.service.ts`, `apps/api/src/tests/adr014-supersede.integration.test.ts`, `apps/api/src/tests/credit-accounting-audit.integration.test.ts` | Run dry-run then `--execute --allow-production` only if migrating legacy pre-grant wallets in production. | Manual Action (if applicable) |
| **AI Humanizer Pipeline & Transactional Outbox (`ADR-011`)** | **PASS** | BullMQ `humanizer-jobs`, outbox relay, stale job recovery + automatic credit refund, Gemini provider error mapping, output validation, Phase 4.1 quality improvements, and in-flight deletion race guard. | `packages/ai/`, `apps/worker/src/processors/humanizer.processor.ts`, `apps/api/src/tests/humanizations.integration.test.ts`, `apps/worker/src/tests/humanizer.processor.test.ts` | None (pending `UNRES-005` for active-account text retention). | None |
| **User Dashboard, Documents, Notifications, Support & Admin Console** | **PASS** | Overview, saved documents CRUD, persistent `NotificationDedupeModel` (Stage F.1), BullMQ delayed 3-day `plan_expiring` reminders, support ticket lifecycle with internal-note isolation, MFA-protected admin analytics/users/plans/payments/jobs/audit logs. | `docs/PHASE_6_COMPLETION.md`, `docs/PHASE_7_COMPLETION.md`, `docs/PHASE_8_COMPLETION.md`, `docs/PHASE_9_STAGE_F1_COMPLETION.md`, `apps/api/src/tests/admin-dashboard.integration.test.ts`, `apps/api/src/tests/notifications-support.integration.test.ts` | None. | None |
| **DPDP Data Export & Account Deletion Engine** | **PASS** | Cursor-batched `PrivacyService.exportUserData()` (includes `creditGrants`, retained/scrubbed `inputText`, `exportMetadata`), password + `"DELETE"` verification, immediate session revocation, lease-based stale-processing recovery in `deletion.processor.ts`, PII anonymization, financial/audit preservation, and `/privacy` UI. | `apps/api/src/modules/privacy/privacy.service.ts`, `apps/worker/src/processors/deletion.processor.ts:33-250`, `apps/web/src/features/privacy/PrivacyPage.tsx`, `apps/api/src/tests/privacy.integration.test.ts`, `apps/worker/src/tests/deletion.processor.test.ts`, `e2e/privacy.spec.ts` | Add active-account humanization text TTL only after `UNRES-005` approval. | Legal & Business Decision → Coding |
| **SEC-01 Redis Email-Job Token Hygiene (Code)** | **PASS** | `removeOnComplete: true` and sensitive token scrubbing on completion/failure; BullMQ v5 colon-safe job IDs verified. | `packages/queues/src/index.ts`, `apps/worker/src/tests/email.sec01.test.ts`, `packages/queues/src/tests/queues.test.ts` | Clean 170 historical pre-SEC-01 local dev Redis keys (see Section 4). | Manual Action |
| **API Global & Admin Rate Limiting (`SEC-03`) & E2E Isolation** | **PASS** | Distributed Redis rate limiting (`120 req/min` global, admin read/mutation limits, auth limits), fail-fast `E2E_TEST_MODE` guard outside `NODE_ENV=test`, and isolated Playwright ports `4010`/`5174` (8/8 E2E PASS). | `apps/api/src/middleware/rate-limit.ts`, `apps/api/src/config/env.ts:136-149`, `apps/api/src/tests/security-hardening.integration.test.ts`, `playwright.config.ts` | None. | None |
| **Production Multi-Stage Dockerfiles & Sentry Code Wiring** | **PASS** | Non-root `Dockerfile.web` (`uid=101`), `Dockerfile.api` (`uid=1000`), `Dockerfile.worker` (`uid=1000`), live healthchecks, graceful `SIGTERM` exit `0`, and Sentry v11 privacy/PII scrubbing verified locally and in CI Docker build job. | `infrastructure/docker/Dockerfile.web`, `Dockerfile.api`, `Dockerfile.worker`, `infrastructure/docker/nginx.web.conf`, `apps/*/src/**/sentry.ts`, `docs/PHASE_9_STAGE_F1_COMPLETION.md:73-80` | Provision real Sentry DSNs and verify live staging ingestion. | External Account Setup + Manual Action |
| **Frontend Editorial Redesign & Auth Split-Screen Redesign (Stage B)** | **PASS** | Warm Paper/Evening Desk tokens, `Newsreader`/`Instrument Sans`/`IBM Plex Mono`, 0 missing SCSS classes across 43 TSX files, landing page at `/`, split-screen `/login` & `/register` with CSS grid, kinetic headline + terracotta cursor, `prefers-reduced-motion`, Light/Dark parity, 8/8 Playwright E2E pass, 10/10 Stage B screenshots verified (`0` overflow). | `docs/PHASE_2_FRONTEND_REDESIGN.md`, `docs/AUTH_DESIGN_STAGE_B_COMPLETION.md`, `apps/web/src/features/auth/AuthSplitLayout.tsx`, `AuthSplitLayout.module.scss` | None. | None |

---

## 2. Completed Work Requiring External Verification

| Item | Status | Evidence from Repository | File / Doc References | Required Next Action | Action Type |
|---|---|---|---|---|---|
| **Razorpay Identical-`razorpayEventId` Webhook Deduplication (Live)** | **PENDING** | Code enforces unique index `{ provider: 1, razorpayEventId: 1 }` and `deriveWebhookDedupeId(rawBody, headerEventId)`. Automated test passes, and live cross-event (`payment.captured` + `order.paid` on `order_UAU02hX1i6kr9n`) passed, **but resending the exact same `razorpayEventId` from Razorpay Test Dashboard was never executed**. | `apps/api/src/modules/payments/payments.service.ts:251-269`, `packages/integrations/src/razorpay.ts:78-82`, `packages/database/src/models/webhook-event.model.ts:41`, `docs/PHASE_5_RELEASE_READINESS.md:60`, `docs/PHASE_9_STAGE_F_COMPLETION.md:107-112` | Resend processed Test Mode event `UAU0F1H91svy1H` from Razorpay Test Dashboard to `ngrok` and confirm HTTP `200`, `duplicate: true`, and unchanged DB counts/wallet. | Manual Action |
| **Backup & Point-in-Time Recovery (PITR) Restore Drill** | **PENDING** | Comprehensive backup, PITR, validation, and DR procedures are documented in the runbook, **but no real MongoDB Atlas backup or restore drill has ever been executed**. | `docs/PRODUCTION_RUNBOOK.md:232-254`, `docs/PHASE_9_STAGE_F_COMPLETION.md:46-47, 115` | Provision MongoDB Atlas staging cluster, trigger snapshot/PITR restore to an isolated cluster, and verify `CreditGrant` & wallet invariants post-restore. | External Account Setup + Manual Action |
| **Live Sentry Event Ingestion & Server-Side Scrubbing** | **PENDING** | Unit tests verify `beforeSend`/`beforeBreadcrumb` and `dataCollection` flags, but no live Sentry DSN has been tested end-to-end. | `apps/api/src/utils/sentry.ts`, `apps/worker/src/utils/sentry.ts`, `apps/web/src/lib/sentry.ts`, `docs/PRODUCTION_RUNBOOK.md:190-204` | Configure staging DSNs (`xzy-web`, `xzy-api`, `xzy-worker`), trigger test exception, and inspect Sentry UI to confirm zero PII/tokens/user text. | External Account Setup + Manual Action |
| **Production Email Deliverability (SPF/DKIM/DMARC)** | **PENDING** | Worker SMTP delivery verified locally against Mailpit only; real external SMTP deliverability unverified. | `apps/worker/src/config/env.ts:14-23`, `docs/PRODUCTION_RUNBOOK.md:165-174` | Select vendor (`UNRES-007`), configure SPF/DKIM/DMARC DNS records, and verify inbox delivery for verification/reset/billing emails. | External Account Setup + Manual Action |
| **Gemini Paid Production Tier Governance** | **PENDING** | Security policy requires paid Gemini API tier so prompts are not used for model training; cannot be verified from repository code. | `docs/SECURITY.md:87`, `docs/PHASE_9_GAP_ANALYSIS.md:52`, `docs/UNRESOLVED_HUMANIZATION_RETENTION.md:20` | Verify Google Cloud / Gemini billing account is on a paid non-training tier before live traffic. | External Account Setup |
| **Live Production Proxy `TRUST_PROXY` & Rate-Limit IP Check** | **PENDING** | `parseTrustProxy` and distributed Redis limiter verified in integration tests, but real cloud edge/LB hop count (`TRUST_PROXY=1` or `2`) must be verified on staging. | `apps/api/src/config/env.ts:22-65`, `docs/PRODUCTION_RUNBOOK.md:152-161` | Deploy behind staging reverse proxy and confirm `AuditLogModel.ipAddress` and rate limits reflect real client IP and reject spoofed `X-Forwarded-For`. | Manual Action |

---

## 3. Unresolved Product Decisions

All unresolved entries in `docs/DECISIONS.md` and `docs/UNRESOLVED_HUMANIZATION_RETENTION.md` remain explicitly unapproved:

| ID | Decision | Status | Evidence & Impact | File References | Required Next Action | Action Type |
|---|---|---|---|---|---|---|
| **`UNRES-001`** | **Final Commercial Plan Pricing & Credit Allowances** | **BLOCKED** | Current seed plans hold placeholder dev pricing (`Free`, `Pro ₹299`, `Business ₹999`). Directly impacts Razorpay order amounts and public `/pricing` copy. | `docs/DECISIONS.md:80`, `docs/PHASE_5_RELEASE_READINESS.md:106` | Approve final INR (and optional USD) prices, word limits, and 30-day credit counts; update seed/admin plans. | Legal & Business Decision + Manual Action |
| **`UNRES-002`** | **GST Treatment & Invoicing** | **BLOCKED** | Undecided whether prices are GST-inclusive (18% extracted) or GST-exclusive at checkout, and whether Razorpay receipts or custom GSTIN PDF invoices are required. | `docs/DECISIONS.md:81`, `docs/PHASE_9_GAP_ANALYSIS.md:102, 109` | Confirm GST model with accountant/legal; implement checkout tax breakdown / invoice generation if GST-exclusive or custom GSTIN invoices are required. | Legal & Business Decision (+ Coding if needed) |
| **`UNRES-003`** | **Monthly Plan Credit Rollover Policy** | **PENDING** | Defaults to `CREDIT_ROLLOVER_ENABLED=false`; ADR-014 Option A preserves superseded plan grants until original expiry without extending them. | `docs/DECISIONS.md:82`, `apps/api/src/config/env.ts:94-97` | Formally confirm `CREDIT_ROLLOVER_ENABLED=false` as launch policy and reflect in Terms/Pricing FAQ. | Legal & Business Decision |
| **`UNRES-004`** | **Refund Policy & Credit Clawback** | **BLOCKED** | Webhooks record `REFUNDED`/`PARTIALLY_REFUNDED` status and `refundedAmountInPaise`, **but live admin refund initiation and credit clawback / plan deactivation rules are intentionally unimplemented**. | `docs/DECISIONS.md:83`, `docs/PHASE_5_RELEASE_READINESS.md:85`, `apps/api/src/modules/payments/payment-fulfillment.service.ts:244-310` | Approve refund eligibility window and credit clawback policy; implement refund/clawback logic if automated clawback is required. | Legal & Business Decision (+ Coding if needed) |
| **`UNRES-005`** | **Statutory Retention & Active-Account Humanization Text Retention** | **BLOCKED** | (1) Statutory retention duration for anonymized `payments`, `creditLedger`, `auditLogs`, `deletionRequests` (e.g., 8 years Indian tax law) is unapproved. (2) Active-account `humanizationJobs.inputText` and `humanizationResults.humanizedText` are currently retained indefinitely (`expiresAt` unset). | `docs/DECISIONS.md:84`, `docs/UNRESOLVED_HUMANIZATION_RETENTION.md:1-69`, `docs/PHASE_9_STAGE_F1_AUDIT.md:25-36` | Approve Option A (recommended: scrub job/result text after `N` days, keep metadata & saved documents), Option B, or Option C; implement `HUMANIZATION_TEXT_RETENTION_DAYS` if Option A/B chosen. | Legal & Business Decision → Coding |
| **`UNRES-007`** | **Production Transactional Email Vendor** | **BLOCKED** | Local Mailpit SMTP only; production provider (Resend, AWS SES, or Postmark) not chosen. | `docs/DECISIONS.md:85`, `docs/PRODUCTION_RUNBOOK.md:165-174` | Select vendor, provision account, verify sending domain (SPF/DKIM/DMARC), and inject SMTP credentials into worker. | External Account Setup |

---

## 4. Manual Testing Requirements

| # | Test / Drill | Status | Exact Evidence & Procedure | References | Action Type |
|---|---|---|---|---|---|
| **M-01** | **Live Razorpay Test Dashboard Identical-`razorpayEventId` Webhook Resend** | **PENDING** | Start local API/worker + `ngrok` pointed to `/api/v1/webhooks/razorpay`. Record current `xzy_ai` counts for event `UAU0F1H91svy1H` (`payment.captured`). Click **Resend** on `UAU0F1H91svy1H` in Razorpay Test Dashboard. Verify HTTP `200`, `{ received: true, duplicate: true, status: "IGNORED" }`, `webhookEvents` count stays `1`, and no duplicate `UserPlan`, `CreditGrant`, or `CreditLedger` row is created. | `docs/PHASE_9_STAGE_F_COMPLETION.md:107-112`, `apps/api/src/modules/payments/payments.service.ts:251-269` | Manual Action |
| **M-02** | **Local Dev Redis Pre-SEC-01 Cleanup Approval & Execution** | **PENDING** | Local `xzy-redis` retains `170` historical completed `verify-*` jobs (`2026-12-08` to `2026-12-11`, expired >24h tokens) from before Stage C SEC-01. Execute the targeted PowerShell removal script (non-destructive; leaves active/other keys untouched) once approved. *(Production will start on a clean managed Redis instance.)* | `docs/PHASE_9_STAGE_F1_AUDIT.md:91-116` | Manual Action |
| **M-03** | **Staging MongoDB Atlas Backup & PITR Restore Drill** | **PENDING** | Take snapshot / enable PITR on staging Atlas cluster, restore to an isolated cluster, run read-only `CreditGrant` accounting invariant verification, and record measured RTO/RPO. | `docs/PRODUCTION_RUNBOOK.md:232-254` | Manual Action + External Account Setup |
| **M-04** | **Staging Razorpay `payment.authorized` → `payment.captured` Flow** | **PENDING** | After fixing `BUG-01` (Section 7), verify a real authorized-then-captured payment does **not** emit a false `"Payment failed"` notification/email and fulfills cleanly on capture. | `apps/api/src/modules/payments/payment-fulfillment.service.ts:166-201` | Coding → Manual Action |
| **M-05** | **Staging End-to-End Smoke Test (HTTPS + Custom Domain + Real SMTP + Live Gemini + Sentry)** | **PENDING** | Verify full signup → real inbox email verification → humanization with paid Gemini tier → Razorpay checkout/webhook → DPDP export/deletion → Sentry error scrubbing → admin TOTP MFA enrollment on staging. | `docs/PRODUCTION_RUNBOOK.md:317-327` | Manual Action |

---

## 5. Legal and Compliance Requirements

| Item | Status | Evidence from Repository | File / Doc References | Required Next Action | Action Type |
|---|---|---|---|---|---|
| **Published Privacy Policy Page (`/privacy-policy`)** | **BLOCKED** | `PrivacyPage.tsx:318-320` literally says *"The published Privacy Policy will be available on the xzy.ai website prior to commercial launch."* No public route exists in `App.tsx`. | `apps/web/src/features/privacy/PrivacyPage.tsx:316-322`, `apps/web/src/app/App.tsx` | Finalize DPDP-compliant Privacy Policy with legal counsel and publish at `/privacy-policy`, linked from `/register`, `/privacy`, and footer. | Legal & Business Decision + Coding |
| **Published Terms of Service & Refund Policy Pages (`/terms`, `/refund-policy`)** | **BLOCKED** | `RegisterPage.tsx:222` collects consent (`I accept the Terms of Service and Privacy Policy.`) as unlinked plain text; no `/terms` or `/refund-policy` routes exist in `App.tsx`. | `apps/web/src/features/auth/pages/RegisterPage.tsx:214-224`, `apps/web/src/app/App.tsx` | Finalize Terms of Service & Refund Policy (`UNRES-004`), publish routes, and link them directly from registration consent and marketing/auth footers. | Legal & Business Decision + Coding |
| **DPDP Grievance Officer Contact Details** | **BLOCKED** | Required under India's Digital Personal Data Protection (DPDP) Act; absent from `PrivacyPage.tsx`, `HomePage.tsx`, and docs. | `docs/PHASE_9_GAP_ANALYSIS.md:114`, `docs/PHASE_9_STAGE_F_COMPLETION.md:130` | Appoint Grievance Officer, publish name/email/redressal timeline on `/privacy` and `/privacy-policy`. | Legal & Business Decision + Coding |
| **Data Processor Disclosure (Gemini & Razorpay)** | **PENDING** | Inventory accurately maps personal text sent to Google Gemini and order metadata sent to Razorpay, but user-facing Privacy Policy disclosure and paid Gemini non-training tier verification remain pending. | `docs/PHASE_9_GAP_ANALYSIS.md:17-18, 52`, `docs/UNRESOLVED_HUMANIZATION_RETENTION.md:20` | Disclose Gemini and Razorpay processing in Privacy Policy and verify commercial DPA/terms. | Legal & Business Decision |
| **Statutory Retention & Backup Rotation Alignment (`UNRES-005`)** | **BLOCKED** | Anonymized financial/audit records are retained indefinitely without a legally approved retention schedule; backup rotation alignment for deleted personal content is documented as a safeguard requirement only. | `docs/PRODUCTION_RUNBOOK.md:237-241`, `docs/UNRESOLVED_HUMANIZATION_RETENTION.md` | Legal sign-off on retention duration for financial/audit records, active humanization text, and backup rotation period. | Legal & Business Decision |

---

## 6. Production Infrastructure Requirements

| Component | Status | Evidence from Repository | File / Doc References | Required Next Action | Action Type |
|---|---|---|---|---|---|
| **MongoDB Atlas (M10+ 3-Node Replica Set + TLS + PITR Backups)** | **BLOCKED** | Only local `docker-compose.yml` single-node `rs0` (`127.0.0.1:27018`) exists; no cloud cluster provisioned. | `docker-compose.yml`, `docs/PRODUCTION_RUNBOOK.md:81-90` | Provision Atlas M10+ replica set, private VPC/IP allowlist, least-privilege DB user, Continuous Backup/PITR, and run `seed:plans` after `UNRES-001`. | External Account Setup |
| **Managed Redis 7+ (TLS `rediss://`, Auth, `noeviction`, HA/AOF)** | **BLOCKED** | Only local `xzy-redis` (`127.0.0.1:6380`) exists. | `docker-compose.yml`, `docs/PRODUCTION_RUNBOOK.md:93-101` | Provision managed TLS Redis with password/ACL and **`maxmemory-policy noeviction`** so BullMQ queues/delayed reminders are never evicted. | External Account Setup |
| **Container Hosting & CD Pipeline (`web`, `api`, `worker`)** | **BLOCKED** | Production Dockerfiles exist and build cleanly in CI (`ci.yml:63-91`), **but no hosting platform, container registry publish job, or staging/production CD workflow exists**. | `infrastructure/docker/Dockerfile.*`, `.github/workflows/ci.yml` | Provision hosting for 3 containers (`web`, `api` 2+ replicas, `worker` 1+ replica with `stop_grace_period >= 30s`), configure immutable SHA tagging, and add gated deployment workflow. | External Account Setup + Coding (CD workflow) |
| **Domain, DNS, HTTPS/TLS Termination & HSTS** | **BLOCKED** | No production domain, TLS certificate, or edge reverse proxy configured yet. | `docs/PRODUCTION_RUNBOOK.md:140-161` | Register/configure production domain, TLS 1.2+/1.3 proxy, HSTS, raw-body passthrough for `/api/v1/webhooks/razorpay`, and exact `TRUST_PROXY` hop count. | External Account Setup |
| **Production Secrets Manager & Runtime Env Vars** | **BLOCKED** | `.env.example` contains local defaults only; API fails fast on weak/local production values, while worker env validation needs tightening (`ENG-03`). | `.env.example`, `apps/api/src/config/env.ts:144-199`, `apps/worker/src/config/env.ts:48-54`, `docs/PRODUCTION_RUNBOOK.md:27-78` | Generate unique 64-hex `MFA_ENCRYPTION_KEY`, configure `COOKIE_SECURE=true`, HTTPS `WEB_BASE_URL`/`ALLOWED_ORIGINS`, `GEMINI_API_KEY`, Razorpay Live keys, SMTP credentials, and Sentry DSNs in platform secret manager. | External Account Setup |
| **Production Transactional Email Provider (`UNRES-007`)** | **BLOCKED** | Only local Mailpit configured. | `docs/PRODUCTION_RUNBOOK.md:165-174` | Provision Resend/SES/Postmark, configure SPF/DKIM/DMARC, inject `SMTP_*` env vars into `apps/worker`. | External Account Setup |
| **Sentry Projects, Centralized Logging & Alerting** | **BLOCKED** | SDK wired in code (`opt-in` via DSN), but no Sentry projects, log drains, or alert rules provisioned. | `docs/PRODUCTION_RUNBOOK.md:190-229` | Create Sentry projects (`xzy-web`, `xzy-api`, `xzy-worker`), configure server-side data scrubbing, attach log drain, and set SEV-1/SEV-2 alerts. | External Account Setup |
| **Razorpay Live Mode Account, KYC & Live Webhook** | **BLOCKED** | Only Test Mode (`rzp_test_*`) configured locally. | `docs/PRODUCTION_RUNBOOK.md:177-187` | Complete Razorpay Live activation, register `https://<api-domain>/api/v1/webhooks/razorpay` for `payment.captured`, `payment.failed`, `order.paid`, `refund.created`, `refund.processed`, and store live secrets. | External Account Setup |
| **Production Admin Bootstrap & Mandatory MFA (`ADR-010`)** | **PENDING** | `bootstrap-admin` script exists; production admin not yet created. | `docs/PRODUCTION_RUNBOOK.md:123-124` | Run `bootstrap-admin` once on production and immediately enroll TOTP MFA + securely store recovery codes. | Manual Action |

---

## 7. Remaining Code Changes Identified by This Audit

Direct source-code inspection uncovered **five concrete code items** (3 targeted engineering fixes + 2 policy-dependent code items):

| ID | Finding | Severity | Status | Evidence (Exact File & Lines) | Required Next Action | Action Type |
|---|---|---|---|---|---|---|
| **CODE-01** *(Resolved in Stage G)* | **`recordAuthorizedPayment()` falsely emits `"Payment failed"` notification & email** | **High** | **PASS (Fixed & Verified)** | Removed copy-pasted failure notification block in `apps/api/src/modules/payments/payment-fulfillment.service.ts:166-184`; verified by regression test in `apps/api/src/tests/payments.integration.test.ts` asserting `0` failure notifications/emails on `payment.authorized`, clean fulfillment on `payment.captured`, and preserved failure alerts on `payment.failed`. | Complete live staging verification (`M-04`). | Manual Action |
| **CODE-02** *(Resolved in Stage G)* | **Razorpay retry of a `FAILED` webhook event is silently ignored as duplicate** | **Medium** | **PASS (Fixed & Verified)** | Added lease/retry metadata (`attemptCount`, `processingOwner`, `leaseExpiresAt`, `lastAttemptAt`, `failureType`) in `packages/database/src/models/webhook-event.model.ts` and atomic create-or-reclaim lease handling + permanent vs. transient failure classification in `apps/api/src/modules/payments/payments.service.ts`; verified by 4 new MongoDB `rs0` integration tests covering transient retry, concurrent `Promise.all` deliveries, stale lease recovery, permanent non-retryable failures, and refund webhook retry. | Execute live Test Dashboard resend (`M-01`). | Manual Action |
| **CODE-03** *(Resolved in Stage G)* | **Worker production env validation does not reject localhost DB/Redis or Mailpit SMTP** | **Medium** | **PASS (Fixed & Verified)** | Hardened `loadWorkerEnv()` in `apps/worker/src/config/env.ts` to reject localhost/loopback `MONGODB_URI`, `REDIS_URL`, `SMTP_HOST`, Mailpit port `1025`, `SMTP_SECURE=false`, and missing `SMTP_USER`/`SMTP_PASS` in `NODE_ENV=production`; aligned `docs/PRODUCTION_RUNBOOK.md` (removed unused `WEB_BASE_URL`); verified by 6 unit tests in `apps/worker/src/tests/env.test.ts` and Docker container fail-fast run. | Inject real production credentials at deployment. | External Account Setup |
| **CODE-04** *(Resolved in Stage G & Stage H)* | **CI lacks `pnpm audit` and Redis service for full Redis-backed CI tests** | **Low–Medium** | **PASS (CI Wired & Audit Clean)** | Updated `.github/workflows/ci.yml` to boot `redis` alongside `mongo` (`rs0`) with `PONG` readiness check during `validate`, and added dedicated `security-audit` job running `pnpm audit --prod --audit-level=high`. Stage H upgraded `mongoose@9.13.4` (`mongodb@7.9.1`), `nodemailer@10.6.6`, `zod@4.6.7`, and `@google/genai@3.9.0`; both `pnpm audit --prod --audit-level=high` and `pnpm audit --prod` now exit `0` with `No known vulnerabilities found`. | None. | None |
| **CODE-05** *(Policy-Dependent)* | **Public legal routes (`/privacy-policy`, `/terms`, `/refund-policy`), active humanization retention TTL, & GST/refund clawback** | **High (Launch)** | **BLOCKED BY EXTERNAL DECISION** | `apps/web/src/app/App.tsx`, `apps/web/src/features/auth/pages/RegisterPage.tsx:222`, `apps/web/src/features/privacy/PrivacyPage.tsx:318-320`, `docs/UNRESOLVED_HUMANIZATION_RETENTION.md` | Implement only after legal/business sign-off on `UNRES-001`, `UNRES-002`, `UNRES-004`, `UNRES-005`, Privacy Policy, Terms, and Grievance Officer details. | Legal & Business Decision → Coding |

*(Non-blocking optimization noted previously: `apps/web` single JS chunk is `1,010 kB` / `299 kB` gzipped; optional `React.lazy()` code-splitting for Admin routes can reduce initial public bundle size.)*

---

## 8. Risks and Dependencies

1. **False Payment Failure Emails (`CODE-01`):** High user-trust and support-load risk if Razorpay fires `payment.authorized` webhooks prior to `payment.captured` in production before `recordAuthorizedPayment()` is fixed.
2. **Dropped Retries After Transient Webhook Failures (`CODE-02`):** Transient MongoDB errors during `refund.processed` webhook handling would mark the event `FAILED` and cause subsequent Razorpay retries of the same `eventId` to return `200 IGNORED`, requiring manual admin reconciliation.
3. **Misconfigured Worker Booting Against Mailpit/Localhost (`CODE-03`):** Without production fail-fast guards in `apps/worker/src/config/env.ts`, a missing `SMTP_HOST` secret in production silently defaults to `127.0.0.1:1025` instead of halting container startup.
4. **Indefinite Active-Account Text Retention (`UNRES-005`):** Increases DPDP data-minimization exposure and MongoDB Atlas storage growth until retention window is approved and implemented.
5. **Unverified Live Backup/Restore & Redis Eviction Policy:** Deploying managed Redis without `noeviction` risks silent BullMQ job/schedule loss; launching without a tested Atlas PITR restore leaves RTO/RPO unverified.
6. **Legal Launch Exposure:** Collecting Terms/Privacy consent at `/register` without published, clickable Terms of Service, Privacy Policy, and DPDP Grievance Officer details creates direct compliance exposure in India.
7. **Default `GEMINI_MODEL` Verification:** `.env.example:48` and `apps/worker/src/config/env.ts:25` default to `gemini-3.5-flash-lite`; verify the exact live model ID supported by the production `GEMINI_API_KEY` before go-live.

---

## 9. Recommended Execution Order

1. **Step 1 — Targeted Engineering Remediation (Coding, ~half-day):**
   - Fix `CODE-01` (`recordAuthorizedPayment` false failure notification) + regression test.
   - Fix `CODE-02` (allow Razorpay retry reclamation for `FAILED` webhook events) + regression test.
   - Fix `CODE-03` (`loadWorkerEnv` production fail-fast checks for localhost DB/Redis/SMTP + runbook alignment) + unit test.
   - Add `CODE-04` (`pnpm audit --prod` in `.github/workflows/ci.yml`).
   - Re-run `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm exec playwright test --reporter=list`.
2. **Step 2 — Local Manual Cleanup & Razorpay Test Mode Closure (Manual Action):**
   - Approve & run targeted cleanup of the `170` historical pre-SEC-01 local Redis `verify-*` keys (`M-02`).
   - Execute live Razorpay Test Dashboard resend of event `UAU0F1H91svy1H` (`M-01`) and verify `payment.authorized` → `payment.captured` flow (`M-04`).
3. **Step 3 — Stakeholder Business & Legal Sign-Off (Legal & Business Decision):**
   - Resolve `UNRES-001` (pricing), `UNRES-002` (GST/invoicing), `UNRES-003` (credit rollover), `UNRES-004` (refund/clawback), `UNRES-005` (statutory & active humanization text retention), `UNRES-007` (email provider), Privacy Policy, Terms of Service, and DPDP Grievance Officer details.
4. **Step 4 — Policy-Driven Engineering Implementation (Coding):**
   - Publish `/privacy-policy`, `/terms`, `/refund-policy`, Grievance Officer details, and link them from `/register`, `/privacy`, and footers (`CODE-05`).
   - Implement approved `UNRES-005` retention (`HUMANIZATION_TEXT_RETENTION_DAYS`), any required `UNRES-002` GST invoicing changes, and any required `UNRES-004` refund/clawback workflows.
5. **Step 5 — Staging Cloud Provisioning & Operational Drills (External Setup + Manual Action):**
   - Provision staging MongoDB Atlas (M10+ replica set + PITR), TLS Redis (`noeviction`), container host (`web`, `api`, `worker`), HTTPS reverse proxy (`TRUST_PROXY`), transactional email provider (SPF/DKIM/DMARC), paid Gemini API key, and Sentry DSNs.
   - Execute Atlas backup/PITR restore drill (`M-03`), live Sentry scrubbing check, and full staging E2E smoke test (`M-05`).
6. **Step 6 — Production Cutover:**
   - Provision production secrets, Razorpay Live keys + live webhook endpoint, seed final approved plans (`UNRES-001`), bootstrap production admin + enroll mandatory TOTP MFA (`ADR-010`), verify health/heartbeat probes, and open traffic.

---

## 10. Consolidated Production Release Blockers

| Priority | Blocker | Status | Owner / Type |
|---|---|---|---|
| **P0** | **`CODE-01`:** `recordAuthorizedPayment()` falsely emits `"Payment failed"` notification & email. | **PASS (Resolved in Stage G)** | Coding (Complete) |
| **P0** | **`UNRES-001`, `UNRES-002`, `UNRES-004`, `UNRES-005`:** Unresolved pricing, GST/invoicing, refund/clawback, and statutory + humanization text retention policies. | **BLOCKED** | Legal & Business Decision → Coding |
| **P0** | **Published Legal Pages & DPDP Grievance Officer:** Missing `/privacy-policy`, `/terms`, `/refund-policy`, clickable registration consent links, and Grievance Officer contact details. | **BLOCKED** | Legal & Business Decision + Coding |
| **P0** | **Production Infrastructure Unprovisioned:** MongoDB Atlas (with PITR), TLS Redis (`noeviction`), container hosting + CD, domain/HTTPS/HSTS, production email vendor (`UNRES-007` + SPF/DKIM/DMARC), paid Gemini tier, Sentry DSNs, and Razorpay Live credentials/webhooks. | **BLOCKED** | External Account Setup |
| **P1** | **`CODE-02` & `CODE-03`:** Webhook `FAILED`-retry handling and worker production localhost/Mailpit fail-fast guards. | **PASS (Resolved in Stage G)** | Coding (Complete) |
| **P1** | **Upstream Production Dependency Advisories (`pnpm audit --prod`):** All 27 advisories (`1 critical`, `7 high`, `18 moderate`, `1 low`) resolved in Stage H (`mongoose@9.13.4`/`mongodb@7.9.1`, `nodemailer@10.6.6`, `zod@4.6.7`, `@google/genai@3.9.0`). | **PASS (Resolved in Stage H)** | Coding (Complete) |
| **P1** | **Unexecuted Manual Verifications:** Live Razorpay Test Dashboard identical-`eventId` resend (`UAU0F1H91svy1H`), staging Atlas backup/PITR restore drill, and live Sentry PII scrubbing verification. | **PENDING** | Manual Action |
| **P2** | **CI & Local Hygiene:** `CODE-04` CI Redis + `pnpm audit` added (**PASS**); execute approved cleanup of 170 historical local Redis `verify-*` jobs (`M-02`, **PENDING**). | **PARTIAL (`M-02` PENDING)** | Manual Action |

---

## Final Summary Verdict

- **Engineering Readiness:** **`ENGINEERING READY`** — All Stage G engineering fixes (`CODE-01`–`CODE-04`) and Stage H production dependency security upgrades (`pnpm audit --prod` = `0` known vulnerabilities) have been completed and verified (`32/32` Vitest files / `120/120` tests, `8/8` Playwright E2E suites, production Docker builds; see `docs/PHASE_10_STAGE_G_COMPLETION.md` and `docs/PHASE_11_DEPENDENCY_SECURITY_COMPLETION.md`).
- **Production-Launch Readiness:** **`NOT READY`** — Launch remains blocked by unresolved commercial/legal decisions (`UNRES-001`–`UNRES-005`, `UNRES-007`), missing public legal/DPDP pages, unexecuted manual Razorpay resend and Atlas PITR restore drills, and unprovisioned production cloud infrastructure.
