# xzy.ai — Phase 9 Stage E.1 Infrastructure Audit

**Audit Date:** 2026-12-12  
**Scope:** Build scripts, runtime entry points, containerization requirements, Sentry observability requirements, and CI/CD review.

---

## 1. Current State Summary

| Component | Entry Point / Artifact | Runtime Dependencies & Constraints | Current Gap |
|---|---|---|---|
| **Monorepo** | `pnpm@12.5.1`, Node `>=20` (CI Node `22`) | Workspace packages (`shared-types`, `api-contracts`, `validation`, `queues`, `integrations`, `database`, `ai`) must be built before apps | No `.dockerignore`, no production `Dockerfile`s |
| **API (`@xzy/api`)** | `dist/server.js` (`API_PORT=4000`) | Native addon `argon2` (requires glibc/Debian runtime for prebuilt binaries without compiling C++ on Alpine); connects to MongoDB `rs0` + Redis; exposes `GET /api/v1/health`; handles `SIGINT`/`SIGTERM` | No production Dockerfile; no `@sentry/node` |
| **Worker (`@xzy/worker`)** | `dist/worker.js` (no HTTP port) | Consumes BullMQ (`email-jobs`, `humanizer-jobs`, `maintenance-jobs`), calls MongoDB `rs0`, Redis, SMTP, Gemini, Razorpay; handles `SIGINT`/`SIGTERM` | No production Dockerfile; no container healthcheck heartbeat; no `@sentry/node` |
| **Web (`@xzy/web`)** | Static SPA (`dist/index.html`, `dist/assets/*`) | Vite build-time public config (`VITE_API_BASE_URL`, `VITE_SENTRY_DSN`); no Node.js required at runtime | No production Dockerfile or nginx SPA config; no `@sentry/react` |
| **CI (`.github/workflows/ci.yml`)** | GitHub Actions (`ubuntu-latest`) | Runs `docker compose config --quiet`, `pnpm build`, `pnpm typecheck`, `pnpm lint`, boots MongoDB `rs0`, runs `pnpm test` | Does not build or verify production Docker images (`web`, `api`, `worker`) |

---

## 2. Architecture Decisions for Stage E

1. **Pinned Base Images & Non-Root Execution:**
   - **API & Worker:** Multi-stage `node:22.14.0-bookworm-slim` (glibc compatibility for `argon2`, minimal Debian runtime, runs as built-in non-root `node` UID 1000).
   - **Web:** Build stage `node:22.14.0-bookworm-slim`, runtime stage `nginxinc/nginx-unprivileged:1.27.4-alpine` (runs as non-root UID 101 on port `8080`, SPA fallback `try_files`, `/healthz` 200 endpoint, security headers, zero Node.js or source code in final image).
2. **Workspace-Aware Pruned Runtime:**
   - Use `.dockerignore` to exclude `.git`, `.env*`, `node_modules`, `test-results`, `e2e`, `docs`, and local artifacts from build contexts.
   - Build only required workspace dependencies + target app in the builder stage and copy production-only dependencies + compiled `dist/` into the runtime stage (`pnpm --filter <app> --prod deploy --legacy`).
3. **Worker Healthcheck:**
   - Write a periodic `/tmp/worker-heartbeat` timestamp (every 15s) in `apps/worker/src/worker.ts` (removed on shutdown) and verify `< 60s` freshness in `Dockerfile.worker` `HEALTHCHECK`.
4. **Privacy-First Sentry Integration:**
   - Disabled completely when `SENTRY_DSN` / `VITE_SENTRY_DSN` is unset.
   - `sendDefaultPii: false`, conservative configurable `SENTRY_TRACES_SAMPLE_RATE` (default `0.05`).
   - Strict `beforeSend` and `beforeBreadcrumb` scrubbing removing cookies, authorization/CSRF/Razorpay headers, passwords, tokens, email action URLs, and all humanization `inputText`/`humanizedText`/`originalText`.
   - API reports unexpected 5xx exceptions once (skipping expected 4xx `AppError`/`CreditServiceError` client errors to avoid noise and duplicate reporting).
5. **CI Image Verification (No Auto-Prod Deploy):**
   - Extend `.github/workflows/ci.yml` with a `docker-build` job (after `validate`) that builds `web`, `api`, and `worker` production images, verifies non-root `USER`, and checks that `.env` and test files are absent.
