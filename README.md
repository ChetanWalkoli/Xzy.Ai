# xzy.ai

AI Humanizer SaaS platform built as a TypeScript modular monolith (`pnpm` workspaces).

## Workspace Structure

- `apps/web` — React + Vite + TypeScript frontend
- `apps/api` — Express + TypeScript REST API (`/api/v1`)
- `apps/worker` — BullMQ background worker
- `packages/*` — Shared browser-safe contracts, validation, database, AI, queues, and integrations
- `infrastructure/docker` — Local Docker Compose & MongoDB `rs0` replica set init
- `docs/` — Phase 0 architecture, database, API, security, billing, AI, and design specifications

## Local Development (Phase 1)

1. Copy environment variables:
   ```powershell
   Copy-Item .env.example .env
   ```
2. Start local infrastructure (MongoDB `rs0`, Redis, Mailpit):
   ```powershell
   pnpm docker:up
   ```
3. Install dependencies and run checks:
   ```powershell
   pnpm install
   pnpm typecheck
   pnpm lint
   pnpm test
   pnpm build
   ```
4. Start applications:
   ```powershell
   pnpm dev:api
   pnpm dev:worker
   pnpm dev:web
   ```
