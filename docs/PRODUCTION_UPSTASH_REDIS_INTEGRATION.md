# xzy.ai — Upstash Free Redis Evaluation & Integration Report

**Evaluation Date:** 2026-12-14  
**Repository:** `C:\Users\Chetan\OneDrive\Desktop\XZY`  
**Overall Verdict:** **`BLOCKED` (Unsuitable for Production on Upstash Free Tier — 500K Monthly Command Quota Exhaustion + No Live Upstash Credentials/MCP Connected)**

---

## 1. Executive Summary

While Upstash Redis is **protocol-compatible** with xzy.ai's `ioredis` + BullMQ TCP/RESP architecture (supporting TLS `rediss://`, password authentication, and default eviction-disabled/`noeviction`-equivalent behavior), **Upstash Redis Free (500,000 commands/month) cannot safely operate xzy.ai's production backend**.

With xzy.ai's existing 3 BullMQ workers (`email-jobs`, `maintenance-jobs`, `humanizer-jobs`) plus API health checks and distributed Redis rate limiting, **idle background polling alone consumes ~1.8M to 3.5M+ Redis commands/month** — **3.6× to 7× above the 500,000 commands/month free cap** — causing hard command failures (`ERR max requests limit exceeded`) within **~4 to 8 days** even with zero active users.

Additionally, `https://mcp.upstash.com/mcp` is not installed in the current environment and no Upstash `rediss://` URL is configured in `.env.production`, so live Upstash connectivity and isolated BullMQ probe tests remain **NOT TESTED (`BLOCKED`)**. No security checks were weakened, no local/production configs were altered, and no production data was touched.

---

## 2. Detailed Compatibility Audit

| Dimension | Assessment | Findings & Evidence |
|---|---|---|
| **TCP / RESP + `ioredis` + BullMQ** | **COMPATIBLE (Protocol)** | Upstash provides a native Redis TCP/RESP endpoint (`rediss://`) compatible with `ioredis` (`maxRetriesPerRequest: null`), BullMQ Lua scripts (`EVAL`/`EVALSHA`), and blocking pop commands. *(Upstash's HTTP REST SDK `@upstash/redis` is NOT compatible with BullMQ.)* |
| **TLS (`rediss://`) & Auth** | **COMPATIBLE (Policy) / NOT TESTED (Live)** | Upstash enforces TLS (`rediss://default:<password>@<host>.upstash.io:6379`) and password auth across all plans, matching `assertSafeRedisUrlForEnvironment()` in `packages/queues/src/index.ts` without weakening any guard. Live verification was not run because no Upstash URL is configured in `.env.production`. |
| **Eviction Policy (`noeviction`)** | **COMPATIBLE (With Console Setting)** | Upstash disables eviction by default (rejecting writes at the 250 MB memory cap rather than evicting keys — functionally equivalent to Redis `noeviction`). The optional Upstash Console **Eviction** toggle (`optimistic-volatile`) **must remain OFF** for BullMQ. |
| **`checkRedisEvictionPolicy()` Compatibility** | **SAFE AS-IS (Verify Live Before Any Change)** | Upstash documents support for `CONFIG GET` and `INFO` over TCP. `packages/queues/src/index.ts:checkRedisEvictionPolicy()` wraps `CONFIG GET maxmemory-policy` in `try/catch` (non-fatal fallback), and `apps/worker/src/scripts/verify-redis.ts` falls back to `INFO memory (maxmemory_policy)`. No provider-specific bypass was added; inspect live Upstash output if an Upstash Fixed plan is later provisioned. |
| **500K Monthly Free Command Quota vs. BullMQ** | **FAIL / BLOCKED (Hard Blocker)** | Idle background commands burn **~1.8M–3.5M+ commands/month** (see exact breakdown in Section 3), exhausting the 500K quota in days and causing hard production outages. Upstash's own official docs explicitly recommend a flat-fee **Fixed Plan** (not Free or Pay-As-You-Go) for BullMQ workloads. |
| **Upstash MCP (`https://mcp.upstash.com/mcp`)** | **NOT CONNECTED** | No Upstash MCP server is currently configured in this environment, and no Marketplace entry exists to auto-install it. |
| **Local Dev & Test Isolation** | **PASS (Preserved)** | `.env` remains unchanged on `redis://127.0.0.1:6380`; `.env.production` remains untouched & gitignored; local tests remain 100% isolated. |

---

## 3. Command Usage Estimate vs. Upstash Free 500,000 Commands/Month Quota

Actual Redis consumers inspected in `apps/worker/src/worker.ts` and `apps/api/src/server.ts`:

### A. Existing Default BullMQ Configuration (`apps/worker/src/worker.ts`)
Three concurrent BullMQ v5 `Worker` instances run continuously:
- `emailWorker` (`QUEUE_NAMES.emailJobs`, `concurrency: 5`)
- `maintenanceWorker` (`QUEUE_NAMES.maintenanceJobs`, `concurrency: 3`)
- `humanizerWorker` (`QUEUE_NAMES.humanizerJobs`, `concurrency: 5`)

| Background Source | Frequency (Default) | Idle Commands / Month (30 days) |
|---|---|---|
| BullMQ `drainDelay` blocking poll loop (`5s` default × 3 workers, 1–2 commands/cycle) | `12` cycles/min × `3` workers | **`1,555,200` – `3,110,400`** |
| BullMQ `stalledInterval` Lua check (`30s` default × 3 workers) | `2` checks/min × `3` workers | **`259,200`** |
| API Docker/LB `/api/v1/health` `PING` (`30s` interval × 2 API replicas) | `2` pings/min × `2` replicas | **`172,800`** |
| **Total Idle Baseline (ZERO User Traffic)** | — | **`~1,987,200` – `3,542,400` / month** |
| **Upstash Free Tier Monthly Cap** | Hard cutoff (`ERR max requests limit exceeded`) | **`500,000` / month** |
| **Projected Exhaustion (Idle Only)** | — | **~4 to 8 days** |

### B. Impact of Aggressive BullMQ Tuning (Still Insufficient for Production Free Tier)
Even if `drainDelay` were raised to `30s` (adding up to 30 seconds of unacceptable user wait latency on verification emails and AI humanization jobs) and `stalledInterval` to `300,000ms` (5 minutes):
- 3 workers × (`2` cycles/min × `43,200` min = `86,400`) = `259,200`+ drain commands
- 3 workers × (`0.2` checks/min × `43,200` = `8,640`) = `25,920` stalled checks
- 2 API replicas × `30s` health `PING` = `172,800` commands
- **Still `~458,000` idle commands/month**, leaving `<42,000` commands/month for **all** real API rate-limit checks (`2` commands per HTTP request), email jobs, humanizations, and maintenance jobs — **a few thousand user page loads would still trigger a hard Redis outage**.

### C. Production Failure Mode When Upstash Free Quota Exhausts
Once `500,000` commands/month are exceeded, Upstash Free returns hard exceptions (`ERR max requests limit exceeded`), causing:
1. `GET /api/v1/health` returns `503 degraded` → orchestrator health checks mark API unhealthy and restart containers in a loop.
2. Distributed Redis rate limiting (`SEC-03`) throws errors on API traffic.
3. All BullMQ queues (`email-jobs`, `humanizer-jobs`, `maintenance-jobs`) halt — blocking email verification, password resets, AI humanization processing, `plan_expiring` reminders, and DPDP account deletions.

---

## 4. Viable Production Alternatives (Zero Cost Surprises + Full Security)

| Option | TLS (`rediss://`) | `noeviction` | Unlimited / High Commands for BullMQ | Approx. Cost |
|---|---|---|---|---|
| **Upstash Fixed Plan (250 MB)** | Yes | Yes (eviction OFF) | **Yes (flat-fee, no per-command cap)** | ~\$10/mo |
| **Self-Hosted Redis 7+ Inside Private PaaS/VPC** *(e.g., Railway / Render / Fly.io internal private network with TLS or WireGuard/private VPC + AOF + `noeviction`)* | Private encrypted mesh or TLS | Yes (`--maxmemory-policy noeviction`) | **Yes (no per-command metering)** | Included in PaaS / ~\$5–\$10/mo |
| **Redis Cloud Paid Essentials / Fixed (TLS enabled)** | Yes | Yes | **Yes (no per-command metering)** | ~\$5–\$7+/mo (verify TLS included on selected Fixed tier) |
| **Upstash Free Tier** | Yes | Yes (eviction OFF) | **NO (500K/mo hard cap — BLOCKED for BullMQ production)** | \$0 (Dev/Staging low-uptime testing only) |

---

## 5. Quality Verification (Post-Evaluation — Local Isolated Environment)

Zero application code or production config was altered during this evaluation; workspace build, typecheck, lint, and local isolated test suites were re-verified cleanly:

| Check | Command | Result |
|---|---|---|
| Workspace Build | `pnpm build` | **PASS** (exit `0`, all 12 workspaces) |
| Typecheck | `pnpm typecheck` | **PASS** (exit `0`) |
| Lint | `pnpm lint` | **PASS** (exit `0`) |
| Isolated Local Test Suite | `pnpm test` *(local `127.0.0.1:27018` & `127.0.0.1:6380` only)* | **PASS** (**32/32 test files, 125/125 tests**) |
| Production Dependency Audit | `pnpm audit --prod --audit-level=high` | **PASS** (exit `0`, `No known vulnerabilities found`) |

---

## 6. Next Steps to Unblock Production Redis
1. **Do NOT use Upstash Free Tier for 24/7 BullMQ production.** Choose a non-command-metered Redis option supporting **TLS (`rediss://`)**, **password authentication**, and **`noeviction`** (e.g., **Upstash Fixed Plan**, **Redis Cloud TLS-enabled plan**, or **private VPC/managed Redis 7+**).
2. *(Optional for short-lived staging smoke tests only)*: If you still want to run a live Upstash TLS + BullMQ smoke test against an Upstash database, configure `REDIS_URL=rediss://default:<password>@<host>.upstash.io:6379` in gitignored `.env.staging` (with Upstash Eviction toggle OFF) and run:
   ```powershell
   pnpm --filter @xzy/worker exec tsx src/scripts/verify-redis.ts --target-env=.env.staging --connect --verify-bullmq
   ```
   *(And shut down the staging worker when idle so free quota is not consumed.)*
