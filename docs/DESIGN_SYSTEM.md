# xzy.ai — Design System Specification

**Document Version:** 1.0  
**Status:** Phase 0 Baseline  
**Styling Stack:** SCSS Modules + CSS Custom Properties (Light & Dark Themes)

> **Note:** Do not implement React UI components in Phase 0.

---

## 1. Brand & Visual Direction
- **Wordmark:** Always lowercase `xzy.ai` with a clean geometric monogram.
- **Aesthetic:** Serious, editorial-grade SaaS productivity workspace—high contrast, restrained color, crisp borders, and clear typographic hierarchy.
- **Explicitly Avoid:** Neon glows, rainbow/purple AI gradients, decorative 3D blobs, heavy glassmorphism, emoji-stuffed labels, or gratuitous animations.

---

## 2. Color Tokens (CSS Custom Properties)

| Token | Light Mode *(Initial)* | Dark Mode *(Initial)* | Usage |
|---|---|---|---|
| `--bg-canvas` | `#F7F8FA` | `#0F1115` | App background |
| `--bg-surface` | `#FFFFFF` | `#161920` | Cards, panels, editor |
| `--bg-subtle` | `#F0F2F6` | `#1E222B` | Hover states, table headers |
| `--text-primary` | `#17191D` | `#F2F4F8` | Headings, body copy |
| `--text-secondary` | `#717784` | `#9CA3AF` | Captions, metadata |
| `--accent-primary` | `#3478F6` | `#4C8DFF` | Primary CTAs, active nav, focus rings |
| `--border-default` | `#E6E9EF` | `#272C36` | Card/input/table borders |
| `--status-success` | `#16865B` | `#22A874` | Captured payments, valid states |
| `--status-warning` | `#D58B27` | `#E59F3C` | Low credits, pending states |
| `--status-error` | `#D94B4B` | `#EB6363` | Failed jobs, destructive actions |

---

## 3. Typography & Spacing

### 3.1 Font Families
- **UI & Prose:** `Inter`, system-ui, sans-serif
- **Technical / Metrics / Credit Counts:** `IBM Plex Mono`, monospace (with `tabular-nums` for credit balances, word counts, and currency tables)

### 3.2 Type Scale
- `text-xs`: `12px / 1.4` (badges, table metadata)
- `text-sm`: `14px / 1.5` (controls, sidebar nav, table cells)
- `text-base`: `16px / 1.6` (editor prose, body copy)
- `text-lg`: `18px / 1.4` (section headers)
- `text-xl`: `24px / 1.3` (page titles)
- `text-2xl`: `32px / 1.2` (landing hero / KPI figures)

### 3.3 Spacing & Radius Scale
- **Spacing (4px base):** `4, 8, 12, 16, 24, 32, 48, 64` px.
- **Border Radius:** `6px` (inputs, buttons), `8px` (cards, dropdowns), `12px` (dialogs, editor panels). Consistent across all surfaces.

---

## 4. Layout & Breakpoints

| Breakpoint | Width | Navigation & Workspace Behavior |
|---|---|---|
| **Mobile** | `< 768px` | Drawer/bottom-sheet nav; Humanizer uses tabbed Input/Output view |
| **Tablet** | `768px – 1023px` | Collapsible sidebar; stacked or compact side-by-side workspace |
| **Laptop** | `1024px – 1439px` | Fixed `240px` left sidebar; side-by-side Humanizer panes |
| **Desktop** | `>= 1440px` | Fixed `240px` sidebar; max-width `1280px` content container |

### Navigation Structure
- **User Sidebar:** `Overview`, `Humanizer`, `My Documents` | *Account:* `Subscription`, `Usage & Credits`, `Payments` | *Support:* `Notifications`, `Help & Support` | *Settings:* `Profile`, `Security`, `Privacy`.
- **Admin Sidebar:** `Overview` | *Management:* `Users`, `Plans`, `Payments`, `Credits` | *Operations:* `AI Jobs`, `Usage Analytics` | *CX:* `Support Tickets` | *System:* `Audit Logs`, `Configuration`.

---

## 5. Core Components & Interaction States

- **Buttons:** Variants (`primary`, `secondary`, `ghost`, `danger`), sizes (`sm`, `md`, `lg`), explicit `loading` (spinner + disabled) and `disabled` states.
- **Inputs & Selects:** Visible `<label>`, helper/error text bound via `aria-describedby`, `40px` standard height, `2px` `--accent-primary` focus ring.
- **Cards:** `1px solid var(--border-default)`, `--bg-surface`, `16px–24px` padding—no drop-shadow clutter.
- **Dialogs:** Focus-trapped modal with `Escape` to close; **mandatory confirmation dialog** for destructive actions (account deletion, document deletion, user suspension, refunds).
- **Tables:** Compact row density (`44px` row height), sticky header on scroll, server-side pagination controls, sortable column indicators.
- **States:**
  - **Loading:** Skeleton placeholders matching layout geometry (no layout shift).
  - **Empty:** Clear explanation + single primary action (e.g., *"No saved documents yet — Open Humanizer"*).
  - **Error:** Inline alert banner with actionable message and `Retry` button.

---

## 6. Accessibility Requirements
- WCAG 2.1 AA contrast (`>= 4.5:1` for normal text, `>= 3:1` for large text/UI controls).
- Full keyboard navigation (`Tab`, `Shift+Tab`, `Enter`, `Escape`) with visible `:focus-visible` outlines.
- Semantic landmarks (`<header>`, `<nav>`, `<main>`, `<aside>`) and `aria-live="polite"` regions for Humanizer job status updates.
