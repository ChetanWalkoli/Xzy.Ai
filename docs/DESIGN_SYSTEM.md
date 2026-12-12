# xzy.ai — Design System Specification

**Document Version:** 2.0  
**Status:** Implemented (Phase 2 Frontend Redesign & Unslop)  
**Styling Stack:** SCSS Modules + CSS Custom Properties (`apps/web/src/styles/globals.scss`)

---

## 1. Brand & Visual Direction — "Copy Editor's Desk"

- **Wordmark:** Always lowercase `xzy.ai`, paired with a vertical `3px × 16px` muted-teal proof mark (`--accent-primary`).
- **Character:** Editorial, calm, exact. Designed around the look and clarity of a high-craft writing desk and modern publication workspace.
- **Signature Detail (Editor's Proof Rule):** A crisp `2px` muted-teal vertical margin rule marking the active navigation item, active writing pane in the Humanizer, interactive proof sheet on the landing page, unread notifications, and primary account KPI card — paired with `IBM Plex Mono` `tabular-nums` readouts.
- **Explicitly Avoided:** Neon glows, purple/indigo AI gradients, gradient text, decorative blobs, heavy glassmorphism, emoji navigation labels, and ungrounded marketing claims.

---

## 2. Color Tokens (CSS Custom Properties)

Implemented in [`apps/web/src/styles/globals.scss`](../apps/web/src/styles/globals.scss) with pre-paint theme hydration in [`apps/web/index.html`](../apps/web/index.html) (`xzy_theme` in `localStorage`) and synchronized state in [`apps/web/src/stores/ui.store.ts`](../apps/web/src/stores/ui.store.ts).

| Token | Light ("Warm Paper") | Dark ("Evening Desk") | Usage |
|---|---|---|---|
| `--bg-canvas` | `#F7F5F0` | `#141514` | Primary page background |
| `--bg-sidebar` | `#F1EEE7` | `#101110` | Recessed workspace sidebar |
| `--bg-surface` | `#FCFBF8` | `#1B1D1B` | Elevated panels, cards, editor sheets |
| `--bg-subtle` | `#ECE8DF` | `#242724` | Table headers, meta bars, hover fill |
| `--text-primary` | `#202321` | `#EFEDE7` | Headings, body prose, values |
| `--text-secondary` | `#565A56` | `#A6AAA4` | Descriptions, labels, nav items |
| `--text-muted` | `#6B6F6A` | `#8C918A` | Timestamps, secondary metadata |
| `--border-default` | `#E4E0D7` | `#282C28` | Card, list, and table hairlines |
| `--border-strong` | `#CFC9BC` | `#393E39` | Inputs, secondary buttons, dividers |
| `--accent-primary` | `#3F635A` | `#7FA99E` | Proof rule, active focus, primary links |
| `--accent-clay` | `#B97856` | `#D49472` | Restrained secondary accent (featured plan top rule, internal note rule) |
| `--btn-primary-bg` | `#3F635A` | `#EFEDE7` | Primary CTA background |
| `--btn-primary-text` | `#FCFBF8` | `#141514` | Primary CTA text (WCAG AA compliant) |
| `--status-success` | `#2E6F54` | `#5DB88E` | Verified, completed, captured states |
| `--status-warning` | `#9F641D` | `#E0A458` | Pending, queued, low-credit warnings |
| `--status-error` | `#B43E35` | `#E06B62` | Failed jobs, destructive confirmation actions |

---

## 3. Typography & Spacing

### 3.1 Font Families (Loaded in `apps/web/index.html`)
- **Editorial Display Headings (`--font-display`):** `Newsreader`, Georgia, serif — reserved selectively for `h1` page titles and marketing section headlines.
- **UI & Long-Form Prose (`--font-sans`):** `Instrument Sans`, system-ui, sans-serif — controls, navigation, forms, body copy, and editor text.
- **Technical & Tabular Data (`--font-mono`):** `IBM Plex Mono`, monospace — word counts, credit balances, timestamps, order IDs, token metrics, and chart axes (always with `font-variant-numeric: tabular-nums`).

### 3.2 Spacing, Control Heights & Radius Scale
- **Spacing (4px base):** `--space-1` (`4px`) through `--space-16` (`64px`).
- **Control Heights:** `--control-sm: 32px` (compact table actions/selects), `--control-md: 38px` (standard buttons/inputs), `--control-lg: 44px`.
- **Nested Border Radii:** `--radius-xs: 4px`, `--radius-sm: 6px`, `--radius-md: 8px`, `--radius-lg: 12px`, `--radius-xl: 14px`.
- **Motion:** Standard curve `--ease-standard: cubic-bezier(0.22, 1, 0.36, 1)`, durations `120ms` / `180ms` / `240ms`, with global `@media (prefers-reduced-motion: reduce)` disablement.

---

## 4. Iconography

- **Zero-Dependency Internal Line Icon Set:** [`apps/web/src/components/ui/Icon.tsx`](../apps/web/src/components/ui/Icon.tsx) provides 30 uniform `16px`/`18px` stroke icons (`strokeWidth={1.6}`, `currentColor`, `aria-hidden="true"`).
- No third-party icon packages or Unicode symbol placeholders are used for navigation or controls.

---

## 5. Layout, Shells & Breakpoints

| Breakpoint | Width | Navigation & Workspace Behavior |
|---|---|---|
| **Mobile** | `<= 640px` | Single-row non-wrapping topbar (`56px`), slide-over drawer with close button & footer sign-out; Humanizer uses accessible Input/Output tabs (`role="tablist"`) |
| **Tablet** | `641px – 1023px` | Slide-over drawer navigation (`< 1024px`), 2-column KPI grid, responsive Humanizer tabs (`<= 960px`) |
| **Laptop** | `1024px – 1439px` | Fixed `248px` recessed sidebar (`--bg-sidebar`); side-by-side Humanizer panes |
| **Desktop** | `>= 1440px` | Fixed `248px` sidebar; `1320px` max-width centered content container |

### Application Shells
- **User Workspace (`DashboardLayout.tsx`):** Grouped navigation (`Workspace`, `Account`, `Settings`), live credit counter pill, unread notification badge, theme toggle, and non-shifting `<ToastViewport />`.
- **Admin Console (`AdminLayout.tsx`):** `Admin` monospace badge, `Admin MFA Active` status indicator, grouped navigation (`Operations`, `Workspace`), and full parity across Light and Dark themes.
- **Public & Auth (`AuthLayout.tsx`, `HomePage.tsx`, `PricingPage.tsx`):** Editorial topbar with brand mark, rag-paper centered auth cards with `2px` teal top accent, and asymmetric marketing hero with interactive draft proof sheet.

---

## 6. Accessibility Guarantees

- WCAG 2.1 AA contrast across Light and Dark themes.
- Explicit `:focus-visible` outlines (`2px solid var(--accent-primary)` with `2px` offset) and `prefers-reduced-motion` compliance.
- Semantic landmarks (`<header>`, `<nav>`, `<main>`, `<aside>`), `aria-current="page"` on active navigation links, `role="tablist"`/`role="tab"` on mobile editor tabs and analytics metric tabs, `role="dialog"` + `Escape` dismissal on destructive modals, and `aria-live="polite"` toast notifications.
