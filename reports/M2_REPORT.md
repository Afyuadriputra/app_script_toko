# M2 Report — Sales Engine & Manual QRIS Payment

## Executive Summary

Milestone M2 implemented the end-to-end sales engine in `src/Sales.js`, functional customer and administrator interfaces (`src/Index.html`, `src/Admin.html`), server-side checkout validation, application-level transaction integrity with compensation recovery, manual QRIS payment verification, and `Asia/Jakarta` sales analytics.

## Implemented Features

### 1. Product Management (`Sales.js`)
- Public catalog (`salesGetActiveProducts`) returns active products only, supporting search and category filtering.
- Admin CRUD (`salesCreateProduct`, `salesUpdateProduct`, `salesSetProductActive`) enforces unique SKUs, integer Rupiah prices (`>= 0`), non-negative stock, URL validation, and soft deactivation (no hard-delete).

### 2. Inventory Management (`Sales.js`)
- All stock mutations (`STOCK_IN`, `STOCK_OUT`, `ADJUSTMENT`, `RESERVATION`, `RELEASE`) execute under `LockService.getScriptLock()`.
- Stock is reserved at order creation and never double-deducted upon payment verification.
- Unpaid cancellations and expirations release reserved stock at most once (guarded by `Inventory` `RELEASE` check).

### 3. Order Lifecycle & State Machine

```mermaid
stateDiagram-v2
  [*] --> PENDING_PAYMENT
  PENDING_PAYMENT --> CONFIRMED : Payment Verified (PAID)
  PENDING_PAYMENT --> CANCELLED : Cancelled (Stock Released)
  PENDING_PAYMENT --> EXPIRED : Expired (Stock Released)
  CONFIRMED --> PROCESSING
  PROCESSING --> READY
  READY --> COMPLETED
```

### 4. QRIS Payment & Manual Verification

```mermaid
sequenceDiagram
  participant C as Customer (Index.html)
  participant S as Backend (Code.js / Sales.js)
  participant A as Admin (Admin.html)
  C->>S: submitOrder(cart, idempotency_key)
  S-->>C: Order (PENDING_PAYMENT) + Payment (UNPAID) + lookup_token
  C->>S: submitPaymentConfirmation(order_number, lookup_token, ref)
  S-->>C: Payment (PENDING_VERIFICATION)
  A->>S: adminVerifyPayment(auth, payment_id, note)
  S-->>A: Payment (PAID) + Order (CONFIRMED)
```

- Static QRIS image URL is read from `QRIS_IMAGE_URL` Script Property. If unconfigured, `Index.html` displays a clear development-mode notice instead of fabricating merchant QR data.
- `salesVerifyPayment()` verifies amount equality (`payment.amount === order.total`), prevents duplicate `payment_reference` reuse, enforces idempotency (`CONFLICT` if already `PAID`), and never double-deducts stock.

### 5. Transaction Integrity & Idempotency
- Checkout requires `idempotency_key`; retries return the existing order without duplicate writes.
- Partial write failures trigger `salesCompensateFailedOrder_()` to restore reserved stock and mark incomplete orders `CANCELLED` with a `Logs` `RECOVERY` entry.

### 6. Sales Analytics Foundation
- `salesGetAnalytics()` aggregates `totalOrders`, `pendingOrders`, `completedOrders`, `totalVerifiedRevenue`, `todayVerifiedRevenue` (`Asia/Jakarta`), `totalProductsSold`, `bestSellingProduct`, `lowStockProducts`, and `pendingPaymentCount`.
- Only `PAID` payments are counted as revenue.

## Test Results

- `npm run check`: **PASS**
- `npm test` (`tests/app.test.js`): **8/8 test suites PASS** (290.28 ms) using mocked Apps Script services, including fault-injection recovery testing.
- `clasp push`: **PASS** (7 files synced to development Apps Script project).
- Cloud execution (`clasp run runChickurollPreflight`): **BLOCKED** (`Error code NOT_FOUND` — Execution API not deployed).

## Security Findings & Known Limitations

- **XSS Protection**: Both `Index.html` and `Admin.html` construct DOM nodes via `document.createElement` and `textContent` instead of raw `innerHTML`.
- **IDOR Prevention**: Public order lookup requires both `order_number` and opaque `lookup_token` verified with `constantTimeEquals_()`.
- **Telegram Boundary**: `TELEGRAM_ENABLED=false` is preserved; zero live notifications sent during tests.
- **Known Limitations**:
  - `references/legacy/` is empty (no legacy product catalog imported).
  - `QRIS_IMAGE_URL` and `ADMIN_WEB_AUTH_ENABLED` must be configured by the owner for production use.
  - Refund workflow is out of scope for M2.

## Final Milestone Status

`M1_M2_LOCAL_COMPLETE_PENDING_CLOUD_VERIFICATION` — Local implementation, refactoring, and automated tests are complete and pushed to the development Apps Script project; cloud execution awaits manual run of `runChickurollPreflight()` in the Apps Script editor.
