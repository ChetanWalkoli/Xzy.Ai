# xzy.ai — Unresolved Humanization Text Retention Policy (`UNRES-005`)

**Status:** **`BLOCKED BY PRODUCT / PRIVACY DECISION`**  
**Related Decision Register Entry:** `UNRES-005` (`docs/DECISIONS.md`)  
**Last Audited:** 2026-12-12 (Phase 9, Stage F.1)

> [!IMPORTANT]
> Engineering has **not** invented or activated an automatic active-account TTL for humanization text. No customer text is automatically deleted for active accounts until the product owner and legal counsel approve a retention policy below.

---

## 1. Data Fields & Storage Locations Affected

| Collection / Store | Sensitive Content Fields | Purpose | Current Active-Account Retention | Account Deletion Behavior (Implemented & Verified) |
|---|---|---|---|---|
| MongoDB `humanizationJobs` (`HumanizationJobModel`) | `inputText` (user-submitted raw text) | Asynchronous worker input, job history view, original/output comparison | Retained indefinitely (`expiresAt` defaults to `null`; partial TTL index exists on `expiresAt` but is not populated by `HumanizationsService.submit()`) | Scrubbed to `"[DELETED]"`, `errorMessage` cleared to `null`; `PENDING`/`QUEUED`/`PROCESSING` jobs marked `CANCELLED` (`cancelRequested: true`) so in-flight workers/retries cannot persist output |
| MongoDB `humanizationResults` (`HumanizationResultModel`) | `humanizedText` (AI-rewritten text) | Result retrieval (`/api/v1/humanizations/:jobId/result`) & history lookup | Retained indefinitely (no `expiresAt` field or TTL index) | Hard-deleted (`HumanizationResultModel.deleteMany({ userId })`) |
| MongoDB `documents` (`DocumentModel`) | `title`, `originalText`, `humanizedText` | Explicitly user-saved workspace documents (`/documents`) | Retained until user deletes document or deletes account | Hard-deleted (`DocumentModel.deleteMany({ userId })`) |
| Redis BullMQ `humanizer-jobs` | None (`{ jobId, userId }` only) | Queue dispatch | Queue metadata only (no user text stored in Redis) | N/A — zero text persisted in Redis |
| Google Gemini API (`@google/genai`) | `inputText` transmitted over HTTPS | AI rewriting inference | Governed by Gemini API tier (`docs/SECURITY.md` requires paid non-training tier in production) | External provider processing only |
| Logs & Sentry | None | Observability | Structured logs emit `jobId`/`userId`/token counts only; Sentry v11 `dataCollection.genAI` disabled + `beforeSend` scrubs `inputText`/`humanizedText`/`originalText` | Zero user text stored |

---

## 2. Distinction Between Temporary Processing Data vs. User-Saved Documents

- **Temporary Processing & History Data (`humanizationJobs`, `humanizationResults`):** Created automatically on every humanization run. Operational analytics (`AdminService.getOverview()`, `AdminService.getAnalytics()`) require only numeric metadata (`inputWordCount`, `outputWordCount`, `inputTokens`, `outputTokens`, `creditsRequired`, `status`, `processingDurationMs`, `provider`, `model`)—never `inputText` or `humanizedText`.
- **User-Saved Documents (`documents`):** Created only when a user intentionally clicks **"Save as Document"** or creates/edits a document in `/documents`. Users expect saved documents to persist until they delete them or delete their account.
- **Privacy Export Interaction (`GET /api/v1/privacy/export`):** While `UNRES-005` remains unresolved, retained `inputText` and `humanizedText` are exported to the owning user, whereas any job whose `inputText` has been scrubbed (`"[DELETED]"`) is exported with `inputText: null` and `humanizedText: null`.

---

## 3. Privacy Risks of Current Indefinite Retention

1. **Data Minimization Risk (DPDP Act Alignment):** Retaining raw user-submitted essays, emails, and business drafts indefinitely in `humanizationJobs`/`humanizationResults` increases blast radius if an account is later compromised.
2. **Storage Growth:** Unbounded storage of full input/output text for every historical job increases MongoDB Atlas storage and backup volume over time.
3. **User Expectations vs. Silent Deletion:** Conversely, arbitrarily expiring `humanizationJobs` or `humanizationResults` without clear user-facing UI disclosure and Privacy Policy notice could unexpectedly break users' "Recent History" workflow.

---

## 4. Policy Options Requiring Product-Owner & Legal Approval

| Option | Policy Description | Consequences & Trade-Offs |
|---|---|---|
| **Option A — Scrub Job/Result Text After Approved Window; Keep Saved Documents Indefinitely** | Scrub `humanizationJobs.inputText` to `"[DELETED]"` and delete `humanizationResults` after an approved window (e.g., `N` days configured via env), while preserving job metadata (counts, credits, status) for billing/analytics and preserving user-saved `documents` indefinitely. | Best alignment with DPDP data minimization; preserves analytics and billing integrity; users keep intentional documents in `/documents`; requires clear UI notice in Humanizer History ("Results older than N days expire unless saved to Documents"). |
| **Option B — Full Document Expiry of Both `humanizationJobs` and `humanizationResults`** | Delete entire job and result records via TTL after `N` days. | Simpler TTL, **but breaks historical admin analytics and credit-usage audit lookups** unless aggregated metrics are moved to a separate immutable summary collection first. |
| **Option C — Keep Indefinitely Until Manual User Deletion or Account Deletion** | Retain active-account job/result text indefinitely; rely on user-initiated history deletion and account deletion. | Zero surprise to active users; requires explicit Privacy Policy disclosure and optional per-job delete button in UI; higher storage & data-minimization exposure. |

---

## 5. Required Product-Owner Decision

Before implementing active-account expiration, the stakeholder/legal owner must formally approve:
1. Chosen option (**Option A**, **Option B**, or **Option C**).
2. If Option A or B: exact retention duration `N` days (and whether it varies by Free vs. Paid tier).
3. Matching Privacy Policy disclosure text and UI messaging on `/humanizer` and `/privacy`.

---

## 6. Technical Implementation Plan (Post-Approval Only)

Once approved (assuming **Option A**, the recommended architecture-preserving option):
1. Add a validated env variable `HUMANIZATION_TEXT_RETENTION_DAYS` (positive integer) in `apps/api/src/config/env.ts` and `apps/worker/src/config/env.ts`.
2. **Do not** hard-delete `HumanizationJobModel` rows via the existing `expiresAt` TTL index if job metadata is needed for analytics—instead, add a dedicated `textExpiresAt: Date | null` field (or scrub via scheduled worker maintenance job) that:
   - Scrubs `humanizationJobs.inputText` to `"[DELETED]"` where `completedAt/failedAt <= now - N days`.
   - Deletes corresponding `humanizationResults` documents (or sets `expiresAt` on `HumanizationResultModel` with TTL index).
3. Update `HumanizationsService.getJobResult()` to return a clean `410 RESULT_EXPIRED` error when `inputText === "[DELETED]"` and no result remains.
4. Surface the approved retention window in `/humanizer/history`, `/privacy`, and Privacy Policy copy.
5. Add real-`rs0` integration tests verifying scrubbing preserves analytics/credit accounting and never touches saved `DocumentModel` entries.
