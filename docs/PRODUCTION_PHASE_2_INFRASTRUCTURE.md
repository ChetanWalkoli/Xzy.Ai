# xzy.ai — Production Phase 2: Infrastructure & Deployment Preparation

**Preparation Date:** 2026-12-14  
**Repository:** `C:\Users\Chetan\OneDrive\Desktop\XZY`  
**Phase 1 Prerequisite:** `docs/PRODUCTION_PHASE_1_MONGODB_ATLAS.md` (`PASS`)  
**Deployment Status:** **NOT DEPLOYED** *(Preparation only; no public deployment, no external accounts created, Razorpay remains in Test Mode)*

---

## 1. Existing Infrastructure Audit

| Component | Pre-Phase 2 State | Findings & Phase 2 Actions |
|---|---|---|
| **Workspace & Build (`package.json`, `pnpm-workspace.yaml`)** | pnpm 12.5.1 monorepo (`apps/web`, `apps/api`, `apps/worker` + 7 `packages/*`), Node `>=20.0.0`, pinned `pnpm-lock.yaml`, supply-chain `allowBuilds` configured. | Works cleanly; zero changes needed. |
| **Production Dockerfiles (`infrastructure/docker/Dockerfile.*`)** | Multi-stage builds on pinned `node:22.14.0-bookworm-slim` (API & Worker) and `nginxinc/nginx-unprivileged:1.27.4-alpine` (Web); `--frozen-lockfile`, `--prod deploy`, non-root users (`node`, `node`, `101`), exec-form `CMD`, real `HEALTHCHECK`s, `.dockerignore` excludes `.env`, `.env.*`, `node_modules`, `e2e`, `docs`. | Audited & verified clean across all 3 images; no Dockerfile rewrites required. |
| **Health & Readiness Endpoints** | `GET /api/v1/health` checks both MongoDB (`pingDatabase`) and Redis (`pingRedis`) and returns `200 ok` or `503 degraded` (exempt from rate limiting, Origin, and CSRF). Web serves `GET /healthz` (`200 ok`). Worker writes `/tmp/worker-heartbeat` every `15s` and unlinks it on shutdown. | Verified sufficient for orchestrator health probes. |
| **Redis Queue & Connection Layer (`packages/queues`)** | Used `ioredis` with `maxRetriesPerRequest: null` and `enableReadyCheck: true`, **but** lacked production `rediss://` TLS enforcement, production auth password enforcement, `connectTimeout`/`keepAlive`/bounded `retryStrategy`, credential redaction on error events, and `maxmemory-policy` startup check. | **Hardened in Phase 2** (see Section 2 & Section 3). |
| **Graceful Shutdown (`apps/api/src/server.ts`, `apps/worker/src/worker.ts`)** | Handled `SIGINT`/`SIGTERM`, **but** lacked double-signal re-entrancy guards, forced exit fallback timers, and closed BullMQ workers in parallel with `redis.quit()` (risking premature Redis disconnect before job locks released). | **Hardened in Phase 2** (ordered drain: workers/HTTP → queues → MongoDB & Redis → Sentry flush). |
| **CI Pipeline (`.github/workflows/ci.yml`)** | Runs `validate` (frozen install, compose validation, build, typecheck, lint, MongoDB `rs0` + Redis tests), `docker-verify` (builds all 3 images + non-root & hygiene checks), and `security-audit` (`pnpm audit --prod --audit-level=high`). No Playwright CI job or gated staging/prod CD workflow yet. | Audited; safe CI/CD blueprint & rollback plan documented in Section 7 (no automatic production deployment added). |
| **Environment Separation** | Phase 1 separated `.env` (dev), `.env.staging.example`, `.env.production.example`, and gitignored `.env.production`, with MongoDB URI environment guards. | Extended in Phase 2 with matching Redis TLS/auth/isolation guards (`assertSafeRedisUrlForEnvironment`). |

---

## 2. Changes Implemented in Phase 2

1. **`packages/queues/src/index.ts`:**
   - Added `parseRedisUrlSummary()`, `assertSafeRedisUrlForEnvironment()`, `redactRedisUrl()`, and `checkRedisEvictionPolicy()`.
   - Enforced `rediss://` (TLS), non-localhost host, and non-empty authentication password in `production` and `staging`; enforced localhost-only isolated Redis in `test`.
   - Hardened `createRedisConnection()` with BullMQ-compatible `maxRetriesPerRequest: null`, `enableReadyCheck: true`, `lazyConnect: true`, `connectTimeout: 10_000`, `keepAlive: 30_000`, bounded `retryStrategy: (times) => Math.min(times * 250, 5_000)`, TLS SNI `{ servername }` for `rediss://` (full certificate verification preserved), and redacted `error`/`reconnecting` listeners.
2. **`apps/api/src/config/env.ts` & `apps/worker/src/config/env.ts`:**
   - Wired `assertSafeRedisUrlForEnvironment(parsed.REDIS_URL, parsed.NODE_ENV)` into both API and worker startup validation.
3. **`apps/api/src/server.ts` & `apps/worker/src/worker.ts`:**
   - Added startup `checkRedisEvictionPolicy(redis)` check warning if `maxmemory-policy !== "noeviction"`.
   - Added idempotent `shuttingDown` guard, forced timeout fallback (`15s` API / `25s` worker), and strictly ordered resource draining (API: HTTP close → queues close → DB & Redis close → Sentry flush; Worker: timers & heartbeat → BullMQ workers drain active jobs → queues close → DB & Redis close → Sentry flush).
4. **Tests Added / Updated:**
   - `packages/queues/src/tests/queues.test.ts` (+2 unit tests covering Redis TLS/auth enforcement, remote Redis blocking in `test`, credential redaction, and BullMQ TLS options).
   - `apps/api/src/tests/security-hardening.integration.test.ts` & `apps/worker/src/tests/env.test.ts` (added assertions rejecting plaintext `redis://`, missing Redis password in production, and remote Redis in `test`).

---

## 3. Production Redis Requirements & Configuration

Production must use a **managed Redis 7+ service** with **zero dependency on local Docker Redis**:

| Requirement | Enforced By | Production Target |
|---|---|---|
| **TLS Encryption (`rediss://`)** | `assertSafeRedisUrlForEnvironment()` (fail-fast) + `createRedisConnection()` (`tls: { servername }`) | Mandatory `rediss://` with valid CA-signed certificate (never disable certificate verification) |
| **Authentication** | `assertSafeRedisUrlForEnvironment()` (fail-fast) | Mandatory password / ACL user (`rediss://<user>:<password>@<host>:<port>`) |
| **Eviction Policy (`noeviction`)** | Managed Redis configuration + non-fatal startup check `checkRedisEvictionPolicy()` | **`maxmemory-policy noeviction`** (prevents silent BullMQ queue, lock, and delayed `plan_expiring` job loss) |
| **Persistence & HA** | Managed provider configuration | AOF (`appendonly yes`) or managed replication failover |
| **BullMQ Compatibility** | `createRedisConnection()` | `maxRetriesPerRequest: null`, `enableReadyCheck: true`, `connectTimeout: 10s`, `keepAlive: 30s`, bounded reconnect backoff (`250ms` → `5s`) |
| **Network Isolation** | Managed provider VPC / IP allowlist | Private VPC/internal access shared only by `apps/api` and `apps/worker` (no public unauthenticated access) |
| **SEC-01 Token Hygiene** | `packages/queues` & `apps/worker` | Sensitive verification/reset email payloads removed on complete & fail; never enable third-party Redis command payload logging |

- **Zero-Secret Template:** `.env.production.example` (verified zero secrets; `.env.production` remains gitignored).
- **Live Redis Connectivity Status:** **NOT TESTED** — No production managed Redis instance or credentials have been provisioned yet; do not claim live Redis connectivity until real managed Redis credentials are supplied.

---

## 4. Docker & Frontend Build Verification

All three production container images and the standalone frontend bundle were built and verified after all Phase 2 changes:

| Artifact | Dockerfile / Build Command | Runtime Base & User | Hygiene & Healthcheck | Result |
|---|---|---|---|---|
| **API Image** | `infrastructure/docker/Dockerfile.api` | `node:22.14.0-bookworm-slim` / `USER node` | Multi-stage, `--frozen-lockfile`, `--prod deploy`, no `.env`/`.env.production`/`src`/`dist/tests`, HTTP `GET /api/v1/health` probe, exec-form PID 1 `SIGTERM` | **PASS** |
| **Worker Image** | `infrastructure/docker/Dockerfile.worker` | `node:22.14.0-bookworm-slim` / `USER node` | Multi-stage, `--frozen-lockfile`, `--prod deploy`, no `.env`/`.env.production`/`src`/`dist/tests`, `/tmp/worker-heartbeat` freshness probe, exec-form PID 1 `SIGTERM` (`stop_grace_period >= 30s` recommended) | **PASS** |
| **Web Image** | `infrastructure/docker/Dockerfile.web` | `nginxinc/nginx-unprivileged:1.27.4-alpine` / `USER 101` | Multi-stage Vite build, security headers (`nosniff`, `DENY`, `Referrer-Policy`, `Permissions-Policy`), immutable `/assets/` cache, SPA fallback, `GET /healthz` probe, no `.env` | **PASS** |
| **Standalone Web Bundle** | `pnpm build` (`apps/web/dist`) | Static HTML/CSS/JS | `index.html` (`1.19 kB`), CSS (`71.35 kB`), JS (`1,046.74 kB` / `312.42 kB` gzip); secret scan confirmed **`0`** matches for DB/Redis/Razorpay/Gemini/MFA/SMTP secret identifiers | **PASS** |

---

## 5. Recommended Hosting Architecture (Not Provisioned / Not Deployed)

xzy.ai is a modular monolith with **three independently deployable runtime units** and **four managed external services** (no Kubernetes or microservices required for v1):

```mermaid
flowchart LR
    User["End User Browser (HTTPS)"] --> Edge["HTTPS Edge / Reverse Proxy + HSTS"]
    Edge --> Web["Frontend SPA (Static CDN or Dockerfile.web)"]
    Edge --> API["Express API (Dockerfile.api, 2+ stateless replicas)"]
    Razorpay["Razorpay Webhooks (Raw Body HTTPS)"] --> Edge
    API --> Atlas["MongoDB Atlas (xzy_prod, M10+ 3-node RS + PITR)"]
    API --> Redis["Managed Redis 7+ (TLS rediss://, Auth, noeviction)"]
    Worker["BullMQ Worker (Dockerfile.worker, 1+ replicas, no inbound HTTP)"] --> Atlas
    Worker --> Redis
    Worker --> Gemini["Google Gemini API (Paid Non-Training Tier)"]
    Worker --> SMTP["Transactional Email SMTP (TLS + SPF/DKIM/DMARC)"]
    API --> RazorpayAPI["Razorpay API"]
    Worker --> RazorpayAPI
    Web --> Sentry["Sentry (xzy-web)"]
    API --> SentryAPI["Sentry (xzy-api)"]
    Worker --> SentryWorker["Sentry (xzy-worker)"]
```

### Practical Hosting Recommendation (Two Viable Options)
- **Option A — Managed Container PaaS + Edge CDN (Lowest Operational Overhead for v1):**
  - **Frontend (`apps/web`):** Cloudflare Pages or Vercel static hosting (or `Dockerfile.web` behind proxy) serving `apps/web/dist` with SPA rewrites and security headers.
  - **API (`apps/api`) & Worker (`apps/worker`):** Independently deployed Docker services on **Render**, **Railway**, or **Fly.io** (API: 2+ instances with `/api/v1/health` readiness check; Worker: 1+ background worker service with **no public HTTP port** and `stop_grace_period >= 30s`).
  - **MongoDB:** **MongoDB Atlas** (`xzy_prod` provisioned in Phase 1; ensure M10+ replica set with PITR and static egress IP allowlist / VPC peering).
  - **Redis:** **Redis Cloud** (dedicated/essentials with `noeviction` + TLS + auth) or **AWS ElastiCache** / provider-managed Redis 7+ explicitly configured with `maxmemory-policy noeviction`. *(Note: verify BullMQ compatibility and `noeviction` support before selecting any serverless Redis tier.)*
  - **Transactional Email (`UNRES-007`):** **Resend**, **AWS SES**, or **Postmark** over SMTPS (`SMTP_PORT=465`, `SMTP_SECURE=true`).
  - **Error Monitoring:** **Sentry** (3 projects: `xzy-web`, `xzy-api`, `xzy-worker`, server-side PII scrubbing enabled).
- **Option B — AWS Native (Higher Control / PrivateLink):**
  - S3 + CloudFront (Frontend), AWS ECS Fargate (independent API service behind ALB + independent Worker service in private subnets with NAT static egress IP), MongoDB Atlas via AWS PrivateLink, ElastiCache Redis 7+ (`noeviction`, in-transit TLS + auth), AWS SES, Sentry.

---

## 6. Domain, DNS & HTTPS Readiness

*(No domain name invented; replace `<primary-domain>` and `<api-domain>` only once the production domain is registered and approved.)*

1. **Recommended Domain Topology:**
   - **Web App:** `https://<primary-domain>` (or `https://app.<primary-domain>`)
   - **API:** `https://api.<primary-domain>` (same registrable apex domain as Web so `COOKIE_SAME_SITE=lax` works cleanly as first-party cookies without third-party cookie restrictions).
2. **Required DNS Records:**
   - `A` / `ALIAS` / `CNAME` for `<primary-domain>` → Frontend CDN / proxy.
   - `CNAME` for `api.<primary-domain>` → API load balancer / PaaS ingress.
   - Email authentication records for `<primary-domain>` (or sending subdomain): **SPF (`TXT`)**, **DKIM (`CNAME`/`TXT`)**, and **DMARC (`TXT`)**.
   - CAA record permitting chosen TLS certificate authority.
3. **HTTPS / TLS & HSTS:**
   - Enforce TLS 1.2+ / TLS 1.3 at the edge proxy with automatic `HTTP → HTTPS` (`301`/`308`) redirect.
   - Enable `Strict-Transport-Security: max-age=31536000; includeSubDomains` at the HTTPS reverse proxy (only after verifying HTTPS works on all subdomains).
   - **Razorpay Webhook Requirement:** Reverse proxy must forward `POST /api/v1/webhooks/razorpay` request bodies **unmodified** (exact raw bytes) and preserve `x-razorpay-signature` and `x-razorpay-event-id` headers.
4. **Cookies, CORS, CSRF & `TRUST_PROXY` Alignment:**
   - `COOKIE_SECURE=true` (mandatory; enforced by `loadApiEnv()`).
   - `COOKIE_SAME_SITE=lax` (with `COOKIE_DOMAIN=.<primary-domain>` if web and API share an apex domain such as `app.<domain>` and `api.<domain>`).
   - `WEB_BASE_URL=https://<primary-domain>` and `ALLOWED_ORIGINS=https://<primary-domain>` (exact HTTPS origins; wildcards `*` and `http://` are rejected in production).
   - `TRUST_PROXY`: set to the **exact** number of trusted reverse-proxy hops in front of Express (typically `1` behind a single ALB/PaaS proxy, or `2` behind CDN + ALB; never `"true"` or `"*"` — rejected by SEC-02). Verify in staging that `AuditLogModel.ipAddress` and rate-limit keys reflect the true client IP and ignore spoofed `X-Forwarded-For`.

---

## 7. CI/CD Pipeline Design & Rollback Plan

### Current CI (`.github/workflows/ci.yml` — Active & Verified)
- `validate`: `pnpm install --frozen-lockfile`, `docker compose config --quiet`, `pnpm build`, `pnpm typecheck`, `pnpm lint`, MongoDB `rs0` + Redis service startup, `pnpm test`.
- `docker-verify` (`needs: validate`): builds `Dockerfile.web`, `Dockerfile.api`, `Dockerfile.worker`, verifies non-root users (`101`, `node`, `node`), verifies secret/source/test exclusion.
- `security-audit`: `pnpm audit --prod --audit-level=high` (currently exits `0`, `0` known vulnerabilities).

### Planned Production Delivery Pipeline (Design Only — Do NOT Auto-Deploy Yet)
1. **PR & `main` CI Gates:**
   - Existing `validate` + `security-audit` + `docker-verify`.
   - Add an isolated **`e2e-playwright`** job (using local Docker Compose `mongo` `rs0`, `redis`, `mailpit`, `NODE_ENV=test`, and `E2E_TEST_MODE=true` — zero production credentials).
2. **Immutable Artifact Publishing (on tagged release or `main` after all gates pass):**
   - Build and push `xzy-web:<git-sha>`, `xzy-api:<git-sha>`, and `xzy-worker:<git-sha>` to a private container registry (GHCR or ECR) tagged by immutable Git SHA (never deploy mutable `:latest` tags).
3. **Staging Deployment (Automated or Manual Dispatch):**
   - Deploy `<git-sha>` to staging (`xzy_staging`, staging TLS Redis, Razorpay Test Mode), verify `GET /api/v1/health` (`200`), worker heartbeat, and staging smoke tests.
4. **Production Deployment Approval Gate (Mandatory Manual Approval):**
   - Use GitHub Environments (`production`) with **Required Reviewers** before any production rollout executes.
   - Rollout order:
     1. Run non-destructive index check (`verify-atlas.ts --audit-indexes`) and verify zero conflicts.
     2. Deploy `worker` and `api` with `<git-sha>` using rolling zero-downtime replacement (keep old replicas running until new replicas pass `GET /api/v1/health`).
     3. Deploy `web` static assets (or container) with matching `<git-sha>` release tag.
5. **Rollback Procedure:**
   - **Application Rollback (<5 minutes):** Re-deploy the previous known-good immutable image tag (`<prev-git-sha>`) for `api`, `worker`, and `web` via orchestrator/GitHub Environment rollback. All schema changes must remain backward-compatible across N / N-1 releases so rolling back application containers never requires destructive DB downgrades.
   - **Database Rollback (Disaster Only):** Never drop collections or manually edit ledger entries. Restore from MongoDB Atlas Continuous Cloud Backup / PITR to a new isolated cluster, validate `CreditGrant`/wallet accounting invariants, and switch `MONGODB_URI` only after verification.

---

## 8. Production Environment & Secret Management Inventory (No Values)

Secrets must be stored exclusively in the hosting platform's secret manager (or gitignored `.env.production` for local verification). Never embed secrets in `VITE_*` variables, frontend bundles, Git commits, logs, CI artifacts, or Docker image layers.

### Frontend (`apps/web` — Build-Time Public Only)
| Variable | Classification | Required in Prod | Purpose |
|---|---|---|---|
| `VITE_API_BASE_URL` | **Public** | Yes | Public HTTPS API base URL (`https://<api-domain>/api/v1`) |
| `VITE_SENTRY_DSN` | **Public** | Optional | Browser Sentry DSN |
| `VITE_SENTRY_RELEASE` | **Public** | Optional | Release tag (`xzy-web@<sha>`) |
| `VITE_SENTRY_TRACES_SAMPLE_RATE` | **Public** | Optional | Trace sample rate (default `0.05`) |

### API Server (`apps/api` — Runtime Only)
| Variable | Classification | Required in Prod |
|---|---|---|
| `NODE_ENV`, `API_PORT`, `API_BASE_URL`, `WEB_BASE_URL`, `ALLOWED_ORIGINS`, `COOKIE_DOMAIN`, `COOKIE_SECURE`, `COOKIE_SAME_SITE`, `SESSION_TTL_HOURS`, `TRUST_PROXY`, `ARGON2_*`, `GLOBAL_RATE_LIMIT_*`, `ADMIN_RATE_LIMIT_*`, `ADMIN_MUTATION_RATE_LIMIT_*`, `BLOCK_DISPOSABLE_EMAILS`, `EXTRA_DISPOSABLE_EMAIL_DOMAINS`, `CREDIT_ROLLOVER_ENABLED`, `LOW_CREDITS_THRESHOLD`, `SENTRY_RELEASE`, `SENTRY_TRACES_SAMPLE_RATE` | **Config (Non-Secret)** | Yes (defaults where safe; `COOKIE_SECURE=true`, HTTPS URLs, explicit `TRUST_PROXY` mandatory) |
| `MONGODB_URI` | **Secret** | Yes (Atlas `xzy_prod`, TLS mandatory) |
| `REDIS_URL` | **Secret** | Yes (`rediss://` TLS + auth mandatory) |
| `MFA_ENCRYPTION_KEY` | **Secret** | Yes (unique 64-hex random key; dev default rejected) |
| `RAZORPAY_KEY_ID` | **Public/Config** | Yes (at live billing cutover) |
| `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | **Secret** | Yes (at live billing cutover) |
| `SENTRY_DSN` | **Sensitive Config** | Recommended |

### Background Worker (`apps/worker` — Runtime Only)
| Variable | Classification | Required in Prod |
|---|---|---|
| `NODE_ENV`, `EMAIL_PROVIDER`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_FROM`, `GEMINI_MODEL`, `HUMANIZATION_*`, `CREDIT_ROLLOVER_ENABLED`, `LOW_CREDITS_THRESHOLD`, `SENTRY_RELEASE`, `SENTRY_TRACES_SAMPLE_RATE` | **Config (Non-Secret)** | Yes (`SMTP_SECURE=true`, non-local `SMTP_HOST`, non-1025 `SMTP_PORT` mandatory) |
| `MONGODB_URI` | **Secret** | Yes (Atlas `xzy_prod`, TLS mandatory) |
| `REDIS_URL` | **Secret** | Yes (`rediss://` TLS + auth mandatory) |
| `GEMINI_API_KEY` | **Secret** | Yes (paid non-training tier; mandatory in production) |
| `SMTP_USER`, `SMTP_PASS` | **Secret** | Yes (mandatory in production) |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | **Secret** | Yes (for payment recovery reconciliation) |
| `SENTRY_DSN` | **Sensitive Config** | Recommended |

---

## 9. Phase 2 Verification Evidence

| Check | Exact Command | Result |
|---|---|---|
| Build (All 12 Workspaces + Web Bundle) | `pnpm build` | **PASS** (exit `0`) |
| Typecheck | `pnpm typecheck` | **PASS** (exit `0`) |
| Lint | `pnpm lint` | **PASS** (exit `0`) |
| Frontend Bundle Secret Scan | `Select-String -Path "apps\web\dist\assets\*.js" -Pattern "MONGODB_URI\|REDIS_URL\|RAZORPAY_KEY_SECRET\|..."` | **PASS** (`SECRET_MATCHES=0`) |
| Unit & Integration Tests (Local Isolated DBs Only) | `pnpm test` | **PASS** (**32/32 test files, 122/122 tests**) |
| Production Dependency Audit | `pnpm audit --prod --audit-level=high` | **PASS** (exit `0`, `No known vulnerabilities found`) |
| Production Docker Builds & Hygiene | `docker build` (`Dockerfile.api`, `Dockerfile.worker`, `Dockerfile.web`) + user & layer checks | **PASS** (`API_USER=node`, `WORKER_USER=node`, `WEB_USER=101`, `API/WORKER/WEB_HYGIENE=PASS`) |

---

## 10. External Accounts, Credentials & Remaining Blockers

### External Accounts / Credentials Still Required
1. **Managed Redis 7+ Provider:** Provision staging & production TLS Redis (`rediss://`, auth enabled, `maxmemory-policy noeviction`, HA/AOF).
2. **Container & Static Hosting Provider + Private Registry:** Provision hosting for `web`, `api` (2+ replicas), and `worker` (1+ replica, `stop_grace_period >= 30s`).
3. **Production Domain & DNS:** Register/configure domain, TLS 1.2+/1.3 proxy, HSTS, and verify exact `TRUST_PROXY` hop count.
4. **Transactional Email Vendor (`UNRES-007`):** Choose Resend / AWS SES / Postmark, verify SPF/DKIM/DMARC, issue production SMTP credentials.
5. **Sentry Account:** Provision `xzy-web`, `xzy-api`, and `xzy-worker` projects with server-side PII scrubbing.
6. **Google Gemini Production Billing:** Confirm `GEMINI_API_KEY` is on a paid non-training tier and verify live `GEMINI_MODEL` support.
7. **Razorpay Live Mode:** Complete KYC/activation and configure live webhook (`https://<api-domain>/api/v1/webhooks/razorpay`) only at final launch cutover.
8. **MongoDB Atlas Operational Hardening:** Restrict Network Access to static egress IPs / PrivateLink (never `0.0.0.0/0`), scope DB user strictly to `readWrite` on `xzy_prod`, and execute the PITR backup/restore drill (`M-03`).

### Policy & Manual Verification Blockers (Outside Phase 2)
- Unresolved product/legal decisions: `UNRES-001` (final pricing/credits), `UNRES-002` (GST/invoicing), `UNRES-003` (rollover confirmation), `UNRES-004` (refund/clawback), `UNRES-005` (statutory & active-account humanization text retention), `UNRES-007` (email provider).
- Public legal/DPDP pages (`CODE-05`): `/privacy-policy`, `/terms`, `/refund-policy`, clickable consent links on `/register`, and DPDP Grievance Officer details.
- Manual verification drills: live Razorpay Test Dashboard identical-`eventId` resend (`M-01`), Atlas PITR restore drill (`M-03`), live staging `payment.authorized → payment.captured` flow (`M-04`), staging E2E smoke test (`M-05`), and local dev Redis pre-SEC-01 cleanup (`M-02`).

---

## 11. Exact Next Steps (Phase 3 — Upon User Approval)
1. Provision **Managed TLS Redis** (`noeviction`) and verify live `rediss://` connectivity and BullMQ queue/worker behavior against staging/production Redis (analogous to Phase 1 Atlas verification).
2. Provision **Staging Hosting + Domain + Sentry + Transactional Email**, configure staging secrets, and verify live `TRUST_PROXY`, Sentry PII scrubbing, and Atlas PITR restore drill.
3. Resolve remaining commercial/legal decisions (`UNRES-001`–`UNRES-005`, `UNRES-007`) and implement published legal/DPDP routes (`CODE-05`) before enabling production cutover.
