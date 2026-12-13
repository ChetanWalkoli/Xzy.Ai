# xzy.ai — Production Operations Runbook

**Document Version:** 1.0  
**Scope:** Phase 9 — Stage E (Production Infrastructure)  
**Architecture:** Modular Monolith (`apps/api`) + Separate Background Worker (`apps/worker`) + Static SPA (`apps/web`)  
**Status:** Pre-Deployment Operational Specification (Do not deploy until Stage F verification and unresolved business/legal sign-offs are completed)

> [!IMPORTANT]
> **Unresolved Decisions Preserved:** This runbook does **not** invent vendor credentials, production domains, final commercial pricing (`UNRES-001`), GST/invoicing policy (`UNRES-002`), credit rollover policy (`UNRES-003`), refund/clawback policy (`UNRES-004`), statutory retention periods (`UNRES-005`), or the production transactional email vendor (`UNRES-007`). Items requiring external provisioning or stakeholder approval are explicitly marked **[MANUAL SETUP REQUIRED]** or **[UNRESOLVED]**.

---

## 1. Required Infrastructure & Deployment Topology

xzy.ai deploys as **three independent containers** backed by two managed data stores (no microservices, no Kubernetes required for v1):

| Component | Container Image | Exposed Port | Scaling / Replicas | Primary Dependencies |
|---|---|---|---|---|
| **Web Frontend (`apps/web`)** | `infrastructure/docker/Dockerfile.web` (`nginxinc/nginx-unprivileged:1.27.4-alpine`) | `8080` (unprivileged) | Stateless horizontal scaling or CDN static hosting | Reverse proxy / HTTPS termination |
| **API Server (`apps/api`)** | `infrastructure/docker/Dockerfile.api` (`node:22.14.0-bookworm-slim`) | `4000` (configurable via `API_PORT`) | 2+ stateless replicas behind HTTPS reverse proxy | MongoDB replica set, Redis, Razorpay API, Sentry |
| **Background Worker (`apps/worker`)** | `infrastructure/docker/Dockerfile.worker` (`node:22.14.0-bookworm-slim`) | None (no inbound HTTP) | 1+ worker replicas (BullMQ coordinates jobs) | MongoDB replica set, Redis, Gemini API, SMTP, Razorpay API, Sentry |
| **MongoDB** | Managed **MongoDB Atlas** (Replica Set required) | TLS `27017` / SRV | 3-node replica set (minimum M10+ for production ACID transactions) | Automated backups + PITR |
| **Redis** | Managed Redis 7+ (TLS enabled) | TLS `6379` | Primary + replica (HA), `noeviction` policy | Persistent AOF/RDB for BullMQ queues |

---

## 2. Production Environment Variables

Never embed secrets or `.env` files into Docker images. Inject all runtime secrets via your orchestrator/platform secret manager (e.g., AWS Secrets Manager, Vault, Render/Fly/Railway encrypted env vars).

### 2.1 Web Build-Time Arguments (`Dockerfile.web` — Public Only)
Only **non-secret** browser-visible values may be passed as Vite build args:
- `VITE_API_BASE_URL` — Public HTTPS API base URL (e.g., `https://<api-domain>/api/v1`) **[MANUAL SETUP REQUIRED]**
- `VITE_SENTRY_DSN` — Browser Sentry DSN (optional; monitoring stays disabled if blank)
- `VITE_SENTRY_RELEASE` — Release tag / Git SHA (e.g., `xzy-web@<sha>`)
- `VITE_SENTRY_TRACES_SAMPLE_RATE` — Conservative trace rate (default `0.05`)

> [!CAUTION]
> Never pass `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `GEMINI_API_KEY`, `MFA_ENCRYPTION_KEY`, `SMTP_PASS`, or database/Redis credentials into `VITE_*` variables or the web build stage.

### 2.2 API Server Runtime Variables (`apps/api`)
Enforced strictly by `apps/api/src/config/env.ts` when `NODE_ENV=production` (SEC-10):
- `NODE_ENV=production`
- `API_PORT=4000`
- `API_BASE_URL` — Public HTTPS API origin (`https://<api-domain>`)
- `WEB_BASE_URL` — Public HTTPS frontend origin (`https://<web-domain>`); localhost rejected in production
- `ALLOWED_ORIGINS` — Comma-separated explicit HTTPS origins (must not contain `*` or localhost)
- `MONGODB_URI` — MongoDB Atlas SRV/replica-set URI (localhost rejected in production)
- `REDIS_URL` — Managed Redis URI (`rediss://...` recommended; localhost rejected in production)
- `COOKIE_SECURE=true` — Mandatory in production
- `COOKIE_SAME_SITE=lax` (or `strict` if same-site)
- `COOKIE_DOMAIN` — Explicit cookie domain if API and Web share an apex domain (e.g., `.example.com`)
- `SESSION_TTL_HOURS=168`
- `TRUST_PROXY` — Explicit proxy hop count (`1`) or trusted CIDR/preset (never `"true"` or `"*"` — rejected by SEC-02)
- `MFA_ENCRYPTION_KEY` — Unique 64-hex-character (32-byte) secret generated via `openssl rand -hex 32` (default dev key rejected in production)
- `ARGON2_MEMORY_COST=65536`, `ARGON2_TIME_COST=3`, `ARGON2_PARALLELISM=1`
- `GLOBAL_RATE_LIMIT_WINDOW_SECONDS=60`, `GLOBAL_RATE_LIMIT_MAX=120`
- `ADMIN_RATE_LIMIT_WINDOW_SECONDS=60`, `ADMIN_RATE_LIMIT_MAX=60`
- `ADMIN_MUTATION_RATE_LIMIT_WINDOW_SECONDS=900`, `ADMIN_MUTATION_RATE_LIMIT_MAX=30`
- `BLOCK_DISPOSABLE_EMAILS=true`, `EXTRA_DISPOSABLE_EMAIL_DOMAINS=`
- `LOW_CREDITS_THRESHOLD=10`, `CREDIT_ROLLOVER_ENABLED=false`
- `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` — Live keys only when ready for production cutover
- `SENTRY_DSN`, `SENTRY_RELEASE`, `SENTRY_TRACES_SAMPLE_RATE=0.05`

### 2.3 Background Worker Runtime Variables (`apps/worker`)
Enforced strictly by `apps/worker/src/config/env.ts` when `NODE_ENV=production`:
- `NODE_ENV=production`
- `MONGODB_URI` — Same MongoDB Atlas replica set as API (localhost/loopback rejected in production)
- `REDIS_URL` — Same managed Redis instance as API (localhost/loopback rejected in production)
- `GEMINI_API_KEY` — Mandatory non-empty key in production
- `GEMINI_MODEL` — Configured Gemini model identifier
- `HUMANIZATION_TIMEOUT_MS=30000`, `HUMANIZATION_MAX_RETRIES=2`, `HUMANIZATION_CONCURRENCY=5`, `HUMANIZATION_STALE_MS=300000`, `HUMANIZATION_QUALITY_EVAL_ENABLED=false`
- `EMAIL_PROVIDER=smtp`, `SMTP_HOST` (localhost/Mailpit rejected), `SMTP_PORT` (port `1025` rejected; e.g. `465`), `SMTP_SECURE=true` (mandatory in production), `SMTP_USER` & `SMTP_PASS` (mandatory in production), `SMTP_FROM`
- `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` — Required for payment recovery lookups
- `LOW_CREDITS_THRESHOLD=10`
- `SENTRY_DSN`, `SENTRY_RELEASE`, `SENTRY_TRACES_SAMPLE_RATE=0.05`

*(Note: `WEB_BASE_URL` is configured on `apps/api`, which builds verification/reset/notification links before enqueueing worker email jobs; `apps/worker` does not read `WEB_BASE_URL`.)*

---

## 3. MongoDB Atlas Setup & Replica Set Configuration

**[MANUAL SETUP REQUIRED]**
1. Provision a **3-node MongoDB Atlas replica set** (tier M10+ recommended for ACID multi-document transactions, dedicated memory, and Continuous Cloud Backup / PITR).
2. Enable **TLS 1.2+** (enforced by default on Atlas).
3. Restrict network access via VPC peering / PrivateLink or explicit static egress IP allowlists (never allow `0.0.0.0/0` in production).
4. Create a dedicated least-privilege database user (`readWrite` on the `xzy_ai` production database only; no `atlasAdmin` privileges for runtime apps).
5. Verify replica-set transaction support: xzy.ai relies on MongoDB transactions for `CreditsService` reservations/finalizations/refunds, `PaymentFulfillmentService` (ADR-014 plan supersession + grant creation), `OutboxEvent` creation, and DPDP deletion processing.
6. Ensure indexes are synced cleanly via Mongoose models before opening public traffic, and seed initial plans via `pnpm --filter @xzy/api seed:plans` once pricing (`UNRES-001`) is approved.

---

## 4. Redis Hosting & Persistence / Eviction Policy

**[MANUAL SETUP REQUIRED]**
1. Provision a managed Redis 7+ instance with **TLS (`rediss://`)** and password/ACL authentication enabled.
2. **CRITICAL (`maxmemory-policy`):** Set Redis eviction policy to **`noeviction`**. BullMQ stores job metadata, delayed schedules (`plan_expiring` reminders), and lock keys in Redis; LRU/LFU eviction causes silent queue corruption or lost jobs.
3. Enable AOF (`appendonly yes`) or managed HA replication so queued jobs survive a Redis node failover.
4. Restrict Redis network access to private VPC/internal networks shared only by `apps/api` and `apps/worker`.
5. Note on **SEC-01**: Sensitive email verification/reset tokens are stripped from BullMQ job payloads on completion and failure, and email jobs use strict removal/retention settings. Never enable third-party Redis debug logging of job payloads.

---

## 5. Web Frontend Deployment

- Built via `infrastructure/docker/Dockerfile.web`:
  - Stage 1 (`node:22.14.0-bookworm-slim`): Installs workspace dependencies with `--frozen-lockfile` and runs `pnpm --filter @xzy/web... build`.
  - Stage 2 (`nginxinc/nginx-unprivileged:1.27.4-alpine`): Copies only compiled `/dist` assets and `infrastructure/docker/nginx.web.conf`, runs as non-root UID `101` on port `8080`.
- `nginx.web.conf` configures:
  - `server_tokens off`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`.
  - Immutable `Cache-Control` for hashed `/assets/*` and `no-cache` for `/index.html`.
  - SPA fallback (`try_files $uri $uri/ /index.html`).
  - Liveness probe endpoint `GET /healthz` returning `200 ok`.
- Alternatively, `/app/apps/web/dist` can be deployed to a CDN/static host (Cloudflare Pages, S3 + CloudFront, etc.) with identical SPA rewrite and security headers.

---

## 6. API Service Deployment

- Built via `infrastructure/docker/Dockerfile.api`:
  - Stage 1 (`node:22.14.0-bookworm-slim`): Compiles workspace dependencies + `apps/api` and runs `pnpm --filter @xzy/api --prod deploy --legacy /prod/api` (preserving native glibc `argon2` binaries while excluding devDependencies, TypeScript sources, and `dist/tests`).
  - Stage 2 (`node:22.14.0-bookworm-slim`): Runs `node dist/server.js` as non-root user `node` (`uid=1000`) on `API_PORT` (`4000`).
- Bootstrapping the first production administrator:
  - Run `bootstrap-admin` once from a secure one-off task/job, then immediately enroll mandatory TOTP MFA (`ADR-010`) before leaving the session.
- Ensure raw request body preservation remains intact for `/api/v1/webhooks/razorpay` (do not put a reverse-proxy body transformer in front of webhooks).

---

## 7. Separate Background Worker Deployment

- Built via `infrastructure/docker/Dockerfile.worker`:
  - Stage 1 (`node:22.14.0-bookworm-slim`): Compiles workspace dependencies + `apps/worker` and runs `pnpm --filter @xzy/worker --prod deploy --legacy /prod/worker` (excluding devDependencies, TypeScript sources, and `dist/tests`).
  - Stage 2 (`node:22.14.0-bookworm-slim`): Runs `node dist/worker.js` as non-root user `node` (`uid=1000`).
- Consumes BullMQ queues (`email-jobs`, `humanizer-jobs`, `maintenance-jobs`, `deletion-jobs`) and runs periodic recovery/outbox relay sweeps.
- Writes a heartbeat timestamp every 15 seconds to `/tmp/worker-heartbeat` (unlinked cleanly on shutdown) for the container `HEALTHCHECK`.
- Deploy `apps/worker` as a separate service from `apps/api` so AI processing spikes never starve API HTTP latency.

---

## 8. HTTPS, TLS Termination & Reverse Proxy Configuration

**[MANUAL SETUP REQUIRED]**
1. Terminate TLS 1.2+ / TLS 1.3 at a managed load balancer or reverse proxy (Nginx, Caddy, AWS ALB, or Cloudflare).
2. Enforce HTTP → HTTPS (`301`) redirects and enable HSTS (`Strict-Transport-Security: max-age=31536000; includeSubDomains`).
3. Forward client metadata headers (`X-Forwarded-For`, `X-Forwarded-Proto`, `Host`) from the trusted proxy to `apps/api` and strip untrusted client-supplied `X-Forwarded-For` values at the edge.
4. Set upstream timeouts appropriately:
   - API HTTP endpoints: `60s` proxy read timeout.
   - Razorpay webhook endpoint (`/api/v1/webhooks/razorpay`): must pass exact raw body untouched and respond within Razorpay's timeout window.

---

## 9. Trusted Proxy Configuration (`TRUST_PROXY`)

Implemented in Stage C (**SEC-02**):
- `apps/api` parses `TRUST_PROXY` explicitly and **rejects** permissive wildcard values (`"true"`, `"*"`) to prevent IP spoofing against rate limiters and audit logs.
- Configure `TRUST_PROXY` to match your exact deployment topology:
  - Single reverse proxy / load balancer hop in front of API: `TRUST_PROXY=1`
  - CDN + Load Balancer (2 hops): `TRUST_PROXY=2`
  - Known private proxy subnet: `TRUST_PROXY=10.0.0.0/8` or `TRUST_PROXY=loopback`
  - Direct exposure (local dev only): `TRUST_PROXY=false`
- After deployment, verify that audit logs and rate-limit keys reflect real client IPs rather than the load balancer IP or spoofed `X-Forwarded-For` headers.

---

## 10. Production Email Provider Configuration (`UNRES-007`)

**[UNRESOLVED — MANUAL SETUP REQUIRED]**
- Transactional email vendor selection (`UNRES-007`: Resend, AWS SES, or Postmark) is still awaiting stakeholder approval.
- Mailpit is strictly for local development and must **never** be deployed to production.
- Once a provider is selected:
  1. Provision domain DNS authentication records: **SPF**, **DKIM**, and **DMARC** (`p=quarantine` or `p=reject`) for the sending domain.
  2. Configure `EMAIL_PROVIDER=smtp`, `SMTP_HOST`, `SMTP_PORT=465` or `587`, `SMTP_SECURE=true`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM` in `apps/worker`.
  3. Send a test verification email and confirm inbox placement and absence of raw tokens in worker logs and Redis job history (SEC-01).

---

## 11. Razorpay Production Configuration & Live Webhook Cutover

**[MANUAL SETUP REQUIRED — DO NOT USE LIVE KEYS UNTIL STAGE F SIGN-OFF]**
1. Ensure Test Mode (`rzp_test_*`) and Live Mode (`rzp_live_*`) keys are strictly separated across staging and production secret managers.
2. Before live cutover, verify stakeholder approval for commercial pricing (`UNRES-001`), GST/invoicing (`UNRES-002`), and refund policy (`UNRES-004`).
3. Configure the Razorpay Live Dashboard webhook endpoint:
   - URL: `https://<api-domain>/api/v1/webhooks/razorpay`
   - Events: `payment.captured`, `payment.failed`, `order.paid`, `refund.created`, `refund.processed` (matching supported events in `PaymentsService`).
   - Copy the generated Webhook Secret into `RAZORPAY_WEBHOOK_SECRET` on `apps/api`.
4. Confirm raw-body HMAC signature verification rejects tampered payloads (`400`/`401`) and duplicate deliveries are idempotent without duplicating `UserPlan` or `CreditGrant` records (preserving ADR-014 Option A).

---

## 12. Sentry Error Monitoring & Privacy / PII Scrubbing Setup

Implemented in Stage E.3 (`apps/api/src/utils/sentry.ts`, `apps/worker/src/utils/sentry.ts`, `apps/web/src/lib/sentry.ts`):
- **Opt-in by DSN:** Monitoring stays completely inactive when `SENTRY_DSN` / `VITE_SENTRY_DSN` is empty.
- **SDK-Level Data Minimization (`dataCollection`):** Explicitly disables automatic collection of `userInfo`, `cookies`, `httpHeaders`, `httpBodies`, `urlQueryParams`, `genAI.inputs`, `genAI.outputs`, `databaseQueryData`, `queues`, and `stackFrameVariables`.
- **Event & Breadcrumb Scrubbing (`beforeSend` / `beforeBreadcrumb`):**
  - Strips `request.cookies`, `request.data`, sensitive headers (`authorization`, `cookie`, `set-cookie`, `x-csrf-token`, `x-razorpay-signature`, `x-api-key`).
  - Redacts query string secrets (`token=`, `secret=`, `code=`, `key=`, `password=`), verification/reset action URLs, email addresses, and sensitive extra keys (`inputText`, `humanizedText`, `originalText`, `actionUrl`, passwords, tokens, signatures).
  - Retains only opaque `user.id` when user context is present.
- **Manual Setup Required:**
  1. Create separate Sentry projects for `xzy-web`, `xzy-api`, and `xzy-worker` **[MANUAL SETUP REQUIRED]**.
  2. Configure DSNs, release tag (`SENTRY_RELEASE` / `VITE_SENTRY_RELEASE`), and conservative tracing (`SENTRY_TRACES_SAMPLE_RATE=0.05`).
  3. Enable server-side **Data Scrubbing** in Sentry Project Settings as an additional defense layer.
  4. Configure Sentry alert rules for 5xx spikes, unhandled worker exceptions, and payment/webhook errors.

---

## 13. Health Checks & Readiness Probes

| Service | Endpoint / Check | Healthy Criteria | Unhealthy Criteria |
|---|---|---|---|
| **Web (`Dockerfile.web`)** | `GET http://127.0.0.1:8080/healthz` | HTTP `200` (`ok`) | Non-200 or connection refused |
| **API (`Dockerfile.api`)** | `GET http://127.0.0.1:4000/api/v1/health` | HTTP `200` (`status: "ok"`, `services.db: "up"`, `services.redis: "up"`) | HTTP `503` if MongoDB or Redis is disconnected |
| **Worker (`Dockerfile.worker`)** | File check on `/tmp/worker-heartbeat` | Numeric epoch timestamp `< 60,000ms` old | Missing file or stale heartbeat `>= 60s` |

Configure orchestrator/load-balancer readiness and liveness probes against these exact endpoints (note: `/api/v1/health` is intentionally exempt from global IP rate limiting per SEC-03).

---

## 14. Structured Logging, Metrics & Alerting

- `apps/api` and `apps/worker` emit structured logs to `stdout` / `stderr` without logging passwords, session tokens, cookies, API keys, webhook secrets, or user humanization text.
- Ship container stdout/stderr to a centralized log aggregator (e.g., CloudWatch, Datadog, Loki, or platform log drains) **[MANUAL SETUP REQUIRED]**.
- Recommended production alerts:
  - API `5xx` error rate > 1% over 5 minutes or `/api/v1/health` failing.
  - Worker container unhealthy (`/tmp/worker-heartbeat` stale) or unexpected restart loop.
  - BullMQ queue backlog growth (`humanizer-jobs`, `email-jobs`, `deletion-jobs`) or dead-letter/failed job spikes.
  - Razorpay webhook signature verification failures or stuck `CAPTURED` + unfulfilled payments.
  - MongoDB Atlas CPU/disk/connection pool > 80% or Redis memory > 75%.

---

## 15. Database Backups & Retention Safeguards

**[MANUAL SETUP REQUIRED / UNRES-005]**
1. Enable **MongoDB Atlas Continuous Cloud Backup** with Point-in-Time Recovery (PITR) and automated daily snapshots stored in an encrypted region-compliant bucket.
2. Verify backup encryption at rest (KMS) and restrict restore permissions to authorized infrastructure operators.
3. **DPDP & Statutory Retention Safeguards (`UNRES-005`):**
   - Financial records (`Payments`, `CreditLedger`, `WebhookEvents`) and `AuditLogs` are **preserved** (with user PII anonymized upon account deletion) rather than hard-deleted.
   - Final statutory retention duration (`UNRES-005`, e.g., Indian tax/accounting retention requirements) remains unresolved and requires legal sign-off before enabling automated archival or purging of financial/audit records.
   - Document backup retention windows so deleted personal content does not persist indefinitely beyond backup rotation policy.

---

## 16. Restore & Disaster Recovery (DR) Procedure

1. **Assess Scope:** Identify whether the failure is logical data corruption (use Atlas PITR to restore just before the incident timestamp) or full cluster failure (restore latest snapshot to a new Atlas cluster).
2. **Isolate Traffic:** Put the API/Web into maintenance mode or pause worker queues so in-flight writes do not diverge during recovery.
3. **Restore to Staging/Validation Cluster First:**
   - Trigger Atlas snapshot/PITR restore to an isolated cluster.
   - Run read-only integrity checks: verify `CreditGrant` accounting invariant (`initialAmount == remainingAmount + reservedAmount + consumedAmount + expiredAmount`), wallet-to-grant reconciliation, and `Payment` fulfillment state consistency.
4. **Cut Over:** Update `MONGODB_URI` in secret manager for `apps/api` and `apps/worker`, restart services, and verify `/api/v1/health`.
5. **Reconcile Queues:** Let the worker recovery sweeper (`relayPendingOutboxEvents`, `recoverStaleHumanizationJobs`, `recoverPendingPayments`, `recoverPendingDeletionRequests`) reconcile any interrupted transactions automatically.
6. **Scheduled DR Drills:** Perform a quarterly non-production backup restore test and document measured RTO/RPO **[MANUAL SETUP REQUIRED]**.

---

## 17. Worker Restart, Outbox Relay & Queue Recovery

The worker is designed to be crash-safe and idempotent:
- **Transactional Outbox (`ADR-011`):** Humanization jobs write `CreditReservation`, `HumanizationJob`, and `OutboxEvent` atomically in MongoDB. If Redis was unavailable at submission time, the worker's periodic outbox relay publishes pending events once Redis recovers.
- **Stale Job Recovery:** Humanization jobs stuck in `PENDING`/`QUEUED`/`PROCESSING` beyond `HUMANIZATION_STALE_MS` (default 5 minutes) are safely failed and their reserved credits refunded atomically without double-refunds.
- **Payment Recovery:** Captured Razorpay payments that failed to fulfill due to transient errors are reconciled idempotently against Razorpay's API by `recovery.processor.ts` (never granting credits twice).
- **Deletion Recovery:** Interrupted DPDP `DeletionRequest` jobs are picked up automatically by the deletion recovery sweep and re-executed idempotently.
- **Operator Restart Procedure:**
  1. Send `SIGTERM` (rolling restart) rather than `SIGKILL`.
  2. Confirm the new worker instance logs connection to MongoDB and Redis and updates `/tmp/worker-heartbeat`.
  3. Inspect admin `/admin/jobs` and `/admin/payments` to confirm backlog drains cleanly.

---

## 18. Graceful Shutdown (`SIGTERM`) Behavior

Both Node.js runtime containers (`Dockerfile.api` and `Dockerfile.worker`) run `node` directly as PID 1 (`CMD ["node", ...]`) without a shell wrapper so `SIGTERM` and `SIGINT` are delivered immediately:
- **API (`apps/api/src/server.ts`):**
  1. Stops accepting new HTTP connections (`server.close`).
  2. Flushes pending Sentry events (`flushApiSentry(2000)`).
  3. Closes BullMQ queue producers, disconnects Redis, and disconnects Mongoose.
  4. Exits with code `0` (bounded by a 10-second safety timeout).
- **Worker (`apps/worker/src/worker.ts`):**
  1. Stops periodic timers and heartbeat interval, removes `/tmp/worker-heartbeat`.
  2. Closes BullMQ workers cleanly (allowing in-flight jobs to settle before terminating).
  3. Flushes pending Sentry events (`flushWorkerSentry(2000)`).
  4. Disconnects Redis and Mongoose and exits with code `0`.
- Configure container orchestrator `stop_grace_period` / `terminationGracePeriodSeconds` to at least **30 seconds** so active AI/DB transactions finish before `SIGKILL`.

---

## 19. Incident Response & Rollback Procedures

### 19.1 Incident Triage Checklist
1. **Detect & Contain:** Check Sentry alerts, `/api/v1/health`, worker heartbeat, and MongoDB/Redis dashboards.
2. **Classify Severity:**
   - **SEV-1:** Payment fulfillment failure, auth/security breach, data leak, or complete outage.
   - **SEV-2:** AI provider degradation (`AI_UNAVAILABLE` / `AI_RATE_LIMITED`), email delivery outage, elevated latency.
3. **Mitigate:**
   - If caused by a recent release → execute immediate image rollback (below).
   - If caused by abusive traffic → tighten `GLOBAL_RATE_LIMIT_*` or block source at WAF/edge.
   - If caused by credential compromise → rotate `MFA_ENCRYPTION_KEY` (plan re-enrollment), Razorpay secrets, `GEMINI_API_KEY`, DB/Redis passwords, and revoke active sessions.
4. **Post-Incident:** Record root cause, customer impact, credit/payment reconciliation audit, and preventive action items.

### 19.2 Container Rollback Procedure
1. Tag every production container image with its immutable Git commit SHA (`xzy-api:<sha>`, `xzy-worker:<sha>`, `xzy-web:<sha>`). Never rely solely on `:latest`.
2. To roll back:
   - Redeploy the previous known-good immutable SHA tags for `apps/api`, `apps/worker`, and `apps/web`.
   - Verify `/api/v1/health`, `/healthz`, and `/tmp/worker-heartbeat` report healthy.
   - Never run destructive down-migrations against financial (`Payments`, `CreditLedger`, `CreditGrants`) or `AuditLogs` collections; keep schema changes backward-compatible across adjacent releases.

---

## 20. Privacy Deletion Processing (DPDP) & Operational Security Checklist

### 20.1 Privacy Deletion Processing
- Authenticated users initiate deletion via `POST /api/v1/privacy/deletion-request` (password + explicit `"DELETE"` confirmation), which immediately revokes all active sessions and enqueues a `deletion-jobs` task.
- `deletion.processor.ts` atomically refunds any active credit reservations, hard-deletes/scrubs personal writing content (`Documents`, `HumanizationJobs`, `HumanizationResults`, `Notifications`, `SupportMessages`), anonymizes user PII on `Users` and `SupportTickets`, and preserves financial/audit records (`Payments`, `CreditLedger`, `AuditLogs`) for compliance.
- Monitor `DeletionRequests` with status `failed` or stuck `processing`; failed jobs are retried by BullMQ and swept by worker recovery.

### 20.2 Pre-Go-Live Operational Security Checklist
- [ ] All unresolved business/legal items (`UNRES-001` through `UNRES-005`, `UNRES-007`) formally signed off.
- [ ] Stage F full release-readiness verification completed.
- [ ] `NODE_ENV=production`, `COOKIE_SECURE=true`, unique `MFA_ENCRYPTION_KEY`, explicit `TRUST_PROXY`, and strict HTTPS `ALLOWED_ORIGINS` / `WEB_BASE_URL` configured.
- [ ] Production containers run as non-root (`101` for web, `node` for api/worker) and contain no `.env`, source files, or test files.
- [ ] MongoDB Atlas TLS + private network allowlist + Continuous Backup/PITR verified.
- [ ] Redis TLS + auth + `maxmemory-policy noeviction` verified.
- [ ] Sentry projects configured with DSNs, conservative trace sampling, and PII scrubbing verified.
- [ ] Production admin account bootstrapped with mandatory TOTP MFA (`ADR-010`) enabled.
- [ ] Live Razorpay webhook endpoint verified with raw-body HMAC signature enforcement.
- [ ] Production email provider configured with SPF, DKIM, and DMARC (`UNRES-007`).
