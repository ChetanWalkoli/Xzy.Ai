# xzy.ai — REST API Specification (`/api/v1`)

**Document Version:** 1.0  
**Status:** Phase 0 Baseline  
**Base Path:** `/api/v1`  
**Validation:** Zod schemas shared via `packages/validation`

---

## 1. Conventions

### 1.1 Authentication & Authorization
- **Session Auth:** HTTP-only cookie (`xzy_session`) validated against hashed tokens in `Sessions`.
- **CSRF / Origin Check:** Cookie-authenticated mutating requests (`POST`, `PUT`, `PATCH`, `DELETE`, excluding `/payments/webhooks/razorpay`) require matching `Origin`/`Referer` + `X-CSRF-Token` header matching the CSRF cookie.
- **Roles:** `Public` (no auth), `User` (authenticated, active), `VerifiedUser` (`emailVerifiedAt != null`), `Admin` (`role === "admin"`).

### 1.2 Standard Response Envelopes
**Success:**
```json
{
  "success": true,
  "data": {},
  "meta": { "requestId": "req_..." }
}
```
**Error:**
```json
{
  "success": false,
  "error": {
    "code": "INSUFFICIENT_CREDITS",
    "message": "Not enough credits to process this request.",
    "details": []
  },
  "meta": { "requestId": "req_..." }
}
```

### 1.3 Pagination, Filtering, and Sorting
List endpoints accept query params:
- `page` (int >= 1, default `1`), `limit` (int 1–100, default `20`)
- `sortBy` (whitelisted field), `sortOrder` (`asc` | `desc`, default `desc`)
- Resource-specific filters (`status`, `search`, `from`, `to`)
Paginated responses return `meta.pagination: { page, limit, total, totalPages }`.

### 1.4 Idempotency
Mutating endpoints involving credits or payments (`POST /humanizer/jobs`, `POST /payments/orders`) require an `Idempotency-Key` header (or body `idempotencyKey`, UUID v4). Replaying the same key returns the existing resource without duplicate side effects.

---

## 2. Endpoints by Module

### 2.1 Health (`/health`)
| Method | Path | Auth | Purpose |
|---|---|---|---|
| `GET` | `/health` | Public | Liveness & readiness check (MongoDB + Redis ping) -> `200 { status: "ok", db: "up", redis: "up" }` or `503` |

### 2.2 Authentication (`/auth`)
| Method | Path | Auth | Request / Validation | Response / Errors |
|---|---|---|---|---|
| `POST` | `/auth/register` | Public | `{ name, email, password, confirmPassword, acceptTerms: true }` | `201 { user }` (creates user & enqueues verification email; Phase 3 adds Free plan + 100 credits). `409 EMAIL_EXISTS`, `400 VALIDATION_ERROR` |
| `POST` | `/auth/login` | Public | `{ email, password }` | `200 { user, mfaRequired }` + sets `xzy_session` & `xzy_csrf` cookies. For `admin`, `mfaRequired: true` until TOTP verified. `401 INVALID_CREDENTIALS`, `403 ACCOUNT_SUSPENDED`, `429 RATE_LIMITED` |
| `POST` | `/auth/logout` | User | Empty | `200` (revokes current session, clears cookies) |
| `POST` | `/auth/logout-all` | User | Empty | `200` (revokes all user sessions, clears cookies) |
| `GET` | `/auth/me` | User | — | `200 { user, mfaPending }` |
| `POST` | `/auth/verify-email` | Public | `{ token }` | `200` (sets `emailVerifiedAt`, single-use atomic). `400 INVALID_OR_EXPIRED_TOKEN` |
| `POST` | `/auth/resend-verification` | User | Empty (rate-limited) | `200` |
| `POST` | `/auth/forgot-password` | Public | `{ email }` | `200` (always returns 200 to prevent email enumeration) |
| `POST` | `/auth/reset-password` | Public | `{ token, newPassword, confirmPassword }` | `200` (updates password, revokes all sessions, single-use atomic). `400 INVALID_OR_EXPIRED_TOKEN` |
| `POST` | `/auth/change-password` | User | `{ currentPassword, newPassword, confirmPassword }` | `200` (updates password, rotates current session & revokes other sessions). `401 INVALID_CREDENTIALS` |
| `GET` | `/auth/sessions` | User | — | `200 { sessions: [{ id, userAgent, ipAddress, deviceLabel, lastActiveAt, expiresAt, isCurrent }] }` |
| `DELETE` | `/auth/sessions/:sessionId` | User | Param `sessionId` (ObjectId) | `200` (revokes owned session). `404 NOT_FOUND` |
| `POST` | `/auth/mfa/enroll` | Admin | Empty | `200 { otpauthUri, secretMasked }` (generates encrypted TOTP secret for enrollment) |
| `POST` | `/auth/mfa/verify-enrollment` | Admin | `{ code }` | `200 { recoveryCodes }` (enables MFA, returns single-view hashed recovery codes, marks session MFA-verified) |
| `POST` | `/auth/mfa/verify` | Admin | `{ code }` | `200 { user }` (verifies TOTP on login, rotates session & marks MFA-verified) |
| `POST` | `/auth/mfa/recovery` | Admin | `{ recoveryCode }` | `200 { user }` (consumes single-use recovery code, rotates session & marks MFA-verified) |

### 2.3 Users (`/users`)
| Method | Path | Auth | Request / Validation | Response / Errors |
|---|---|---|---|---|
| `GET` | `/users/me` | User | — | `200 { user }` |
| `PATCH` | `/users/me` | User | `{ name? }` | `200 { user }` |
| `PATCH` | `/users/me/password` | User | `{ currentPassword, newPassword, confirmPassword }` | `200` (revokes other sessions). `401 INVALID_CREDENTIALS` |

### 2.4 Plans & Billing (`/plans`, `/billing`)
| Method | Path | Auth | Request / Validation | Response / Errors |
|---|---|---|---|---|
| `GET` | `/plans` | Public | — | `200 { plans: [...] }` (active public plans sorted by `sortOrder`) |
| `GET` | `/plans/:slug` | Public | Param `slug` | `200 { plan }`. `404 PLAN_NOT_FOUND` |
| `GET` | `/billing/plan` | User | — | `200 { activePlan, plan }` |
| `POST` | `/billing/activate-free-plan` | User | Empty (rate-limited, anti-farming enforced) | `200 { activePlan }`. `409 PLAN_ALREADY_ACTIVE` / `409 FREE_PLAN_ALREADY_USED` |

### 2.5 Credits & Usage (`/credits`, `/usage`)
| Method | Path | Auth | Request / Validation | Response / Errors |
|---|---|---|---|---|
| `GET` | `/credits/wallet` | User | — | `200 { wallet: { availableCredits, reservedCredits, planCredits, planCreditsExpiresAt, promoCredits, lifetimeEarned, lifetimeConsumed } }` |
| `GET` | `/credits/history` | User | Query: `page, limit, sortOrder?, type?` | `200 { entries: [...] }` + `meta.pagination` |
| `GET` | `/credits/summary` | User | — | `200 { wallet, activePlan, activeReservationsCount }` |
| `GET` | `/usage/summary` | User | Query: `from?, to?` | `200 { totalJobs, completedJobs, creditsUsed, wordsProcessed }` *(Phase 4)* |
| `GET` | `/usage/history` | User | Query: `page, limit` | `200 { jobs: [...] }` *(Phase 4)* |

### 2.6 Humanization (`/humanizations`)
| Method | Path | Auth | Request / Validation | Response / Errors |
|---|---|---|---|---|
| `POST` | `/humanizations` | VerifiedUser | Header `Idempotency-Key` (optional); Body `{ text, settings: { tone, style, strength }, idempotencyKey? }` (enforces plan `wordLimit`) | `202 { job }` (reserves credits + writes `HumanizationJob` & `OutboxEvent` atomically, publishes to BullMQ). `402 INSUFFICIENT_CREDITS`, `403 EMAIL_NOT_VERIFIED`, `422 PLAN_WORD_LIMIT_EXCEEDED`, `429 RATE_LIMITED` |
| `GET` | `/humanizations` | User | Query: `page, limit, sortOrder?, status?, from?, to?` | `200 { items: [...] }` + `meta.pagination` (previews only) |
| `GET` | `/humanizations/:jobId` | User | Param `jobId` | `200 { job }` (omits `inputText`). `404 JOB_NOT_FOUND` |
| `GET` | `/humanizations/:jobId/result` | User | Param `jobId` | `200 { result }` (completed jobs only). `409 JOB_NOT_COMPLETED`, `404 JOB_NOT_FOUND` |
| `POST` | `/humanizations/:jobId/cancel` | User | Param `jobId` | `200 { job }` (`PENDING`/`QUEUED` refunded immediately; `PROCESSING` sets `cancelRequested`). `409 JOB_ALREADY_COMPLETED` / `409 JOB_CANNOT_BE_CANCELLED` |

### 2.7 Documents (`/documents`)
| Method | Path | Auth | Request / Validation | Response / Errors |
|---|---|---|---|---|
| `GET` | `/documents` | User | Query: `page, limit, search?` | `200 { documents: [...] }` |
| `POST` | `/documents` | User | `{ title, originalText, rewrittenText?, tiptapContentJson?, lastConfig?, jobId? }` | `201 { document }` |
| `GET` | `/documents/:id` | User | Param `id` | `200 { document, versions: [...] }` |
| `PATCH` | `/documents/:id` | User | `{ title?, originalText?, rewrittenText?, tiptapContentJson? }` | `200 { document }` |
| `DELETE` | `/documents/:id` | User | Param `id` | `200` (hard-deletes document & versions) |

### 2.8 Payments (`/payments`)
| Method | Path | Auth | Request / Validation | Response / Errors |
|---|---|---|---|---|
| `POST` | `/payments/orders` | VerifiedUser | Header `Idempotency-Key`; Body `{ planId }` | `201 { paymentId, razorpayOrderId, amountInPaise, currency, razorpayKeyId }`. `400 INVALID_PLAN`, `403 EMAIL_NOT_VERIFIED` |
| `POST` | `/payments/verify` | VerifiedUser | `{ razorpayOrderId, razorpayPaymentId, razorpaySignature }` | `200 { payment, activePlan, wallet }` (runs idempotent fulfillment). `400 INVALID_SIGNATURE` |
| `POST` | `/payments/webhooks/razorpay` | Razorpay HMAC | Raw JSON body + `X-Razorpay-Signature` + `x-razorpay-event-id` | `200 { received: true }`. `400 INVALID_WEBHOOK_SIGNATURE` |
| `GET` | `/payments/history` | User | Query: `page, limit, status?` | `200 { payments: [...] }` |
| `GET` | `/payments/:id` | User | Param `id` | `200 { payment }` |

### 2.9 Notifications (`/notifications`)
| Method | Path | Auth | Request / Validation | Response / Errors |
|---|---|---|---|---|
| `GET` | `/notifications` | User | Query: `page, limit, unreadOnly?` | `200 { notifications: [...], unreadCount }` |
| `PATCH` | `/notifications/:id/read` | User | Param `id` | `200 { notification }` |
| `POST` | `/notifications/read-all` | User | Empty | `200 { updatedCount }` |
| `GET` | `/notifications/preferences` | User | — | `200 { preferences }` |
| `PATCH` | `/notifications/preferences` | User | `{ emailProduct?, emailBilling?, inAppAll? }` | `200 { preferences }` |

### 2.10 Support (`/support`)
| Method | Path | Auth | Request / Validation | Response / Errors |
|---|---|---|---|---|
| `POST` | `/support/tickets` | User | `{ category, subject, message }` | `201 { ticket }` |
| `GET` | `/support/tickets` | User | Query: `page, limit, status?` | `200 { tickets: [...] }` |
| `GET` | `/support/tickets/:id` | User | Param `id` | `200 { ticket, messages: [...] }` (excludes `isInternalNote: true`) |
| `POST` | `/support/tickets/:id/messages` | User | `{ body }` | `201 { message }` |

### 2.11 Privacy (`/privacy`)
| Method | Path | Auth | Request / Validation | Response / Errors |
|---|---|---|---|---|
| `GET` | `/privacy/export` | User | — | `200` (`application/json` attachment download of user data) |
| `POST` | `/privacy/deletion-request` | User | `{ password, reason?, confirmText: "DELETE" }` | `201 { deletionRequest }` (revokes all sessions, schedules deletion). `401 INVALID_CREDENTIALS` |
| `GET` | `/privacy/deletion-request` | User | — | `200 { deletionRequest | null }` |

### 2.12 Admin (`/admin`) — All Require `Admin` Role (`403` otherwise)
| Method | Path | Purpose |
|---|---|---|
| `GET` | `/admin/overview` | KPI summary (users, active 30-day plans, net revenue, refunds, AI costs, job failure rate, open tickets) |
| `GET` | `/admin/analytics` | Time-series metrics (`from`, `to`, `granularity`) |
| `GET` | `/admin/users` | Search/filter users (`search`, `planCode`, `status`, `page`, `limit`) |
| `GET` | `/admin/users/:id` | Full user detail + wallet + payments + recent jobs |
| `PATCH` | `/admin/users/:id/status` | Suspend or reactivate user (`{ status, reason }`, writes `AuditLog`, revokes sessions if suspended) |
| `GET` | `/admin/plans` | List all plans (including inactive) |
| `POST` | `/admin/plans` | Create plan (writes `AuditLog`) |
| `PATCH` | `/admin/plans/:planId` | Update plan price/credits/limits/active flag (writes `AuditLog`) |
| `POST` | `/admin/credits/adjust` | Audited admin credit adjustment (`{ userId, amount, bucket, reason, idempotencyKey }`, writes `AuditLog`) |
| `GET` | `/admin/payments` | Filter all payments (`status`, `from`, `to`, `page`, `limit`) |
| `POST` | `/admin/payments/:id/refund` | Trigger/record Razorpay refund (`{ amountInPaise?, reason }`, writes `AuditLog`) |
| `GET` | `/admin/webhook-events` | Inspect Razorpay webhook delivery & failures |
| `GET` | `/admin/jobs` | Monitor AI `HumanizationJobs` (`status`, `provider`, `page`, `limit`) |
| `GET` | `/admin/ai-config` | View/update `AIConfigurations` & `PromptVersions` |
| `PATCH` | `/admin/ai-config/:id` | Update active model/temperature/cost rates (writes `AuditLog`) |
| `GET` | `/admin/support/tickets` | List all support tickets (`status`, `category`, `assignedAdminId`) |
| `PATCH` | `/admin/support/tickets/:id` | Update status/assignment (`{ status?, assignedAdminId? }`) |
| `POST` | `/admin/support/tickets/:id/messages` | Admin reply or internal note (`{ body, isInternalNote? }`) |
| `GET` | `/admin/audit-logs` | Paginated, filterable `AuditLogs` |


---

## Phase 5 — Payment & Webhook Endpoints

### Authenticated User Payment Endpoints
- `POST /api/v1/payments/orders` — Requires auth, CSRF, origin, verified email, rate limit. Body: `{ planId }`, optional `Idempotency-Key` header. Returns `201` with `{ payment, razorpayOrderId, razorpayKeyId, amountInPaise, currency }`.
- `POST /api/v1/payments/verify` — Requires auth, CSRF, origin, rate limit. Body: `{ razorpay_order_id, razorpay_payment_id, razorpay_signature }`. Verifies signature + fetches Razorpay payment status. Returns `200` `{ payment, fulfilled }` (or `409 PAYMENT_NOT_CAPTURED` if authorized-only).
- `GET /api/v1/payments/history` — Requires auth. Query: `page`, `limit`, `sortOrder`, optional `status`. Returns paginated user-owned `payments`.
- `GET /api/v1/payments/:paymentId` — Requires auth + ownership. Returns `{ payment }`.

### Public Webhook Endpoint
- `POST /api/v1/payments/webhook` — Public endpoint mounted before `express.json()`, origin, and CSRF middleware using `express.raw({ type: "application/json", limit: "1mb" })`. Verifies `x-razorpay-signature` over raw bytes and deduplicates via `x-razorpay-event-id` (or SHA-256 payload hash).

### Admin Payment Audit Endpoints (Admin + Verified MFA)
- `GET /api/v1/admin/payments` — Filterable by `status` and `search` (`razorpayOrderId`, `razorpayPaymentId`, `internalOrderId`), paginated.
- `GET /api/v1/admin/payments/:paymentId` — Returns `{ payment }`.
- `GET /api/v1/admin/webhook-events` — Paginated `WebhookEventDto[]` log.

### Additional Phase 5 Endpoints & Recovery
- `GET /api/v1/payments` — Authenticated alias for `GET /api/v1/payments/history`.
- `GET /api/v1/payments/:paymentId/status` — Authenticated, ownership-scoped status & `fulfillmentStatus` check.
- `POST /api/v1/webhooks/razorpay` — Raw-body webhook alias alongside `POST /api/v1/payments/webhook`, supporting `payment.captured`, `order.paid`, `payment.authorized`, `payment.failed`, `refund.created`, and `refund.processed`.
