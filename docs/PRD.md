# xzy.ai — Product Requirements Document (PRD)

**Document Version:** 1.0  
**Status:** Phase 0 Baseline  
**Product Category:** AI Writing SaaS Platform (AI Humanizer)  
**Target Market:** Global (initial payment integration: India via Razorpay)

---

## 1. Product Vision & Problem Statement

### 1.1 Product Vision
Build a reliable, transparent, and commercially sustainable AI writing SaaS platform (**xzy.ai**) that transforms AI-generated or rough draft text into natural, readable, and contextually appropriate prose through configurable workflows.

### 1.2 Problem Statement
Users who draft content with LLMs or write in a second language often produce text that feels stiff, repetitive, or misaligned with their intended audience. Existing "humanizer" tools are frequently thin wrappers with opaque pricing, unreliable output quality, poor account security, and misleading "guaranteed AI-detector bypass" claims.

**xzy.ai** solves this by delivering:
- A focused, high-reliability **AI Humanizer** workspace with TipTap rich-text editing and side-by-side comparison.
- Transparent, upfront **credit-based usage** (1 credit per 100 input words, rounded up).
- Full SaaS infrastructure: secure accounts, 30-day prepaid plans, Razorpay checkout, personal document history, notifications, customer support, and DPDP-aligned privacy controls.

### 1.3 Non-Goals (Out of Scope for v1)
- Claims or guarantees of defeating AI detectors.
- Standalone AI detector, plagiarism checker, grammar checker, essay writer, translation tool, or citation generator.
- Team/multi-seat collaboration or organization workspaces.
- Public developer API or webhooks for third-party callers.
- Native mobile apps (iOS/Android).
- Custom-trained or self-hosted LLMs.
- Auto-renewing Razorpay Subscriptions/mandates (v1 uses Razorpay Orders for 30-day prepaid plans).
- AWS S3 file uploads/attachments (deferred until file upload/export storage is required).
- Live chat support (v1 uses internal support tickets) and Socket.IO real-time transport (v1 uses TanStack Query polling).

---

## 2. Target Users & Roles

### 2.1 Target Customer Segments
| Segment | Primary Needs |
|---|---|
| **Students** | Improve clarity, flow, and readability of drafts |
| **Content Creators** | Refine drafts into conversational or editorial prose |
| **Freelancers** | Polish client deliverables efficiently with consistent tone |
| **Professionals** | Improve emails, reports, and business documents |
| **Businesses** | Predictable writing credit allowances and clean billing records |

### 2.2 System Roles
Every protected operation is authorized on the backend; frontend route guards are UX-only.

| Role | Identifier | Capabilities |
|---|---|---|
| **Standard User** | `user` | Register/login, verify email, use Humanizer, view/purchase plans, view credit ledger & usage, manage saved documents, manage notifications/support tickets, export data, request account deletion |
| **Administrator** | `admin` | View platform/business analytics, search/suspend/reactivate users, manage plans, issue/reverse promotional credits, monitor payments/webhooks/refunds, monitor AI jobs/costs, manage support tickets, view audit logs |

---

## 3. Product Goals & Success Metrics

### 3.1 Product Goals
1. **Reliable Core Workflow:** Fast, validated, meaning-preserving humanization via Google Gemini behind a provider abstraction.
2. **Financial Integrity:** Zero negative credit balances, zero duplicate charges, idempotent Razorpay payment & webhook processing.
3. **Operational Visibility:** Admin visibility into revenue, AI token costs, job failure rates, and support tickets.
4. **Abuse & Privacy Controls:** Email-verified gating on AI usage, rate limiting, and verifiable account deletion/data export.

### 3.2 Success Metrics
| Metric | Definition |
|---|---|
| **Activation Rate** | % of verified users completing >= 1 humanization job within 24h |
| **Processing Success Rate** | % of submitted `HumanizationJobs` reaching `completed` without refund |
| **Free-to-Paid Conversion** | % of active Free users purchasing a 30-day Pro or Business pass |
| **Payment Success Rate** | % of created Razorpay orders reaching `captured` |
| **AI Cost Per User / Gross Margin** | Revenue net of refunds minus estimated Gemini API token costs |
| **Availability Target** | >= 99.5% monthly API availability post-launch *(Recommended target)* |

---

## 4. Functional Requirements

### 4.1 Authentication & Sessions (`F-AUTH`)
- **Registration:** Full name, email, password, password confirmation, Terms & Privacy acceptance. Triggers verification email.
- **Email Verification:** Time-limited, single-use hashed token. **Confirmed rule:** Users must verify their email before running Humanizer jobs or purchasing paid plans.
- **Login & Sessions:** Email/password verification (Argon2id). Creates a database-backed opaque session (SHA-256 hashed token in `Sessions`, HTTP-only cookie).
- **Recovery & Security:** Forgot password, reset password (revokes active sessions), authenticated password change, list active sessions, revoke individual session, logout, and logout from all devices.

### 4.2 Plans & Subscriptions (`F-PLAN`)
- **Prepaid 30-Day Model (Confirmed for v1):** Users have a Free tier by default and can purchase 30-day prepaid Pro or Business access via Razorpay Orders (no auto-renewing mandates in v1).
- **Configurable Plan Catalog:** Plans stored in `Plans` collection; admins can update descriptions, prices, monthly credits, max words per request, and active flags without mutating historical `Payments`.

| Tier *(Configurable Placeholders)* | Price | 30-Day Credits | Custom Instructions | Max Words / Job *(Assumed)* |
|---|---:|---:|---|---:|
| **Free** | ₹0 | 100 | Limited (e.g., <= 150 chars) | 500 |
| **Pro** | *Placeholder (e.g., ₹299)* | *Placeholder (e.g., 1,000)* | Full (<= 1,000 chars) | 2,500 |
| **Business** | *Placeholder (e.g., ₹999)* | *Placeholder (e.g., 5,000)* | Full (<= 1,000 chars) | 5,000 |

### 4.3 Credit Wallet & Ledger (`F-CRED`)
- **Wallet + Append-Only Ledger:** `CreditWallets` tracks `availableCredits`, `reservedCredits`, and credit buckets (`planCredits` with expiration vs. non-expiring `promoCredits`). `CreditTransactions` is strictly append-only.
- **Deterministic Pricing (Confirmed):** **1 credit per 100 input words, rounded up** (`Math.ceil(inputWordCount / 100)`). Output length does not trigger extra charges.
- **Lifecycle:**
  1. Reserve estimated credits atomically in a MongoDB transaction before enqueueing the BullMQ job.
  2. On job completion: finalize deduction (`reservedCredits` -> settled) and write `UsageRecord`.
  3. On job failure/cancellation before AI completion: release/refund reserved credits with a compensating `CreditTransaction`.
  4. Scheduled sweeper recovers stale reservations if a worker dies mid-job.
- **Consumption Order:** Expiring plan credits are consumed before non-expiring promotional credits.

### 4.4 Payments (`F-PAY`)
- **Razorpay Orders:** Backend creates a Razorpay Order from authoritative `Plans` pricing, frontend opens Razorpay Checkout, and both client callback (`POST /payments/verify`) and server webhook (`POST /payments/webhooks/razorpay`) invoke the same idempotent fulfillment service.
- **Raw Body Signature Verification:** Webhook signature (`X-Razorpay-Signature`) verified against raw request bytes.
- **Payment History & Refunds:** Users view payment history; admins monitor payments, webhook events, and record/trigger refunds.

### 4.5 AI Humanizer (`F-HUM`)
- **Workspace:** TipTap editor for input, configuration toolbar (**Tone**: Professional, Conversational, Academic, Casual, Custom; **Writing Level**: Simple, Intermediate, Advanced, Default; **Rewrite Intensity**: Quality, Balanced, Strong; **Custom Instructions**), side-by-side output panel with original/rewritten diff comparison, copy button, save document, and regenerate.
- **Processing Path (Confirmed):** Every humanization request is processed asynchronously via **BullMQ** (`POST /humanizer/jobs` -> `GET /humanizer/jobs/:id` polled by TanStack Query). No separate synchronous AI path and no Socket.IO in v1.
- **Output Validation:** Reject empty responses, malformed text, extreme length drift, or prompt-leakage artifacts; auto-refund reserved credits on unrecoverable failure.

### 4.6 Documents (`F-DOC`)
- Users can save, reopen, rename, and delete documents in MongoDB (`Documents` + capped `DocumentVersions` snapshots).
- No S3 binary storage in v1.

### 4.7 User & Admin Dashboards (`F-DASH`)
- **User Dashboard:** Overview (plan, available/expiring credits, recent jobs), Humanizer, My Documents, Usage & Credits ledger, Subscription/Plans, Payments, Notifications, Help & Support, Settings (Profile, Security/Sessions, Privacy).
- **Admin Dashboard:** KPIs (users, active plans, gross/net revenue, refunds, AI costs, job failure rate), User management (search, suspend/reactivate), Plan management, Credit adjustments (with mandatory reason + audit log), Payment & Webhook monitoring, AI Job & Prompt config monitoring, Support ticket queue, Audit logs.

### 4.8 Notifications & Support (`F-NOTIF`, `F-SUP`)
- **Notifications:** In-app notifications (`Notifications` collection) + email notifications (via `EmailService` abstraction introduced in Phase 2) for verification, password reset, payment confirmation/failure, low credits, job failures, support replies, and deletion requests.
- **Support Tickets:** Text-only support tickets in v1 (no S3 file attachments) with categories, status lifecycle (`open`, `in_progress`, `waiting_for_user`, `resolved`, `closed`), user replies, and admin internal notes.

### 4.9 Privacy & Account Deletion (`F-PRIV`)
- **Data Export:** Streamed JSON export of user profile, documents, usage, and non-sensitive account records.
- **Account Deletion:** Identity-verified deletion request -> immediate session revocation -> hard-deletion of personal content (`Documents`, `DocumentVersions`, `HumanizationJobs` text, `Notifications`, `Sessions`) + PII anonymization on `Users` while preserving anonymized financial/tax/audit records (`Payments`, `CreditTransactions`, `AuditLogs`) per statutory retention rules.

---

## 5. Non-Functional Requirements

| Category | Requirement |
|---|---|
| **Performance** | Dashboard & CRUD API p95 < 500ms (excluding external Gemini/Razorpay calls); all AI processing runs off the HTTP request thread in BullMQ workers |
| **Reliability** | MongoDB replica set (`rs0`) ACID transactions for credit/payment mutations; idempotent webhook and job handlers; stale reservation recovery |
| **Security** | Argon2id password hashing; hashed opaque session tokens; HTTP-only cookies; CSRF/origin checks; Zod validation; Helmet; rate limiting; server-side RBAC |
| **Scalability** | Stateless Express API instances; independently scalable BullMQ worker processes; indexed MongoDB queries with cursor/page limits |
| **Accessibility** | WCAG 2.1 AA contrast, keyboard navigation, semantic HTML, visible focus rings, screen-reader labels |

---

## 6. Core User Journeys

1. **Onboarding & First Humanization:** Visit landing -> Register -> Receive verification email -> Verify email -> Auto-assigned Free plan + 100 credits -> Open Humanizer -> Paste text -> Select tone/level/intensity -> Submit -> Poll job status -> View diff -> Copy or Save Document.
2. **Plan Upgrade:** Open Plans/Pricing -> Select 30-day Pro pass -> Backend creates Razorpay Order -> Complete Razorpay Checkout -> Backend verifies signature (and/or webhook arrives) -> Idempotent fulfillment grants 30-day Pro entitlement & allocates plan credits -> Dashboard updates.
3. **Account Deletion:** Open Privacy Settings -> Confirm password & deletion -> `DeletionRequest` created -> All sessions revoked -> Personal documents & job texts deleted -> User record anonymized -> Confirmation email sent.

---

## 7. Acceptance Criteria & Risks

### 7.1 Acceptance Criteria (v1 Release Gate)
- All 10 phases/milestones verified with automated Vitest (unit/integration) and Playwright (E2E) suites.
- Concurrent humanization requests cannot drive `availableCredits < 0`.
- Duplicate Razorpay callback + webhook delivery cannot double-credit a user.
- Unverified users cannot run humanization jobs.
- Admin routes reject `role !== "admin"` with `403 Forbidden` and write `AuditLogs` for all mutations.

### 7.2 Key Risks & Assumptions
- **Free-Tier Abuse:** Mitigated by email verification gate, disposable-email checks, IP/account rate limits, and per-plan word caps.
- **GST & Legal Compliance:** Exact GST rate/inclusivity and statutory retention durations are flagged in [DECISIONS.md](./DECISIONS.md) and [BILLING.md](./BILLING.md) for business/legal sign-off.
- **Provider Latency/Outages:** Mitigated by BullMQ retries (bounded, non-infinite), strict timeouts, output validation, and automatic credit refunds.
