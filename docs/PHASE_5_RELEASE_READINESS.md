# xzy.ai — Phase 5 Release Readiness Report

**Audit Date:** 2026-12-11  
**Scope:** Phase 5 (Razorpay Payment Integration), Approved ADR-014 (Option A — Supersede with Credit Preservation & FEFO), and Legacy Credit Grant Migration Safety.

---

## A. Executive Summary

- **Overall Phase 5 Status:** **CONDITIONALLY READY**
- **Implemented & Automated-Verified:**
  - Server-side Razorpay Order creation (`POST /api/v1/payments/orders`), Checkout signature verification + independent Razorpay payment fetch (`POST /api/v1/payments/verify`), raw-body HMAC webhooks (`POST /api/v1/payments/webhook` and `POST /api/v1/webhooks/razorpay`), explicit payment state machine (`payment-state-machine.ts`), and centralized ACID `PaymentFulfillmentService`.
  - Approved **ADR-014 (Option A — Supersede)** with per-grant accounting (`CreditGrantModel`), FEFO consumption, per-grant expiration, and exact per-grant reservation/refund restoration.
  - Idempotent legacy credit grant backfill (`backfill-credit-grants.ts`) with dry-run default and `--allow-production` guard.
  - Worker payment reconciliation (`reconcilePendingPayments`) and stale order expiration (`EXPIRED`).
  - Frontend Checkout integration (`/pricing`, `/billing`, `/credits`) and MFA-protected admin payment/webhook endpoints.
  - Live Razorpay Test Mode Order creation verified (`order_UATH***`, `29900 INR`, `status: created`).
- **Pending / Blocked for Full Release:**
  - Interactive Razorpay Test Mode Checkout completion in a browser and live Razorpay Dashboard webhook delivery via `ngrok`.
  - Unresolved business/legal policies (GST/invoices, refund eligibility & credit clawback, final commercial pricing/allowances, production email provider, statutory data retention).

---

## B. Migration Report (`backfill-credit-grants.ts`)

- **Dry-Run (`pnpm --filter @xzy/api exec tsx src/scripts/backfill-credit-grants.ts`):**
  - `environment: "development"`, `database: "xzy_ai"`, `mode: "DRY_RUN"`, `dryRun: true`
  - `walletsInspected: 76`, `walletsRequiringBackfill: 68`, `walletsSkipped: 8`, `existingGrantsDetected: 8`
  - `missingPlanCredits: 6779`, `missingPromoCredits: 0`, `planGrantsCreated: 68`, `totalCreditsBackfilled: 6779`
  - Zero records written during dry-run.
- **Local Execution (`--execute`):**
  - `planGrantsCreated: 68`, `totalCreditsBackfilled: 6779`.
- **Idempotent Rerun (`--execute` second time):**
  - `walletsInspected: 76`, `walletsRequiringBackfill: 0`, `walletsSkipped: 76`, `existingGrantsDetected: 76`, `planGrantsCreated: 0`, `totalCreditsBackfilled: 0`.
- **Accounting Invariants Verified (Real MongoDB `rs0`):**
  - `initialAmount === remainingAmount + reservedAmount + consumedAmount + expiredAmount`
  - `wallet.planCredits === sum(ACTIVE plan grant remainingAmount)`
  - `wallet.promoCredits === sum(ACTIVE promo grant remainingAmount)`
  - `wallet.reservedCredits === sum(grant reservedAmount)`
  - `wallet.availableCredits === wallet.planCredits + wallet.promoCredits`
- **Production Rollout & Backup Precautions:**
  1. Take a MongoDB backup/snapshot (`mongodump`) before execution.
  2. Run dry-run first and inspect counts.
  3. Execute with `NODE_ENV=production` using `--execute --allow-production` (script refuses production writes without `--allow-production`).
  4. Rollback consideration: migration only inserts `CreditGrant` docs with `referenceType: "migration"` and never mutates `CreditWallet` or `CreditLedger`; if needed, migration grants can be removed by `referenceType: "migration"` without affecting balances.

---

## C. Razorpay Test Mode Report

| Check | Mode | Result | Notes |
|---|---|---|---|
| Env validation (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`) | Local `.env` | **PASS** | `rzp_test_*` prefix verified; zero secrets in `VITE_*` |
| `RazorpayHttpClient.createOrder` & `GET /v1/orders/:id/payments` | Live Razorpay Test Mode | **PASS** | `order_UATH***` & `order_UAT7***` (`29900 INR`, `pro`) exist on Razorpay Test Mode; `order_UA53***` expired cleanly (`EXPIRED`) |
| Order creation, Checkout verify, webhook HMAC, deduplication, rollback, refunds | Automated (`payments.integration.test.ts`, real `rs0`) | **PASS** | 7/7 integration tests passed (mocked `RazorpayGateway`) |
| Worker `reconcilePendingPayments` recovery & expiration | Automated (`payment-recovery.test.ts`, real `rs0`) | **PASS** | 3/3 integration tests passed (mocked `RazorpayGateway`); local `order_UA53***` expired to `EXPIRED` |
| Frontend Checkout success/failure/dismissal & history | Automated (`e2e/payments.spec.ts`) | **PASS** | Stubbed `window.Razorpay` & mocked payment endpoints |
| Interactive browser Razorpay Checkout modal payment | Manual Test Mode | **PASS** | `order_UATSaHJiGfSm50` (`pay_UATTZ9***`, `99900 INR` Business plan): `CAPTURED` + `FULFILLED`, `checkoutSignatureVerified: true`, 30-day plan (`2027-01-09T20:23:43.750Z`), `paid-plan-grant:6b1b0a03c871ec73d38fa21c` (`5000`); subsequent Business purchase superseded prior plan (`supersededPlansCount: 2`, `activePlansCount: 1`, `walletAvailable: 10094`, `sumActiveGrants: 10094`, `allGrantInvariantsHold: true`) |
| Live Razorpay Dashboard webhook delivery (`payment.captured` & `order.paid`) | Live Razorpay Test Mode | **PASS** | `webhookEvents` recorded `payment.captured` (`UAU0F1H91s***`, `PROCESSED`) and `order.paid` (`UAU0FN3CgL***`, `PROCESSED`) for `order_UAU02hX1i6kr9n` (`pay_UAU0A9***`) with `failureReason: null`; only 1 `UserPlan` & 1 `CreditGrant` created (`walletAvailable: 15094 === sumActiveGrants`, `allGrantInvariantsHold: true`) |
| Duplicate identical-eventId webhook resend from Dashboard | Live Razorpay Test Mode | **NOT TESTED** | `order.paid` + `payment.captured` on `order_UAU02hX1i6kr9n` proved live cross-event idempotency; identical `razorpayEventId` resend verified in `payments.integration.test.ts` (PASS), not separately resent in Dashboard |
| Live second/subsequent paid plan ADR-014 supersession | Live Razorpay Test Mode | **PASS** | Verified in `xzy_ai` (`total: 4` plans, `active: 1`, `superseded: 3`, `walletAvailable: 15094 === sumActiveGrants`, `allGrantInvariantsHold: true`); `order_UATSaHJiGfSm50` remains `CAPTURED` + `FULFILLED` (`1` grant) |

---

## D. Security Audit

- **Passed (Code Audit + Automated Tests):**
  - Raw-body webhook HMAC-SHA256 verification (`express.raw` mounted before `express.json()`, Origin, and CSRF middleware on `/api/v1/payments/webhook` and `/api/v1/webhooks/razorpay`).
  - Constant-time signature comparisons (`crypto.timingSafeEqual`).
  - Server-side plan price/currency calculation (`PlanModel.priceInPaise`) and independent `razorpay.fetchPayment` verification before fulfillment.
  - Ownership checks (`userId` scoped) on all user payment routes.
  - Idempotent order creation, webhook deduplication, and `paid-plan-grant:<paymentId>` fulfillment.
  - Admin endpoints (`/api/v1/admin/payments*`, `/api/v1/admin/webhook-events`) protected by admin role + verified TOTP MFA.
  - Zero Razorpay secrets in `apps/web` or logs; `.env` ignored by `.gitignore`.
- **Not Tested Live:** Live Razorpay Dashboard webhook replay against `ngrok`.

---

## E. Billing & Accounting Audit

- **Passed (Code Audit + Automated Tests on `rs0`):**
  - Transactional plan activation (`PlansService.activatePaidPlanFromPayment` inside `PaymentFulfillmentService`).
  - Approved ADR-014 Option A: prior active `UserPlan` marked `superseded`; new 30-day `UserPlan` starts at verified fulfillment; prior `CreditGrant` expiry preserved; FEFO consumption; exact per-grant reservation/finalization/refund; non-expiration of reserved credits; append-only `CreditLedger`.
  - Legacy wallet compatibility (`syncNextPlanExpiry` preserves `planCreditsExpiresAt` when untracked legacy `planCredits` remain).
- **Unresolved Policies Preserved (Unchanged):** GST/invoices, refund eligibility, refund credit clawback, final commercial pricing/credit allowances, production email provider, statutory data retention.

---

## F. Quality Gates

- `pnpm build` — **PASS** (exit `0`, 13 workspace projects)
- `pnpm typecheck` — **PASS** (exit `0`)
- `pnpm lint` — **PASS** (exit `0`)
- `pnpm test` — **PASS** (exit `0`):
  - `apps/api`: **8 test files, 34/34 passed** on real MongoDB `rs0` (including `credit-accounting-audit.integration.test.ts` **4/4**, `adr014-supersede.integration.test.ts` **3/3**, `payments.integration.test.ts` **7/7**)
  - `apps/worker`: **all passed** (including `payment-recovery.test.ts` **3/3**)
  - `packages/integrations`: **3/3 passed**; `packages/validation`: **2/2 passed**; `packages/ai`, `apps/web`: **all passed**
- `pnpm exec playwright test --reporter=list` — **PASS** (**4/4 passed** in 27.9s: `auth.spec.ts`, `billing-credits.spec.ts`, `humanizer.spec.ts`, `payments.spec.ts`)
- `docker compose config --quiet` — **PASS** (exit `0`)

---

## G. Remaining Blockers

1. **Manual Razorpay Test Mode Verification:** Complete one interactive browser Test Mode Checkout payment and live `ngrok` webhook delivery + duplicate resend in Razorpay Test Dashboard.
2. **Unresolved Commercial & Legal Decisions:** Finalize GST/invoicing, refund eligibility & credit clawback, final pricing/allowances, production email provider, and statutory data retention before production launch.

---

## H. Phase 5 Release Decision

**CONDITIONALLY READY**

Phase 5 is **ready for interactive Razorpay Test Mode verification** and local/staging sign-off: all automated quality gates, real MongoDB `rs0` transactional tests, ADR-014 FEFO/supersession tests, and legacy migration dry-run/execute/idempotency checks pass cleanly. Production release remains conditional on completing the manual Razorpay Test Mode checkout/webhook verification and resolving the commercial/legal policy register items above.
