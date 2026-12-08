# xzy.ai — Billing, Plans & Credit Engine Specification

**Document Version:** 1.0  
**Status:** Phase 0 Baseline  
**Payment Provider (v1):** Razorpay Orders (30-day prepaid plans; no auto-renewing mandates)

---

## 1. Plans & Entitlements

> **Note:** Prices and credit quantities for paid tiers below are **configurable placeholders** stored in the `Plans` collection—not final commercial commitments (`UNRES-001`).

| Plan Code | Name | Duration | Price *(Placeholder)* | Credits | Max Words / Job *(Assumed)* | Custom Instructions *(Assumed)* |
|---|---|---|---|---|---|---|
| `free` | Free | Ongoing | ₹0 | 100 initial | 500 | <= 150 chars |
| `pro` | Pro | 30 days | *Placeholder (e.g., ₹299)* | *Placeholder (e.g., 1,000)* | 2,500 | <= 1,000 chars |
| `business` | Business | 30 days | *Placeholder (e.g., ₹999)* | *Placeholder (e.g., 5,000)* | 5,000 | <= 1,000 chars |

### Entitlement Rules
- Every registered user starts on `free` with `100` initial credits (`free_grant`).
- Purchasing `pro` or `business` sets `User.activePlan` for **30 days** (`expiresAt = now + 30 days`) and allocates the plan's `monthlyCredits` into `CreditWallets.planCredits` with `planCreditsExpiresAt = expiresAt`.
- When a 30-day paid pass expires without renewal, `User.activePlan` reverts to `free` limits.

---

## 2. Credit Pricing & Consumption Rules

### 2.1 Deterministic Input-Word Pricing (Confirmed)
$$\text{Estimated Credits} = \left\lceil \frac{\text{inputWordCount}}{100} \right\rceil \times \text{intensityMultiplier}$$

- **v1 Default:** `intensityMultiplier = 1.0` (configurable per intensity level in future).
- **Examples (at 1.0x):** 50 words = 1 credit; 100 words = 1 credit; 101 words = 2 credits; 450 words = 5 credits.
- **No Output Surprises:** Users are **never** charged extra if Gemini produces slightly more words than the input.

### 2.2 Consumption Order (Expiring First)
When reserving `N` credits:
1. Consume from `CreditWallets.planCredits` first (up to available `planCredits`), tracking `reservedFromPlan`.
2. Consume any remainder from `CreditWallets.promoCredits`, tracking `reservedFromPromo`.
3. Update `availableCredits = planCredits + promoCredits` and `reservedCredits = reservedPlanCredits + reservedPromoCredits`.

### 2.3 Credit Lifecycle Operations
All operations execute inside a **MongoDB `rs0` transaction** and append to `CreditTransactions`:

1. **Reservation (`humanization_reserve`):** Before enqueueing to BullMQ, verify `availableCredits >= N`, move `N` to `reservedCredits`, and create `HumanizationJob` (`status: "queued"`).
2. **Finalization (`humanization_debit`):** On valid AI completion, deduct `reservedPlanCredits` / `reservedPromoCredits` permanently and write `UsageRecord`.
3. **Failure / Cancellation Refund (`job_refund`):** On job failure (after bounded retries) or user cancellation (while `queued`), move `reservedFromPlan` / `reservedFromPromo` back to `planCredits` / `promoCredits` and append a `job_refund` transaction referencing `jobId`.
4. **Stale Reservation Recovery:** A scheduled worker job runs every 2–5 minutes to find `HumanizationJobs` in `queued` or `processing` older than the configured timeout (default 5 minutes), transitions them to `failed` (`ERROR_TIMEOUT_RECOVERED`), and refunds reserved credits idempotently.
5. **Plan Credit Expiration (`plan_expiry`):** *(Pending `UNRES-003` confirmation on rollover)* Default assumption: when `planCreditsExpiresAt < now`, a scheduled sweeper zeroes expired `planCredits` and appends a `plan_expiry` ledger entry without touching non-expiring `promoCredits`.
6. **Admin Adjustments (`admin_adjustment` / `admin_reversal`):** Admins can grant promotional credits or reverse erroneous transactions with a mandatory `reason` logged in `AuditLogs`.

---

## 3. Razorpay Orders Integration (v1)

### 3.1 Payment State Machine

```mermaid
stateDiagram-v2
    [*] --> created: "POST /payments/orders"
    created --> captured: "Signature verified OR payment.captured webhook"
    created --> failed: "payment.failed webhook"
    captured --> refunded: "Full refund processed"
    captured --> partially_refunded: "Partial refund processed"
```

### 3.2 Idempotent Fulfillment Service
Both `POST /api/v1/payments/verify` (client callback) and `POST /api/v1/payments/webhooks/razorpay` (server webhook) call the exact same `fulfillPaymentOrder()` service inside a MongoDB transaction:
1. Locate `Payment` by `providerOrderId`.
2. If `Payment.status === "captured"`, return immediately (no-op, idempotent).
3. Verify amount and currency match `Payment.amountInPaise` and `"INR"`.
4. Transition `Payment.status` -> `"captured"`, set `providerPaymentId` and `capturedAt`.
5. Update `User.activePlan` to the purchased plan for 30 days.
6. Credit `CreditWallets.planCredits` (+ `planSnapshot.creditsGranted`) and append `CreditTransaction` (`plan_purchase`, keyed by `idempotencyKey = "pay:" + providerPaymentId`).
7. Queue confirmation email + in-app notification.

### 3.3 Webhook Handling
- Verify `X-Razorpay-Signature` using `RAZORPAY_WEBHOOK_SECRET` on the **raw request body**.
- Insert `WebhookEvents` document with unique `(provider: "razorpay", eventId)`. If duplicate key (`11000`), return `200 { received: true }` immediately.
- Handle events:
  - `payment.captured` / `order.paid` -> `fulfillPaymentOrder()`
  - `payment.failed` -> mark `Payment.status = "failed"`, notify user
  - `refund.created` / `refund.processed` -> update `refundedAmountInPaise` and status (`refunded` / `partially_refunded`)

---

## 4. Business & Legal Decisions Requiring Confirmation

| Topic | Question to Confirm |
|---|---|
| **Final Pricing (`UNRES-001`)** | Confirm final INR (and any USD) prices and credit allowances for Free, Pro, and Business |
| **GST & Invoicing (`UNRES-002`)** | Are listed INR prices GST-inclusive (18% GST extracted) or GST-exclusive (+18% at checkout)? Do we issue Razorpay receipts or custom sequential GST invoices (with optional customer GSTIN)? |
| **Credit Rollover (`UNRES-003`)** | Confirm that unused 30-day `planCredits` expire at period end (recommended) vs. rolling over |
| **Refund Policy (`UNRES-004`)** | Define refund eligibility (e.g., within 7 days only if 0 plan credits consumed, or pro-rata) and whether refunds revoke remaining `planCredits` |
