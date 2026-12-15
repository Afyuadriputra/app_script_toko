# M7 Report — Advanced UI/UX Engineering, Microinteractions & Experience Hardening

## 1. Executive Summary
Milestone M7 upgraded `src/Index.html` and `src/Admin.html` with a unified CSS Custom Properties Design System (`Modern Japanese Street Food × Contemporary Commerce × Smart Business Dashboard`), 25 UX Laws traceability, resilient `gasCall` / `runAdminGas` error handling with Indonesian recovery guidance, unified Toast notifications, responsive Cart Drawer & Admin Sidebar, WCAG 2.2 AA accessibility hardening, and verified Playwright browser E2E testing across 10 viewports.

## 2. Initial Checkpoint & Skills Actually Used
- **Initial Commit**: `5779c97` (`16/16` unit/integration tests PASS)
- **Skills Read & Applied**:
  - `frontend-design` (`C:\Users\M-SI\.agents\skills\frontend-design\SKILL.md`)
  - `ui-ux-pro-max` (`C:\Users\M-SI\.agents\skills\ui-ux-pro-max\SKILL.md`)

## 3. Initial UX Findings
- **P1 (High)**: Single top banner feedback overwritten on scroll; raw/generic error messages without recovery guidance; no mobile Cart Drawer or sticky summary; flat Admin tabs without confirmation modals or Order Detail modal.
- **P2 (Medium)**: Inconsistent design tokens; missing `skip-link`, `aria-invalid`, `aria-busy`, and Escape-to-close focus restoration; Roru lacked processing indicator.
- **P3 (Low)**: Missing microinteractions (press, badge pop, copy-to-clipboard, offline banner).

## 4. Visual Design System
- Tokens: `--color-primary: #B91C1C`, `--color-primary-hover: #991B1B`, `--color-accent: #F59E0B`, `--color-bg: #FAF8F5`, `--color-surface: #FFFFFF`, `--color-text: #1C1917`, `--color-text-secondary: #57534E`, `--color-border: #E7E5E4`, `--color-success: #15803D`, `--color-warning: #B45309`, `--color-info: #1D4ED8`.
- Spacing scale: `4, 8, 12, 16, 24, 32, 40, 48` px.
- Motion: `100–240 ms` `transform`/`opacity` transitions with `@media (prefers-reduced-motion: reduce)`.

## 5. 25 UX Laws Traceability Matrix

| No | Principle | Target | Implemented Improvement | Verification |
|---:|---|---|---|---|
| 1 | Jakob's Law | Storefront & Admin | Familiar e-commerce grid + drawer & dashboard sidebar | PASS (Browser E2E) |
| 2 | Fitts's Law | All buttons/inputs | `min-height: 44px` touch targets, sticky mobile cart bar | PASS (Browser E2E) |
| 3 | Hick's Law | Checkout & Nav | 5-tab admin sidebar, single-screen checkout | PASS |
| 4 | Miller's Law | KPI & Checkout | Grouped KPI cards, 5-step checkout stepper | PASS |
| 5 | Doherty Threshold | Catalog & Buttons | Skeleton shimmer, instant toast & loading spinners | PASS |
| 6 | Aesthetic-Usability | Storefront & Admin | Warm cream + deep charcoal + crimson food palette | PASS (Screenshots) |
| 7 | Law of Proximity | Forms & Cards | `4/8/12/16px` spacing grouping labels and inputs | PASS |
| 8 | Law of Similarity | Buttons & Badges | Unified `.btn-*` and `.badge-*` classes | PASS |
| 9 | Law of Common Region | Cards & Modals | `.card`, `.qris-panel`, `.modal-card` containers | PASS |
| 10 | Uniform Connectedness | Checkout Stepper | Connected 5-step progress bar | PASS |
| 11 | Law of Prägnanz | Product Cards | Clean 4:3 media, title, 2-line desc, price, stepper | PASS |
| 12 | Law of Closure | Skeletons & Drawers | Complete card & drawer boundaries | PASS |
| 13 | Law of Continuity | Checkout → QRIS | Auto-scroll & step progression to QRIS tracking | PASS |
| 14 | Law of Common Fate | Drawer & Sidebar | Coordinated slide-in + backdrop fade | PASS |
| 15 | Serial Position | Header & Hero | Brand + Cart top-right; primary CTA in hero & bottom bar | PASS |
| 16 | Von Restorff Effect | Primary CTAs | Crimson `#B91C1C` primary buttons vs neutral secondary | PASS |
| 17 | Peak-End Rule | Order Confirmation | Copyable order code, clear status badges, next steps | PASS |
| 18 | Zeigarnik Effect | Checkout Stepper | Highlights remaining steps (`4. QRIS → 5. Status`) | PASS |
| 19 | Goal-Gradient Effect | Checkout Stepper | Marks completed steps green as user progresses | PASS |
| 20 | Tesler's Law | Phone & IDs | Auto-normalizes `+62` phone, generates idempotency key | PASS (Browser E2E) |
| 21 | Postel's Law | Checkout Form | Strips spaces/dashes in phone, strict server validation | PASS (Browser E2E) |
| 22 | Pareto Principle | Admin Dashboard | Top-level KPIs, pending payments, quick stock `+Stok` | PASS |
| 23 | Occam's Razor | Modals & Roru | Minimal rule-based Roru & single reusable modal | PASS |
| 24 | Cognitive Load | Progressive Disclosure | Product details & order details in on-demand modals | PASS |
| 25 | Selective Attention | Alerts & Badges | Offline banner, CapsLock warning, password-change alert | PASS |

## 6. Component, Microinteraction, UI State & Button Audit
- **Components**: Primary/Secondary/Outline/Danger/Icon buttons, Loading spinner, Inputs with `aria-invalid`, Product Card, KPI Card, Status Badge, Data Table, Sidebar, Cart Drawer, Modal, Toast, Skeleton, Empty/Error states.
- **UI States**: `IDLE`, `LOADING`, `SUCCESS`, `EMPTY`, `ERROR` (with Retry), `OFFLINE`, `TIMEOUT`, `UNAUTHORIZED` (auto-relogin), `FORBIDDEN`, `VALIDATION_ERROR`, `CONFLICT`.
- **Button Audit**: 100% of interactive controls in `Index.html` and `Admin.html` have wired handlers, loading/disabled guards against double-submit, and error recovery.

## 7. Error Scenario & Accessibility Results
- **Error Mapping**: `gasCall` & `runAdminGas` map transport timeouts (25s), offline state, and backend error codes into 5-part Indonesian messages without stack traces.
- **Accessibility (WCAG 2.2 AA)**: Skip links, semantic landmarks (`header`, `nav`, `main`, `aside`), `aria-live="polite"`, `aria-busy`, `aria-invalid`, `aria-describedby`, `Escape`-to-close, focus restoration, `prefers-reduced-motion`, and Caps Lock warning.

## 8. Responsive, Browser E2E & Screenshot Evidence
- **Playwright Chrome E2E (`tests/browser.test.js`)**: **PASS** (`12,902.92 ms`, 0 uncaught `pageerror`s).
- **Viewports Tested (Zero Horizontal Overflow)**: `320px`, `360px`, `390px`, `430px`, `768px`, `1024px`, `1280px`, `1366px`, `1440px`, `1920px`.
- **Screenshots Captured**:
  - Before: `reports/screenshots/before/` (`index-desktop.png`, `index-mobile.png`, `admin-login-desktop.png`, `admin-login-mobile.png`)
  - After: `reports/screenshots/after/` (`index-desktop.png`, `index-mobile.png`, `index-cart-drawer.png`, `index-roru.png`, `admin-login-desktop.png`, `admin-dashboard-desktop.png`, `admin-dashboard-mobile.png`)
- **Performance**: Local browser E2E full suite completed in `12.90 s`; live Lighthouse scores against Apps Script `/exec` are **NOT TESTED** locally (GAS iframe/hosting constraints).

## 9. Regression, Security & Self-Healing Summary
- `npm run check`: **PASS**
- `npm test` (`tests/app.test.js`): **16/16 PASS** (`498.10 ms`)
- `npm run test:browser` (`tests/browser.test.js`): **PASS** (`12,902.92 ms`)
- **Self-Healing Fix**: Removed redundant `body.innerHTML = '';` inside `Admin.html` edit modal so static XSS guard (`no .innerHTML =`) remains 100% enforced.
- **Password Hashing Audit Note**: Existing 100-round salted SHA-256 in `Code.js` is preserved without silent credential migration; upgrading to higher work-factor PBKDF2/HMAC-SHA256 is recommended before public production release.

## 10. Remaining Blockers & Final Status
- **Cloud UAT**: `clasp push` manifest confirmation and live `/exec` browser UAT await owner execution.
- **Final Status**: `M7_LOCAL_COMPLETE_PENDING_CLOUD_UAT`
