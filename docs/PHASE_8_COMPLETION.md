# xzy.ai — Phase 8 Completion Report (Notifications & Customer Support)

**Status:** Complete  
**Scope:** In-App & Email Notifications, Notification Preferences, Plan-Expiry & Low-Credit Worker Alerts, and Text-Only Customer Support Tickets.

---

## 1. Phase 8 Scope & Approved Decisions
- **Low-Credit Notifications:** `LOW_CREDITS_THRESHOLD=10` (configurable env default in API & worker); triggers once per user per UTC day (`low-cr:<userId>:<YYYY-MM-DD>`) when available credits reach or fall below threshold.
- **Plan-Expiry Reminders:** Scheduled via BullMQ `maintenance-jobs` delayed job (`jobId: plan-exp-<userPlanId>`) 3 days before active paid plan `expiresAt`; worker re-verifies `UserPlanModel` (`status === "active"` and matching `expectedExpiresAtIso`) and deduplicates via `plan-exp:<userPlanId>`.
- **Support-Ticket Reopening Policy:** Users may reply to `waiting_for_user` or `resolved` tickets (reopening to `open`), but cannot reply to `closed` tickets (`409 TICKET_CLOSED`). Admins may explicitly reopen `closed` tickets with a mandatory `reason` (`>= 3` chars) and immutable `AuditLogModel` record (`support.ticket.reopened`).
- **Boundaries Preserved:** No WebSockets/Socket.IO (TanStack Query polling), no S3 attachments, no live chat, and no Phase 9 DPDP work.

---

## 2. Database & Queue Changes
- **Database (`packages/database`):**
  - Added `notificationPreferences` (`emailProduct`, `emailBilling`, `inAppAll`, all defaulting `true`) to `UserModel`.
  - Added `NotificationModel` (`notifications`, `{ userId: 1, isRead: 1, createdAt: -1 }`, unique partial `{ userId: 1, dedupeKey: 1 }`, 90-day TTL `{ expiresAt: 1 }`).
  - Added `SupportTicketModel` (`supportTickets`, unique `{ ticketNumber: 1 }`, `{ userId: 1, createdAt: -1 }`, `{ status: 1, updatedAt: -1 }`, `{ category: 1, updatedAt: -1 }`).
  - Added `SupportMessageModel` (`supportMessages`, `{ ticketId: 1, createdAt: 1 }`).
- **Queues & Integrations (`packages/queues`, `packages/integrations`, `apps/worker`):**
  - Extended `EmailJobType` (`payment_success`, `payment_failed`, `low_credits`, `plan_expiring`, `job_failed`, `support_reply`) and `buildNotificationEmail` (HTML-escaped).
  - Added `createMaintenanceQueue` & `enqueuePlanExpiryReminder` (`maintenance-jobs`).
  - Added `notification.processor.ts` and hooked `low_credits` / `job_failed` into `humanizer.processor.ts`.

---

## 3. Backend APIs & Event Hooks (`apps/api`)
- **Notifications (`/api/v1/notifications/*`, `requireAuth`):**
  - `GET /` (`page`, `limit`, `unreadOnly`), `PATCH /:notificationId/read`, `POST /read-all`, `GET /preferences`, `PATCH /preferences`.
- **User Support (`/api/v1/support/*`, `requireAuth`, rate-limited):**
  - `POST /tickets`, `GET /tickets`, `GET /tickets/:ticketId` (strictly filters `isInternalNote: false`), `POST /tickets/:ticketId/messages`.
- **Admin Support (`/api/v1/admin/support/*`, `requireAuth` + `requireRole("admin")` + verified TOTP MFA):**
  - `GET /tickets`, `GET /tickets/:ticketId`, `PATCH /tickets/:ticketId` (`AuditLogModel`), `POST /tickets/:ticketId/messages` (`isInternalNote` support, `AuditLogModel`, user `support_reply` notification for public replies).
- **Business Event Hooks:** Registration (`welcome`), `PaymentFulfillmentService` (`payment_success`, `payment_failed`, and 3-day `plan_expiring` delayed scheduling).

---

## 4. Frontend UI (`apps/web`)
- **`DashboardLayout.tsx`:** Added `Notifications` link with TanStack Query unread badge polling (`60s`) and `Help & Support` link.
- **`NotificationsPage.tsx` (`/notifications`):** Unread/all filter, mark read, mark all read, pagination.
- **`SecurityPage.tsx` (`/security`, `/settings`):** Optimistic notification preference toggles.
- **`SupportTicketsPage.tsx` (`/support`) & `SupportTicketDetailPage.tsx` (`/support/:ticketId`):** Create ticket, list/filter tickets, view conversation, reply.
- **`AdminSupportPage.tsx` (`/admin/support`) & `AdminSupportDetailPage.tsx` (`/admin/support/:ticketId`):** Filterable admin queue, status/priority updates, internal notes (badged `INTERNAL NOTE (Admin only)`), and public replies.
