# xzy.ai — Phase 8 Gap Analysis & Architecture Plan (Notifications & Customer Support)

**Status:** Stage A Audit & Planning Complete (Implementation Pending Approval)  
**Scope:** In-App & Email Notifications + Text-Only Customer Support Tickets

---

## 1. Existing Functionality Discovered
- **Email Queue & Worker Infrastructure (`packages/queues`, `packages/integrations`, `apps/worker`):**
  - `email-jobs` BullMQ queue (`createEmailQueue`, `enqueueEmailJob` with `jobId: payload.idempotencyKey`, 3 attempts with exponential backoff) already exists.
  - `SmtpEmailService` (Mailpit-compatible in dev), `escapeHtml()`, and `createEmailJobProcessor` currently handle `verification`, `password_reset`, and `security_alert` emails.
- **Business Event Producers (`apps/api`, `apps/worker`):**
  - Registration (`AuthService`), payment fulfillment/failure (`PaymentFulfillmentService`), and humanization job completion/failure (`humanizer.processor.ts`) already execute inside deterministic services/transactions.
- **Auth, RBAC, MFA, Audit & Layout (`apps/api`, `apps/web`):**
  - `requireAuth`, `requireRole("admin")` (with mandatory verified TOTP MFA), `AuditLogModel`, `createUserRateLimiter`, `DashboardLayout`, and `AdminLayout` are all implemented and tested.
- **Existing Models:** `UserModel` (currently lacks `notificationPreferences`), `SessionModel`, `AuditLogModel`, `HumanizationJobModel`, `PaymentModel`. No `Notification`, `SupportTicket`, or `SupportMessage` models exist yet.

---

## 2. Missing Functionality (Gaps)
1. **Database:**
   - `notificationPreferences` subdocument on `UserModel` (`emailProduct`, `emailBilling`, `inAppAll`, all defaulting to `true`).
   - `NotificationModel` (`notifications` collection with `dedupeKey` + 90-day TTL `expiresAt`).
   - `SupportTicketModel` (`supportTickets` collection) and `SupportMessageModel` (`supportMessages` collection with `isInternalNote`).
2. **Backend Notifications:**
   - `NotificationsService` (in-app creation with `dedupeKey` idempotency, preference checks, list/unreadCount, mark-read, mark-all-read, and BullMQ email dispatch for product/billing/support emails).
   - Event hooks in registration, payment capture/failure, humanizer failure/low credits, and support replies.
   - `/api/v1/notifications/*` routes.
3. **Backend Customer Support:**
   - `SupportService` (user ticket creation with initial message in a transaction, ownership-scoped list/detail excluding `isInternalNote: true`, user reply, and admin ticket queue/status/assignment/reply/internal-note mutations with `AuditLogModel` entries).
   - `/api/v1/support/*` and `/api/v1/admin/support/*` routes.
4. **Frontend (`apps/web`):**
   - Notification bell/unread badge in `DashboardLayout` (polling via TanStack Query — no WebSockets/Socket.IO), `/notifications` center, notification preferences controls in `/security` (`/settings`).
   - `/support` (ticket list & create form) and `/support/:ticketId` (conversation thread).
   - `/admin/support` and `/admin/support/:ticketId` in `AdminLayout` (filter by status/category, assign, update status, public reply vs internal note).

---

## 3. Proposed Architecture
- **Modular Monolith:** Add `modules/notifications/` and `modules/support/` inside `apps/api`, plus extend `EmailJobType` in `packages/queues` and email templates in `packages/integrations` (`payment_success`, `payment_failed`, `low_credits`, `job_failed`, `support_reply`).
- **Delivery Model:**
  - In-app notifications are persisted directly in MongoDB (`notifications` collection) via idempotent `dedupeKey` upserts/inserts (best-effort non-blocking after primary financial/job commits so notification errors never roll back payments or credits).
  - Email notifications are enqueued to the existing `email-jobs` BullMQ queue (respecting `user.notificationPreferences` for non-mandatory product/billing emails; security/auth emails remain mandatory).
  - Frontend uses TanStack Query polling (`refetchInterval`, e.g. 60s for unread count) — no Socket.IO/WebSockets.

---

## 4. Proposed Database Models (`packages/database`)
1. **`UserModel` addition (avoids separate `NotificationPreference` collection):**
   - `notificationPreferences`: `{ emailProduct: boolean (true), emailBilling: boolean (true), inAppAll: boolean (true) }`.
2. **`NotificationModel` (`notifications`):**
   - Fields: `userId` (ObjectId, ref `User`), `type` (`"welcome" | "payment_success" | "payment_failed" | "low_credits" | "plan_expiring" | "job_failed" | "support_reply" | "deletion_update"`), `title` (max 160), `message` (max 500), `actionUrl` (nullable), `isRead` (boolean, default `false`), `readAt` (Date | null), `dedupeKey` (string | null), `expiresAt` (Date, default +90 days), `createdAt` (Date).
   - Indexes: `{ userId: 1, isRead: 1, createdAt: -1 }`, unique partial `{ userId: 1, dedupeKey: 1 }` (`dedupeKey: { $type: "string" }`), TTL `{ expiresAt: 1 }` (`expireAfterSeconds: 0`).
3. **`SupportTicketModel` (`supportTickets`):**
   - Fields: `userId` (ObjectId, ref `User`), `ticketNumber` (unique string `TKT-<short>`), `category` (`"account" | "payment" | "subscription" | "credits" | "humanizer" | "technical" | "other"`), `subject` (3–200 chars), `status` (`"open" | "in_progress" | "waiting_for_user" | "resolved" | "closed"`, default `"open"`), `priority` (`"low" | "normal" | "high"`, default `"normal"`), `assignedAdminId` (ObjectId | null), `lastMessageAt` (Date), timestamps.
   - Indexes: unique `{ ticketNumber: 1 }`, `{ userId: 1, createdAt: -1 }`, `{ status: 1, updatedAt: -1 }`.
4. **`SupportMessageModel` (`supportMessages`):**
   - Fields: `ticketId` (ObjectId, ref `SupportTicket`), `senderId` (ObjectId, ref `User`), `senderRole` (`"user" | "admin"`), `body` (1–5000 chars), `isInternalNote` (boolean, default `false`), `createdAt`.
   - Indexes: `{ ticketId: 1, createdAt: 1 }`.

---

## 5. API Endpoint Proposal (`packages/api-contracts`, `apps/api`)
- **User Notifications (`/api/v1/notifications`, `requireAuth`):**
  - `GET /` (`page`, `limit`, `unreadOnly`) → `{ notifications, unreadCount }`
  - `PATCH /:notificationId/read` → `{ notification }`
  - `POST /read-all` → `{ updatedCount }`
  - `GET /preferences` → `{ preferences }`
  - `PATCH /preferences` (`{ emailProduct?, emailBilling?, inAppAll? }`) → `{ preferences }`
- **User Support (`/api/v1/support`, `requireAuth`):**
  - `POST /tickets` (`{ category, subject, message }`, rate-limited) → `201 { ticket, message }`
  - `GET /tickets` (`page`, `limit`, `status?`) → `{ tickets }`
  - `GET /tickets/:ticketId` → `{ ticket, messages }` (strictly filters `isInternalNote: false`)
  - `POST /tickets/:ticketId/messages` (`{ body }`, rate-limited; rejects `closed` tickets; reopens `waiting_for_user` / `resolved` to `open`) → `201 { message }`
- **Admin Support (`/api/v1/admin/support`, `requireAuth` + `requireRole("admin")` + verified TOTP MFA):**
  - `GET /tickets` (`page`, `limit`, `status?`, `category?`, `assignedAdminId?`, `search?`)
  - `GET /tickets/:ticketId` (includes `isInternalNote: true` messages)
  - `PATCH /tickets/:ticketId` (`{ status?, priority?, assignedAdminId? }`, writes `AuditLogModel`)
  - `POST /tickets/:ticketId/messages` (`{ body, isInternalNote? }`, writes `AuditLogModel`, notifies user only when `!isInternalNote`)

---

## 6. Frontend Page & Component Proposal (`apps/web`)
- **User:**
  - Unread badge + link in `DashboardLayout` sidebar/topbar (TanStack Query polling).
  - `NotificationsPage` (`/notifications`): filter All/Unread, mark read, mark all read, action links.
  - Notification preferences toggles in `SecurityPage` (`/security` & `/settings`).
  - `SupportTicketsPage` (`/support`) & `SupportTicketDetailPage` (`/support/:ticketId`): create text-only ticket, view status, reply thread.
- **Admin:**
  - `AdminSupportPage` (`/admin/support`) & `AdminSupportDetailPage` (`/admin/support/:ticketId`) in `AdminLayout`: filterable queue, status/priority/assignment controls, public reply vs internal note toggle.

---

## 7. Notification Event Matrix
| Event | Trigger Location | In-App Type | Email Type | Preference Gate | Dedupe Key |
|---|---|---|---|---|---|
| User registers | `AuthService.register` | `welcome` | Existing `verification` | Always in-app / mandatory email | `welcome:<userId>` |
| Payment fulfilled | `PaymentFulfillmentService` | `payment_success` | `payment_success` | `inAppAll` / `emailBilling` | `pay-ok:<paymentId>` |
| Payment failed | `PaymentsService` / webhook | `payment_failed` | `payment_failed` | `inAppAll` / `emailBilling` | `pay-fail:<paymentId>` |
| Job failed & refunded | `humanizer.processor.ts` | `job_failed` | `job_failed` | `inAppAll` / `emailProduct` | `job-fail:<jobId>` |
| Low credits (< 10 after consume) | `humanizer.processor.ts` | `low_credits` | `low_credits` | `inAppAll` / `emailProduct` | `low-cr:<userId>:<YYYY-MM-DD>` |
| Admin public support reply | `SupportService.addAdminMessage` | `support_reply` | `support_reply` | `inAppAll` / `emailProduct` | `sup-rep:<messageId>` |

*(Security alerts & password resets remain mandatory emails as implemented in Phase 2.)*

---

## 8. Security & Authorization Design
- All user notification and support endpoints enforce `userId` ownership (`404` on foreign IDs to prevent enumeration).
- `GET /support/tickets/:ticketId` and `POST /support/tickets/:ticketId/messages` strictly exclude `isInternalNote: true` messages.
- Admin support endpoints require `requireAuth` + `requireRole("admin")` (verified TOTP MFA) and write `AuditLogModel` entries for status/assignment changes and admin replies/notes.
- All text inputs validated with Zod, CSRF/Origin enforced on mutations, HTML escaped via `escapeHtml()` in emails, and rate-limited (`support:create`, `support:reply`).

---

## 9. Testing Strategy
- **Unit & Worker (`packages/integrations`, `apps/worker`):** Email template HTML escaping, BullMQ retry/failure handling, `low_credits` and `job_failed` notification emission.
- **API Integration (`apps/api` on real MongoDB `rs0`):** Notification creation + `dedupeKey` idempotency, preference opt-out, read/unread ownership isolation, support ticket CRUD, IDOR `404` checks, `isInternalNote: true` exclusion from user responses, admin MFA `403`, status transitions, rate limits, and `AuditLog` persistence.
- **Playwright E2E (`e2e/`):** User receives notification, marks read, updates preferences, creates support ticket, admin (with MFA) adds internal note + public reply + updates status, and user sees public reply without seeing the internal note.

---

## 10. Implementation Stages
1. **Stage B — Shared Contracts & Database:** `shared-types`, `validation`, `api-contracts`, `UserModel.notificationPreferences`, `NotificationModel`, `SupportTicketModel`, `SupportMessageModel`.
2. **Stage C — Email & Queue Extensions:** `packages/queues` `EmailJobType`, `packages/integrations` templates, `apps/worker` `email.processor.ts` + `humanizer.processor.ts` hooks.
3. **Stage D — Backend Modules:** `NotificationsService/Controller/Routes` + `SupportService/Controller/Routes` + `AdminSupport` routes + auth/payment hooks.
4. **Stage E — Frontend UI:** `DashboardLayout` badge, `/notifications`, `/security` preferences, `/support`, `/support/:ticketId`, `/admin/support`, `/admin/support/:ticketId`.
5. **Stage F & G — Tests, Quality Gates & Docs:** Integration tests, Playwright E2E, full build/typecheck/lint/test/E2E gates, and `PHASE_8_COMPLETION.md`.

---

## 11. Risks & Unresolved Decisions
1. **Low-credit threshold:** Propose configurable env default (`LOW_CREDITS_THRESHOLD=10`, with daily `dedupeKey`) — confirm if a different threshold is desired.
2. **Plan expiration (`plan_expiring`) reminders:** Should `plan_expiring` (e.g. 3 days before `expiresAt`) be included via the existing worker recovery/maintenance loop in Phase 8, or deferred?
3. **Ticket reopening policy:** Propose allowing users to reply to `open`, `in_progress`, `waiting_for_user`, or `resolved` tickets (reopening `waiting_for_user`/`resolved` to `open`), while rejecting replies to `closed` tickets.
