# xzy.ai — Phase 9 Stage B Completion Report
## DPDP Privacy Backend (Personal Data Export, Deletion Requests & Background Anonymization)

**Document Created:** 2026-12-12 (backfilled during Stage F.1 from verified source code and executed test suites)  
**Stage B Status:** **PASS** *(enhanced in Stage F.1 with complete cursor-batched export pagination, `creditGrants`/`inputText` inclusion, and lease-based stale-processing deletion recovery)*

---

## 1. Stage B Scope

Implemented the backend and worker infrastructure required for user-initiated DPDP personal data export and account deletion/anonymization without altering financial accounting or ADR-014 invariants:
- `DeletionRequestModel` (`deletionRequests` collection) with active-request partial unique index.
- Shared privacy DTOs (`DeletionRequestDto`, `DeletionRequestSummaryDto`, `PrivacyExportDto`), Zod validation (`createDeletionRequestSchema`), and route contracts (`/api/v1/privacy/export`, `/api/v1/privacy/deletion-request`).
- `PrivacyService`, `PrivacyController`, and `/api/v1/privacy/*` Express routes with authentication, CSRF/Origin validation, and per-user rate limits.
- Background `deletion.processor.ts` running on the `maintenance-jobs` BullMQ queue with periodic worker recovery (`recoverPendingDeletionRequests`) and `deletion_update` confirmation email delivery.

---

## 2. Files Created & Modified in Stage B

### Created
- `packages/database/src/models/deletion-request.model.ts` — `DeletionRequestModel` and `toDeletionRequestDto`.
- `apps/api/src/modules/privacy/privacy.service.ts` — `exportUserData`, `getLatestDeletionRequest`, `requestAccountDeletion`.
- `apps/api/src/modules/privacy/privacy.controller.ts` — `GET /export` (JSON attachment + `Cache-Control: no-store`), `GET /deletion-request`, `POST /deletion-request` (clears session & CSRF cookies).
- `apps/api/src/modules/privacy/privacy.routes.ts` — Authenticated, CSRF-protected, rate-limited router.
- `apps/worker/src/processors/deletion.processor.ts` — Transactional deletion/anonymization processor and recovery sweeper.
- `apps/api/src/tests/privacy.integration.test.ts` — Real MongoDB `rs0` integration tests for export and deletion request APIs.
- `apps/worker/src/tests/deletion.processor.test.ts` — Real MongoDB `rs0` worker tests for deletion, refund, anonymization, financial preservation, and recovery.

### Modified
- `packages/shared-types/src/index.ts`, `packages/api-contracts/src/index.ts`, `packages/validation/src/index.ts`, `packages/database/src/index.ts`, `packages/queues/src/index.ts` — Added privacy contracts, schemas, `AccountDeletionJobPayload`, and `enqueueAccountDeletion`.
- `apps/api/src/app.ts`, `apps/api/src/server.ts`, `apps/worker/src/worker.ts`, `apps/worker/src/processors/email.processor.ts` — Mounted `/api/v1/privacy`, wired `account-deletion` queue processing, periodic recovery timer, and `deletion_update` email template.

---

## 3. Privacy Export Behavior

- Endpoint: `GET /api/v1/privacy/export` (`requireAuth`, per-user rate limit).
- Response headers: `Content-Type: application/json; charset=utf-8`, `Content-Disposition: attachment; filename="xzy-data-export-YYYY-MM-DD.json"`, `Cache-Control: no-store`.
- Exports strictly user-owned data scoped to `req.auth.user._id`: `profile`, `sessions`, `plans`, `creditWallet`, `creditGrants` *(added in Stage F.1)*, `creditLedger`, `payments`, `documents`, `humanizationJobs` (with retained `inputText` and `humanizedText`; scrubbed text exported as `null`), `notifications`, `supportTickets` (public `isInternalNote: false` messages only), and `deletionRequest`.
- Strictly excludes `passwordHash`, `mfa.secretEncrypted`, `mfa.recoveryCodeHashes`, verification/reset token hashes, session `tokenHash`, admin `isInternalNote: true` messages, and other users' records.
- Records an immutable `AuditLogModel` entry (`action: "privacy.data.exported"`).

---

## 4. Deletion Request Flow, Worker & Recovery

1. **Request (`POST /api/v1/privacy/deletion-request`):**
   - Validates `password` (via Argon2id `verifyPassword`) and exact `confirmText === "DELETE"`.
   - Inside a MongoDB `rs0` transaction: creates `DeletionRequestModel` (`status: "requested"`, guarded against duplicate active requests by a partial unique index), sets `UserModel.status = "pending_deletion"`, revokes all active `SessionModel` records immediately, and writes `AuditLogModel` (`privacy.deletion.requested`).
   - Clears `xzy_session` and `xzy_csrf` cookies and enqueues an `account-deletion` job on `maintenance-jobs` (best-effort; worker sweeper recovers if Redis publish fails).
2. **Background Processing (`deletion.processor.ts`):**
   - Atomically claims due `requested` or stale-lease `processing` requests *(lease recovery hardened in Stage F.1)*.
   - Inside a MongoDB `rs0` transaction:
     - Refunds all active `RESERVED` credit reservations via `CreditsService.refundReservation`.
     - Cancels `PENDING`/`QUEUED`/`PROCESSING` humanization jobs (`cancelRequested: true`).
     - Revokes any remaining active sessions.
     - Hard-deletes `documents`, `notifications`, `notificationDedupes`, and `humanizationResults`.
     - Scrubs `humanizationJobs.inputText` to `"[DELETED]"` and clears `errorMessage`.
     - Redacts user `supportMessages` (`"[REDACTED_ON_ACCOUNT_DELETION]"`) and `supportTickets.subject`.
     - Anonymizes `users` PII (`name: "Deleted User"`, `email: null`, `emailNormalized: null`, random anonymized `passwordHash`, `status: "anonymized"`, MFA cleared).
     - **Preserves** financial and compliance records (`payments`, `creditTransactions`, `creditGrants`, `auditLogs`).
     - Marks `DeletionRequest` `"completed"` with summary counts and writes `AuditLogModel` (`privacy.deletion.completed`).
   - Enqueues a single `deletion_update` confirmation email to the pre-anonymization email address using atomic `confirmationEmailEnqueuedAt` claim and deterministic `idempotencyKey`.

---

## 5. Security Controls & Verification Evidence

- **Controls:** Authenticated ownership scoping, Argon2id current-password verification, exact `"DELETE"` confirmation, CSRF/Origin validation, immediate session revocation, single-use active deletion index, atomic transactions, and zero secret exposure.
- **Verified Tests:**
  - `apps/api/src/tests/privacy.integration.test.ts` (real MongoDB `rs0`): verifies unauthenticated rejection (`401`), ownership isolation, exclusion of internal notes/secrets, export headers, audit logging, invalid password (`401`) / confirmation (`400`) rejection, immediate session revocation, `pending_deletion` state, and (in Stage F.1) `creditGrants` expiry + retained/scrubbed `inputText` + multi-batch pagination.
  - `apps/worker/src/tests/deletion.processor.test.ts` (real MongoDB `rs0`): verifies personal content hard-deletion/scrubbing, active reservation refund, PII anonymization, financial/audit preservation, single confirmation email, idempotent retries, and (in Stage F.1) stale-lease crash recovery & concurrency safety.

---

## 6. Known Limitations & Unresolved Decisions

- **Active-Account Humanization Retention (`UNRES-005`):** Active accounts retain `humanizationJobs.inputText` and `humanizationResults.humanizedText` indefinitely until a retention window is formally approved by the product owner (see [UNRESOLVED_HUMANIZATION_RETENTION.md](UNRESOLVED_HUMANIZATION_RETENTION.md)).
- **Statutory Financial/Audit Retention (`UNRES-005`):** Anonymized `payments`, `creditTransactions`, `creditGrants`, and `auditLogs` are retained indefinitely pending legal confirmation of statutory retention periods.
