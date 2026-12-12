# xzy.ai — Phase 9 Stage F.1 Engineering Remediation Audit

**Date:** 2026-12-12  
**Branch:** `main`  
**Mode:** Authorized engineering remediation + read-only historical Redis inventory (no production deployment, no live Razorpay keys, no destructive retention assumptions, no Git mutations)

---

## 1. Per-Finding Remediation Matrix

### Defect 1 — Playwright Rate-Limit Isolation

| Field | Details |
|---|---|
| **Finding** | Stage F full 8-suite Playwright run failed 3/8 specs (`notifications-support`, `payments`, `privacy`) with `429 Too many requests` after exceeding SEC-03's `120 req/min` global rate limit from `::1` and sharing dev Redis keys (`rl:*`) on port `4000`. |
| **Root cause** | `playwright.config.ts` reused the developer's port-`4000` API server (`NODE_ENV=development`) without a test-only rate-limit budget or isolated Redis key namespace, and Playwright's `url` probe interacted with local `http_proxy`. |
| **Files changed** | `apps/api/src/middleware/rate-limit.ts`, `apps/api/src/config/env.ts`, `apps/api/src/modules/auth/auth.routes.ts`, `apps/api/src/app.ts`, `apps/api/src/server.ts`, `playwright.config.ts`, `e2e/auth.spec.ts`, `e2e/dashboard.spec.ts`, `e2e/humanizer.spec.ts`, `apps/api/src/tests/security-hardening.integration.test.ts` |
| **Fix** | Added `E2E_TEST_MODE` (strictly rejected unless `NODE_ENV === "test"`) and `RATE_LIMIT_KEY_PREFIX` (namespacing Redis keys as `<prefix>:rl:...`; `e2e`/`test` prefixes rejected in `production`). Preserved all production defaults (`120 req/min` global, `10 req/hr` register, admin read/mutation limits). Isolated Playwright onto dedicated ports (`4010`/`5174`, TCP `port:` check) with `NODE_ENV=test`, `E2E_TEST_MODE=true`, and per-run `RATE_LIMIT_KEY_PREFIX=e2e:<runId>`. |
| **Regression test** | `apps/api/src/tests/security-hardening.integration.test.ts` (2 new tests verifying production 120/min default, fail-fast rejection of `E2E_TEST_MODE` outside `test`, rejection of `e2e` prefix in `production`, Redis namespace isolation, and real `429 RATE_LIMITED` enforcement) + full 8-suite Playwright run. |
| **Verification** | `pnpm test` (`security-hardening.integration.test.ts`: 7/7 PASS) + `pnpm exec playwright test --reporter=list` (**8/8 PASS**, exit code `0`, 1.0m). |
| **Status** | **PASS** |

---

### Defect 2 — Humanization Text Retention & Deletion Race Safeguards

| Field | Details |
|---|---|
| **Finding** | Active accounts retain `HumanizationJobModel.inputText` and `HumanizationResultModel.humanizedText` indefinitely (`expiresAt` never populated; `UNRES-005` unresolved). Additionally, audit identified a race where an in-flight `PROCESSING` humanization job could finish after account deletion and persist `HumanizationResultModel`. |
| **Root cause** | (1) Active-account retention duration is an unapproved product/privacy policy (`UNRES-005`). (2) `deletion.processor.ts` previously cancelled only `PENDING`/`QUEUED` jobs (not `PROCESSING`), and `humanizer.processor.ts` did not re-verify `inputText !== "[DELETED]"` atomically inside its finalization transaction. |
| **Files changed** | `apps/worker/src/processors/deletion.processor.ts`, `apps/worker/src/processors/humanizer.processor.ts`, `apps/worker/src/tests/humanizer.processor.test.ts`, `docs/UNRESOLVED_HUMANIZATION_RETENTION.md` |
| **Fix** | Implemented policy-independent deletion race safeguards: `deletion.processor.ts` now cancels `PENDING`/`QUEUED`/`PROCESSING` jobs (`cancelRequested: true`), and `humanizer.processor.ts` skips scrubbed jobs on retry and atomically checks `status: "PROCESSING", cancelRequested: false, inputText: { $ne: "[DELETED]" }` inside its finalization transaction before inserting `HumanizationResultModel`. Documented full storage audit, privacy risks, policy options, and post-approval plan in `docs/UNRESOLVED_HUMANIZATION_RETENTION.md` without inventing any TTL. |
| **Regression test** | `apps/worker/src/tests/humanizer.processor.test.ts` (new test proving mid-flight account deletion scrub/cancel prevents `HumanizationResultModel` persistence and retries do not restore deleted text). |
| **Verification** | `pnpm test` (`humanizer.processor.test.ts`: 4/4 PASS). Active-account TTL intentionally not activated. |
| **Status** | **BLOCKED** *(Code-level deletion race guard: **PASS**; Active-account retention policy: **`BLOCKED BY PRODUCT / PRIVACY DECISION`** under `UNRES-005`)* |

---

### Defect 3 — Privacy Export Completeness & Batched Pagination

| Field | Details |
|---|---|
| **Finding** | `PrivacyService.exportUserData()` omitted `HumanizationJob.inputText` (stripped by `toHumanizationJobDto`), omitted per-grant `CreditGrantModel` expiry details, and used silent `.limit(...)` caps (`100`–`2000`) without pagination or truncation notice. |
| **Root cause** | Export reused list DTOs and fixed-limit queries instead of cursor-paginated full-category queries with grant-level DTOs. |
| **Files changed** | `packages/shared-types/src/index.ts`, `packages/database/src/models/credit-grant.model.ts`, `apps/api/src/modules/privacy/privacy.service.ts`, `apps/api/src/tests/privacy.integration.test.ts` |
| **Fix** | Added `CreditGrantExportDto` + `toCreditGrantExportDto`, added `creditGrants` and `exportMetadata` (`complete`, `batchSize`, `truncatedCategories`, `counts`) to `PrivacyExportDto`, exported retained `inputText` (returning `null` when scrubbed `"[DELETED]"`), and implemented deterministic `_id`-cursor batching (`fetchAllCursorBatched`, default `batchSize = 200`) across all user-owned collections including chunked public support messages (`isInternalNote: false`). |
| **Regression test** | `apps/api/src/tests/privacy.integration.test.ts` (new test verifying `creditGrants` expiry, retained vs. scrubbed `inputText`, multi-batch pagination with `batchSize=2` and 5 records with zero duplicates, empty categories, other-user isolation, sensitive field exclusion, and `Content-Disposition` / `Cache-Control: no-store` headers). |
| **Verification** | `pnpm test` (`privacy.integration.test.ts`: 3/3 PASS) + `e2e/privacy.spec.ts` PASS. |
| **Status** | **PASS** |

---

### Defect 4 — Concurrency-Safe Stale-Processing Deletion Recovery

| Field | Details |
|---|---|
| **Finding** | `recoverPendingDeletionRequests()` only swept `status: "requested"` rows; a worker hard-crash after setting `status: "processing"` could strand a deletion request if BullMQ retries were exhausted or lost. |
| **Root cause** | `DeletionRequestModel` lacked lease ownership/expiration timestamps (`processingStartedAt`, `leaseExpiresAt`, `processingOwner`, `attemptCount`, `confirmationEmailEnqueuedAt`) and atomic claim semantics. |
| **Files changed** | `packages/database/src/models/deletion-request.model.ts`, `apps/worker/src/processors/deletion.processor.ts`, `apps/worker/src/tests/deletion.processor.test.ts` |
| **Fix** | Added lease/recovery fields and `{ status: 1, leaseExpiresAt: 1 }` index to `DeletionRequestModel`. Implemented atomic `findOneAndUpdate` lease claim (default 5-minute lease), transactional ownership check (`processingOwner`), immediate lease release on caught transient error (for fast retries) while preserving lease expiry takeover after hard crashes, atomic `confirmationEmailEnqueuedAt` claim (preventing duplicate confirmation emails), and updated `recoverPendingDeletionRequests()` to sweep both due `"requested"` and expired-lease `"processing"` requests. |
| **Regression test** | `apps/worker/src/tests/deletion.processor.test.ts` (3 new tests covering stale processing recovery, active unexpired lease protection, concurrent sweeper races, transient failure rollback + retry recovery, in-flight job scrubbing, and single confirmation email). |
| **Verification** | `pnpm test` (`deletion.processor.test.ts`: 5/5 PASS). |
| **Status** | **PASS** |

---

### Defect 5 — Persistent Notification / Low-Credit Deduplication (& BullMQ v5 Colon Fix)

| Field | Details |
|---|---|
| **Finding** | When `inAppAll: false` and email notifications are enabled, skipping `NotificationModel.create` left email deduplication dependent on BullMQ's completed `jobId`, which SEC-01 removes via `removeOnComplete: true`. Additionally, Playwright E2E surfaced a BullMQ v5 error (`Custom Id cannot contain :`) when notification email `idempotencyKey` contained colons from `dedupeKey`. |
| **Root cause** | No durable email-channel deduplication record existed independently of `NotificationModel` and Redis BullMQ retention; `enqueueEmailJob` passed colon-containing `idempotencyKey` directly as BullMQ `jobId`. |
| **Files changed** | `packages/database/src/models/notification-dedupe.model.ts`, `packages/database/src/index.ts`, `apps/worker/src/processors/notification.processor.ts`, `apps/api/src/modules/notifications/notifications.service.ts`, `apps/worker/src/processors/deletion.processor.ts`, `packages/queues/src/index.ts`, `packages/queues/src/tests/queues.test.ts`, `apps/worker/src/tests/notification.processor.test.ts` |
| **Fix** | Created `NotificationDedupeModel` (`notificationDedupes`, unique `{ userId, type, channel, dedupeKey }`, 30-day TTL, pending claim lease for crash recovery, claim release on transient enqueue error) and wired it into `emitWorkerNotification` and `NotificationsService.emitNotification` without creating in-app records when `inAppAll: false` and without weakening SEC-01 `removeOnComplete: true`. Normalized `:` to `-` in `enqueueEmailJob`'s BullMQ `jobId`. |
| **Regression test** | `apps/worker/src/tests/notification.processor.test.ts` (2 new multi-scenario tests covering `inAppAll: false` + email enabled, both disabled, preference changes, concurrent workers, transient email failure retry, stale crash claim reclaim, next UTC day, and BullMQ completed-job removal) + `packages/queues/src/tests/queues.test.ts` (colon sanitization test). |
| **Verification** | `pnpm test` (`notification.processor.test.ts`: 4/4 PASS, `queues.test.ts`: 2/2 PASS) + `e2e/notifications-support.spec.ts` PASS with zero BullMQ errors. |
| **Status** | **PASS** |

---

### Missing Stage B Completion Document

| Field | Details |
|---|---|
| **Finding** | Standalone `docs/PHASE_9_STAGE_B_COMPLETION.md` was absent. |
| **Files changed** | Created `docs/PHASE_9_STAGE_B_COMPLETION.md` based strictly on verified source files and executed tests. |
| **Status** | **PASS** |

---

## 2. Historical Local Redis Token Residue — Read-Only Inventory & Cleanup Proposal

**NO keys were deleted during Stage F.1** (awaiting explicit owner approval). Zero raw tokens were printed or logged.

### Read-Only Inventory (`xzy-redis`, `bull:email-jobs:*`)
- **Queue name:** `email-jobs`
- **Queue state counts:** `waiting = 0`, `active = 0`, `delayed = 0`, `failed = 0`, `completed = 171`
- **Breakdown of the 171 completed jobs:**
  - `170` jobs of type `verification` (ID prefix `verify-*`, all `170` contain pre-SEC-01 verification URLs).
  - `1` job of type `security_alert` (`sec-chpw-6b188321269e61631442c25d-1796768580553`, no sensitive action URL).
  - `0` jobs of type `password_reset`.
- **Timestamp range:** `2026-12-08T22:14:30.034Z` to `2026-12-11T11:47:34.747Z` (all > 24 hours old; email verification tokens expire after 24 hours; all pre-date Stage C SEC-01).
- **Sample sanitized job IDs:** `verify-6b1881451c17f6215eb8bd10-ea7201101741cc13`, `verify-6b188158386a2af31d7a9383-9941d4b8b7c95e05`, `verify-6b188321269e61631442c25d-02c3c0c1e1791be0`, `sec-chpw-6b188321269e61631442c25d-1796768580553`, `verify-6b188321269e61631442c25d-752487c1fc6d6ef8`.

### Proposed Targeted Cleanup (Pending Explicit User Approval)
- **Proposed count:** **170 completed `verify-*` jobs** only (leaves `security_alert`, queue metadata, and any active/waiting/delayed jobs untouched; does NOT run `FLUSHDB`/`FLUSHALL`).
- **Impact:** Zero impact on active workflows (all 170 jobs are completed and their 24h verification tokens have already expired). Eliminates historical pre-SEC-01 token residue from the local dev Redis volume.
- **Controlled PowerShell command (run only after approval):**
  ```powershell
  $ids = docker exec xzy-redis redis-cli ZRANGE bull:email-jobs:completed 0 -1 | Where-Object { $_ -like "verify-*" }
  Write-Output ("Targeted completed verify-* jobs to remove: " + $ids.Count)
  foreach ($id in $ids) {
    docker exec xzy-redis redis-cli ZREM bull:email-jobs:completed $id | Out-Null
    docker exec xzy-redis redis-cli DEL "bull:email-jobs:$id" "bull:email-jobs:$id:logs" | Out-Null
  }
  ```
