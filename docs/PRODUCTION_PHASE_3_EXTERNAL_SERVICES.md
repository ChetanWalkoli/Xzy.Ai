# xzy.ai — Production Phase 3: External Services Integration Report

**Preparation Date:** 2026-12-14  
**Repository:** `C:\Users\Chetan\OneDrive\Desktop\XZY`  
**Prerequisites:** Phase 1 (`docs/PRODUCTION_PHASE_1_MONGODB_ATLAS.md` — `PASS`), Phase 2 (`docs/PRODUCTION_PHASE_2_INFRASTRUCTURE.md` — `PASS`)  
**Deployment Status:** **NOT DEPLOYED** *(Razorpay remains in Test Mode; no real orders/emails/Sentry events sent; no external accounts created or subscriptions purchased)*

---

## 1. Gemini Production Readiness

### Verified Architecture (`packages/ai/src/gemini.provider.ts`, `apps/worker/src/processors/humanizer.processor.ts`)
- **Provider Abstraction:** Clean `AIProvider` interface with `GeminiProvider` implementation backed by `@google/genai@3.9.0`.
- **Production Key Validation:** `apps/worker/src/config/env.ts` enforces mandatory non-empty `GEMINI_API_KEY` when `NODE_ENV=production` (fail-fast startup guard); `apps/web` and `apps/api` never load or expose `GEMINI_API_KEY`.
- **Model Configuration:** Configured via `GEMINI_MODEL` (currently defaults to `gemini-3.5-flash-lite`; verify the exact live model identifier enabled on the production Google AI / Google Cloud billing key before cutover).
- **Timeouts & Retries:** Per-request `AbortController` + `Promise.race` timeout (`HUMANIZATION_TIMEOUT_MS=30000`), bounded BullMQ retries (`HUMANIZATION_MAX_RETRIES=2`, exponential backoff `3s` base), and worker concurrency cap (`HUMANIZATION_CONCURRENCY=5`).
- **Error Classification & Automatic Refund:**
  - Retryable errors: `AI_TIMEOUT` (`408`/`504`), `AI_RATE_LIMITED` (`429`/`RESOURCE_EXHAUSTED`), `AI_UNAVAILABLE` (`5xx`/network), `AI_INVALID_RESPONSE`.
  - Non-retryable errors: `AI_QUOTA_EXCEEDED` (quota/billing), `AI_CONTENT_BLOCKED` (safety/recitation/blocklist), `AI_CONFIGURATION_ERROR` (`400`/`401`/`403`/`404`).
  - When retries exhaust or a non-retryable error occurs, `humanizer.processor.ts` marks the job `FAILED` and atomically refunds the user's reserved credits via `CreditsService` (verified by worker integration tests).
- **Token, Usage & Cost Controls:**
  - `HumanizationResult` persists `inputTokens`, `outputTokens`, `processingDurationMs`, `provider`, and `model` (surfaced in Admin Analytics without exposing customer text).
  - Hard input cap (`MAX_HUMANIZATION_INPUT_CHARS = 50_000`), per-plan word limits (`500` / `2,500` / `5,000`), per-request `maxOutputTokens` cap (`4096`), `HUMANIZATION_QUALITY_EVAL_ENABLED=false` default (single API call per job unless explicitly enabled), and upfront credit reservation prevent runaway spend.
  - Structured logs emit only `jobId`, `userId`, `provider`, `model`, token counts, duration, and normalized error codes — never `GEMINI_API_KEY` or user text.

### Required External Gemini Account Settings (Manual Setup Pending)
1. Provision a **paid-tier Google AI / Google Cloud Gemini API key** (required by `docs/SECURITY.md` so customer writing is **not** used for model training).
2. Configure monthly billing budget alerts and hard quota caps in Google Cloud Billing.
3. Verify the configured `GEMINI_MODEL` responds successfully with the paid production key in staging before public launch.

---

## 2. Transactional Email Provider Recommendation & Hardening

### Provider Comparison (For Existing `nodemailer@10.6.6` SMTP Architecture)

| Provider | Existing `SmtpEmailService` Fit | Strengths | Considerations |
|---|---|---|---|
| **Resend *(Recommended for v1)*** | Drop-in SMTPS (`smtp.resend.com`, port `465`, `SMTP_SECURE=true`, `SMTP_USER=resend`, `SMTP_PASS=<api-key>`) | Fast domain verification, clean bounce/complaint suppression, simple pricing, zero IAM boilerplate, works with `nodemailer@10.6.6` with zero code changes | Verify region/volume plan before scale-up |
| **AWS SES** | Drop-in SMTPS (`email-smtp.<region>.amazonaws.com`, port `465`, `SMTP_SECURE=true`, IAM SMTP credentials) | Lowest cost at high volume, strong AWS VPC/IAM integration | Requires SES production sandbox exit approval + separate SNS bounce/complaint webhook setup |
| **Postmark** | Drop-in SMTPS (`smtp.postmarkapp.com`, port `587`/`2525` STARTTLS or TLS; note port `465` check required for `SMTP_SECURE=true`) | Best-in-class transactional inbox placement and message streams | Slightly higher cost per 10k emails; verify SMTPS port `465` support if enforcing `SMTP_SECURE=true` |

**Recommendation:** Select **Resend** for initial commercial launch (`UNRES-007` still requires stakeholder approval before creating an account), while preserving the generic `SmtpEmailService` abstraction so AWS SES or Postmark remain drop-in alternatives via `SMTP_*` environment variables.

### Phase 3 Email Reliability & Security Hardening Implemented
- **`packages/integrations/src/index.ts` (`SmtpEmailService`):** Added explicit Nodemailer safety bounds: `connectionTimeout: 10_000`, `greetingTimeout: 10_000`, `socketTimeout: 20_000`, `disableFileAccess: true`, and `disableUrlAccess: true`.
- **`apps/worker/src/processors/email.processor.ts`:**
  - Permanent SMTP recipient hard bounces (`responseCode` in `550`, `551`, `552`, `553`, `554`) now scrub sensitive job data immediately (SEC-01) and throw BullMQ `UnrecoverableError` so the worker stops retrying invalid recipient addresses (protecting sender domain reputation).
  - Transient errors (`4xx`, network timeouts, relay restarts) preserve `actionUrl` across remaining BullMQ exponential-backoff retries (`attempts: 3`, `5s` base) and scrub on completion or final failure.
  - All thrown error messages pass through `sanitizeSensitiveText()` and logs record only `type`, `jobId`, and `messageId` (never recipient email addresses, tokens, or `actionUrl`).
- **`apps/worker/src/config/env.ts`:** Enforces non-local `SMTP_HOST`, non-1025 `SMTP_PORT`, `SMTP_SECURE=true`, and non-empty `SMTP_USER`/`SMTP_PASS` in `NODE_ENV=production`.
- **Live Delivery Status:** **NOT PRODUCTION-READY YET** — Local Mailpit delivery is verified in E2E, but real external SMTP deliverability remains **PENDING** until a provider account is provisioned, domain DNS is verified, and a real test email is delivered and inspected.

---

## 3. Required DNS Records (Exact Values Supplied by Provider Upon Domain Registration)

*(No DNS values invented. Copy exact provider-generated TXT/CNAME targets from your Resend/SES/Postmark dashboard after domain registration.)*

| Record Type | Host / Name | Purpose | Requirement |
|---|---|---|---|
| **SPF (`TXT`)** | Sending domain or provider return-path subdomain (e.g. `send.<domain>`) | Authorizes provider mail servers to send on behalf of the domain | Include provider SPF mechanism (e.g. `v=spf1 include:<provider-spf> ~all`); ensure total SPF DNS lookups stay `<= 10` |
| **DKIM (`TXT` or `CNAME`)** | Provider selector(s) (e.g. `resend._domainkey.<domain>` or 3 SES `*_domainkey` CNAMEs) | Cryptographic signature proving email authenticity and integrity | Exact selector and public key value provided by the email vendor |
| **DMARC (`TXT`)** | `_dmarc.<domain>` | Instructs receiving mail servers how to handle SPF/DKIM failures | Start with `v=DMARC1; p=none; rua=mailto:<dmarc-reports-address>` during staging verification, then tighten to `p=quarantine` / `p=reject` |
| **Bounce / Return-Path (`MX` / `CNAME`)** | Provider bounce subdomain (e.g. `send.<domain>`) | Receives asynchronous SMTP bounces and complaints for automatic suppression | Exact target supplied by the email vendor |

---

## 4. Sentry Monitoring Configuration (`xzy-web`, `xzy-api`, `xzy-worker`)

Three independent Sentry projects must be created in Sentry (`xzy-web`, `xzy-api`, `xzy-worker`), each configured via its own DSN environment variable (`VITE_SENTRY_DSN` for web, `SENTRY_DSN` for API, `SENTRY_DSN` for worker).

### Verified & Hardened Implementation
- **Environment & Release Tagging:** All three services pass `environment` (`NODE_ENV` / Vite `MODE`), optional `release` (`SENTRY_RELEASE` / `VITE_SENTRY_RELEASE`, e.g., `xzy-api@<git-sha>`), and `initialScope.tags.service` (`xzy-web`, `xzy-api`, `xzy-worker`).
- **Health-Check Noise Filtering (Added in Phase 3):**
  - `apps/api/src/utils/sentry.ts` and `apps/web/src/lib/sentry.ts` drop `/api/v1/health` and `/healthz` from `tracesSampler` (`0` sample rate) and suppress health-check HTTP breadcrumbs (`beforeBreadcrumb` returns `null`).
- **Zero-PII / Zero-Secret Scrubbing (Hardened in Phase 3):**
  - SDK `dataCollection` flags disable automatic capture of `userInfo`, `cookies`, `httpHeaders`, `httpBodies`, `urlQueryParams`, `genAI.inputs/outputs`, `databaseQueryData`, `queues`, and `stackFrameVariables`.
  - `beforeSend` and `beforeBreadcrumb` across all three apps scrub:
    - Request `cookies`, `data`, sensitive headers (`authorization`, `cookie`, `set-cookie`, `x-csrf-token`, `x-razorpay-signature`, `x-api-key`)
    - User object reduced strictly to `{ id }` (no email, IP, or name)
    - Key names matching `password|passwd|pass|secret|token|cookie|signature|authorization|inputtext|humanizedtext|originaltext|actionurl|email|razorpay_signature|csrf|apikey|api_key|smtp|dsn`
    - Inline string patterns for `mongodb(+srv)://...`, `redis(s)://...`, `Bearer ...`, `rzp_live_*` / `rzp_test_*`, `AIza*` (Gemini), `re_*` (Resend), `verify-email`/`reset-password` URLs, query-string `token=`/`password=`/`secret=`, and email addresses.
- **Request & Worker Job Context + Unhandled Errors:**
  - Sentry Node SDK automatically hooks `uncaughtException` and `unhandledRejection`; API error handler captures `5xx` exceptions with scrubbed request context (`requestId`, `route`), and worker `failed` listeners capture queue/job context (`queue`, `jobId`) without payloads.
  - Graceful shutdown flushes Sentry (`flushApiSentry(2000)`, `flushWorkerSentry(2000)`) before exit.
- **Source Maps Strategy (`xzy-web`):** For production CI releases, build with hidden source maps (`sourcemap: "hidden"`), upload `.map` files privately to Sentry via `@sentry/cli` during release CI, and delete `.map` files before uploading/packaging public static assets so source maps are never publicly accessible.
- **Live Ingestion Status:** **NOT TESTED** — Sentry stays safely disabled when DSNs are blank; no live Sentry events were sent in Phase 3.

---

## 5. Razorpay Live Readiness Audit (Remains in Test Mode)

- **Current Mode Verified:** Local `.env` uses Razorpay **Test Mode** (`rzp_test_*`); `.env.production` has `RAZORPAY_*` marked `PENDING`; zero real orders or charges were created.
- **Verified Code Guarantees (`packages/integrations/src/razorpay.ts`, `apps/api/src/modules/payments/`):**
  - **Orders API:** Server-side `POST /v1/orders` (`15s` timeout), server-authoritative `PlanModel.priceInPaise` & `currency`, per-user `(userId, idempotencyKey)` deduplication.
  - **Checkout Verification:** Constant-time HMAC-SHA256 (`crypto.timingSafeEqual`) + independent server-side `GET /v1/payments/:id` fetch before fulfillment.
  - **Raw-Body Webhook Verification:** `POST /api/v1/webhooks/razorpay` (and `/api/v1/payments/webhook`) mounted with `express.raw({ type: "application/json", limit: "1mb" })` **before** `express.json()`, Origin, CSRF, and rate limiting.
  - **Atomic Idempotency & Retry Safety (Stage G):** Unique `(provider, razorpayEventId)`, atomic `60s` processing lease (`processingOwner`/`leaseExpiresAt`), safe retry reclamation for transient `FAILED` events (`500` response), non-retryable permanent `4xx` domain failures (`200` response, `failureType: "permanent"`), and zero duplicate plans/grants/ledger rows.
  - **Authorized vs Failed Notifications (Stage G):** `payment.authorized` transitions status cleanly without emitting false `payment_failed` alerts or premature credits.
  - **Fulfillment & Credits:** Single MongoDB ACID transaction (`withMongoTransaction`) activating 30-day `UserPlan`, superseding prior active plan per approved ADR-014 Option A, creating unique `paid-plan-grant:<paymentId>` `CreditGrant`, append-only `CreditLedger`, and immutable `AuditLog`.
  - **Refund Handling:** `refund.created`, `refund.processed`, `payment.refunded` update `REFUNDED`/`PARTIALLY_REFUNDED`, `refundedAmountInPaise`, `$addToSet` `refundIds`, and immutable `AuditLog` without corrupting ledger history *(automated credit clawback remains intentionally unimplemented pending `UNRES-004`)*.

### Exact Razorpay Live Cutover Requirements (Manual — Do NOT Execute Until Final Launch Approval)
1. Complete Razorpay Live KYC/business activation in Razorpay Dashboard.
2. Generate Live API keys (`rzp_live_*` + `RAZORPAY_KEY_SECRET`) and store exclusively in the production secret manager (`apps/api` + `apps/worker`).
3. Register live webhook endpoint `https://<api-domain>/api/v1/webhooks/razorpay` in Razorpay Live Dashboard with a strong unique `RAZORPAY_WEBHOOK_SECRET` (stored in `apps/api` secret manager) subscribed to:
   - `payment.captured`
   - `order.paid`
   - `payment.authorized`
   - `payment.failed`
   - `refund.created`
   - `refund.processed`
   - `payment.refunded`
4. Ensure approved commercial plan prices (`UNRES-001`) and GST/invoicing treatment (`UNRES-002`) are finalized before enabling Live Mode.

---

## 6. Production Environment Variable Inventory (Zero Secret Values)

Verified against `.env.production.example` and `.env.production` (no secrets exposed; zero server secrets use `VITE_`):

| Service | Variable | Consumer(s) | Classification | Configured In | Current `.env.production` Status |
|---|---|---|---|---|---|
| **MongoDB Atlas** | `MONGODB_URI` | `apps/api`, `apps/worker` | **Secret** | Secret Manager / `.env.production` | **CONFIGURED** (`xzy_prod`, verified Phase 1) |
| **Managed Redis** | `REDIS_URL` | `apps/api`, `apps/worker` | **Secret** | Secret Manager | **PENDING** |
| **Gemini AI** | `GEMINI_API_KEY` | `apps/worker` | **Secret** | Secret Manager | **PENDING** |
| **Gemini AI** | `GEMINI_MODEL`, `HUMANIZATION_*` | `apps/worker` | **Config** | Runtime Env | **CONFIGURED** *(verify model on paid key)* |
| **Email (SMTP)** | `EMAIL_PROVIDER`, `SMTP_PORT`, `SMTP_SECURE` | `apps/worker` | **Config** | Runtime Env | **CONFIGURED** (`smtp`, `465`, `true`) |
| **Email (SMTP)** | `SMTP_HOST`, `SMTP_FROM` | `apps/worker` | **Config** | Runtime Env | **PENDING** |
| **Email (SMTP)** | `SMTP_USER`, `SMTP_PASS` | `apps/worker` | **Secret** | Secret Manager | **PENDING** |
| **Sentry** | `SENTRY_DSN` | `apps/api`, `apps/worker` *(separate DSNs)* | **Sensitive Config** | Secret Manager | **PENDING** |
| **Sentry** | `SENTRY_RELEASE`, `SENTRY_TRACES_SAMPLE_RATE` | `apps/api`, `apps/worker` | **Config** | CI/Runtime Env | `RELEASE`: **PENDING** / `RATE`: **CONFIGURED** |
| **Sentry (Web)** | `VITE_SENTRY_DSN`, `VITE_SENTRY_RELEASE`, `VITE_SENTRY_TRACES_SAMPLE_RATE` | `apps/web` (build-time) | **Public** | CI Build Args | `DSN`/`RELEASE`: **PENDING** / `RATE`: **CONFIGURED** |
| **Razorpay** | `RAZORPAY_KEY_ID` | `apps/api`, `apps/worker` | **Public/Config** | Runtime Env | **PENDING** *(local `.env` remains `TEST_MODE`)* |
| **Razorpay** | `RAZORPAY_KEY_SECRET` | `apps/api`, `apps/worker` | **Secret** | Secret Manager | **PENDING** |
| **Razorpay** | `RAZORPAY_WEBHOOK_SECRET` | `apps/api` | **Secret** | Secret Manager | **PENDING** |
| **Core Web/API** | `VITE_API_BASE_URL` | `apps/web` (build-time) | **Public** | CI Build Args | **PENDING** |
| **Core Web/API** | `API_BASE_URL`, `WEB_BASE_URL`, `ALLOWED_ORIGINS`, `COOKIE_DOMAIN` | `apps/api` | **Config** | Runtime Env | **PENDING** |
| **Core Security** | `MFA_ENCRYPTION_KEY` | `apps/api` | **Secret** | Secret Manager | **PENDING** |
| **Core Security** | `NODE_ENV`, `COOKIE_SECURE`, `COOKIE_SAME_SITE`, `TRUST_PROXY`, `ARGON2_*`, `*_RATE_LIMIT_*`, `BLOCK_DISPOSABLE_EMAILS` | `apps/api` | **Config** | Runtime Env | **CONFIGURED** |

---

## 7. Security Checks & Automated Test Results

All checks ran strictly against isolated local test databases (`127.0.0.1:27018`) and mocks — zero live payments, zero real emails, zero Atlas writes:

| Gate | Command | Result | Coverage Highlights |
|---|---|---|---|
| Workspace Build | `pnpm build` | **PASS** (exit `0`) | All 12 packages/apps compiled cleanly |
| Typecheck | `pnpm typecheck` | **PASS** (exit `0`) | Zero TypeScript errors |
| Lint | `pnpm lint` | **PASS** (exit `0`) | Zero ESLint errors |
| Full Isolated Test Suite | `pnpm test` | **PASS** (**32/32 files, 125/125 tests**) | `packages/ai`: `11` tests (Gemini timeout, 429 rate-limit, quota exceeded, 503 unavailable, malformed); `apps/worker`: `34` tests (humanizer retry/refund, email transient `421` retry vs permanent `550` `UnrecoverableError` bounce + SEC-01 scrub, worker Sentry scrubbing, payment recovery); `apps/api`: `59` tests (Razorpay signature rejection, duplicate webhooks, transient/permanent webhook retry, fulfillment idempotency, API Sentry scrubbing + health noise filter); `apps/web`: `8` tests (Web Sentry scrubbing + health breadcrumb suppression); `packages/queues`: `4`; `packages/integrations`: `3`; `packages/validation`: `6` |
| Dependency Security Audit | `pnpm audit --prod --audit-level=high` | **PASS** (exit `0`) | `No known vulnerabilities found` |

---

## 8. Manual Account Setup & External Blockers Remaining

1. **Google Gemini Paid Production Account:** Confirm paid non-training billing tier, set spend alerts/caps, inject `GEMINI_API_KEY`, and verify live `GEMINI_MODEL` in staging.
2. **Transactional Email Provider (`UNRES-007`):** Create account (recommended: Resend), register sending domain, publish provider-supplied SPF/DKIM/DMARC/return-path DNS records, inject `SMTP_*`, and verify an actual test email delivery in staging.
3. **Sentry Account:** Create `xzy-web`, `xzy-api`, and `xzy-worker` projects, enable server-side PII scrubbing, inject DSNs, configure hidden source-map upload in release CI, and verify a scrubbed staging test exception.
4. **Managed Redis (`rediss://`, auth, `noeviction`) + Cloud Hosting + Domain/HTTPS:** Provision staging/production infrastructure per Phase 2.
5. **Razorpay Live Mode:** Keep in Test Mode until final commercial/legal sign-off (`UNRES-001`, `UNRES-002`, `UNRES-004`, `UNRES-005`, public legal/DPDP pages `CODE-05`) and staging smoke tests pass.

---

## 9. Exact Next Steps (Phase 4 — Upon Approval)
1. Resolve commercial/legal policies (`UNRES-001`–`UNRES-005`, `UNRES-007`) and implement published legal/DPDP pages (`/privacy-policy`, `/terms`, `/refund-policy`, Grievance Officer details).
2. Provision external staging services (Managed Redis, Hosting/Domain, Email Vendor + DNS, Sentry DSNs, Paid Gemini key) and execute live staging integration verification (real test email delivery, live Sentry scrubbing, Atlas PITR restore drill `M-03`, and end-to-end smoke test `M-05`).
3. Conduct final production launch readiness review and explicit Razorpay Live Mode cutover approval.
