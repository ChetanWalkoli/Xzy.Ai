# xzy.ai — Phase 11 (Stage H): Production Dependency Security Remediation Plan

**Audit Date:** 2026-12-13  
**Repository:** `C:\Users\Chetan\OneDrive\Desktop\XZY`  
**Audit Command:** `pnpm audit --prod --json` / `pnpm audit --prod --audit-level=high`  
**Baseline Summary:** `27` production advisories total — **`1` critical, `7` high, `18` moderate, `1` low**.

---

## 1. Exact Critical & High Production Advisories

| # | GHSA / Advisory ID | Severity | Package | Installed | Vulnerable Range | Patched Range | Dependency Type & Paths |
|---|---|---|---|---|---|---|---|
| 1 | `GHSA-qmhq-mh7j-xr7c` (`1252398`) | **CRITICAL** | `mongodb` | `6.20.0` | `>=3.3.3 <7.8.0` | `>=7.8.0` | **Transitive:** `packages/database > mongoose (^8.12.1) > mongodb` |
| 2 | `GHSA-77w5-j825-v4qm` (`1252400`) | **HIGH** | `mongodb` | `6.20.0` | `>=6.11.0 <6.22.0` | `>=6.22.0` | **Transitive:** `packages/database > mongoose (^8.12.1) > mongodb` |
| 3 | `GHSA-rcmh-qjqh-p98v` (`1123478`) | **HIGH** | `nodemailer` | `6.10.1` | `>=3.0.0 <=7.0.10` | `>=7.0.11` | **Direct:** `packages/integrations > nodemailer (^6.10.0)` |
| 4 | `GHSA-p6gq-j5cr-w38f` (`1158513`) | **HIGH** | `nodemailer` | `6.10.1` | `<=9.0.0` | `>=9.0.1` | **Direct:** `packages/integrations > nodemailer (^6.10.0)` |
| 5 | `GHSA-2x7j-588g-ccc2` (`1193778`) | **HIGH** | `nodemailer` | `6.10.1` | `<9.1.0` | `>=9.1.0` | **Direct:** `packages/integrations > nodemailer (^6.10.0)` |
| 6 | `GHSA-v53p-9fqp-m79j` (`1240114`) | **HIGH** | `nodemailer` | `6.10.1` | `<=10.0.5` | `>=10.0.6` | **Direct:** `packages/integrations > nodemailer (^6.10.0)` |
| 7 | `GHSA-r7g4-qg5f-qqm2` (`1241195`) | **HIGH** | `nodemailer` | `6.10.1` | `<=8.0.7` | `>=8.0.8` | **Direct:** `packages/integrations > nodemailer (^6.10.0)` |
| 8 | `GHSA-mrhx-c7xc-m3w5` (`1243066`) | **HIGH** | `zod` | `3.25.76` | `<4.6.6` | `>=4.6.6` | **Direct:** `packages/validation`, `apps/api`, `apps/worker`, `apps/web` (`^3.24.2`); **Transitive:** `packages/ai > @google/genai (^0.14.0) > zod`, `packages/ai > @google/genai > zod-to-json-schema > zod` |

### Additional Moderate & Low Production Advisories (Same Dependency Families)
- `nodemailer@6.10.1`: `16` moderate + `1` low advisories (all patched by `>=10.1.4`).
- `mongodb@6.20.0`: `1` moderate advisory (`GHSA-c5cf-gf4q-92vj`, patched `>=7.9.0`).
- `uuid@9.0.1`: `1` moderate advisory (`GHSA-w5hq-g745-h8pq`, patched `>=11.1.1`) via `packages/ai > @google/genai@0.14.1 > google-auth-library@9.15.1 > gaxios@6.7.1 > uuid`.

---

## 2. Compatibility & Major-Version Migration Assessment

All three vulnerable families require major-version upgrades because their current major lines do **not** ship patched versions covering the critical/high advisories:

### A. `nodemailer` (`^6.10.0` → `^10.6.6` in `packages/integrations`)
- **Why major upgrade is required:** Patches for all 5 high advisories (plus 16 moderate / 1 low) land in `>=10.0.6` (`>=10.1.4` for all moderate).
- **Runtime compatibility:** `engines.node: >=20.0.0` (compatible with Docker `node:22.14.0-bookworm-slim` and CI Node `22`).
- **Migration scope:** `nodemailer@10.6.6` ships bundled TypeScript declarations (`dist/cjs/nodemailer.d.ts`); remove stale `@types/nodemailer` (`^6.4.17`). Single call site in `packages/integrations/src/index.ts` (`nodemailer.createTransport`, `transporter.sendMail`).

### B. `mongoose` (`^8.12.1` → `^9.13.4` in `packages/database`)
- **Why major upgrade is required:** The latest Mongoose 8 release (`8.24.13`) still pins `"mongodb": "~6.20.0"`, which remains vulnerable to **CRITICAL** `GHSA-qmhq-mh7j-xr7c` (`>=7.8.0`), **HIGH** `GHSA-77w5-j825-v4qm` (`>=6.22.0`), and **MODERATE** `GHSA-c5cf-gf4q-92vj` (`>=7.9.0`). Forcing `mongodb@7` via `pnpm.overrides` under Mongoose 8 would violate Mongoose 8's driver contract. Upgrading cleanly to `mongoose@^9.13.4` natively brings `"mongodb": "~7.9"` (`>=7.9.0`) with zero overrides.
- **Runtime compatibility:** `engines.node: >=20.19.0` (compatible with Docker `node:22.14.0-bookworm-slim` and CI Node `22`).
- **Migration scope:** Codebase audit confirmed `0` Mongoose `.pre()`/`.post()` middleware hooks and `0` `FilterQuery`/`UpdateQuery` imports. All models use standard `new Schema<T>()` + `mongoose.model<T>()` and transactions use `mongoose.startSession()` + `session.withTransaction()`. Any Mongoose 9 TypeScript/runtime changes (e.g., `returnDocument` options or strict schema types) will be verified via `tsc` and all real MongoDB `8.0` `rs0` integration tests.

### C. `zod` (`^3.24.2` → `^4.6.7`) & `@google/genai` (`^0.14.0` → `^3.9.0`)
- **Why major upgrade is required:** `GHSA-mrhx-c7xc-m3w5` (`zod < 4.6.6`) has no backport on the Zod 3.x branch. Furthermore, `@google/genai@0.14.1` pulls `zod@3` transitively (directly and via `zod-to-json-schema`), AND pulls `google-auth-library@9 > uuid@9.0.1` (`GHSA-w5hq-g745-h8pq`). `@google/genai@3.9.0` eliminates both `zod`/`zod-to-json-schema` and upgrades `google-auth-library` to `^10.3.0`.
- **Migration scope:**
  - Direct `zod` imports exist in only **5 files** (`packages/validation/src/index.ts`, `apps/api/src/config/env.ts`, `apps/api/src/middleware/validate.ts`, `apps/api/src/scripts/bootstrap-admin.ts`, `apps/worker/src/config/env.ts`; `apps/web` has `zod` in `package.json` but consumes schemas via `@xzy/validation`).
  - Specific Zod 3 → 4 API adjustments required:
    1. Replace `errorMap: () => ({ message: "..." })` on `z.literal(...)` in `packages/validation/src/index.ts` with Zod 4's `error: "..."`.
    2. Replace `humanizationSettingsSchema.default({})` in `packages/validation/src/index.ts` with explicit default object `{ tone: "natural", style: "balanced", strength: "medium" }` (or `.prefault({})`) per Zod 4 `.default()` output-type semantics.
    3. Update `ZodTypeAny` in `apps/api/src/middleware/validate.ts` to `z.ZodType`.
  - `@google/genai` is isolated to a single file (`packages/ai/src/gemini.provider.ts`: `new GoogleGenAI({ apiKey })` and `client.models.generateContent(...)`).

---

## 3. Execution & Verification Plan (Stages H2–H3)

1. Update workspace `package.json` versions cleanly (no unsafe `pnpm.overrides`, no audit suppressions):
   - `packages/integrations`: `nodemailer: "^10.6.6"`, remove `@types/nodemailer`
   - `packages/database`: `mongoose: "^9.13.4"`
   - `packages/ai`: `@google/genai: "^3.9.0"`
   - `packages/validation`, `apps/api`, `apps/worker`, `apps/web`: `zod: "^4.6.7"`
2. Apply minimal required Zod 4 / Mongoose 9 / `@google/genai` compatibility updates if needed.
3. Run `pnpm install` to regenerate `pnpm-lock.yaml` consistently, then verify `pnpm install --frozen-lockfile`.
4. Run full verification gates:
   - `pnpm build`
   - `pnpm typecheck`
   - `pnpm lint`
   - `pnpm test` (including real MongoDB `rs0` transaction, payment, webhook, credits, validation, AI, email, and privacy suites)
   - `pnpm exec playwright test --reporter=list`
   - `pnpm audit --prod --audit-level=high` and `pnpm audit --prod`
   - `docker build` for `Dockerfile.api` and `Dockerfile.worker`
5. Record all observed before/after versions, commands, test results, and final audit status in `docs/PHASE_11_DEPENDENCY_SECURITY_COMPLETION.md` and update `docs/FINAL_RELEASE_GAP_AUDIT.md`.
