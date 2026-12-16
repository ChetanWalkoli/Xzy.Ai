# xzy.ai — Zero-Cost Production Deployment Architecture Audit

**Audit Date:** 2026-12-14  
**Repository:** `C:\Users\Chetan\OneDrive\Desktop\XZY`  
**Audit Mode:** **READ-ONLY** compatibility, security, and deployment architecture audit (zero application code, `.env*`, Dockerfiles, or infrastructure modified).

---

## Executive Summary & Compatibility Verdict

| Dimension | Verdict | Summary |
|---|---|---|
| **Overall Architecture Feasibility** | **`COMPATIBLE (WITH TARGETED CONFIG/CODE PREP)`** | The proposed zero-cost stack (**Cloudflare Pages Free** + **Oracle Cloud Always Free Ampere A1 2 OCPU / 12 GB ARM64 VM** running **Caddy + API + Worker + Private Redis 7** + existing **MongoDB Atlas `xzy_prod`**) is architecturally sound, eliminates managed Redis command-quota and non-TLS blockers, and comfortably fits a **small private beta / early launch** on a single 2 OCPU / 12 GB ARM64 VM. |
| **Application & ARM64 Compatibility** | **`PASS`** | All production container base images (`node:22.14.0-bookworm-slim`, `redis:7-alpine`, `caddy:2-alpine`) publish official `linux/arm64` manifests. `argon2@0.43.1` ships prebuilt `linux-arm64` native binaries (no C++ toolchain needed in `Dockerfile.api`), and `msgpackr-extract@3.0.7` is optional with pure-JS fallback. |
| **Required Code Changes Before Deploying** | **`4 SMALL, TARGETED CHANGES`** | 1) Add explicit opt-in `REDIS_DEPLOYMENT_MODE=private_docker` in `@xzy/queues` + API/Worker env validation (preserving mandatory `rediss://` TLS for external Redis); 2) Add production Compose (`docker-compose.prod.yml`) + `Caddyfile` with `internal: true` Redis network and zero exposed Redis/API host ports; 3) Add `apps/web/public/_redirects` and `_headers` + production build guard for `VITE_API_BASE_URL`; 4) Expose `Content-Disposition` in CORS `exposedHeaders` so cross-origin DPDP data export downloads preserve server filenames. |
| **Single-Server & Launch Caveats** | **`PRIVATE BETA ONLY — NOT HA`** | A single Oracle VM is a **single point of failure (SPOF)** with brief downtime during deploys/reboots and Oracle Free-Tier capacity/idle-reclamation caveats. Commercial public launch also remains gated on unresolved business/legal items (`UNRES-001`–`UNRES-005`, `UNRES-007`, legal pages `CODE-05`, paid Gemini tier, and Razorpay Live KYC). |

---

## 1. Target Zero-Cost Architecture Diagram

```mermaid
flowchart TB
    User["End Users & Admins (Browser)"]
    Razorpay["Razorpay Webhooks (HTTPS POST raw JSON)"]

    subgraph CF["Cloudflare Edge (Free Tier)"]
        CFPages["Cloudflare Pages (Static SPA)\nhttps://xzy.ai\napps/web/dist + _redirects + _headers"]
        CFDNS["Cloudflare DNS & Proxy\napi.xzy.ai -> Oracle Reserved Public IP"]
    end

    subgraph OCI["Oracle Cloud Always Free Ampere A1 VM (2 OCPU / 12 GB RAM, linux/arm64)"]
        subgraph PubNet["Docker Network: xzy_edge (bridge)"]
            Caddy["Caddy 2 (caddy:2-alpine)\nPorts 80/443 ONLY\nTLS Termination (Full Strict Origin Cert)\nRaw-Body Pass-Through"]
            API["@xzy/api (node:22.14.0-bookworm-slim)\nPort 4000 (internal only, NOT published)\nnon-root uid=1000, maxPoolSize=20"]
        end

        subgraph PrivNet["Docker Network: xzy_internal (internal: true, NO internet/host ports)"]
            Redis["Redis 7 (redis:7-alpine)\nPort 6379 (internal ONLY, NO host binding)\n--requirepass, maxmemory=512mb\nmaxmemory-policy=noeviction, AOF=everysec"]
        end

        subgraph EgressNet["Docker Network: xzy_worker_egress (outbound HTTPS/TLS)"]
            Worker["@xzy/worker (node:22.14.0-bookworm-slim)\nBullMQ: email-jobs, maintenance-jobs, humanizer-jobs\nnon-root uid=1000, maxPoolSize=15"]
        end

        Caddy -->|"HTTP api:4000 (preserves raw body & X-Forwarded-For)"| API
        API <-->|"redis://:<pw>@redis:6379 (private Docker bridge)"| Redis
        Worker <-->|"redis://:<pw>@redis:6379 (private Docker bridge)"| Redis
    end

    subgraph External["External Managed Services (Outbound TLS Only)"]
        Atlas["MongoDB Atlas (xzy_prod)\nmongodb+srv:// TLS + IP Allowlist (OCI Static IP)"]
        Gemini["Google Gemini API (HTTPS)\nPaid non-training tier"]
        SMTP["Transactional SMTP (HTTPS/SMTPS 465)\nResend / SES / Postmark (UNRES-007)"]
        RzpAPI["Razorpay Orders/Payments API (HTTPS)"]
        Sentry["Sentry Error Monitoring (HTTPS)\nxzy-web / xzy-api / xzy-worker"]
    end

    User -->|"HTTPS GET https://xzy.ai"| CFPages
    User -->|"HTTPS fetch (credentials: include, X-CSRF-Token)\nhttps://api.xzy.ai/api/v1/*"| CFDNS
    Razorpay -->|"HTTPS POST https://api.xzy.ai/api/v1/webhooks/razorpay"| CFDNS
    CFDNS -->|"HTTPS 443 (Full Strict)"| Caddy

    API -->|"TLS mongodb+srv"| Atlas
    Worker -->|"TLS mongodb+srv"| Atlas
    API -->|"HTTPS"| RzpAPI
    Worker -->|"HTTPS"| RzpAPI
    Worker -->|"HTTPS"| Gemini
    Worker -->|"SMTPS 465"| SMTP
    CFPages -.->|"Errors (scrubbed)"| Sentry
    API -.->|"Errors (scrubbed)"| Sentry
    Worker -.->|"Errors (scrubbed)"| Sentry
```

---

## 2. Application Architecture Audit

### 2.1 Existing Dockerfiles & Docker Compose Inspection

| File | Current Implementation | Compatibility with Zero-Cost Architecture |
|---|---|---|
| [`infrastructure/docker/Dockerfile.api`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/infrastructure/docker/Dockerfile.api) | Multi-stage `node:22.14.0-bookworm-slim`, installs `pnpm@12.5.1`, builds `@xzy/api...`, `pnpm --prod deploy --legacy /prod/api`, strips `src`/`dist/tests`, runs as non-root `USER node`, `EXPOSE 4000`, `HEALTHCHECK` against `127.0.0.1:4000/api/v1/health`. | **Fully compatible** with Oracle ARM64 VM. No Dockerfile changes required. |
| [`infrastructure/docker/Dockerfile.worker`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/infrastructure/docker/Dockerfile.worker) | Multi-stage `node:22.14.0-bookworm-slim`, installs `pnpm@12.5.1`, builds `@xzy/worker...`, `pnpm --prod deploy --legacy /prod/worker`, strips `src`/`dist/tests`, runs as non-root `USER node`, `HEALTHCHECK` reads `/tmp/worker-heartbeat` (< 60s). | **Fully compatible** with Oracle ARM64 VM. No Dockerfile changes required. |
| [`infrastructure/docker/Dockerfile.web`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/infrastructure/docker/Dockerfile.web) & [`nginx.web.conf`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/infrastructure/docker/nginx.web.conf) | Builds Vite SPA (`apps/web/dist`) and serves via `nginxinc/nginx-unprivileged:1.27.4-alpine` with security headers, immutable `/assets/*` caching, and `try_files $uri $uri/ /index.html`. | **Not used on Oracle VM** when deploying frontend to Cloudflare Pages (preserve intact for CI & fallback container hosting). **Action needed:** Replicate `nginx.web.conf` SPA routing and security headers into `apps/web/public/_redirects` and `apps/web/public/_headers` for Cloudflare Pages. |
| [`docker-compose.yml`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/docker-compose.yml) | Local development stack only (`mongo:8.0` on `27018`, `mongo-init`, `redis:7-alpine` on `6380` without password, `mailpit` on `1025`/`8025`). | **Keep strictly for local dev/test.** Create a separate `docker-compose.prod.yml` (under root or `infrastructure/docker/`) for Oracle VM containing ONLY `caddy`, `api`, `worker`, and hardened private `redis`. |
| [`.dockerignore`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/.dockerignore) | Excludes `.git`, `.env`, `.env.*` (except `.env.example`), `node_modules`, `dist`, `coverage`, `e2e`, `docs`, logs. | **PASS.** Prevents baking `.env.production` or local artifacts into API/Worker Docker images. |

### 2.2 Independent Deployment Verification (`web`, `api`, `worker`)

- **Frontend (`apps/web`) on Cloudflare Pages:** Fully decoupled static SPA (`vite build` outputs `apps/web/dist`). Communicates with `apps/api` exclusively over HTTPS via `VITE_API_BASE_URL`.
  - **Monorepo build command for Cloudflare Pages:**
    - Build command: `pnpm install --frozen-lockfile && pnpm --filter @xzy/web... build`
    - Build output directory: `apps/web/dist`
    - Node version: `NODE_VERSION=22.14.0` (matches `Dockerfile.*`; `package.json` sets `packageManager: "pnpm@12.5.1"`, so enable Corepack or pin `PNPM_VERSION=12.5.1`).
    - Build-time env vars: `VITE_API_BASE_URL=https://api.xzy.ai/api/v1` (+ optional `VITE_SENTRY_DSN`, `VITE_SENTRY_RELEASE`, `VITE_SENTRY_TRACES_SAMPLE_RATE=0.05`).
- **API (`apps/api`) & Worker (`apps/worker`) on Oracle VM:** Separately containerized, independently buildable/restartable, sharing only MongoDB Atlas (`xzy_prod`) and private Docker Redis (`redis:6379`). Neither requires the frontend container to be present.

### 2.3 Production Environment Variable Loading Audit

- Both [`apps/api/src/config/env.ts`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/apps/api/src/config/env.ts#L12-L29) and [`apps/worker/src/config/env.ts`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/apps/worker/src/config/env.ts#L12-L29) call `dotenv.config({ path: filePath, override: false })` only when `.env.production` exists at `repoRoot`.
- Inside Docker containers (`/app/dist/...`), `.env.production` is never copied (`.dockerignore`), so `override: false` cleanly uses container-injected environment variables (`env_file:` on host outside repo or `/etc/xzy/prod.env` with `chmod 600`).
- **Existing fail-fast production guards (all verified active):**
  - API rejects default `MFA_ENCRYPTION_KEY`, `COOKIE_SECURE=false`, non-HTTPS or localhost `WEB_BASE_URL`/`ALLOWED_ORIGINS`, wildcard `*` origin, `TRUST_PROXY=true/*`, `E2E_TEST_MODE=true`, `e2e`/`test` `RATE_LIMIT_KEY_PREFIX`, local/non-TLS `MONGODB_URI`, and non-TLS/unauthenticated/localhost `REDIS_URL`.
  - Worker rejects missing `GEMINI_API_KEY`, localhost/Mailpit `SMTP_HOST`, `SMTP_PORT=1025`, `SMTP_SECURE=false`, missing `SMTP_USER`/`SMTP_PASS`, local/non-TLS `MONGODB_URI`, and non-TLS/unauthenticated/localhost `REDIS_URL`.

### 2.4 Hardcoded `localhost` URLs & Development-Only Assumptions Found

Full source scan across `apps/` and `packages/` (excluding `*.test.ts` and `e2e/`) identified every non-test `localhost` / `127.0.0.1` / `http://` reference:

| Location | Finding | Severity | Action Required |
|---|---|---|---|
| [`apps/web/src/lib/api-client.ts:3-4`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/apps/web/src/lib/api-client.ts#L3-L4) | `import.meta.env.VITE_API_BASE_URL?.replace(...) ?? "http://localhost:4000"` silently falls back to `http://localhost:4000` if `VITE_API_BASE_URL` is omitted during a Cloudflare Pages build! | **High** | Fail the production Vite build (or throw in `import.meta.env.PROD`) if `VITE_API_BASE_URL` is unset or points to `localhost`/`http://`. |
| [`apps/web/public/`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/apps/web) | Directory does not exist yet — no `_redirects` (`/* /index.html 200`) and no `_headers` (security headers + cache control matching `nginx.web.conf`). | **High** | Create `apps/web/public/_redirects` and `apps/web/public/_headers` before Cloudflare Pages deployment. |
| [`apps/api/src/app.ts:117-122`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/apps/api/src/app.ts#L117-L122) | `cors({ origin: options.allowedOrigins, credentials: true })` does not set `exposedHeaders: ["Content-Disposition"]`. In cross-origin fetches (`xzy.ai` → `api.xzy.ai`), [`apiDownloadBlob()`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/apps/web/src/lib/api-client.ts#L106-L108) cannot read `Content-Disposition` (falls back to generic filename). | **Low** | Add `exposedHeaders: ["Content-Disposition"]` to `cors(...)`. |
| [`apps/api/src/config/env.ts:96-100`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/apps/api/src/config/env.ts#L96-L100) & [`apps/worker/src/config/env.ts:33-36`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/apps/worker/src/config/env.ts#L33-L36) | Zod `.default("http://localhost:5173")`, `.default("mongodb://127.0.0.1:27018/...")`, `.default("redis://127.0.0.1:6380")`, `.default("127.0.0.1")`. | **Safe** | Already rejected at boot when `NODE_ENV=production` by strict validation guards. |
| [`infrastructure/docker/Dockerfile.web:28`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/infrastructure/docker/Dockerfile.web#L28) | `ARG VITE_API_BASE_URL=http://localhost:4000/api/v1` default build arg. | **Low** | Unused for Cloudflare Pages; safe for local Docker builds when overridden in CI/prod. |

---

## 3. Oracle Cloud Always Free Ampere A1 (ARM64) Compatibility & Sizing

### 3.1 ARM64 (`linux/arm64`) Image & Native Dependency Audit

| Component / Dependency | Package / Image | ARM64 Status | Verification Evidence |
|---|---|---|---|
| **Node.js Runtime** | `node:22.14.0-bookworm-slim` | **Native ARM64** | Official Docker Hub multi-arch image (`linux/arm64/v8`, Debian 12 Bookworm glibc). |
| **Redis 7** | `redis:7-alpine` | **Native ARM64** | Official Docker Hub multi-arch image (`linux/arm64/v8`). |
| **Caddy Reverse Proxy** | `caddy:2-alpine` (pin e.g. `caddy:2.9.1-alpine`) | **Native ARM64** | Official Docker Hub multi-arch image (`linux/arm64/v8`). |
| **Password Hashing (`apps/api`)** | `argon2@0.43.1` | **Native ARM64 Prebuilt** | Verified locally in `node_modules/.pnpm/argon2@0.43.1/node_modules/argon2/prebuilds/linux-arm64/` — ships prebuilt glibc & musl `.node` binaries. Loads directly on `node:22.14.0-bookworm-slim` with zero C++ build tools (`python3`/`g++`/`make` not needed). |
| **BullMQ Serialization (`apps/worker`)** | `msgpackr-extract@3.0.7` (transitive optional) | **Compatible** | Optional native accelerator with pure-JS fallback in `msgpackr@2.0.5`; ships `linux-arm64` optional package. |
| **Build-only Native Tools** | `esbuild`, `sass-embedded`, `@parcel/watcher` | **N/A in Runtime** | Dev/build-time only; pruned by `pnpm --prod deploy`. Frontend (`apps/web`) builds on Cloudflare Pages CI, not on the Oracle VM. |
| **Pure-JS Production Deps** | `express`, `mongoose@9.13.4`/`mongodb@7.9.1`, `ioredis`, `bullmq`, `nodemailer@10.6.6`, `@google/genai@3.9.0`, `zod@4.6.7`, `otpauth`, `@sentry/node` | **Architecture-Independent** | 100% JS/TS; fully compatible with ARM64 Node 22. |

> **Verification Note:** When building images directly on the Oracle ARM64 VM (`docker compose -f docker-compose.prod.yml build`), Docker builds native `linux/arm64` layers without QEMU emulation. If building on GitHub Actions x86_64 runners to push to GHCR, use `docker/setup-qemu-action` + `docker/build-push-action` with `platforms: linux/arm64` (or native ARM64 runner / build on VM).

### 3.2 Memory & CPU Budget on 2 OCPU / 12 GB RAM VM

| Service / Component | Idle RAM | Typical Beta Load | Peak / Burst RAM | Recommended Docker `mem_limit` | CPU Share / Risk |
|---|---|---|---|---|---|
| **OS (Ubuntu 24.04 ARM64) + Docker + Journald** | ~450 MB | ~600 MB | ~900 MB | Host OS | Low (~5% of 2 OCPU) |
| **`caddy` (`caddy:2-alpine`)** | ~25 MB | ~40 MB | ~100 MB | `256m` | Very low (TLS hardware AES/ARMv8 crypto) |
| **`redis` (`redis:7-alpine`, `maxmemory 512mb`)** | ~25 MB | ~80–200 MB | ~512 MB + **up to 512 MB CoW during AOF rewrite** | `1024m` | Very low (single-threaded, mostly idle) |
| **`api` (`@xzy/api`, `maxPoolSize: 20`)** | ~120 MB | ~250–400 MB | ~1.0–1.5 GB (concurrent Argon2id) | `2048m` | **Moderate–High during login/register bursts** |
| **`worker` (`@xzy/worker`, `maxPoolSize: 15`, concurrency `5+3+5`)** | ~130 MB | ~250–450 MB | ~800 MB (concurrent Gemini responses + payloads) | `2048m` | Low (I/O-bound waiting on Gemini/Atlas/SMTP) |
| **Docker Build Headroom / Page Cache** | — | ~1–2 GB | ~3–4 GB (during `pnpm install` + `tsc`) | — | Burst during deploys |
| **TOTAL** | **~0.75 GB** | **~1.2–1.7 GB** | **~4.5–5.5 GB** | **5.4 GB sum of caps** | **Fits comfortably inside 2 OCPU / 12 GB RAM** |

### 3.3 Memory Pressure & Operational Risks on 2 OCPU / 12 GB

1. **Argon2id Memory Burst (`ARGON2_MEMORY_COST=65536` = 64 MiB/hash):**
   - Each concurrent login, registration, password reset, or deletion password-check allocates **64 MiB** outside the V8 heap (`libargon2` native memory) and consumes ~100–250 ms of 1 OCPU.
   - 10 simultaneous logins = +640 MiB RAM + temporary CPU saturation on 2 OCPUs.
   - **Existing mitigation:** Auth route rate limiters + global IP rate limiter (`SEC-03`) are already active.
   - **Additional operational guardrail:** Set `NODE_OPTIONS="--max-old-space-size=1024"` on `api` and `worker` so V8 heap leaves generous native headroom for Argon2id within the `2048m` container cap.
2. **Redis AOF Rewrite / BGSAVE `fork()` Copy-on-Write (CoW):**
   - When Redis rewrites its AOF file (`auto-aof-rewrite-percentage 100`), Linux `fork()` can temporarily double Redis's resident footprint (up to `2 × 512 MB = 1 GB`) under write load.
   - **Required host tuning on Oracle VM:** Set `vm.overcommit_memory = 1` in `/etc/sysctl.d/99-redis.conf`, configure a `2 GB` swapfile as OOM emergency cushion (with `vm.swappiness = 10`), and cap Redis `--maxmemory 512mb` inside a `1024m` container limit.
3. **In-Place Docker Build Memory Spike:**
   - Running `docker compose build` on the live VM while containers are running adds ~2–3 GB RAM and saturates both OCPUs for ~2–3 minutes. With 12 GB RAM, memory is ample, though building images in CI (GHCR) and running `docker compose pull` on the VM keeps live latency untouched.
4. **Oracle Cloud Always Free Platform Restrictions:**
   - **Provisioning capacity:** Ampere A1 Always Free shapes are frequently "Out of host capacity" in popular regions; upgrading the OCI account to **Pay-As-You-Go (PAYG)** (with strict `$0` budget alert and staying within 4 OCPU / 24 GB / 200 GB Always Free allowance) dramatically improves provisioning reliability **AND** exempts the VM from Oracle's **Idle Compute Reclamation Policy** (Always Free non-PAYG Ampere VMs can be reclaimed if 95th-percentile CPU, network, AND memory are all < 20% over 7 days!).
   - **Dual firewall trap:** OCI blocks ports `80`/`443` in BOTH the **VCN Security List / NSG** AND the guest OS (`iptables`/`netfilter-persistent` on Ubuntu OCI images). Both must allow `80/tcp` and `443/tcp` (and keep `4000`, `6379` strictly blocked).

---

## 4. Private-Network Redis 7 Architecture & Validation Design

### 4.1 Audit of Existing Redis Validation

In [`packages/queues/src/index.ts:91-117`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/packages/queues/src/index.ts#L91-L117):
```ts
export function assertSafeRedisUrlForEnvironment(
  redisUrl: string,
  nodeEnv: "development" | "test" | "staging" | "production"
): RedisUrlSummary {
  const summary = parseRedisUrlSummary(redisUrl);
  if (nodeEnv === "production" || nodeEnv === "staging") {
    if (summary.isLocalhost) throw ...;
    if (!summary.isTls) throw new Error(`REDIS_URL must use TLS ("rediss://") in ${nodeEnv}.`);
    if (!summary.hasAuth) throw ...;
    return summary;
  }
  ...
}
```
- **Current behavior:** Unconditionally rejects `redis://` in `production` and `staging`.
- **Current eviction check:** [`apps/api/src/server.ts:39-44`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/apps/api/src/server.ts#L39-L44) and [`apps/worker/src/worker.ts:67-72`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/apps/worker/src/worker.ts#L67-L72) log a `WARNING` if `maxmemory-policy !== "noeviction"`, and swallow errors if a managed provider blocks `CONFIG GET`.

### 4.2 Proposed Explicit Private-Network Redis Mode (Design Only — Not Applied)

Instead of weakening TLS globally, introduce an explicit, audited deployment-mode env var shared by API and Worker:

- **New env var:** `REDIS_DEPLOYMENT_MODE` enum: `"managed_tls"` (default) | `"private_docker"`
- **Strict security invariants per mode in `production` / `staging`:**

| Rule | `managed_tls` *(Default — Unchanged)* | `private_docker` *(Explicit Opt-In)* |
|---|---|---|
| **Protocol** | **MUST be `rediss://`** (TLS mandatory) | Permits `redis://` (or `rediss://`) |
| **Authentication (`hasAuth`)** | **MANDATORY** (rejects empty password) | **MANDATORY** (rejects empty password; recommend ≥ 32-char random secret) |
| **Allowed Hostnames** | Any non-localhost public/private hostname | **STRICT ALLOWLIST ONLY:** Single-label Docker service hostname without dots (e.g., `redis`, `xzy-redis`) **OR** RFC1918 private IPv4 (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`). **REJECTS** `localhost`/`127.0.0.1`/`::1` AND **REJECTS** any FQDN/public domain (e.g. `*.upstash.io`, `*.redis.io`, `*.amazonaws.com`, public IPv4) so external unencrypted Redis can NEVER be accidentally configured! |
| **Eviction Policy (`noeviction`)** | Warn if verifiable and non-`noeviction` | **FAIL-FAST AT STARTUP:** Self-hosted Redis 7 always supports `CONFIG GET maxmemory-policy`. If `policy !== "noeviction"` (or unreadable), API and Worker **throw and refuse to boot**. |
| **Development / Test** | Unchanged (`localhost` allowed in dev, required in test) | Unchanged |

### 4.3 Hardened Self-Hosted Redis 7 Container Specification (for `docker-compose.prod.yml`)

- **Image:** `redis:7.4.2-alpine` (pinned minor/patch, official `linux/arm64`).
- **Network isolation:** Attached **ONLY** to `xzy_internal` declared with `internal: true` (no default gateway, no outbound internet, no host port publishing — **zero `ports:` block**; port `6379` is unreachable from the host public IP and internet).
- **Command flags:**
  ```text
  redis-server
    --requirepass "${REDIS_PASSWORD}"
    --maxmemory 512mb
    --maxmemory-policy noeviction
    --appendonly yes
    --appendfsync everysec
    --save 900 1
    --save 300 10
    --protected-mode yes
    --rename-command FLUSHALL ""
    --rename-command FLUSHDB ""
    --rename-command DEBUG ""
  ```
  *(Note: Do **NOT** disable `CONFIG` or `EVAL`/`EVALSHA` — BullMQ requires Lua `EVALSHA` and startup verification requires `CONFIG GET maxmemory-policy`.)*
- **Persistence:** Named Docker volume `xzy_redis_prod_data:/data` (AOF + RDB snapshots survive container restarts/redeploys).
- **Healthcheck:** `REDISCLI_AUTH="${REDIS_PASSWORD}" redis-cli ping | grep -q PONG` (using `REDISCLI_AUTH` env avoids exposing the password in `ps` output).
- **BullMQ Compatibility & Recovery:**
  - Full Redis 7 TCP/RESP3 support, zero command-count quotas (eliminates the Upstash Free 500K/month blocker completely).
  - Supports all 3 queues (`email-jobs`, `maintenance-jobs`, `humanizer-jobs`), delayed 3-day `plan_expiring` jobs, rate-limit `INCR`/`EXPIRE` scripts, and `SEC-01` immediate job removal (`removeOnComplete: true`, `removeOnFail: true` on sensitive emails).
  - If Redis restarts cleanly, AOF replays with at most ~1 second of write loss (`appendfsync everysec`), and MongoDB transactional outbox (`relayPendingOutboxEvents` every 10s), stale humanization recovery (every 60s), payment reconciliation (every 120s), and deletion recovery (every 60s) automatically repair any missed in-flight triggers!

---

## 5. Domain, Cloudflare DNS, Caddy HTTPS, Cookies & Webhooks

### 5.1 Hostname & DNS Topology (`xzy.ai`)

| Hostname | Target | Provider | Cloudflare Proxy Recommendation |
|---|---|---|---|
| `xzy.ai` (apex) | Cloudflare Pages project (`xzy-web.pages.dev`) | Cloudflare Pages Free | **Proxied (Orange Cloud)** (native CNAME flattening) |
| `www.xzy.ai` | 301 Redirect Rule → `https://xzy.ai/$1` | Cloudflare Redirect Rule | **Proxied (Orange Cloud)** |
| `api.xzy.ai` | `A` record → Oracle VM **Reserved Public IP** | Oracle Ampere VM (Caddy) | **Option A (Recommended):** Proxied (Orange Cloud) + `Full (Strict)` + Origin Cert + OCI IP allowlist<br>**Option B (Simpler fallback):** DNS-Only (Grey Cloud) + Caddy Let's Encrypt ACME |

### 5.2 HTTPS & Reverse Proxy Comparison (Option A vs Option B for `api.xzy.ai`)

| Aspect | Option A: Cloudflare Proxied + `Full (Strict)` + Cloudflare Origin Cert *(Recommended)* | Option B: Cloudflare DNS-Only (Grey Cloud) + Caddy Let's Encrypt |
|---|---|---|
| **DDoS / WAF Protection on API** | Full Cloudflare edge DDoS & bot protection | Direct exposure of Oracle VM IP (relies on Express/Redis rate limits + OCI firewall) |
| **Origin IP Hiding & Bypass Prevention** | Restrict OCI Security List port `443` **only** to published Cloudflare IPv4/IPv6 CIDR ranges so attackers cannot bypass Cloudflare | Port `80` + `443` open to `0.0.0.0/0` |
| **Caddy Certificate Setup** | Free 15-year Cloudflare Origin Certificate (`api.xzy.ai`) mounted read-only in Caddy; zero ACME renewal failures | Automatic Let's Encrypt HTTP-01 TLS via Caddy |
| **`TRUST_PROXY` Setting** | **`TRUST_PROXY=2`** (Cloudflare → Caddy → Express), OR configure Caddy `trusted_proxies` for Cloudflare IPs and verify `req.ip` equals real client IP (NEVER `TRUST_PROXY=true`) | **`TRUST_PROXY=1`** (Caddy → Express) |
| **Webhook Timeouts / Body Integrity** | Cloudflare Free timeout is 100s (API webhook responds in < 1s; humanization is async via BullMQ so API returns 202 in < 200ms). Disable Cloudflare Email Obfuscation / Auto Minify / Rocket Loader on `api.xzy.ai` (Page/Config Rule) so JSON & raw webhook bytes are never touched. | Zero intermediary proxy; direct TLS to Caddy |

> **Critical Production Rule:** Regardless of Option A or B, set Cloudflare SSL/TLS encryption mode to **`Full (Strict)`** (NEVER `Flexible`, which downgrades origin traffic to plaintext HTTP and breaks `COOKIE_SECURE` / HSTS expectations).

### 5.3 Cookies, CSRF, CORS & HSTS Verification (CRITICAL FINDING)

Verified directly in [`apps/api/src/modules/auth/auth.controller.ts:28-58`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/apps/api/src/modules/auth/auth.controller.ts#L28-L58), [`apps/api/src/modules/privacy/privacy.controller.ts:45-52`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/apps/api/src/modules/privacy/privacy.controller.ts#L45-L52), [`apps/api/src/middleware/csrf.ts`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/apps/api/src/middleware/csrf.ts), and [`apps/web/src/lib/api-client.ts:48-59`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/apps/web/src/lib/api-client.ts#L48-L59):

- **Why `COOKIE_DOMAIN=.xzy.ai` is MANDATORY:**
  - The browser loads the SPA from `https://xzy.ai` and sends API requests to `https://api.xzy.ai` with `credentials: "include"`.
  - On every mutating request (`POST`, `PATCH`, `DELETE`), [`apps/web/src/lib/api-client.ts:49`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/apps/web/src/lib/api-client.ts#L49) reads `document.cookie` for `xzy_csrf` and sends it in header `X-CSRF-Token`.
  - If `COOKIE_DOMAIN` were left blank, `api.xzy.ai` would issue host-only cookies that JavaScript on `https://xzy.ai` **cannot read**, causing **100% of authenticated mutations to fail with `403 CSRF_FAILED`**.
  - With `COOKIE_DOMAIN=.xzy.ai`, `COOKIE_SECURE=true`, and `COOKIE_SAME_SITE=lax`:
    - `xzy_session` (`HttpOnly`, `Secure`, `SameSite=Lax`, `Domain=.xzy.ai`) is sent automatically on all same-site `xzy.ai` → `api.xzy.ai` fetches and never readable by JS.
    - `xzy_csrf` (`HttpOnly=false`, `Secure`, `SameSite=Lax`, `Domain=.xzy.ai`) is readable by JS on `https://xzy.ai` and validated via constant-time double-submit check alongside strict `Origin` header validation.
    - Because `xzy.ai` and `api.xzy.ai` share eTLD+1 `xzy.ai`, they are **same-site**, so `SameSite=Lax` works across Chrome, Firefox, and Safari (including Safari ITP) without needing `SameSite=None`!
- **Required API environment values:**
  - `WEB_BASE_URL=https://xzy.ai`
  - `ALLOWED_ORIGINS=https://xzy.ai` *(add `https://www.xzy.ai` only if not 301-redirected; prefer 301 redirect `www` → apex so `ALLOWED_ORIGINS` has a single canonical origin)*
  - `COOKIE_DOMAIN=.xzy.ai`
  - `COOKIE_SECURE=true`
  - `COOKIE_SAME_SITE=lax`
- **HSTS:** Enable HSTS (`Strict-Transport-Security: max-age=31536000; includeSubDomains`) in Caddy / Cloudflare only **after** confirming both `https://xzy.ai` and `https://api.xzy.ai` work cleanly with valid TLS (start with `max-age=300` during initial smoke test, then raise to `31536000`). Note Express `helmet()` already emits `Strict-Transport-Security` on API responses.

### 5.4 Razorpay Raw-Body Webhook Passthrough

- Verified in [`apps/api/src/app.ts:131-137`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/apps/api/src/app.ts#L131-L137): both `/api/v1/payments/webhook` and `/api/v1/webhooks/razorpay` are mounted **before** `express.json()`, Origin, and CSRF middleware using `express.raw({ type: "application/json", limit: "1mb" })`.
- **Caddy behavior:** Standard Caddy `reverse_proxy api:4000` streams exact HTTP request bytes untouched and forwards `x-razorpay-signature` and `x-razorpay-event-id` headers intact.
- **Cloudflare rule (if Option A Proxied):** Ensure no Cloudflare Transform Rule or WAF rule modifies/blocks POST requests to `/api/v1/webhooks/razorpay` (and keep `Content-Type: application/json` payload untouched). Register webhook URL `https://api.xzy.ai/api/v1/webhooks/razorpay` in Razorpay Dashboard.

---

## 6. MongoDB Atlas Production Configuration Audit

Based on verified Phase 1 evidence ([`docs/PRODUCTION_PHASE_1_MONGODB_ATLAS.md`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/docs/PRODUCTION_PHASE_1_MONGODB_ATLAS.md)):

- **Current verified state:** `xzy_prod` on MongoDB Atlas 8.0 (`atlas-4bz6wy-shard-0`, `mongodb+srv://`, mandatory TLS, `retryWrites=true&w=majority`, all 20 models and indexes verified with `0` missing/conflicts, `0` documents).
- **Required Atlas Hardening Before Oracle VM Cutover:**
  1. **Network Access IP Allowlist:** Attach an **OCI Reserved Public IP** to the Oracle VM (ephemeral IPs change on reboot/recreate!) and allowlist **ONLY** `<OCI_RESERVED_PUBLIC_IP>/32` in MongoDB Atlas Network Access. Remove any temporary `0.0.0.0/0` or local developer workstation IPs before going live.
  2. **Least-Privilege Database User:** Verify the production Atlas DB user has **ONLY** `readWrite` on database `xzy_prod` (no `atlasAdmin`, no `readWriteAnyDatabase`, no access to `xzy_staging`).
  3. **Drop Temporary Verification DB:** Remove the empty `xzy_tx_verify_tmp` database created during Phase 1 transaction testing (if still present in Atlas UI) before removing broader user permissions.
  4. **Atlas Free Tier (M0) Backup & Connection Limits Caveat:**
     - **Connections:** Atlas M0 supports max **500 concurrent connections**. Our production config (`api maxPoolSize: 20` + `worker maxPoolSize: 15` = **35 max connections**) uses only **7%** of M0 capacity — completely safe!
     - **Storage:** Atlas M0 caps storage at **512 MB** (ample for private beta; monitor `humanizationJobs`/`humanizationResults` growth until `UNRES-005` retention policy is implemented).
     - **Backups (IMPORTANT):** Atlas M0 **does NOT include Automated Cloud Backups or Point-in-Time Recovery (PITR)** (those require Flex/M10+). On zero-cost M0, you **MUST** schedule encrypted daily `mongodump --uri="$MONGODB_URI" --archive --gzip` backups from the Oracle VM (via systemd timer/cron) uploaded to off-VM encrypted object storage (e.g., OCI Object Storage Always Free 20 GB bucket or Cloudflare R2 Free 10 GB) AND run a verified restore drill before accepting real paid customers!

---

## 7. Reliability, Deployment, Rollback & Private Beta Capacity

### 7.1 Single-Server SPOF Risks & Mitigations

| Risk | Impact on Single Oracle VM | Mitigation on Zero-Cost Stack |
|---|---|---|
| **VM Reboot / Hardware Maintenance / OOM** | Total API + Worker + Redis outage until VM restarts (~1–3 min). Static frontend (`xzy.ai`) stays online on Cloudflare Pages and shows graceful API error state. | `restart: unless-stopped` on all 4 containers; Docker daemon enabled on boot (`systemctl enable docker`); container memory caps + 2 GB host swap; UptimeRobot / BetterStack free external monitor hitting `https://api.xzy.ai/api/v1/health` every 5 min. |
| **Deployment Downtime** | `docker compose up -d --no-deps api` causes ~2–5 seconds of API unavailability while container swaps. | Acceptable for private beta; deploy during low-traffic windows. `worker` drains cleanly via `stop_grace_period: 35s` (exceeding its 25s internal forced-exit timer in [`worker.ts:276`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/apps/worker/src/worker.ts#L276)) and `api` drains cleanly via `stop_grace_period: 20s` (exceeding its 15s timer in [`server.ts:133`](file:///C:/Users/Chetan/OneDrive/Desktop/XZY/apps/api/src/server.ts#L133)). |
| **VM Disk Loss (Redis AOF Data)** | Queued BullMQ jobs and delayed 3-day `plan_expiring` jobs lost. | MongoDB Atlas holds all authoritative state (users, plans, wallets, grants, ledger, payments, outbox). On fresh Redis boot, `relayPendingOutboxEvents` + `reconcilePendingPayments` + `recoverStaleHumanizationJobs` + `recoverPendingDeletionRequests` automatically self-heal in-flight workflows. Daily backup of `/data/appendonlydir` to OCI Object Storage Free (optional extra protection). |
| **Oracle Free-Tier Reclamation** | Always Free VM terminated if idle (non-PAYG accounts). | Upgrade OCI account to PAYG (still `$0` inside Always Free quotas) + set OCI `$1` monthly budget alert. |

### 7.2 Backup & Restore Strategy (Zero-Cost Compatible)

1. **MongoDB Atlas (`xzy_prod`):**
   - If staying on Atlas M0 for private beta: run daily encrypted `mongodump --archive --gzip` from the Oracle VM to OCI Object Storage (Always Free 20 GB) or Cloudflare R2 (Free 10 GB) with 14–30 day lifecycle rotation (aligned with DPDP backup rotation once `UNRES-005` is finalized).
   - Upgrade to Atlas M10+ (Automated Snapshots + PITR) before commercial paid-plan launch.
2. **Redis AOF (`xzy_redis_prod_data`):** Persistent volume on VM + optional daily backup; non-authoritative relative to MongoDB Atlas.
3. **Configuration & Secrets:** Store `/etc/xzy/prod.env` (never in Git) and Cloudflare Origin Cert (`cert.pem`/`key.pem`) in a password manager / encrypted vault so a replacement VM can be rebuilt in < 20 minutes.
4. **Restore Drill:** Before beta invites go out, restore a dump into a disposable database and verify `CreditWallet` ↔ `CreditGrant` ↔ `CreditLedger` reconciliation invariants.

### 7.3 Deployment & Rollback Procedure

- **Backend Deploy (Oracle VM):**
  1. Pull pinned commit / tagged Docker images (`git fetch && git checkout <tag>` or `docker compose pull`).
  2. Run `docker compose -f docker-compose.prod.yml build api worker` (or pull prebuilt `linux/arm64` tags).
  3. Restart `worker` then `api`: `docker compose -f docker-compose.prod.yml up -d --no-deps worker && docker compose -f docker-compose.prod.yml up -d --no-deps api`.
  4. Verify `curl -fsS https://api.xzy.ai/api/v1/health` returns `200` (`db: "up", redis: "up"`) and `docker inspect --format='{{.State.Health.Status}}' xzy-worker` returns `healthy`.
- **Backend Rollback:** Re-tag / check out previous known-good Git commit or image digest and re-run `docker compose -f docker-compose.prod.yml up -d --no-deps api worker`. Because all schema changes are additive, rollback is safe without destructive DB changes.
- **Frontend Deploy & Rollback (Cloudflare Pages):** Auto-deploys on merge to `main` (or manual Wrangler deploy). Instant 1-click rollback to any prior immutable Cloudflare Pages deployment in the Cloudflare Dashboard.

### 7.4 Small Private Beta Capacity Estimate

On **2 OCPU / 12 GB RAM** + **MongoDB Atlas M0** + **Cloudflare Pages Free**:
- **Frontend traffic:** Effectively unlimited bandwidth on Cloudflare Pages Free (500 builds/month).
- **Authenticated API requests:** Easily handles **~30–60 req/s** sustained (~200–500 concurrent beta users), bounded primarily by Argon2id login bursts (~8–15 logins/sec on 2 OCPUs).
- **Humanization throughput:** Worker concurrency defaults to `HUMANIZATION_CONCURRENCY=5`. At ~3–6s per Gemini call, sustained throughput is **~50–100 humanizations/minute** (~70K–140K/day) — the real bottleneck will be **Gemini API RPM/TPM quota and cost**, not the Oracle VM or local Redis 7!
- **Database capacity:** Atlas M0 (512 MB storage, 500 connections) comfortably supports **several thousand beta users** and tens of thousands of humanization jobs before requiring an upgrade to Flex/M10.

---

## 8. Exact Required Code & Config Changes (Deferred Until Approved)

**Zero files were modified during this read-only audit.** When you approve moving to implementation, the exact, minimal set of changes required is:

| # | Target File(s) | Exact Change | Why Required |
|---|---|---|---|
| **1** | `packages/queues/src/index.ts`, `packages/queues/src/tests/queues.test.ts`, `apps/api/src/config/env.ts`, `apps/worker/src/config/env.ts`, `apps/api/src/server.ts`, `apps/worker/src/worker.ts`, unit tests | Add `REDIS_DEPLOYMENT_MODE` (`"managed_tls"` default \| `"private_docker"`). Keep `rediss://` mandatory in `"managed_tls"`. In `"private_docker"`, allow `redis://` ONLY for single-label Docker hostnames or RFC1918 private IPs, still require password auth, reject localhost & all external/public FQDNs, and **fail fast** at API/worker startup if `checkRedisEvictionPolicy()` !== `"noeviction"`. | Safely enables private Docker Redis 7 without weakening TLS for externally managed Redis. |
| **2** | `infrastructure/docker/docker-compose.prod.yml` *(new)*, `infrastructure/docker/Caddyfile` *(new)*, `.env.production.example` *(new)* | Production Compose running `caddy` (`80`/`443`), `api` (no host port, `stop_grace_period: 20s`, `mem_limit: 2048m`), `worker` (`stop_grace_period: 35s`, `mem_limit: 2048m`), and `redis:7.4.2-alpine` on `internal: true` network (`noeviction`, AOF, `--requirepass`, no host port, `mem_limit: 1024m`). | Reproducible, hardened Oracle VM deployment topology. |
| **3** | `apps/web/public/_redirects` *(new)*, `apps/web/public/_headers` *(new)*, `apps/web/src/lib/api-client.ts` | Add Cloudflare Pages SPA fallback (`/* /index.html 200`), security & cache headers matching `nginx.web.conf`, and prevent silent `http://localhost:4000` fallback when `import.meta.env.PROD` is true. | Guarantees SPA deep-link routing, security headers, and prevents accidental localhost builds on Cloudflare Pages. |
| **4** | `apps/api/src/app.ts` | Add `exposedHeaders: ["Content-Disposition"]` to `cors(...)`. | Ensures DPDP data export downloads from `https://xzy.ai` → `https://api.xzy.ai` preserve the `xzy-data-export-YYYY-MM-DD.json` filename. |

---

## 9. Recommended Deployment Sequence (Post-Approval)

1. **Apply & verify the 4 code/config changes locally** (run `pnpm build`, `typecheck`, `lint`, Vitest suite including new `private_docker` Redis validation unit tests).
2. **Provision Oracle Cloud Ampere A1 VM** (Ubuntu 24.04 ARM64, 2 OCPU / 12 GB RAM, **Reserved Public IP**; recommend PAYG upgrade with `$1` alert to prevent Always Free idle reclamation).
3. **Harden Oracle VM host:** Install Docker + Compose plugin, configure `vm.overcommit_memory=1` + 2 GB swap, harden SSH (key-only, no root password), configure OCI Security List + guest firewall to allow ONLY `22` (your IP), `80`, and `443` (or Cloudflare IP ranges for Option A).
4. **Configure MongoDB Atlas Network Access & DB User:** Allowlist `<OCI_RESERVED_PUBLIC_IP>/32`, confirm `readWrite` on `xzy_prod` only, drop `xzy_tx_verify_tmp`.
5. **Configure Cloudflare DNS & Origin TLS:** Point `api.xzy.ai` → `<OCI_RESERVED_PUBLIC_IP>`, generate Cloudflare Origin Cert for `api.xzy.ai`, set SSL/TLS mode to `Full (Strict)`, and attach `xzy.ai` to Cloudflare Pages.
6. **Configure Production Secrets (`/etc/xzy/prod.env`, `chmod 600`)** on the Oracle VM: Atlas `MONGODB_URI`, strong `REDIS_PASSWORD` + `REDIS_DEPLOYMENT_MODE=private_docker`, unique 64-hex `MFA_ENCRYPTION_KEY`, `WEB_BASE_URL=https://xzy.ai`, `ALLOWED_ORIGINS=https://xzy.ai`, `COOKIE_DOMAIN=.xzy.ai`, `COOKIE_SECURE=true`, `COOKIE_SAME_SITE=lax`, `TRUST_PROXY=2` (Option A) or `1` (Option B), paid `GEMINI_API_KEY`, transactional `SMTP_*` (`UNRES-007`), Sentry DSNs, and Razorpay Test Mode keys (until commercial launch approvals).
7. **Start Production Stack on Oracle VM & Verify Health:** Boot `redis` → `worker` → `api` → `caddy`; verify `https://api.xzy.ai/api/v1/health` (`200`), worker heartbeat healthy, and `maxmemory-policy = noeviction`.
8. **Run One-Time Production Bootstrap:** Seed plans (after `UNRES-001` confirmation), run `bootstrap-admin` once, and enroll mandatory Admin TOTP MFA immediately (`ADR-010`).
9. **Deploy Frontend to Cloudflare Pages** (`VITE_API_BASE_URL=https://api.xzy.ai/api/v1`) and run full live smoke verification (register, real SMTP verification email, login cookie/CSRF check across `xzy.ai` ↔ `api.xzy.ai`, humanization via Gemini, Razorpay Test Mode webhook + duplicate resend, DPDP export, `AuditLog.ipAddress` real-IP verification, Sentry test event scrubbing, and backup/restore drill).

---

## 10. Security Risks & Unresolved Launch Blockers

### Top Architecture Security Risks & Mitigations
1. **Accidental Redis Port Exposure (`6379`):** Mitigated by `internal: true` Docker network, zero `ports:` mapping in `docker-compose.prod.yml`, OCI Security List default-deny, and mandatory `--requirepass`.
2. **Accidental Plaintext External Redis:** Mitigated by `REDIS_DEPLOYMENT_MODE` rejecting any FQDN/public domain or public IP when `private_docker` is enabled, keeping `rediss://` mandatory for external hosts.
3. **Cross-Origin CSRF Cookie Breakage (`xzy.ai` ↔ `api.xzy.ai`):** Mitigated by enforcing `COOKIE_DOMAIN=.xzy.ai`, `COOKIE_SECURE=true`, `COOKIE_SAME_SITE=lax`.
4. **Real Client IP Spoofing (`X-Forwarded-For`):** Mitigated by strict `TRUST_PROXY` hop count (`2` behind Cloudflare + Caddy; `1` behind Caddy DNS-Only), OCI firewall restricting port `443` to Cloudflare IPs (under Option A), and live smoke verification of `AuditLogModel.ipAddress`.
5. **Atlas M0 Missing Automated PITR Backups:** Mitigated for private beta via daily encrypted `mongodump` to off-VM object storage + restore drill; upgrade to Atlas M10+ before scaling commercial revenue.

### Unresolved Non-Infrastructure Blockers (Carried from `docs/FINAL_RELEASE_GAP_AUDIT.md`)
- **Private Beta Blockers (Required before inviting external beta testers):**
  - Select & configure transactional email provider (`UNRES-007` — e.g., Resend Free 3,000 emails/month with SPF/DKIM/DMARC on `xzy.ai`).
  - Confirm Google Gemini API key is on a **paid non-training tier** (per `docs/SECURITY.md`).
  - Create Sentry projects (`xzy-web`, `xzy-api`, `xzy-worker` — Sentry Free Developer plan).
  - Publish baseline Privacy Policy, Terms of Service, and DPDP Grievance Officer contact (`CODE-05`) before collecting real external user data.
- **Commercial / Paid Launch Blockers (Required before enabling Razorpay Live Mode):**
  - `UNRES-001` (final INR pricing & plan allowances)
  - `UNRES-002` (GST inclusive/exclusive treatment & invoicing)
  - `UNRES-003` (confirm `CREDIT_ROLLOVER_ENABLED=false`)
  - `UNRES-004` (refund policy & clawback decision)
  - `UNRES-005` (statutory & active-account humanization text retention policy)
  - Live Razorpay Test Dashboard identical-`eventId` resend verification (`M-01`) & Razorpay Live KYC approval
  - Atlas backup/restore drill (`M-03`) & upgrade from M0 to M10+ for automated PITR
