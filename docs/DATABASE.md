# xzy.ai — Database Architecture & Schema Specification

**Document Version:** 1.0  
**Status:** Phase 0 Baseline  
**Database:** MongoDB (Replica Set `rs0` locally; MongoDB Atlas in staging/production)  
**ODM:** Mongoose (hosted in `packages/database`)

> **Note:** This document specifies schemas, indexes, TTLs, and transaction boundaries. Do not create Mongoose model files during Phase 0.

---

## 1. Entity Relationship Overview

```text
Users
 ├──< Sessions               (1:N, opaque hashed tokens)
 ├──  CreditWallets          (1:1, atomic available/reserved/expiring buckets)
 │     └──< CreditTransactions (1:N, append-only ledger)
 ├──< Payments               (1:N, Razorpay Orders + 30-day plan snapshots)
 ├──< HumanizationJobs       (1:N, BullMQ job state & credit reservation)
 ├──< UsageRecords           (1:N, token & estimated cost telemetry)
 ├──< Documents              (1:N, saved TipTap/text documents)
 │     └──< DocumentVersions (1:N, capped revision snapshots)
 ├──< Notifications          (1:N, in-app alerts)
 ├──< SupportTickets         (1:N)
 │     └──< SupportMessages  (1:N, user/admin replies & internal notes)
 └──< DeletionRequests       (1:N, DPDP account deletion workflow)

Global / System Collections:
 - Plans (catalog of Free/Pro/Business 30-day passes)
 - AIConfigurations (model params, token cost rates, length limits)
 - PromptVersions (versioned system/task prompt templates)
 - WebhookEvents (Razorpay eventId idempotency log)
 - AuditLogs (immutable admin & security action trail)
```

---

## 2. Transaction Boundaries (Replica Set `rs0`)

Multi-document ACID transactions (`session.withTransaction()`) are **mandatory** for:
1. **Registration Bootstrap:** Create `User` + `CreditWallet` (100 free credits) + initial `CreditTransaction` (`free_grant`).
2. **Humanization Reservation:** Verify `availableCredits >= estimatedCredits` -> decrement `availableCredits` (plan credits first, then promo) + increment `reservedCredits` -> insert `HumanizationJob` (`queued`).
3. **Humanization Finalization:** Decrement `reservedCredits` -> update `HumanizationJob` (`completed`) -> append `CreditTransaction` (`humanization_debit`) -> insert `UsageRecord` (+ optional `Documents`/`DocumentVersions` update).
4. **Humanization Failure / Stale Refund:** Decrement `reservedCredits` -> restore `availableCredits` -> update `HumanizationJob` (`failed`/`cancelled`) -> append `CreditTransaction` (`job_refund`).
5. **Payment Fulfillment (Idempotent):** Guard `Payment.status !== "captured"` -> update `Payment` (`captured`) -> update `User.activePlan` (30-day `expiresAt`) -> update `CreditWallet` (`planCredits` + `planCreditsExpiresAt`) -> append `CreditTransaction` (`plan_purchase`).

---

## 3. Core Collections (18 Collections)

### 3.1 `users`
- **Purpose:** Core user accounts, credentials, role, active 30-day plan entitlement, and privacy/notification preferences.
- **Fields:**
  - `_id`: `ObjectId` (PK, auto)
  - `name`: `string` (required, 2–100 chars, trimmed)
  - `email`: `string | null` (required until anonymized; lowercase, trimmed)
  - `emailNormalized`: `string | null` (canonical email for duplicate prevention)
  - `passwordHash`: `string` (required, Argon2id)
  - `role`: `"user" | "admin"` (required, default `"user"`)
  - `status`: `"active" | "suspended" | "pending_deletion" | "anonymized"` (required, default `"active"`)
  - `emailVerifiedAt`: `Date | null` (default `null`)
  - `emailVerificationTokenHash`: `string | null`
  - `emailVerificationExpiresAt`: `Date | null`
  - `passwordResetTokenHash`: `string | null`
  - `passwordResetExpiresAt`: `Date | null`
  - `mfa`: `{ enabled: boolean, secretEncrypted: string | null, recoveryCodeHashes: string[], enrolledAt: Date | null }` (mandatory for `role === "admin"`, `ADR-010`)
  - `activePlan`: `{ planId: ObjectId (ref Plans), code: string, startedAt: Date, expiresAt: Date | null } | null` (optional until Phase 3 plan seeding)
  - `notificationPreferences`: `{ emailProduct: boolean, emailBilling: boolean, inAppAll: boolean }` (defaults `true`)
  - `acceptedTermsAt`: `Date` (required)
  - `lastLoginAt`: `Date | null`
  - `createdAt`, `updatedAt`: `Date` (timestamps)
- **Indexes & Constraints:**
  - Unique partial index: `{ emailNormalized: 1 }` (`partialFilterExpression: { emailNormalized: { $type: "string" } }`) — allows multiple anonymized `null` records.
  - `{ status: 1, createdAt: -1 }`, `{ "activePlan.code": 1, "activePlan.expiresAt": 1 }`.
- **TTL / Retention:** Retained while active; PII fields (`name` -> `"Deleted User"`, `email` -> `null`, `emailNormalized` -> `null`, `passwordHash` -> `""`) scrubbed on DPDP deletion completion.

### 3.2 `sessions`
- **Purpose:** Database-backed opaque user sessions for multi-device listing and selective/global revocation.
- **Fields:**
  - `_id`: `ObjectId` (PK)
  - `userId`: `ObjectId` (ref `users`, required)
  - `tokenHash`: `string` (required, SHA-256 hex of raw cookie token)
  - `userAgent`: `string` (max 512 chars)
  - `ipAddress`: `string` (masked/truncated or full per privacy config, max 64 chars)
  - `deviceLabel`: `string | null` (derived readable browser/OS label, max 120 chars)
  - `mfaVerifiedAt`: `Date | null` (tracks TOTP verification on admin sessions)
  - `expiresAt`: `Date` (required)
  - `revokedAt`: `Date | null` (default `null`)
  - `lastActiveAt`: `Date` (required)
  - `createdAt`: `Date`
- **Indexes & Constraints:**
  - Unique: `{ tokenHash: 1 }`
  - Compound: `{ userId: 1, revokedAt: 1, expiresAt: 1 }`
  - **TTL Index:** `{ expiresAt: 1 }` with `expireAfterSeconds: 0` (auto-purges expired sessions).
- **Retention:** Auto-deleted at `expiresAt`; immediately marked `revokedAt` on logout/password reset/account deletion.

### 3.3 `plans`
- **Purpose:** Configurable catalog of subscription tiers (Free, Pro, Business).
- **Fields:** `name`, `slug` (unique), `description`, `priceInPaise` (integer `>= 0`), `currency` (`"INR"`), `billingInterval` (`"none" | "one_time_30d" | "monthly"`), `durationDays`, `credits`, `wordLimit`, `maxCustomInstructionChars`, `maxDocumentVersions`, `features`, `isActive`, `isPublic`, `sortOrder`, `createdAt`, `updatedAt`.
- **Indexes:** Unique `{ slug: 1 }`; `{ isActive: 1, isPublic: 1, sortOrder: 1 }`.

### 3.3b `userPlans`
- **Purpose:** Tracks each user's active and historical plan assignments (`userId`, `planId`, `planSlug`, `planName`, `status`: `"active" | "expired" | "superseded" | "cancelled"`, `startsAt`, `expiresAt`, `activatedAt`, `source`, `metadata`).
- **Indexes:** Unique partial index `{ userId: 1 }` (`partialFilterExpression: { status: "active" }`) enforcing at most one active plan per user; `{ userId: 1, createdAt: -1 }`; `{ status: 1, expiresAt: 1 }`.

### 3.4 `payments`
- **Purpose:** Immutable financial record of Razorpay Orders, verification status, plan snapshots, and refunds.
- **Fields:**
  - `_id`: `ObjectId` (PK)
  - `userId`: `ObjectId` (ref `users`, required)
  - `planId`: `ObjectId` (ref `plans`, required)
  - `planSnapshot`: `{ code: string, name: string, priceInPaise: number, creditsGranted: number, durationDays: number }` (required — protects history from future plan edits)
  - `provider`: `"razorpay"` (required)
  - `providerOrderId`: `string` (required)
  - `providerPaymentId`: `string | null`
  - `idempotencyKey`: `string` (required)
  - `amountInPaise`: `number` (required, integer `> 0`)
  - `currency`: `"INR"` (required)
  - `status`: `"created" | "pending" | "authorized" | "captured" | "failed" | "refunded" | "partially_refunded"` (required)
  - `refundedAmountInPaise`: `number` (default `0`)
  - `failureReason`: `string | null`
  - `capturedAt`: `Date | null`
  - `createdAt`, `updatedAt`: `Date`
- **Indexes & Constraints:**
  - Unique: `{ providerOrderId: 1 }`, `{ userId: 1, idempotencyKey: 1 }`
  - Unique sparse/partial: `{ providerPaymentId: 1 }` (`partialFilterExpression: { providerPaymentId: { $type: "string" } }`)
  - `{ userId: 1, createdAt: -1 }`, `{ status: 1, createdAt: -1 }`
- **Retention:** Statutory financial retention (e.g., 8 years in India; pending legal confirmation in `DECISIONS.md`). Never deleted on user account deletion.

### 3.5 `creditWallets`
- **Purpose:** Authoritative per-user credit balance separating expiring plan credits from non-expiring promotional credits.
- **Fields:**
  - `_id`: `ObjectId` (PK)
  - `userId`: `ObjectId` (ref `users`, required)
  - `planCredits`: `number` (required, integer `>= 0`, default `0`)
  - `planCreditsExpiresAt`: `Date | null` (default `null`)
  - `promoCredits`: `number` (required, integer `>= 0`, default `0`)
  - `reservedPlanCredits`: `number` (required, integer `>= 0`, default `0`)
  - `reservedPromoCredits`: `number` (required, integer `>= 0`, default `0`)
  - `availableCredits`: `number` (required, integer `>= 0` — invariant: `planCredits + promoCredits`)
  - `reservedCredits`: `number` (required, integer `>= 0` — invariant: `reservedPlanCredits + reservedPromoCredits`)
  - `updatedAt`: `Date`
- **Indexes & Constraints:**
  - Unique: `{ userId: 1 }`
  - `{ planCreditsExpiresAt: 1 }` (for expiration sweeper)
- **Validation:** Mongoose schema + atomic update filters enforce `planCredits >= 0`, `promoCredits >= 0`, `reservedCredits >= 0`.

### 3.6 `creditTransactions`
- **Purpose:** Strictly append-only ledger of every credit mutation.
- **Fields:**
  - `_id`: `ObjectId` (PK)
  - `userId`: `ObjectId` (ref `users`, required)
  - `walletId`: `ObjectId` (ref `creditWallets`, required)
  - `type`: `"PLAN_GRANT" | "PROMOTIONAL_GRANT" | "RESERVATION" | "CONSUMPTION" | "REFUND" | "EXPIRATION" | "ADMIN_ADJUSTMENT"` (required)
  - `bucket`: `"plan" | "promo" | "mixed"` (required)
  - `amount`: `number` (required, signed integer; positive for credit, negative for debit)
  - `balanceAfter`: `number` (required, integer `>= 0`)
  - `referenceType`: `"plan" | "reservation" | "job" | "payment" | "admin" | "system"` (required)
  - `referenceId`: `string` (required)
  - `idempotencyKey`: `string` (required)
  - `actorId`: `ObjectId | null` (set for admin adjustments)
  - `description`: `string` (required, max 500 chars)
  - `metadata`: `object`
  - `createdAt`: `Date` (required, immutable)
- **Indexes & Constraints:**
  - Unique: `{ idempotencyKey: 1 }`
  - `{ userId: 1, createdAt: -1 }`, `{ referenceType: 1, referenceId: 1 }`
- **Retention:** Immutable ledger; retained alongside financial records for audit/reconciliation.

### 3.6b `creditReservations`
- **Purpose:** Tracks credit holds across processing lifecycles (`RESERVED`, `FINALIZED`, `REFUNDED`, `EXPIRED`).
- **Fields:** `userId`, `walletId`, `amount`, `reservedFromPlan`, `reservedFromPromo`, `status`, `referenceType`, `referenceId`, `idempotencyKey`, `reservedAt`, `finalizedAt`, `refundedAt`, `expiresAt`.
- **Indexes:** Unique `{ userId: 1, idempotencyKey: 1 }`; `{ userId: 1, status: 1, createdAt: -1 }`; `{ status: 1, expiresAt: 1 }`.

### 3.7 `usageRecords`
- **Purpose:** AI processing telemetry and cost accounting per completed/failed AI invocation.
- **Fields:**
  - `_id`: `ObjectId` (PK)
  - `userId`: `ObjectId` (ref `users`, required)
  - `jobId`: `ObjectId` (ref `humanizationJobs`, required)
  - `provider`: `string` (required, e.g., `"gemini"`)
  - `model`: `string` (required)
  - `promptVersionId`: `ObjectId` (ref `promptVersions`, required)
  - `inputWords`: `number` (required)
  - `outputWords`: `number` (required)
  - `inputTokens`: `number` (required, default `0`)
  - `outputTokens`: `number` (required, default `0`)
  - `estimatedCostUsd`: `number` (required, default `0`)
  - `creditsCharged`: `number` (required)
  - `durationMs`: `number` (required)
  - `createdAt`: `Date`
- **Indexes & Constraints:**
  - Unique: `{ jobId: 1 }`
  - `{ userId: 1, createdAt: -1 }`, `{ createdAt: -1, provider: 1, model: 1 }`
- **Retention:** Retained for analytics (contains no user document text).

### 3.8 `documents`
- **Purpose:** User-saved writing documents created or edited in TipTap.
- **Fields:**
  - `_id`: `ObjectId` (PK)
  - `userId`: `ObjectId` (ref `users`, required)
  - `title`: `string` (required, 1–200 chars)
  - `originalText`: `string` (required)
  - `rewrittenText`: `string | null`
  - `tiptapContentJson`: `object | null` (optional structured TipTap JSON)
  - `lastConfig`: `{ tone: string, writingLevel: string, rewriteIntensity: string, customInstructions?: string }`
  - `wordCount`: `number` (required, integer `>= 0`)
  - `isDeleted`: `boolean` (default `false`)
  - `createdAt`, `updatedAt`: `Date`
- **Indexes & Constraints:**
  - `{ userId: 1, isDeleted: 1, updatedAt: -1 }`
- **Retention:** Hard-deleted immediately on user document deletion or DPDP account deletion.

### 3.9 `documentVersions`
- **Purpose:** Capped revision snapshots of saved documents.
- **Fields:**
  - `_id`: `ObjectId` (PK)
  - `documentId`: `ObjectId` (ref `documents`, required)
  - `userId`: `ObjectId` (ref `users`, required)
  - `versionNumber`: `number` (required, integer `>= 1`)
  - `originalText`: `string` (required)
  - `rewrittenText`: `string` (required)
  - `jobId`: `ObjectId | null` (ref `humanizationJobs`)
  - `createdAt`: `Date`
- **Indexes & Constraints:**
  - Unique: `{ documentId: 1, versionNumber: 1 }`
  - `{ userId: 1, documentId: 1, createdAt: -1 }`
- **Retention:** Capped per plan (`maxDocumentVersions`); hard-deleted when parent document or user account is deleted.

### 3.10 `humanizationJobs`
- **Purpose:** State machine for every BullMQ humanization request, reservation tracking, and outbox/recovery coordination.
- **Fields:** `userId`, `jobId` (unique string), `idempotencyKey`, `status` (`"PENDING" | "QUEUED" | "PROCESSING" | "COMPLETED" | "FAILED" | "CANCELLED"`), `inputText`, `inputWordCount`, `creditsRequired`, `creditReservationId` (ref `creditReservations`), `settings` (`{ tone, style, strength }`), `provider`, `model`, `attemptCount`, `progress`, `cancelRequested`, `errorCode`, `errorMessage`, `startedAt`, `completedAt`, `failedAt`, `cancelledAt`, `expiresAt` (`null` by default).
- **Indexes:** Unique `{ jobId: 1 }`; Unique `{ userId: 1, idempotencyKey: 1 }`; `{ userId: 1, createdAt: -1 }`; `{ userId: 1, status: 1, createdAt: -1 }`; `{ status: 1, createdAt: 1 }`; partial TTL `{ expiresAt: 1 }`.

### 3.10b `humanizationResults`
- **Purpose:** Persisted output text and token/duration metadata for completed humanization jobs.
- **Fields:** `jobId` (unique string), `humanizationJobId` (ref `humanizationJobs`), `userId`, `humanizedText`, `outputWordCount`, `provider`, `model`, `inputTokens`, `outputTokens`, `processingDurationMs`, `createdAt`.
- **Indexes:** Unique `{ jobId: 1 }`; `{ userId: 1, createdAt: -1 }`.

### 3.10c `outboxEvents`
- **Purpose:** Transactional outbox guaranteeing MongoDB -> BullMQ `humanizer-jobs` delivery even if Redis is transiently unavailable.
- **Fields:** `eventType` (`"humanization.queued"`), `aggregateId` (`jobId`), `payload`, `status` (`"PENDING" | "PUBLISHED" | "FAILED"`), `attempts`, `lastError`, `publishedAt`, `nextAttemptAt`.
- **Indexes:** Unique `{ eventType: 1, aggregateId: 1 }`; `{ status: 1, nextAttemptAt: 1 }`.

### 3.11 `aiConfigurations`
- **Purpose:** Admin-configurable AI provider/model settings, token pricing, and validation thresholds.
- **Fields:**
  - `_id`: `ObjectId` (PK)
  - `provider`: `"gemini"` (required)
  - `model`: `string` (required, e.g., `"gemini-2.5-flash"`)
  - `isActive`: `boolean` (required, default `true`)
  - `temperature`: `number` (default `0.7`, range `0–2`)
  - `maxOutputTokens`: `number` (required)
  - `timeoutMs`: `number` (required, default `30000`)
  - `maxRetries`: `number` (required, default `2`)
  - `minOutputRatio`: `number` (default `0.4`)
  - `maxOutputRatio`: `number` (default `2.2`)
  - `inputCostPer1MTokensUsd`: `number` (required)
  - `outputCostPer1MTokensUsd`: `number` (required)
  - `updatedBy`: `ObjectId | null`
  - `createdAt`, `updatedAt`: `Date`
- **Indexes & Constraints:**
  - `{ isActive: 1, provider: 1 }`
- **Retention:** Permanent configuration history.

### 3.12 `promptVersions`
- **Purpose:** Version-controlled system and user prompt templates for humanization.
- **Fields:**
  - `_id`: `ObjectId` (PK)
  - `name`: `string` (required, e.g., `"humanizer-core"`)
  - `version`: `number` (required, integer `>= 1`)
  - `systemPrompt`: `string` (required)
  - `userPromptTemplate`: `string` (required)
  - `isActive`: `boolean` (required, default `false`)
  - `createdBy`: `ObjectId | null`
  - `createdAt`: `Date`
- **Indexes & Constraints:**
  - Unique: `{ name: 1, version: 1 }`
  - `{ name: 1, isActive: 1 }`
- **Retention:** Permanent (referenced by `UsageRecords`).

### 3.13 `notifications`
- **Purpose:** In-app user notifications with read state.
- **Fields:**
  - `_id`: `ObjectId` (PK)
  - `userId`: `ObjectId` (ref `users`, required)
  - `type`: `"welcome" | "payment_success" | "payment_failed" | "low_credits" | "plan_expiring" | "job_failed" | "support_reply" | "deletion_update"` (required)
  - `title`: `string` (required, max 160 chars)
  - `message`: `string` (required, max 500 chars)
  - `actionUrl`: `string | null`
  - `isRead`: `boolean` (default `false`)
  - `readAt`: `Date | null`
  - `dedupeKey`: `string | null` (prevents duplicate alerts)
  - `expiresAt`: `Date` (e.g., 90 days from creation)
  - `createdAt`: `Date`
- **Indexes & Constraints:**
  - `{ userId: 1, isRead: 1, createdAt: -1 }`
  - Unique sparse: `{ userId: 1, dedupeKey: 1 }` (`partialFilterExpression: { dedupeKey: { $type: "string" } }`)
  - **TTL Index:** `{ expiresAt: 1 }` (`expireAfterSeconds: 0`)
- **Retention:** Auto-expires after 90 days; deleted on account deletion.

### 3.14 `supportTickets`
- **Purpose:** Customer support ticket metadata and lifecycle.
- **Fields:**
  - `_id`: `ObjectId` (PK)
  - `userId`: `ObjectId` (ref `users`, required)
  - `ticketNumber`: `string` (required, human-readable e.g. `TKT-10042`)
  - `category`: `"account" | "payment" | "subscription" | "credits" | "humanizer" | "technical" | "other"` (required)
  - `subject`: `string` (required, 3–200 chars)
  - `status`: `"open" | "in_progress" | "waiting_for_user" | "resolved" | "closed"` (required, default `"open"`)
  - `priority`: `"low" | "normal" | "high"` (default `"normal"`)
  - `assignedAdminId`: `ObjectId | null` (ref `users`)
  - `lastMessageAt`: `Date` (required)
  - `createdAt`, `updatedAt`: `Date`
- **Indexes & Constraints:**
  - Unique: `{ ticketNumber: 1 }`
  - `{ userId: 1, createdAt: -1 }`, `{ status: 1, updatedAt: -1 }`
- **Retention:** Anonymized on DPDP account deletion if linked to billing disputes, or deleted per retention policy.

### 3.15 `supportMessages`
- **Purpose:** Text-only messages and admin internal notes on support tickets.
- **Fields:**
  - `_id`: `ObjectId` (PK)
  - `ticketId`: `ObjectId` (ref `supportTickets`, required)
  - `senderId`: `ObjectId` (ref `users`, required)
  - `senderRole`: `"user" | "admin"` (required)
  - `body`: `string` (required, 1–5000 chars)
  - `isInternalNote`: `boolean` (required, default `false` — never returned to normal users)
  - `createdAt`: `Date`
- **Indexes & Constraints:**
  - `{ ticketId: 1, createdAt: 1 }`

### 3.16 `auditLogs`
- **Purpose:** Immutable security and administrative audit trail.
- **Fields:**
  - `_id`: `ObjectId` (PK)
  - `actorId`: `ObjectId | null` (ref `users`)
  - `actorRole`: `"user" | "admin" | "system"` (required)
  - `action`: `string` (required, e.g., `"admin.user.suspend"`, `"admin.credit.adjust"`, `"privacy.deletion.requested"`)
  - `targetType`: `string` (required, e.g., `"user"`, `"plan"`, `"payment"`)
  - `targetId`: `string` (required)
  - `reason`: `string | null`
  - `metadata`: `object` (sanitized diff/context; never passwords/tokens)
  - `ipAddress`: `string | null`
  - `createdAt`: `Date` (required)
- **Indexes & Constraints:**
  - `{ actorId: 1, createdAt: -1 }`, `{ targetType: 1, targetId: 1, createdAt: -1 }`, `{ action: 1, createdAt: -1 }`
- **Retention:** Long-term immutable retention for security/compliance.

### 3.17 `webhookEvents`
- **Purpose:** Idempotency log for incoming Razorpay webhooks.
- **Fields:**
  - `_id`: `ObjectId` (PK)
  - `provider`: `"razorpay"` (required)
  - `eventId`: `string` (required — from `x-razorpay-event-id` header or deterministic payload hash)
  - `eventType`: `string` (required, e.g., `"payment.captured"`)
  - `status`: `"received" | "processed" | "ignored" | "failed"` (required)
  - `payload`: `object` (sanitized webhook payload)
  - `errorMessage`: `string | null`
  - `processedAt`: `Date | null`
  - `createdAt`: `Date`
- **Indexes & Constraints:**
  - Unique: `{ provider: 1, eventId: 1 }`
  - `{ status: 1, createdAt: -1 }`
- **Retention:** Retained 90+ days for payment reconciliation.

### 3.18 `deletionRequests`
- **Purpose:** Tracks DPDP account deletion requests, identity confirmation, and execution status.
- **Fields:**
  - `_id`: `ObjectId` (PK)
  - `userId`: `ObjectId` (ref `users`, required)
  - `status`: `"requested" | "processing" | "completed" | "cancelled"` (required)
  - `reason`: `string | null`
  - `scheduledFor`: `Date` (required)
  - `completedAt`: `Date | null`
  - `summary`: `{ documentsDeleted: number, sessionsRevoked: number, jobsScrubbed: number } | null`
  - `createdAt`, `updatedAt`: `Date`
- **Indexes & Constraints:**
  - `{ userId: 1, status: 1 }`, `{ status: 1, scheduledFor: 1 }`
- **Retention:** Retained as anonymized compliance proof (`userId` + timestamps, no PII).


---

## Phase 5 — Payment & Webhook Collections

### `payments` (`PaymentModel`)
- Fields: `userId`, `planId`, `internalOrderId` (unique), `razorpayOrderId` (unique), `razorpayPaymentId` (partial unique when string), `amountInPaise` (integer), `currency`, `status` (`CREATED | PENDING | AUTHORIZED | CAPTURED | FAILED | CANCELLED | REFUNDED | PARTIALLY_REFUNDED`), `checkoutSignatureVerified`, `paymentCapturedAt`, `planActivatedAt`, `failureCode`, `failureDescription`, `refundedAmountInPaise`, `refundIds`, `idempotencyKey`, `planSnapshot` (immutable plan snapshot at order creation), `createdAt`, `updatedAt`.
- Indexes: `{ internalOrderId: 1 }` (unique), `{ razorpayOrderId: 1 }` (unique), `{ userId: 1, idempotencyKey: 1 }` (unique), `{ razorpayPaymentId: 1 }` (partial unique), `{ userId: 1, createdAt: -1 }`, `{ status: 1, createdAt: -1 }`.

### `webhookEvents` (`WebhookEventModel`)
- Fields: `provider` (`"razorpay"`), `razorpayEventId`, `eventType`, `relatedOrderId`, `relatedPaymentId`, `processingStatus` (`RECEIVED | PROCESSED | IGNORED | FAILED`), `receivedAt`, `processedAt`, `failureReason`.
- Indexes: `{ provider: 1, razorpayEventId: 1 }` (unique), `{ receivedAt: -1 }`.

### `creditGrants` (`CreditGrantModel`) & Reservation Grant Allocations
- **`creditGrants`:** Tracks individual `PLAN_GRANT`, `PROMOTIONAL_GRANT`, and positive `ADMIN_ADJUSTMENT` balances (`initialAmount`, `remainingAmount`, `reservedAmount`, `consumedAmount`, `expiredAmount`, `expiresAt`, `status: ACTIVE | DEPLETED | EXPIRED`, unique `idempotencyKey`). Indexed on `{ userId: 1, bucket: 1, status: 1, expiresAt: 1, createdAt: 1, _id: 1 }` for FEFO allocation and `{ status: 1, bucket: 1, expiresAt: 1 }` for per-grant expiration.
- **`creditReservations.allocations`:** Records `{ grantId, amount, bucket }[]` for every reservation so finalization and refunds restore/consume the exact originating grants.

### Legacy Credit Grant Backfill Migration (`backfill-credit-grants.ts`)
- **Why & Who:** Existing wallets created prior to ADR-014 (`CreditGrantModel`) hold aggregate `planCredits` / `promoCredits` without `CreditGrant` records. Although `CreditsService` maintains runtime backward compatibility for legacy balances, running the backfill ensures legacy plan balances participate in FEFO ordering alongside new grants.
- **Dry-run (default, non-destructive):**
  ```powershell
  pnpm --filter @xzy/api exec tsx src/scripts/backfill-credit-grants.ts
  ```
- **Execution (non-production):**
  ```powershell
  pnpm --filter @xzy/api exec tsx src/scripts/backfill-credit-grants.ts --execute
  ```
- **Production Authorization:** Refuses to run in `NODE_ENV=production` unless both `--execute` and `--allow-production` are passed after taking a MongoDB snapshot/backup (`mongodump`).
- **Idempotency & Precautions:** Uses per-wallet MongoDB transactions and deterministic keys (`legacy-backfill:plan:<walletId>`, `legacy-backfill:promo:<walletId>`). Never modifies `CreditWallet` balances or `CreditLedger` entries, preserves `planCreditsExpiresAt` when present, and never invents an expiry when `null`.
