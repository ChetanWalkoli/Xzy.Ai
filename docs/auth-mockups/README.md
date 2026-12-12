# xzy.ai — Final Stage A Authentication Design Mockups

This directory contains the four final high-fidelity visual mockups for the `xzy.ai` Login and Registration redesign. **Stage A visual mockups only** — no production frontend or backend source files have been modified, and Stage B has not started.

## Mockup Inventory

| Screen | Viewport | File | Key Visual Elements |
|---|---|---|---|
| **Desktop Login** (`/login`) | `1440 × 900` | [`auth-mockup-desktop-login.png`](./auth-mockup-desktop-login.png) | Split-screen `20px` rounded container inside `#111210` outer frame; `#FFFFFF` left form (`xzy.ai` mark, `Welcome back`, `Email` with muted-teal focus ring, `Password` + visibility toggle + `Forgot password?`, `#171817` `Sign in` CTA, `Create an account` link); `#FCFCFA` architectural-grid right panel (`xzy.ai / WRITING STUDIO`, kinetic uppercase headline + `#B97856` terracotta cursor, floating `DRAFT → NATURAL · BALANCED → REFINED` preview card). |
| **Desktop Registration** (`/register`) | `1440 × 900` | [`auth-mockup-desktop-register.png`](./auth-mockup-desktop-register.png) | Matching split-screen layout with all supported `registerSchema` fields (`Full name`, `Email`, `Password (min 10 characters)` + live strength bars, `Confirm password`, Terms & Privacy checkbox, `Create account` CTA) and distinct right-panel storytelling (`xzy.ai / NEW WORKSPACE`, `START WITH YOUR IDEAS. REFINE EVERY WORD.`, `IDEAS → PROFESSIONAL · MED → CLEAR COPY` preview, `100 free starter credits`). |
| **Mobile Login** (`/login`) | `390 × 844` | [`auth-mockup-mobile-login.png`](./auth-mockup-mobile-login.png) | Full-bleed single-column form-first layout, compact architectural-grid editorial banner with kinetic headline and terracotta cursor, full-width `46px` inputs, restrained editorial credit note (`1 cr / 100w`), zero horizontal overflow. |
| **Mobile Registration** (`/register`) | `390 × 844` | [`auth-mockup-mobile-register.png`](./auth-mockup-mobile-register.png) | Full-bleed single-column registration form with all validated fields, live password character indicator, checked consent row, compact editorial grid banner, zero horizontal overflow. |

---

## Visual Previews

### 1. Desktop Login (`1440 × 900`)
![Desktop Login Mockup — 1440x900](./auth-mockup-desktop-login.png)

### 2. Desktop Registration (`1440 × 900`)
![Desktop Registration Mockup — 1440x900](./auth-mockup-desktop-register.png)

### 3. Mobile Login (`390 × 844`)
![Mobile Login Mockup — 390x844](./auth-mockup-mobile-login.png)

### 4. Mobile Registration (`390 × 844`)
![Mobile Registration Mockup — 390x844](./auth-mockup-mobile-register.png)

---

For complete token, typography, dark-mode, animation, and Stage B engineering specifications, see [`../AUTH_DESIGN_IMPLEMENTATION_PLAN.md`](../AUTH_DESIGN_IMPLEMENTATION_PLAN.md).
