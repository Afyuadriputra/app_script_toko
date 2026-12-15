# M6-R2 Report — Database Seeding, Account Provisioning, Application Configuration & E2E Testing

## 1. Executive Summary
Milestone M6-R2 implemented username/password administrator authentication with owner-controlled provisioning and password rotation, a database inventory audit engine, idempotent `DEMO_` seeding (8 products, 30 representative transactions) with strict production analytics isolation, store configuration management, product image upload, and expanded automated testing (15/15 suites PASS).

## 2. Initial Checkpoint
- Previous commit: `6500c9d` (`main`)
- Cloud verification (`runChickurollFinalVerification` at 15 Dec 2026 19:44 WIB): `CLOUD_VERIFICATION_PASS` (`databaseSchemaValid: true`, `telegramBotConnected: true`, `qrisConfigured: false`, `adminWebAuthEnabled: false`).
- Deployments discovered via `clasp list-deployments`:
  - `AKfycbykCmZlRgjchjRV2oRVbuP2SJLdmMpul5IyDIHnF7vu` (`@HEAD` development deployment)
  - `AKfycbxarTqrBWmgRYmOxlwNP3ZAXlt9OyOH8Db3stMZGtj-KT4TZAbnoX0i1JboARSu7iFQwA` (`@1`)

## 3. Database Inventory
Live worksheet record counts are not directly readable from CLI (`clasp run` Execution API unavailable). `dbInspectInventory()` has been implemented in `src/Database.js` and integrated into `runChickurollM6R2Setup()` and `runChickurollFinalVerification()` to report sanitized per-worksheet counts, duplicates, and missing relationships when run by the owner in the Apps Script Editor.

## 4. Demo Seeding Results
- **Products**: 8 synthetic demo products (`DEMO_PRD_001`..`DEMO_PRD_008`, SKUs `DEMO-CK001`..`DEMO-CK008`) with `[DEMO]` descriptions.
- **Transactions**: 30 synthetic demo orders (`DEMO_ORD_001`..`DEMO_ORD_030`) covering all 7 order statuses and all 4 payment statuses in valid state-machine combinations, with `Order_Items`, `Payments`, `Inventory`, and `Logs`.
- **Isolation**: `salesGetAnalytics()` excludes `DEMO_` orders/payments by default (`includeDemo: false`). `salesCleanupDemoData('CONFIRM_REMOVE_DEMO_DATA')` deletes strictly `DEMO_`-prefixed rows via `dbDeleteDemoRecords_()` and preserves all real business data.

## 5. Administrator Provisioning & Authentication
- `provisionAdminAccount_(username, password, options)` generates a 32-char random salt (`ADMIN_TOKEN_SALT`), computes a 100-round salted SHA-256 hash (`ADMIN_ACCESS_TOKEN_HASH`), sets `ADMIN_USERNAME`, `ADMIN_ROLE=SUPER_ADMIN`, `ADMIN_PASSWORD_CHANGE_REQUIRED=true`, and enables `ADMIN_WEB_AUTH_ENABLED=true`.
- `runChickurollM6R2Setup()` reads `ADMIN_BOOTSTRAP_PASSWORD` from Script Properties (if set) and immediately deletes it after hashing.
- `Admin.html` provides username + password login with show/hide toggle, loading state, rate-limit feedback, and a **Change Password** form (`adminChangePassword`) that invalidates all active sessions.

## 6. Store Configuration, Product Images & QRIS
- Store settings (`STORE_NAME`, `STORE_DESCRIPTION`, `STORE_CONTACT`, `STORE_ADDRESS`, `STORE_OPEN_HOURS`, `STORE_CLOSE_HOURS`, `STORE_IS_OPEN`, `ORDER_EXPIRATION_MINUTES`, `LOW_STOCK_THRESHOLD`) are stored in Script Properties and editable via `Admin.html`.
- Product images can be uploaded (PNG/JPEG <= 2 MB, magic-byte validated) to `CHICKUROLL_PRODUCT_ASSETS` in Google Drive via `adminUploadProductImage()`.
- QRIS remains `qrisConfigured=false` until the owner uploads an official merchant QRIS image via `Admin.html`.

## 7. Automated Testing & Failure Resolution
- `npm run check`: **PASS**
- `npm test`: **15/15 test suites PASS** in `300.2752 ms` (mocked GAS environment).
- **Failure F-003 (Resolved)**: During M6-R2 test execution, `provisionAdminAccount_` threw `TypeError: h.ctx.provisionAdminAccount_ is not a function` because it was accidentally nested inside `authorizeAdmin_()` in `src/Code.js`. Root cause fixed in 1 iteration by moving `authValidatePasswordStrength_` and `provisionAdminAccount_` to top-level scope; retest PASS (15/15).

## 8. Verified Blockers & Owner Actions
- Live cloud database counts, live browser E2E, official QRIS upload, and Telegram token rotation remain pending owner execution/configuration in the Google Apps Script environment.

## 9. Final Status
`M6_R2_LOCAL_COMPLETE_PENDING_OWNER_CONFIGURATION`
