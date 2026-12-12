# xzy.ai — Frontend Design Audit & Visual Direction

**Date:** 2026-12-12  
**Methodology:** `unslop` (by Damir Sokolovsky, `@heydamir`, CC BY 4.0) + WCAG 2.1 AA Contrast & Responsive Audit  
**Mode:** Phase 1 Read-Only Audit (**zero frontend files modified**)  
**Status:** **Awaiting Product-Owner Approval** before Phase 2 (Design System) & Phase 3 (Page-by-Page Redesign)

---

## 1. Existing Frontend Structure

- **Stack (Preserved):** React `19.0`, Vite `6.2`, TypeScript `5.8`, SCSS Modules (`sass-embedded`), Zustand `5.0`, TanStack Query `5.69`, TipTap `2.11`, React Router `7.4`, Zod `3.24`.
- **Entry Point:** `apps/web/index.html` → `apps/web/src/main.tsx` → `apps/web/src/app/App.tsx`.
  - Note: `apps/web/index.html` still carries `<title>xzy.ai — System Bootstrap</title>` and loads **zero web fonts** (`Inter` and `IBM Plex Mono` fall back to OS defaults like Segoe UI / Consolas).
- **Routes (25 total):**
  - **Public (6):** `/` (currently redirects directly to `/pricing` — no marketing landing page), `/pricing`, `/register`, `/login`, `/verify-email`, `/forgot-password`, `/reset-password`.
  - **Authenticated User (11):** `/dashboard`, `/humanizer`, `/humanizer/history`, `/documents`, `/billing`, `/credits`, `/notifications`, `/support`, `/support/:ticketId`, `/security` (`/settings`), `/privacy`.
  - **Admin (9, MFA-gated):** `/admin/mfa`, `/admin`, `/admin/users`, `/admin/plans`, `/admin/payments`, `/admin/jobs`, `/admin/audit-logs`, `/admin/support`, `/admin/support/:ticketId`.
- **Shared Layouts & Stylesheets (3 layouts, 6 `.module.scss` files, 0 reusable UI primitives):**
  - `src/components/DashboardLayout.tsx` + `DashboardLayout.module.scss`
  - `src/components/AdminLayout.tsx` (reuses `DashboardLayout.module.scss`, referencing 5 undefined classes)
  - `src/features/auth/AuthLayout.tsx` + `AuthLayout.module.scss`
  - `src/features/billing/BillingPages.module.scss`
  - `src/features/dashboard/DashboardPages.module.scss`
  - `src/features/humanizer/HumanizerPages.module.scss`
  - `src/styles/globals.scss` (43 lines — minimal CSS custom properties)
- **State Stores:** `auth.store.ts`, `humanizer.store.ts`, `ui.store.ts` (`theme: "light"` in-memory only; no persistence or system-theme hydration).
- **Static Audit Metrics (`35` `.tsx` files scanned):**
  - **`99` undefined SCSS module class references** across `AdminLayout`, all 8 Admin pages, `NotificationsPage`, `SupportTicketsPage`, `SupportTicketDetailPage`, `PrivacyPage`, and `DashboardOverviewPage`.
  - **`175` inline `style={{ ... }}` overrides** compensating for missing reusable primitives.
  - **Zero icon system:** raw text (`"Menu"`, `"Dark"`, `"Light"`) in user shell; raw Unicode (`"☰"`, `"✕"`) in admin shell.

---

## 2. Screens Inspected (Live Local App + Screenshots)

Captured and visually inspected **23 live screenshots** across Desktop (`1440×900`), Tablet (`768×1024`), Mobile (`390×844`), Light and Dark themes (stored in conversation scratch `audit-screenshots/`):

| Route | Desktop `1440×900` | Tablet `768×1024` | Mobile `390×844` | Dark Theme |
|---|---|---|---|---|
| `/pricing` (`/` redirect) | Inspected | Inspected | Inspected | — |
| `/login`, `/register` | Inspected | — | Inspected (`/login`) | — |
| `/dashboard` | Inspected | Inspected | Inspected | Inspected |
| `/humanizer` | Inspected | Inspected | Inspected | Inspected |
| `/documents` | Inspected | — | Inspected | — |
| `/billing`, `/credits` | Inspected | — | — | — |
| `/notifications`, `/support` | Inspected | — | — | — |
| `/security`, `/privacy` | Inspected | — | Inspected (`/privacy`) | — |
| `/admin/*` (`AdminLayout` + 8 pages) | Audited in source & SCSS scanner (confirmed 60+ undefined SCSS class references & undefined CSS variables `--status-error-bg` / `--status-error-text`) | — | — | — |

*(Zero horizontal overflow detected across the 23 captures, though mobile topbar and form stacking exhibit severe crowding.)*

---

## 3. Current Design Problems (Unslop Audit Classification: **Heavy Slop / Unfinished Styling**)

### 3.1 Critical Broken Styling (Undefined SCSS Classes & Variables)
1. **Unstyled Browser-Default Controls (`Notifications`, `Support`, `Privacy`, `Admin`):** `99` class lookups resolve to `undefined` at runtime (e.g., `styles.primaryButton`, `styles.secondaryButton`, `styles.input`, `styles.table`, `styles.tableWrap`, `styles.errorBanner`, `styles.emptyState`, `styles.pagination`, `styles.actionsRow` referenced on `DashboardPages.module.scss`). Visually verified in `09-notifications-desktop.png`, `10-support-desktop.png`, and `12-privacy-desktop.png`: native grey HTML buttons sit touching with `0px` gap and inputs/textareas/selects render as raw unstyled browser elements.
2. **Broken `AdminLayout.tsx` Shell:** References 5 undefined classes (`mainColumn`, `mobileCloseButton`, `pageTitle`, `creditsBadge`, `iconButton`) and 2 undefined CSS variables (`--status-error-bg`, `--status-error-text`), leaving the close button (`✕`) visible on desktop and topbar controls unstyled.
3. **Broken Link Class (`authStyles.link`) & WCAG Dark-Mode Failure:** `DashboardOverviewPage.tsx` uses undefined `authStyles.link` on `"View all"` and `"Manage billing"`, rendering default browser `#0000EE` blue links—visually confirmed as **unreadable (`~1.9:1` contrast)** against `#161920` dark cards in `13-dashboard-dark-desktop.png`.

### 3.2 Unslop Signs Found Across the Interface
- **Template Look (Surfaces & Color):** Unchosen cool grey `#F7F8FA` + generic default SaaS blue `#3478F6` + unbundled `Inter` fallback (`Segoe UI` on Windows). Nothing signals a writing or editorial workspace.
- **Type & Labels:**
  - Uppercase tracked sidebar section headers (`WORKSPACE`, `ACCOUNT`, `SETTINGS` with `text-transform: uppercase; letter-spacing: 0.05em;` in `DashboardLayout.module.scss:40-47`).
  - Weight-`700` bold headings and wordmarks (`AuthLayout.module.scss:20`, `BillingPages.module.scss:65,102`, `AdminLayout.tsx:60`).
  - All-caps pill badge (`ADMIN` in `AdminLayout.tsx:68`) and full-pill (`999px`) status badges everywhere.
  - Trailing periods on short subtitles, status labels, and empty states.
- **Copy:**
  - Greeting headline `"Welcome back, Aarav Mehta"` on `/dashboard` (`DashboardOverviewPage.tsx:25`) instead of contextual page framing.
  - Phase 1 `<title>xzy.ai — System Bootstrap</title>` in `index.html`.
- **Spacing & Component Inconsistency:**
  - Adjacent buttons of mismatched heights (`40px` primary `Open Humanizer` beside `36px` secondary `My Documents` in `04-dashboard-desktop.png`).
  - Off-grid padding and gaps (`14px`, `10px`, `6px`, `28px` mixed arbitrarily with `175` inline styles).
  - `/security` renders inside a narrow `820px` centered column (`authStyles.wideCard`) while sibling dashboard routes span `1280px` left-aligned.
  - `BillingPage` and `CreditsPage` wrap in `BillingPages.module.scss` (`1080px` container) with different outer spacing than `DashboardPages`.
- **Layout & Missing First Impression:**
  - `/` redirects directly to `/pricing`—there is no marketing landing page explaining what xzy.ai does, showing the editor in action, or answering user questions.
  - `/dashboard` uses a template 4-equal-KPI row above 2 equal boxes with no visual hierarchy.
  - `/humanizer` on mobile (`390×844`) stacks 3 full-width selects above the editor and pushes the entire output pane off-screen; the mobile topbar wraps `AI Humanizer`, `Credits (100)`, and `Sign out` into 2-line cramped collisions (`05-humanizer-mobile.png`).
- **Missing Interaction Polish:**
  - No hover/active states on primary/danger buttons in `AuthLayout.module.scss`.
  - No toast notification system for copy/save/preference feedback (inline banners shift layout).
  - No `prefers-reduced-motion` handling; static grey skeleton boxes with no subtle loading rhythm.
  - Theme choice resets to light on page reload (`ui.store.ts` does not persist or sync `data-theme` on mount).

---

## 4. Screens & Patterns That Already Work Well (Preserve)

- **Humanizer Functional Ergonomics (`HumanizerPage.tsx`):** Side-by-side Original/Output concept, live word/character count + transparent credit cost calculation (`1 credit / 100 words`), TipTap prose editor, copy feedback, compare toggle, and "Save as Document" flow are functionally sound and easy to understand.
- **Auth Card Restraint (`02-login-desktop.png`):** Centered single-column form with clear labels, direct validation messages, and zero decorative clutter—needs only warm-editorial tokens, font loading, consistent button/input primitives, and subtle framing.
- **Pricing Clarity (`01-pricing-desktop.png`):** Transparent 30-day prepaid pass copy (`1 credit per 100 input words, rounded up`), clear credit/word limits, and honest states (`Verify email first`, `Current plan`) without fake testimonials or dark patterns.
- **Privacy & Security Architecture (`PrivacyPage.tsx`, `SecurityPage.tsx`):** Clear separation of Export, Deletion Status, Data Handling Transparency, and Destructive Account Deletion (with password + `"DELETE"` modal and `Escape` dismissal)—only needs real design-system styling and consistent spacing.

---

## 5. Proposed Five-Part Visual Direction (Unslop Framework)

1. **Product:** An AI writing humanizer and editorial workspace that helps students, creators, freelancers, and professionals rewrite stiff or AI-generated drafts into natural, readable prose with transparent credit accounting.
2. **Character:** `editorial, calm, exact`
3. **World:** A copy editor's desk — warm rag paper (`#F7F5F0`), deep charcoal ink (`#202321`), fine stone ruling lines (`#E7E5DF`), archival muted teal (`#3F635A` / `#52766D`), and restrained terracotta proof-mark clay (`#B97856` / `#965A3B`).
4. **Moments:**
   - **Landing Hero Interactive Proof Sheet (`/`):** A realistic side-by-side manuscript preview showing a real draft paragraph and its tone-refined rewrite (built in code using real product controls—zero generic AI artwork or decorative blobs).
   - **The Humanizer Writing Desk (`/humanizer`):** A calm, generous full-height editorial split sheet with comfortable long-form reading measure (`65–72ch`), compact inline Tone/Style/Strength bar, crisp tabular word/credit meter, and clean Original vs. Humanized comparison.
   - **Admin Analytics Lead Chart (`/admin`):** One calm SVG/CSS time-series chart (muted hairline grid, mono axis ticks, single teal accent on the active series) paired with structured operational tables instead of uniform stat blocks.
5. **Signature Detail:** **The editor's proof rule** — a crisp `2px` muted-teal vertical margin mark (`--accent-primary`) indicating the active sidebar item, active writing pane, and selected comparison view, paired with monospace `tabular-nums` word and credit counters.

*Template Check:* If you swapped `xzy.ai` for a generic crypto or project-management tool, the warm rag-paper surface, Newsreader editorial headings, margin proof rule, and side-by-side manuscript sheet would clearly belong only to a serious writing workspace.

---

## 6. Proposed Design Tokens (WCAG 2.1 AA Mathematically Validated)

### 6.1 Color Tokens — Light Theme ("Warm Paper & Ink") & Dark Theme ("Evening Desk")

| Token | Light Theme | Dark Theme | Validated Contrast & Role |
|---|---|---|---|
| `--bg-canvas` | `#F7F5F0` (Warm ivory) | `#141514` (Charcoal stone) | Primary page background |
| `--bg-sidebar` | `#F1EEE7` (Warm linen) | `#101110` (Deepest desk) | App & admin navigation rail |
| `--bg-surface` | `#FCFBF8` (Rag paper) | `#1B1D1B` (Raised slate) | Cards, writing sheets, dialogs |
| `--bg-subtle` | `#EFECE4` (Pressed paper) | `#242724` (Active row / input fill) | Hover states, table headers, secondary controls |
| `--border-default` | `#E4E0D7` (Stone hairline) | `rgba(239, 237, 231, 0.09)` | Quiet structural borders |
| `--border-strong` | `#CFC9BC` | `rgba(239, 237, 231, 0.16)` | Input borders, focus boundaries |
| `--text-primary` | `#202321` (Deep ink) | `#EFEDE7` (Warm off-white) | `14.56:1` light / `15.64:1` dark — Headings, prose |
| `--text-secondary` | `#565A56` | `#A6AAA4` | `6.44:1` light / `7.19:1` dark — Descriptions, nav |
| `--text-muted` | `#6B6F6A` | `#8C918A` | `4.94:1` light / `5.28:1` dark — Meta, timestamps, icons |
| `--accent-primary` | `#3F635A` (Muted teal) | `#7FA99E` (Sage teal) | Light CTA fill (`6.46:1` w/ `#FCFBF8`); Dark selection/active ink (`6.52:1`) |
| `--accent-primary-hover` | `#33524A` | `#92B8AE` | Hover/active step |
| `--accent-subtle` | `rgba(63, 99, 90, 0.09)` | `rgba(127, 169, 158, 0.12)` | Active nav tint, subtle highlight |
| `--accent-secondary` | `#965A3B` (Text) / `#B97856` (Rule) | `#D49472` | `5.31:1` light / `6.69:1` dark — Restrained clay accent for editorial highlights & plan emphasis |
| `--btn-primary-bg` | `#3F635A` (`#FCFBF8` text) | `#EFEDE7` (`#141514` text) | `6.46:1` light / `15.64:1` dark (Unslop off-white primary CTA on dark) |
| `--status-success` | `#2A6B52` (bg `rgba(42,107,82,0.09)`) | `#6BC29B` (bg `rgba(107,194,155,0.12)`) | `6.11:1` light / `7.93:1` dark |
| `--status-warning` | `#8F5A1C` (bg `rgba(143,90,28,0.10)`) | `#E0A95B` (bg `rgba(224,169,91,0.12)`) | Low credits, pending states |
| `--status-error` | `#B53838` (bg `rgba(181,56,56,0.09)`) | `#E57373` (bg `rgba(229,115,115,0.12)`) | `5.66:1` light / `5.68:1` dark |

### 6.2 Typography System
- **Editorial Display Serif (Marketing hero & major editorial headings only — never buttons/labels):** `Newsreader` (weights `400`, `500`, `font-optical-sizing: auto`).
- **Interface & Writing Prose Sans:** `Instrument Sans` (weights `400`, `500`, `600`; crisp, warm-humanist geometry — replaces unchosen default Inter).
- **Technical Metadata & Numeric Figures:** `IBM Plex Mono` (weights `400`, `500`; `font-variant-numeric: tabular-nums` on credits, word counts, INR prices, timestamps, and tables).
- **Loading Strategy:** Single preconnected Google Fonts stylesheet in `apps/web/index.html` with `display=swap` and only the exact 3 families + required weights (no unused 700–900 or italic weights).
- **Rules:** Sentence case everywhere (no `text-transform: uppercase` tracked labels); weights `400–500` primary, `600` rare; `0` letter-spacing below `16px`, `-0.02em` only on `>= 32px` headings.

### 6.3 Spacing, Radius, Elevation & Motion Tokens
- **4px Grid Scale:** `4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80, 96` px.
- **Nested Radius:** `--radius-xs: 4px` (keycaps/tags), `--radius-sm: 6px` (small controls), `--radius-md: 8px` (inputs, buttons, rows), `--radius-lg: 12px` (cards, tables), `--radius-xl: 16px` (dialogs, hero preview sheet). Inner radius = outer − padding (min `4px`).
- **Shadows:** Light mode neutral hairline shadows only (`0 1px 2px rgba(32, 35, 33, 0.04)`, modal `0 12px 32px rgba(32, 35, 33, 0.10)`); Dark mode relies on surface elevation + hairlines (`inset 0 1px 0 rgba(239, 237, 231, 0.06)`).
- **Motion:** Single curve `--ease-standard: cubic-bezier(0.22, 1, 0.36, 1)`; `--dur-fast: 140ms`, `--dur-base: 200ms`, `--dur-enter: 320ms`; transition only `color, background-color, border-color, opacity, transform`; full `@media (prefers-reduced-motion: reduce)` disable rule.
- **Breakpoints:** Mobile `< 768px`, Tablet `768px–1023px`, Laptop `1024px–1439px`, Desktop `>= 1440px`.

---

## 7. Component, Responsive & Accessibility Plan

### 7.1 Shared UI Primitives (`apps/web/src/components/ui/` — SCSS Modules, Zero New UI Frameworks)
Build clean, reusable primitives replacing the `175` inline styles and `99` missing classes:
- `Button` (`primary`, `secondary`, `ghost`, `danger`; sizes `sm: 32px`, `md: 38px`, `lg: 44px`; loading spinner + press scale `0.98`)
- `Input`, `Textarea`, `Select` (unified `38px` control height, visible label, `aria-describedby` error/helper text)
- `Card` / `Panel`, `Badge` (quiet semantic dot + text, no glowing pills), `Alert` (`info`, `success`, `warning`, `error`)
- `Table` (sticky header, `44px` row density, right-aligned tabular numeric columns, horizontal scroll wrapper, clean `Pagination`)
- `Dialog` (focus management, backdrop click, `Escape` key close, destructive confirmation variant)
- `Tabs` (keyboard arrow/tab accessible — used for Humanizer mobile Input/Output switch and Compare views)
- `EmptyState`, `Skeleton` (geometry-matched), `Toast` (Zustand-backed non-shifting feedback for copy/save/settings)
- `Icon` — **Decision Required:** Either install `lucide-react` (recommended, tree-shaken `16px` stroke `1.5`) OR keep zero new dependencies via a minimal in-house SVG `<Icon />` component (~22 icons).

### 7.2 Key Responsive Improvements
- **Mobile Topbar (`< 768px`):** Clean single-row `56px` bar with Menu icon button, truncated page title, compact tabular credits link, and Theme/Sign-out moved cleanly into the slide-over drawer + compact header icons (eliminates 2-line wrapped button collisions seen in `05-humanizer-mobile.png`).
- **Humanizer Mobile (`< 768px`):** Compact horizontal `Tone / Style / Strength` pill/select strip + **Input / Output Tabs** so the writing editor is immediately above the fold without vertical scrolling fatigue.
- **Tables (`Documents`, `Billing`, `Credits`, `Admin`):** Responsive horizontal scroll with sticky first column / card-stack fallback on narrow viewports so no data clips.

### 7.3 Accessibility Improvements
- Fix dark-mode link contrast (`#0000EE` failure → `#7FA99E` at `6.52:1`).
- Fix `index.html` document title (`xzy.ai — Editorial AI Writing Workspace`) and per-page titles.
- Persist theme preference in `localStorage` + hydrate `prefers-color-scheme` before first paint in `main.tsx` (prevents flash of wrong theme).
- Ensure every modal has `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, `Escape` close, and focus restoration; every async Humanizer job status updates inside `aria-live="polite"`.

---

## 8. Proposed Page-by-Page Implementation Sequence (Post-Approval)

1. **Phase 2 — Design System Foundation:**
   - Update `index.html` (fonts + title), `globals.scss` (complete light/dark tokens + reduced motion), `ui.store.ts` (theme persistence + toast queue), and build `src/components/ui/*` primitives.
2. **Phase 3A — Marketing Landing Page (`/`):**
   - Build editorial landing page at `/` (Header, Hero with real interactive Proof Sheet preview, Feature explanation, How it works, Live Pricing section via existing `/api/v1/plans`, FAQ, Footer — zero invented testimonials/stats/certifications). Preserve `/pricing` route.
3. **Phase 3B — Authentication (`/login`, `/register`, `/verify-email`, `/forgot-password`, `/reset-password`, `/admin/mfa`):**
   - Unify `AuthLayout` on warm rag-paper tokens, crisp form primitives, and accessible alerts while preserving all Zod/CSRF/MFA flows.
4. **Phase 3C — Application Shell (`DashboardLayout` & `AdminLayout`):**
   - Rebuild both shells cleanly on one shared layout system: `248px` sidebar with sentence-case section labels, unified `16px` icons, `2px` teal proof-rule active indicator, clean mobile drawer, and fixed `AdminLayout` classes/tokens.
5. **Phase 3D — User Dashboard (`/dashboard`):**
   - Replace greeting headline with contextual `"Workspace overview"`; vary visual hierarchy (compact 4-metric strip + weighted 2-column Recent Humanizations & Recent Payments with styled links and empty states).
6. **Phase 3E — Humanizer Workspace (`/humanizer` & `/humanizer/history`):**
   - Signature split editorial writing desk: generous prose typography, compact single-row Tone/Style/Strength controls, live tabular word/credit meter, clear processing progress bar, mobile Input/Output tabs, clean Compare sheet, and toast confirmation on Copy/Save.
7. **Phase 3F — Documents (`/documents`):**
   - Clean search toolbar, document table/list with detail reading pane, inline rename, Reopen in Humanizer, and confirmation dialog.
8. **Phase 3G — Billing, Credits & Pricing (`/pricing`, `/billing`, `/credits`):**
   - Editorial plan comparison cards (subtle clay emphasis on Pro, active teal rule on current plan), clear 30-day prepaid validity, structured tabular ledger & payment history, preserving all Razorpay Checkout hooks untouched.
9. **Phase 3H — Settings, Notifications, Privacy & Support (`/security`, `/notifications`, `/privacy`, `/support`, `/support/:ticketId`):**
   - Eliminate all raw unstyled buttons/inputs/tables (`99` missing classes), unify container width (`1280px` shell), and keep destructive Account Deletion unmistakably distinct.
10. **Phase 3I — Admin Console (`/admin`, `/admin/users`, `/admin/plans`, `/admin/payments`, `/admin/jobs`, `/admin/audit-logs`, `/admin/support`, `/admin/support/:ticketId`):**
    - Coherent editorial operations UI with one calm lead SVG analytics chart on `/admin`, clean tabular data tables, filters, pagination, and zero changes to MFA/RBAC/audit logic.
11. **Phase 4 — Visual & Engineering Verification:**
    - Capture after-screenshots across Desktop, Tablet, Mobile, Light & Dark themes; run `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm --filter @xzy/web test`, and full 8-suite Playwright E2E (`pnpm exec playwright test --reporter=list`); write `docs/FRONTEND_DESIGN_SYSTEM.md` and `docs/FRONTEND_REDESIGN_COMPLETION.md`.

---

## 9. Risks & Dependencies

- **Playwright E2E Selector Preservation:** All 8 existing Playwright specs (`admin`, `auth`, `billing-credits`, `dashboard`, `humanizer`, `notifications-support`, `payments`, `privacy`) query accessible labels, button names, headings, and routes (e.g., `"Create account"`, `"Sign in"`, `"Overview"`, `"Humanizer"`, `"My Documents"`, `"Download My Data"`, `"Request Account Deletion"`, `"Confirm Permanent Deletion"`, `"Switch to dark theme"`). Every redesign pass MUST preserve accessible roles, labels, and routes so all 8 E2E suites continue passing `8/8`.
- **Route `/` Change:** Currently `/` redirects to `/pricing`. Introducing a Marketing Landing Page at `/` changes root navigation for unauthenticated visitors while keeping `/pricing` intact and all E2E tests (which navigate directly to `/register`, `/login`, `/pricing`, etc.) unaffected.
- **No Unapproved Dependencies:** Confirm whether installing `lucide-react` for icons is approved or whether to use an internal zero-dependency `<Icon />` SVG module.

---

## 10. Approval Needed Before Proceeding to Phase 2

Please confirm:
1. Approval of the **Five-Part Visual Direction** (`editorial, calm, exact` — Warm Ivory `#F7F5F0`, Deep Ink `#202321`, Stone `#E4E0D7`, Muted Teal `#3F635A`, Restrained Clay `#B97856`, `Newsreader` + `Instrument Sans` + `IBM Plex Mono`).
2. Confirmation on **Icons:** install `lucide-react` (recommended) vs. zero-dependency internal SVG `<Icon />` component.
3. Confirmation on **Landing Page at `/`:** build the marketing landing page at `/` (while keeping `/pricing` intact) without inventing testimonials, user counts, or certifications.

---

## Phase 2 Resolution Status

All findings identified in this Phase 1 audit have been implemented and verified in **Phase 2: Frontend Redesign & Unslop Implementation**. See [`docs/PHASE_2_FRONTEND_REDESIGN.md`](./PHASE_2_FRONTEND_REDESIGN.md) for the complete list of resolved defects, changed files, automated test results, and multi-viewport visual verification evidence:

- **99 missing SCSS module class references:** Reduced to **0** across all 39 `.tsx` files in `apps/web/src`.
- **Inline style overrides:** Reduced from **175** to **36** (79.4% reduction).
- **Web typography & theme system:** Loaded `Newsreader`, `Instrument Sans`, and `IBM Plex Mono`; implemented WCAG 2.1 AA Light ("Warm Paper") and Dark ("Evening Desk") themes with pre-paint `localStorage` persistence.
- **Broken pages (`Notifications`, `Support`, `Privacy`, `Admin`):** Fully styled with unified primitives, modals, badges, tables, and a zero-dependency SVG time-series analytics chart on `/admin`.
- **Mobile topbar & Humanizer ergonomics:** Eliminated topbar wrapping (`0` horizontal overflow across `1440px`, `1280px`, `768px`, `390px`, `360px`) and added accessible mobile Input/Output tabs (`<= 960px`).
- **Landing page at `/`:** Implemented editorial marketing home page with interactive proof sheet and live pricing preview while keeping `/pricing` intact.
