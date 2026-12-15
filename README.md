# CHICKUROLL Smart Sales System

## Project Overview

CHICKUROLL Smart Sales System is a lightweight modular monolith web application for Japanese Chicken Roll sales, built on **Google Apps Script (V8)**, **Google Sheets** (`CHICKUROLL_SMART_SALES_DB`), and **Telegram Bot API** (`@ChickurollRaditBot`) for administrator notifications.

## Technology Stack

- **Backend & Hosting**: Google Apps Script (V8 Runtime, `Asia/Jakarta`)
- **Database**: Google Sheets (7 normalized worksheets)
- **Frontend**: Vanilla HTML, CSS, and JavaScript (`Index.html`, `Admin.html`)
- **Notification Boundary**: Telegram Bot API (`TELEGRAM_ENABLED=false` during M1–M2)
- **Local Tooling & Testing**: Node.js `v24.21.0`, `node:test`, `node:assert/strict`, Google Clasp `3.4.1`

## Project Structure

```text
web app script/
├── src/
│   ├── appsscript.json
│   ├── Code.js          # Web entry point, routing, config, auth, RPC handlers
│   ├── Database.js      # Schema, idempotent migration, batch DAL, health checks
│   ├── Sales.js         # Products, inventory, cart/checkout, orders, QRIS, analytics
│   ├── Telegram.js      # Safe Telegram API client and notification boundary
│   ├── Index.html       # Customer storefront & QRIS payment UI
│   └── Admin.html       # Protected administrator dashboard
├── references/legacy/   # Reserved for legacy source (currently empty)
├── tests/app.test.js    # Automated local unit & integration test suite (mocked GAS)
├── reports/
│   ├── M1_REPORT.md
│   └── M2_REPORT.md
├── package.json
└── README.md
```

## Architecture

```mermaid
flowchart LR
  Customer["Index.html (Storefront)"] -->|google.script.run| Code["Code.js (RPC & Auth)"]
  Admin["Admin.html (Dashboard)"] -->|google.script.run + Auth| Code
  Code --> Sales["Sales.js (Business Logic)"]
  Sales --> DB["Database.js (Batch DAL + LockService)"]
  DB --> Sheets[("Google Sheets DB")]
  Sales -.->|Notification Boundary| TG["Telegram.js"]
  TG -.-> Bot["Telegram Bot API"]
```

## Database Schema (`DATABASE_SCHEMA_VERSION=1`)

1. `Products`: `product_id`, `sku`, `name`, `description`, `category`, `price`, `stock`, `image_url`, `is_active`, `created_at`, `updated_at`
2. `Inventory`: `inventory_id`, `product_id`, `movement_type`, `quantity`, `stock_before`, `stock_after`, `reference_id`, `idempotency_key`, `note`, `created_by`, `created_at`
3. `Orders`: `order_id`, `order_number`, `lookup_token`, `customer_name`, `customer_phone`, `order_type`, `subtotal`, `discount`, `total`, `order_status`, `payment_status`, `idempotency_key`, `expires_at`, `notes`, `created_at`, `updated_at`
4. `Order_Items`: `order_item_id`, `order_id`, `product_id`, `product_name`, `unit_price`, `quantity`, `subtotal`, `created_at`
5. `Payments`: `payment_id`, `order_id`, `payment_method`, `amount`, `payment_status`, `payment_reference`, `verification_note`, `verified_by`, `verified_at`, `created_at`, `updated_at`
6. `Logs`: `log_id`, `level`, `module`, `action`, `reference_id`, `message`, `created_at`
7. `System_Test`: `Timestamp`, `Service`, `Status`, `Test_ID`

## Setup & Configuration

All sensitive values are stored in **Apps Script Properties** (never in source code or Git):
- Required M0 properties: `APP_NAME`, `APP_ENV`, `SPREADSHEET_ID`, `TIMEZONE`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_MODE`, `TELEGRAM_ADMIN_CHAT_ID`, `TELEGRAM_ADMIN_USER_ID`, `TELEGRAM_ENABLED`
- M1–M2 properties:
  - `DATABASE_SCHEMA_VERSION` (set automatically to `1` by `initializeDatabase()`)
  - `ORDER_EXPIRATION_MINUTES` (defaults to `30`)
  - `QRIS_IMAGE_URL` (merchant static QRIS image URL; required before production use)
  - `ADMIN_WEB_AUTH_ENABLED` (`true` to enable web admin RPCs; default `false` fail-closed)
  - `ADMIN_EMAILS` and/or `ADMIN_ACCESS_TOKEN_HASH` (SHA-256 hex digest of admin token)

### M6-R2 Consolidated Setup & Demo Seeding
1. In Apps Script Editor **Project Settings → Script Properties**, temporarily add `ADMIN_BOOTSTRAP_PASSWORD` with your chosen initial password (min 8 chars, letters + numbers), then run `runChickurollM6R2Setup({ seedDemo: true })` in [Code.js](file:///d:/Kuliah/joki/radit/web%20app%20script/src/Code.js).
2. `ADMIN_BOOTSTRAP_PASSWORD` is automatically deleted after hashing; log in at `?page=admin` with username `admin` and change your password in the **Telegram, Voice & Sistem** tab.
3. To remove demo data (`DEMO_`) before production, click **Hapus Data Demo (DEMO_)** in the Admin Dashboard.

## Testing & Clasp Synchronization

```powershell
npm run check   # JS syntax validation for src/*.js
npm test        # Runs tests/app.test.js using node:test
clasp push      # Pushes src/ to the Apps Script development project
```

To run the cloud preflight in Google Apps Script Editor, execute `runChickurollPreflight()`.

## Payment Workflow

1. Customer adds active products to cart (`localStorage`) and submits checkout.
2. Backend validates stock, computes prices from `Products`, reserves stock under `LockService.getScriptLock()`, and creates `Orders` (`PENDING_PAYMENT`) + `Payments` (`UNPAID`).
3. Customer pays via static QRIS and submits payment confirmation (`PENDING_VERIFICATION`).
4. Administrator verifies payment in `Admin.html`; backend marks payment `PAID` and order `CONFIRMED` without double-deducting stock.

## Security Considerations & Known Limitations

- **Legacy source missing**: `references/legacy/` is empty; no legacy product catalog or Roru chatbot code was available to audit.
- **QRIS merchant data**: `QRIS_IMAGE_URL` must be configured by the merchant before production checkout.
- **Telegram token rotation**: Any previously exposed bot token must be rotated by the owner via `@BotFather`.
- **Admin web auth**: Default-deny (`ADMIN_WEB_AUTH_ENABLED=false`) until `ADMIN_EMAILS` or `ADMIN_ACCESS_TOKEN_HASH` is configured.
- **Cloud execution API**: `clasp run` returned `NOT_FOUND`; cloud preflight must be executed via `runChickurollPreflight()` in the Apps Script editor.
