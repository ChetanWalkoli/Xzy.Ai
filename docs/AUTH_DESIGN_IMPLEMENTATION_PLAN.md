# xzy.ai — Authentication Redesign Implementation Plan

**Status:** Stage A Approved · **Stage B Complete & Verified** (see [`docs/AUTH_DESIGN_STAGE_B_COMPLETION.md`](./AUTH_DESIGN_STAGE_B_COMPLETION.md))  
**Scope:** Login (`/login`) and Registration (`/register`) presentation redesign  
**Stack:** React, Vite, TypeScript, SCSS Modules, existing `useUiStore` / TanStack Query / Zod validation / internal SVG `<Icon />` — **zero new dependencies**.

---

## 1. Repository Inspection Summary

Read-only inspection of `C:\Users\Chetan\OneDrive\Desktop\XZY` established the following baseline:

- **Git status:** Clean working tree on `main` (all prior Phase 0–9 and Phase 2 frontend redesign work committed).
- **Routes (`apps/web/src/app/App.tsx`):**
  - `/login` → `LoginPage`
  - `/register` → `RegisterPage`
  - `/forgot-password`, `/reset-password`, `/verify-email` → remain on `AuthCardLayout` (untouched).
- **Existing Auth API (`apps/web/src/features/auth/auth.api.ts` & `packages/validation/src/index.ts`):**
  - `POST /api/v1/auth/login` accepts strictly `{ email, password }` (`loginSchema`). On success, navigates to `/admin/mfa` when `data.mfaRequired` is true, or `/security` otherwise. Displays `useAuthUiStore.sessionNotice` when redirected after expiry or account deletion.
  - `POST /api/v1/auth/register` accepts strictly `{ name, email, password, confirmPassword, acceptTerms: true }` (`registerSchema`: `name` 2–100 chars, normalized `email` with backend disposable-domain blocking, `password` 10–128 chars, `confirmPassword === password`, `acceptTerms: true`). Does **not** auto-login; displays an inline `role="status"` verification prompt containing the registered email and a link to `/login`.
- **Theme System (`apps/web/src/stores/ui.store.ts`, `apps/web/index.html`, `apps/web/src/styles/globals.scss`):**
  - Global `data-theme="light" | "dark"` persisted in `localStorage` (`xzy_theme`) and hydrated pre-paint. Auth pages inherit this theme cleanly.

### Explicit Conflicts Resolved (Preserving Backend & Security Contracts)

| Reference Element | Backend Reality | Stage A Resolution |
|---|---|---|
| **Remember me** checkbox (Ref 2) | `loginSchema` and `POST /api/v1/auth/login` do not support variable session TTL / `rememberMe`. | **Omitted** — never invent unsupported auth behavior. `"Forgot password?"` sits cleanly right-aligned on the password utility row. |
| **Google / GitHub social login & `"OR CONTINUE WITH"` divider** (Ref 2) | No OAuth providers are implemented in `apps/api`. | **Omitted** — never render dead/fake social login buttons. |
| **E2E Accessible Selectors** (`e2e/*.spec.ts`) | All 8 Playwright E2E suites select inputs by exact labels (`"Email"`, `"Password"`, `"Full name"`, `"Password (min 10 characters)"`, `"Confirm password"`), checkbox role, `"Sign in"` / `"Create account"` buttons, and `role="status"` containing registered email. | **Strictly preserved** verbatim so zero E2E tests are weakened or broken. |

---

## 2. Visual Reference Mapping

| Reference | Core Visual DNA | How It Maps to `xzy.ai` Auth |
|---|---|---|
| **Ref 1 — Kinetic Typography** | Minimal light surface, small muted intro line above bold uppercase headline (`MADE TO PER\|`), tall thin terracotta/orange cursor (`~3px`), generous whitespace, no decorative illustrations. | Right-side showcase centerpiece. Intro phrase (`"Writing, with a more natural voice."` on Login; `"Your ideas deserve better words."` on Register) above large uppercase `Instrument Sans` 700 kinetic headline (`MAKE EVERY WORD SOUND MORE HUMAN.` / `START WITH YOUR IDEAS. REFINE EVERY WORD.`) with thin terracotta cursor `#B97856` (`#D49472` dark). |
| **Ref 2 — Split-Screen Auth** | Dark charcoal outer surround (`#111210`), large floating white rounded container (`20px` radius), ~50/50 split with thin vertical hairline, top-left brand wordmark, vertically centered crisp form (`#171817` primary CTA), bottom-left small footer, right showcase with badge + headline + supporting copy + floating product preview card. | Primary desktop composition (`>= 1024px`). Left panel is pure focused authentication (`#FFFFFF` light / `#161816` dark); right panel is editorial product storytelling (`#FCFCFA` light / `#121412` dark). |
| **Ref 3 — Architectural Grid** | Pure CSS fine low-contrast square grid (`28px × 28px`), crisp hairlines, clipped cleanly inside the right panel, zero images/canvas/WebGL. | Implemented via two layered CSS `linear-gradient` backgrounds with subtle radial mask edge softening (`opacity ~0.045` light / `0.04` dark) so lines never fight text legibility. |
| **Ref 4 — Text Reveal Animation** | Progressive opacity + subtle reveal cadence ending with a calm vertical cursor, adapted from scroll to non-blocking mount reveal. | 4-layer CSS-first reveal sequence (`intro → word-by-word headline + cursor → supporting copy → product preview card`) completing in `~950ms`, zero form blocking, fully disabled under `prefers-reduced-motion: reduce`. |

---

## 3. Page Compositions

### 3.1 Desktop Login (`1440 × 900`) & Laptop (`1280 × 800`)
- **Outer Canvas:** Full-viewport `#111210` dark charcoal frame with `20px` outer padding (`16px` at `1280×800`).
- **Main Container:** Centered `max-width: 1360px`, `min-height: calc(100vh - 40px)`, `border-radius: 20px`, `1px solid rgba(255,255,255,0.08)`, `overflow: hidden`, 2-column CSS Grid (`1fr 1fr`, separated by `1px solid #E8E8E5`).
- **Left Panel (`#FFFFFF`, `padding: 36px 48px`, flex column space-between):**
  - **Top bar:** `xzy.ai` lowercase wordmark with `3px × 16px` muted-teal proof mark (links to `/`), discreet theme toggle icon button on top-right of left column.
  - **Center form (`max-width: 344px`, vertically centered):**
    - Heading (`Newsreader` 30px): `Welcome back`
    - Subtitle (`Instrument Sans` 14px, `#777873`): `Sign in to continue refining your writing.`
    - Optional `sessionNotice` or server error alert (reserved smooth spacing, no jarring shifts)
    - `Email` input (`46px` height, placeholder `name@example.com`, `autoComplete="email"`)
    - `Password` label row with right-aligned `Forgot password?` link (`/forgot-password`) + `Password` input (`46px` height, placeholder `Enter your password`, `autoComplete="current-password"`) + accessible eye toggle button (`aria-label="Show password"` / `"Hide password"`)
    - Full-width primary button (`46px` height, `#171817` fill, `#FFFFFF` text): `Sign in` (`Signing in...` when pending)
    - Account switch line: `New to xzy.ai?` [Create an account](/register)
  - **Bottom footer:** `© 2026 xzy.ai · Editorial AI Writing Workspace` (`12px`, `#777873`) + discreet `Pricing` link.
- **Right Panel (`#FCFCFA` + CSS architectural `28px` square grid, `padding: 48px 56px`, vertically balanced):**
  - **Product Label Pill:** `xzy.ai / WRITING STUDIO` (`IBM Plex Mono`, `11px`, subtle `1px solid #E8E8E5`, `#FFFFFF` fill, small `#52766D` indicator dot).
  - **Kinetic Headline Block:**
    - Small intro (`15px`, `#777873`): `Writing, with a more natural voice.`
    - Main uppercase kinetic headline (`Instrument Sans`, `700`, `clamp(38px, 3.8vw, 56px)`, `line-height: 1.04`, `letter-spacing: -0.025em`, `#202321`):
      `MAKE EVERY` / `WORD SOUND` / `MORE HUMAN.` + thin `3px` terracotta cursor (`#B97856`, `height: 0.92em`).
  - **Supporting Copy (`15px`, `#565A56`, `max-width: 44ch`):**
    `Refine your writing, preserve your meaning, and find a more natural way to express your ideas.`
  - **Floating Product Preview Card (`#FFFFFF`, `border-radius: 14px`, `1px solid #E8E8E5`, subtle shadow):**
    - Miniature workspace chrome bar (`Tone: Natural · Style: Balanced` + subtle `Sample preview` tag — clearly marked as visual preview, not live AI).
    - Top pane (`ORIGINAL DRAFT` in `IBM Plex Mono` `10px`): `"It is important to note that effective communication plays a significant role in professional environments."`
    - Bottom pane with `2px` muted-teal proof rule (`#52766D`) (`REFINED WRITING`): `"Clear communication makes a real difference in professional settings."`
    - Subtle CSS opacity/highlight shift cycling gently between inspecting the draft and emphasizing the refined copy (pauses on hover/focus and under `prefers-reduced-motion`), plus compact metadata footer (`15 words → 10 words · Meaning preserved`).

### 3.2 Desktop Registration (`1440 × 900`) & Laptop (`1280 × 800`)
- Shares the exact `AuthSplitLayout` container, spacing, grid, and visual language so switching between Login and Register feels seamless.
- **Left Panel (`max-width: 360px`):**
  - Heading (`Newsreader` 30px): `Create your account`
  - Subtitle: `Start making every sentence sound more natural.`
  - Existing validated fields (exact E2E labels preserved):
    - `Full name` (`autoComplete="name"`, placeholder `Your full name`)
    - `Email` (`autoComplete="email"`, placeholder `name@example.com`)
    - `Password (min 10 characters)` (`autoComplete="new-password"`, placeholder `At least 10 characters`, eye toggle + compact live character-count/strength bar)
    - `Confirm password` (`autoComplete="new-password"`, placeholder `Re-enter your password`, eye toggle)
    - Terms & Privacy Policy checkbox (`I accept the Terms of Service and Privacy Policy.`)
    - Full-width primary button (`46px` height, `#171817`): `Create account`
  - Account switch line: `Already have an account?` [Sign in](/login)
  - Preserves post-registration `role="status"` verification confirmation card with email address and `/login` link.
- **Right Panel (Distinct Next-Step Narrative):**
  - Product Label Pill: `xzy.ai / NEW WORKSPACE`
  - Small intro: `Your ideas deserve better words.`
  - Main uppercase kinetic headline:
    `START WITH` / `YOUR IDEAS.` / `REFINE EVERY` / `WORD.` + terracotta cursor (`#B97856`).
  - Supporting copy: `Bring your draft. Refine your expression. Create writing that feels natural and clear.`
  - Floating Product Preview Card (Registration state — Tone & Credit Transparency view):
    - Workspace chrome (`Tone: Professional · Strength: Medium` + `Sample preview`).
    - `ORIGINAL DRAFT`: `"We would like to take this opportunity to inform all stakeholders regarding the upcoming quarterly review meeting."`
    - `REFINED WRITING` (teal proof rule): `"Our quarterly review meeting is coming up, and we wanted to share the key details with everyone early."`
    - Compact metadata footer: `100 free starter credits · 1 credit / 100 words`.

### 3.3 Tablet (`768 × 1024`) & Mobile (`390 × 844`, `360 × 800`)
- **Tablet (`768px – 1023px`):**
  - Switches to a spacious single-column rounded card inside `#111210` frame (preventing the form from ever squeezing below `340px`), placing a compact editorial brand header strip (with subtle architectural grid + kinetic headline + terracotta cursor) cleanly above the centered form, omitting the tall preview card so the form starts well above the fold.
- **Mobile (`390 × 844` and `360 × 800`):**
  - Full-bleed clean white surface (`#FFFFFF` light / `#161816` dark) with zero wasted outer dark bezel so inputs stay generous (`100%` width, `46px` height, `16px` font size preventing iOS Safari zoom).
  - Compact top brand header (`xzy.ai` + theme toggle) followed by a restrained, grid-backed editorial strip (`xzy.ai / WRITING STUDIO` + concise 1-line kinetic headline with terracotta cursor), then immediately the full authentication form above the fold.
  - Zero horizontal overflow (`scrollWidth <= innerWidth`), comfortable `44px+` tap targets, and clean bottom link/footer.

---

## 4. Color, Typography & Dark Mode Specifications

| Role | Light Mode | Dark Mode (`[data-theme="dark"]`) |
|---|---|---|
| Outer frame (`desktop`) | `#111210` | `#090A09` |
| Main container border | `rgba(255, 255, 255, 0.08)` | `#262A26` |
| Left form surface | `#FFFFFF` | `#161816` |
| Right showcase surface | `#FCFCFA` | `#121412` |
| Architectural grid lines (`28px`) | `rgba(32, 35, 33, 0.048)` | `rgba(239, 237, 231, 0.045)` |
| Primary ink | `#202321` | `#EFEDE7` |
| Secondary ink | `#666863` (WCAG AA `> 5.4:1` on `#FFFFFF`) | `#A6AAA4` |
| Borders / dividers | `#E8E8E5` | `#282C28` |
| Input border / focus | `#D7D7D2` / `#52766D` ring | `#393E39` / `#7FA99E` ring |
| Primary CTA button | `#171817` bg / `#FFFFFF` text | `#EFEDE7` bg / `#141514` text |
| Kinetic cursor accent | `#B97856` (Terracotta) | `#D49472` (Warm Terracotta) |
| Secondary proof accent | `#52766D` (Muted Teal) | `#7FA99E` (Soft Sage) |
| Error text / border | `#B43E35` / `#E5B7B2` | `#F0948B` / `#663430` |

**Typography (Zero New Font Families):**
- `Newsreader` (400, 500): Form headings (`Welcome back`, `Create your account`).
- `Instrument Sans` (400, 500, 600, **+700** added to existing Google Fonts URL in `apps/web/index.html`): UI controls, body copy, and bold uppercase kinetic headline (`700`).
- `IBM Plex Mono` (400, 500): Badge pill (`xzy.ai / WRITING STUDIO`), preview pane tags (`ORIGINAL DRAFT` / `REFINED WRITING`), and tabular word/credit metadata.

---

## 5. Animation Architecture (4 CSS-First Layers)

1. **Layer A — Kinetic Headline Reveal (`0ms → 780ms`):**
   - Words render as inline-block `<span>` tokens with staggered CSS `animation-delay` (`60ms` per word, `opacity: 0 → 1`, `translateY(8px) → 0`, `cubic-bezier(0.22, 1, 0.36, 1)`).
   - A `3px` terracotta vertical cursor (`#B97856`) sits immediately after the final word, enters with the headline, pulses softly for 3 cycles (`step-end`), then rests steadily so it never distracts while typing credentials.
2. **Layer B — Intro & Supporting Copy (`40ms` and `520ms` delay, `340ms` duration):**
   - Subtle `opacity: 0 → 1` and `translateY(6px) → 0`.
3. **Layer C — Floating Product Preview Card (`660ms` delay, `480ms` duration):**
   - Enters smoothly (`opacity: 0 → 1`, `translateY(10px) → 0`), then performs a calm, slow (`7s` cycle, paused on hover) subtle emphasis shift highlighting the `ORIGINAL DRAFT` → `REFINED WRITING` transformation via border/opacity emphasis (no flashing or layout movement).
4. **Layer D — Form Micro-Interactions (`150ms–200ms`):**
   - Smooth border + `3px` muted-teal halo on input focus, `scale(0.985)` press feedback on submit button, crisp icon swap on password visibility toggle, and subtle fade-in on validation/server error alerts.
5. **Accessibility & Non-Blocking Guarantee:**
   - The left form panel is **100% interactive immediately at `t = 0ms`** (never gated on right-panel animation).
   - Under `@media (prefers-reduced-motion: reduce)`, all entrance keyframes, cursor blink, and preview state transitions are disabled and final states render immediately.

---

## 6. Component Structure & Exact Planned File Changes (Stage B)

### Files to Create (Stage B Only)
1. `apps/web/src/features/auth/AuthSplitLayout.tsx` — Shared responsive split-screen container (`left` form slot + `right` showcase slot, brand header, theme toggle, copyright footer).
2. `apps/web/src/features/auth/AuthSplitLayout.module.scss` — Split-screen container, `#111210` outer frame, CSS architectural grid, form styling, password-toggle wrapper, strength meter, responsive tablet/mobile rules, and dark mode overrides.
3. `apps/web/src/features/auth/AuthShowcasePanel.tsx` — Reusable right-panel showcase hosting the product pill, kinetic word-reveal headline with terracotta cursor, supporting copy, and miniature editorial product preview card (`variant="login" | "register"`).

### Files to Modify (Stage B Only)
1. `apps/web/index.html` — Add weight `700` to the existing `Instrument Sans` Google Fonts URL.
2. `apps/web/src/components/ui/Icon.tsx` — Add `"eye"` and `"eye-off"` line icons (`strokeWidth={1.6}`).
3. `apps/web/src/features/auth/pages/LoginPage.tsx` — Wire into `AuthSplitLayout` + `AuthShowcasePanel variant="login"`, add password visibility toggle & refined layout while preserving exact `loginSchema`, `authApi.login`, `sessionNotice`, redirect behavior, and E2E labels.
4. `apps/web/src/features/auth/pages/RegisterPage.tsx` — Wire into `AuthSplitLayout` + `AuthShowcasePanel variant="register"`, add password visibility toggles & compact live strength feedback while preserving exact `registerSchema`, `authApi.register`, verification notice, and E2E labels.

### Strictly Untouched
- All backend files (`apps/api`, `apps/worker`, `packages/*`).
- All non-auth frontend pages (`HomePage`, `PricingPage`, `Dashboard*`, `Humanizer*`, `Documents*`, `Billing*`, `Credits*`, `Notifications*`, `Support*`, `SecurityPage`, `PrivacyPage`, `Admin*`).
- `AuthCardLayout` and `/forgot-password`, `/reset-password`, `/verify-email` routes.
- All authentication endpoints, cookies, CSRF/Origin checks, Argon2id hashing, rate limits, and Admin MFA.

---

## 7. Stage A Visual Mockups

Four high-fidelity static HTML/CSS mockups rendered via Playwright Chromium using the exact fonts, grid, tokens, and real xzy.ai form fields are saved directly in [`./auth-mockups/`](./auth-mockups/README.md) for visual review and approval:

1. **Desktop Login (`1440 × 900`)** — [`./auth-mockups/auth-mockup-desktop-login.png`](./auth-mockups/auth-mockup-desktop-login.png)
2. **Desktop Registration (`1440 × 900`)** — [`./auth-mockups/auth-mockup-desktop-register.png`](./auth-mockups/auth-mockup-desktop-register.png)
3. **Mobile Login (`390 × 844`)** — [`./auth-mockups/auth-mockup-mobile-login.png`](./auth-mockups/auth-mockup-mobile-login.png)
4. **Mobile Registration (`390 × 844`)** — [`./auth-mockups/auth-mockup-mobile-register.png`](./auth-mockups/auth-mockup-mobile-register.png)

> **Stage B Status:** Implemented and verified across build, typecheck, lint, 109 Vitest tests, 8 Playwright E2E suites, and 10 live multi-viewport screenshots. See [`./AUTH_DESIGN_STAGE_B_COMPLETION.md`](./AUTH_DESIGN_STAGE_B_COMPLETION.md).
