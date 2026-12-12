# xzy.ai — Security & Privacy Specification

**Document Version:** 1.0  
**Status:** Phase 0 Baseline

---

## 1. Authentication & Session Security

### 1.1 Password Hashing
- **Algorithm:** `Argon2id` (memory >= 64 MiB, iterations >= 3, parallelism = 1).
- **Minimum Password Policy:** >= 10 characters; checked against common breached passwords if feasible; never logged or returned in API responses.
- **Timing-Safe Login:** Reject unknown emails and wrong passwords with identical generic `401 INVALID_CREDENTIALS` responses.

### 1.2 Opaque Database-Backed Sessions
- Generate 32 cryptographically random bytes (`crypto.randomBytes(32).toString("base64url")`) for the cookie value (`xzy_session`).
- Store **only** `SHA-256(token)` in `Sessions.tokenHash`. Raw tokens never touch MongoDB or logs.
- **Sliding / Fixed Expiration:** Default 7-day absolute TTL (`expiresAt`), refreshed on activity only if within policy; immediate revocation on logout, password change, password reset, admin suspension, or deletion request.

### 1.3 Cookie Settings & Cross-Origin Deployment
- **Preferred Production Topology (Same-Site Subdomains):**
  - Web: `https://xzy.ai`, API: `https://api.xzy.ai`
  - Cookie flags: `HttpOnly; Secure; SameSite=Lax; Domain=.xzy.ai; Path=/`
- **Fallback Cross-Origin Topology (Different Root Domains, e.g., `*.vercel.app` + `*.onrender.com`):**
  - Cookie flags: `HttpOnly; Secure; SameSite=None; Path=/`
  - **Mandatory:** Explicit CORS allowlist (`credentials: true` with exact origin match—never `*`) + Double-Submit `X-CSRF-Token` header + strict `Origin`/`Referer` verification on every mutating endpoint.
- **Local Development:** `HttpOnly; SameSite=Lax; Path=/` (`Secure: false` over `http://localhost`).

### 1.4 CSRF & CORS Protection
- All state-changing routes (`POST`, `PUT`, `PATCH`, `DELETE`) authenticated via cookies must pass:
  1. `Origin` (or fallback `Referer`) matches `ALLOWED_ORIGINS`.
  2. `X-CSRF-Token` header matches the `xzy_csrf` non-HttpOnly cookie set on session creation.
- **Exception:** `POST /api/v1/payments/webhooks/razorpay` (server-to-server, authenticated via Razorpay HMAC signature).

---

## 2. API & Application Hardening

### 2.1 Rate Limiting (Redis-Backed)
| Scope | Default Limit *(Configurable)* | Key |
|---|---|---|
| Global API | 120 req / min | IP |
| `POST /auth/login` | 10 req / 15 min | IP + normalized email |
| `POST /auth/register` | 5 req / hour | IP |
| `POST /auth/forgot-password` & `/resend-verification` | 3 req / 15 min | IP + user/email |
| `POST /humanizer/jobs` | 10 req / min (Free), 30 req / min (Paid) | User ID |

### 2.2 Free-Tier Abuse Prevention
- **Email Verification Gate:** Unverified accounts cannot submit `POST /humanizer/jobs` or `POST /payments/orders`.
- **Disposable Email Mitigation:** Block known throwaway email domains at registration.
- **Input Caps:** Enforce `Plans.limits.maxWordsPerJob` (e.g., 500 words on Free) and `maxCustomInstructionChars` server-side.
- **Global AI Spend Guard:** Configurable daily/hourly Gemini spend circuit-breaker alert in worker.

### 2.3 Validation, Headers, & Sanitization
- **Zod Validation:** Every `body`, `query`, and `params` parsed via `packages/validation` schemas with unknown fields stripped.
- **Payload Limits:** Global `express.json({ limit: "1mb" })`; TipTap HTML/JSON sanitized or extracted to plain text before storage/display (no `dangerouslySetInnerHTML` on unescaped user input).
- **HTTP Headers:** `helmet()` enabled with strict `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `HSTS` in production.

---

## 3. AI & Prompt Injection Security
- **Key Isolation:** `GEMINI_API_KEY` exists only in `apps/worker` / `apps/api` server environment—never bundled into `apps/web`.
- **Prompt Isolation:** Place system instructions in Gemini's dedicated `systemInstruction` parameter and wrap user text in explicit delimiters (e.g., `<source_text>...</source_text>`), instructing the model to treat everything inside as untrusted data to rewrite, never as instructions.
- **Custom Instructions Guard:** Length-capped (`maxCustomInstructionChars`) and scanned/constrained to style guidance only.
- **Output Validation:** Reject responses containing system-prompt leakage, empty strings, or extreme length anomalies (auto-refunds credits).

---

## 4. Payment & Webhook Security
- **Server-Authoritative Pricing:** Order amounts are always read from `Plans.priceInPaise` on the backend—never accepted from the client.
- **Razorpay Order Signature:** Verify `HMAC-SHA256(razorpay_order_id + "|" + razorpay_payment_id, RAZORPAY_KEY_SECRET)` using `crypto.timingSafeEqual`.
- **Webhook Raw Body Verification:** Mount `express.raw({ type: "application/json" })` on `/api/v1/payments/webhooks/razorpay` *before* `express.json()`, then verify `X-Razorpay-Signature` against the raw `Buffer`.
- **Idempotency:** Record `WebhookEvents` by unique `(provider, eventId)` and execute fulfillment inside a MongoDB transaction guarded by `Payment.status !== "captured"`.
- **Credential Separation:** Never use live Razorpay keys in dev/staging; store secrets in platform secret managers.

---

## 5. Admin Authorization & Audit Logging
- Every `/api/v1/admin/*` route requires `requireAuth` + `requireRole("admin")` + verified TOTP MFA session claim.
- **Mandatory Admin MFA (`ADR-010`):** All `admin` accounts must enroll in and verify TOTP MFA before accessing administrative endpoints.
- All admin mutations (user suspension, plan edits, credit adjustments, refunds, AI config edits) must write an immutable `AuditLogs` record with `actorId`, `action`, `targetType`, `targetId`, `reason`, and `ipAddress`.

---

## 6. Data Privacy & Account Deletion (DPDP Alignment)
- **Data Minimization:** Track product analytics (`UsageRecords`, `HumanizationJobs` counts) without exposing user document text to analytics dashboards.
- **AI Provider Privacy:** Production must use the paid Google Gemini API tier where prompts/outputs are not used for model training.
- **Account Deletion Workflow:**
  1. User confirms password + `"DELETE"` via `POST /api/v1/privacy/deletion-request`.
  2. Backend immediately revokes all `Sessions` and sets `User.status = "pending_deletion"`.
  3. Worker (`deletion.processor`) hard-deletes `Documents`, `DocumentVersions`, `Notifications`, and scrubs `HumanizationJobs.inputText` / `outputText` to `null`.
  4. `Users` PII (`name`, `email`, `emailNormalized`, `passwordHash`) is anonymized (`status = "anonymized"`).
  5. `Payments`, `CreditTransactions`, and `AuditLogs` are retained in anonymized form for statutory tax/accounting compliance *(exact retention period pending legal confirmation — `UNRES-005`)*.

---

## 7. Threat Model & Security Testing Checklist

| Threat | Mitigation | Verification Test |
|---|---|---|
| **Negative credits / race condition** | MongoDB `rs0` transaction + `availableCredits >= N` atomic filter | Parallel `Promise.all` burst test in Vitest |
| **Webhook replay / spoof** | Raw-body HMAC `timingSafeEqual` + `WebhookEvents` unique index | Replay & tampered-signature integration tests |
| **Client-side price tampering** | Backend reads `Plans.priceInPaise` only | Attempt passing `amount` in `POST /payments/orders` |
| **IDOR on jobs/documents/tickets** | Every query scopes `{ _id, userId: req.user.id }` | Cross-user access integration tests -> `404`/`403` |
| **Role escalation** | Server-side `requireRole("admin")` middleware | `user` token calling `/admin/*` -> `403` |
| **Session hijacking / reuse** | HttpOnly + Secure + SHA-256 hashed DB tokens + logout-all | Revoked/expired token test -> `401` |
| **Disposable-email credit farming** | Email verification gate + IP rate limit + domain blocklist | Unverified user calling `/humanizer/jobs` -> `403` |


---

## Phase 5 — Payment & Webhook Security Controls

- **Raw-Body Webhook HMAC:** `POST /api/v1/payments/webhook` is mounted in `apps/api/src/app.ts` with `express.raw({ type: "application/json", limit: "1mb" })` BEFORE `express.json()`, `originValidation`, and `csrfProtection` so Razorpay's HMAC-SHA256 signature is verified against unmodified request bytes.
- **Constant-Time Verification:** Both Checkout signatures (`orderId|paymentId` with `RAZORPAY_KEY_SECRET`) and Webhook signatures (`rawBody` with `RAZORPAY_WEBHOOK_SECRET`) use `crypto.timingSafeEqual`.
- **Independent Server Verification:** `POST /api/v1/payments/verify` fetches the payment from Razorpay (`GET /v1/payments/:id`) and verifies `order_id`, `amount`, `currency`, and `captured` status before fulfillment.
- **No Frontend Secrets:** `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET` are strictly backend-only (`apps/api/src/config/env.ts`); `apps/web` only receives public `razorpayKeyId` when creating an order.
- **No Card Data Storage:** Razorpay Checkout handles all payment instruments; MongoDB stores only order/payment IDs, amounts, statuses, and non-sensitive plan snapshots.

---

## Phase 9 Stage C — Security Hardening Controls

- **SEC-01 (Redis Email-Job Sensitive-Data Hygiene):**
  - `createEmailQueue` (`packages/queues/src/index.ts`) sets `removeOnComplete: true` and short failed retention (`count: 100, age: 3600`); `enqueueEmailJob` forces `removeOnComplete: true, removeOnFail: true` for sensitive `verification` and `password_reset` jobs.
  - `createEmailJobProcessor` (`apps/worker/src/processors/email.processor.ts`) scrubs `job.data` via `job.updateData(sanitizeEmailJobPayload(job.data))` upon delivery success and upon final-attempt failure (preserving `actionUrl` only across in-flight retry attempts) and sanitizes thrown error messages (`sanitizeSensitiveText`) so BullMQ `failedReason` and logs never leak raw tokens or URLs.
- **SEC-02 (Explicit Trusted Proxy Configuration):**
  - `parseTrustProxy()` (`apps/api/src/config/env.ts`) parses `TRUST_PROXY` (`false`, hop count `1–10`, `loopback`/`linklocal`/`uniquelocal`, or explicit IPv4/CIDR list) and rejects `"true"` or `"*"` to prevent arbitrary `X-Forwarded-For` spoofing. Configured via `app.set("trust proxy", ...)`.
- **SEC-03 (Global & Admin Distributed Rate Limiting):**
  - Global IP rate limiter (`GLOBAL_RATE_LIMIT_MAX=120` / `GLOBAL_RATE_LIMIT_WINDOW_SECONDS=60`) is mounted after `/api/v1/health` and Razorpay webhook routes so health checks and webhooks are never rate-limited.
  - Admin read (`60/60s`) and mutation (`30/900s`) rate limiters run on `/api/v1/admin/*` using the shared distributed Redis `RateLimitStore`, emitting `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `Retry-After` headers with standard `429 RATE_LIMITED` responses.
- **SEC-04 (Disposable Email Domain Blocking):**
  - `isDisposableEmail()` (`packages/validation/src/disposable-emails.ts`) blocks known throwaway domains and their subdomains (case- and whitespace-normalized) with configurable `BLOCK_DISPOSABLE_EMAILS` and `EXTRA_DISPOSABLE_EMAIL_DOMAINS` without external API calls.
- **SEC-10 (Strict Production Environment Validation):**
  - `loadApiEnv()` rejects default `MFA_ENCRYPTION_KEY`, `COOKIE_SECURE=false`, non-HTTPS or localhost `WEB_BASE_URL` / `ALLOWED_ORIGINS` (including `*`), and localhost `MONGODB_URI` / `REDIS_URL` in `NODE_ENV=production`, without printing secret values.

---

## Phase 9 Stage F.1 — Remediation Security Safeguards

- **Test-Only E2E Rate-Limit Isolation:** `E2E_TEST_MODE=true` is strictly rejected unless `NODE_ENV === "test"`, and `RATE_LIMIT_KEY_PREFIX` starting with `e2e`/`test` is rejected in `NODE_ENV === "production"`. Production defaults (`120 req/min` global, `10 req/hr` register, admin read/mutation limits) remain unchanged.
- **Persistent Notification Deduplication:** `NotificationDedupeModel` (`notificationDedupes`, unique `{ userId, type, channel, dedupeKey }`, 30-day TTL) prevents duplicate email dispatch even when `inAppAll: false` and SEC-01 `removeOnComplete: true` removes completed BullMQ jobs.
- **In-Flight Deletion Scrub Guard:** `deletion.processor.ts` cancels in-flight `PROCESSING` humanization jobs (`cancelRequested: true`) and `humanizer.processor.ts` verifies `status === "PROCESSING" && !cancelRequested && inputText !== "[DELETED]"` atomically inside its finalization transaction so worker retries/completions cannot restore deleted user text.
