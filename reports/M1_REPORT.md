# M1 Report — Source Code Audit, Architecture & Backend Engineering

## Executive Summary

Milestone M1 refactored the M0 infrastructure baseline into a **Lightweight Modular Monolith** under `src/` (7 files total), eliminated the duplicate `testDatabaseConnection()` global function, implemented a 7-worksheet Google Sheets database schema with idempotent initialization and batch data access, established a fail-closed administrator authorization foundation, and verified all M1 + M0 regression checks locally.

## Existing Source Audit & Technical Debt Findings

### Baseline Files Audited
- `src/Code.gs.js` (6,366 bytes) — contained `testDatabaseConnection()` (no return value, no lock) and `finalizeChickurollInfrastructure()`.
- `src/TelegramSetup.gs` (10,763 bytes) — contained `chickurollHeader_`, `chickurollConfig_`, `testDatabaseConnection()` (with `LockService` and return object), `chickurollTelegramRequest_`, `testChickurollTelegram`, `testChickurollInfrastructure`.
- `src/appsscript.json` (257 bytes) — V8 runtime, `Asia/Jakarta`, minimal OAuth scopes (`spreadsheets`, `script.external_request`).

### Legacy Source Audit (`references/legacy/`)
- **Status**: **BLOCKED / NOT FOUND** — `references/legacy/` is empty. No `Code.gs`, `Index.html`, or `Admin.html` existed in the repository.
- **Impact**: Legacy feature inventory (including Roru chatbot, legacy product catalog, and legacy UI) cannot be completed or claimed as audited. Per project rules, no products, prices, or merchant data were fabricated.

### Technical Debt Resolved
1. Removed duplicate global `testDatabaseConnection()` by keeping the complete `LockService`-protected implementation in `Database.js`.
2. Eliminated `.gs.js` double extension (`Code.gs.js` → `Code.js`).
3. Separated database logic (`Database.js`), Telegram API client (`Telegram.js`), business logic (`Sales.js`), and web/RPC entry point (`Code.js`).

## Before & After Architecture

```mermaid
flowchart TD
  subgraph Before ["Before (M0)"]
    B1["Code.gs.js (DB + Finalize)"]
    B2["TelegramSetup.gs (DB + Telegram + Infra)"]
  end
  subgraph After ["After (M1-M2)"]
    A1["Code.js (doGet, Config, Auth, RPC)"]
    A2["Database.js (Schema, Migration, Batch DAL)"]
    A3["Sales.js (Products, Inventory, Orders, QRIS)"]
    A4["Telegram.js (API Client & Notification Boundary)"]
    A5["Index.html & Admin.html"]
  end
```

## Database Schema & Relationships

```mermaid
erDiagram
  Products ||--o{ Inventory : "tracks movements"
  Products ||--o{ Order_Items : "snapshot in"
  Orders ||--|{ Order_Items : "contains"
  Orders ||--|| Payments : "paid via"
```

- `initializeDatabase()` creates missing worksheets idempotently, preserves historical rows, sets `DATABASE_SCHEMA_VERSION=1`, and flags header mismatches without destructive overwrites.
- `dbSanitizeCell_()` neutralizes spreadsheet formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`) on string cells while preserving numeric/boolean types.

## Backend Functions & Security Findings

- **Standard Response Contract**: `apiSuccess_(data, message)` and `apiError_(code, message)` with Date-to-ISO serialization for `google.script.run`.
- **Authorization**: `authorizeAdmin_(authContext)` enforces **default deny** (`ADMIN_WEB_AUTH_ENABLED=false` by default) and validates either `Session.getActiveUser().getEmail()` against `ADMIN_EMAILS` or SHA-256 `ADMIN_ACCESS_TOKEN_HASH` using `constantTimeEquals_()`.
- **Secret Scanning**: Zero hardcoded tokens or credentials found in `src/`, `tests/`, or `package.json`. Owner must still confirm rotation of any previously exposed Telegram bot token.

## Test Results & Git Checkpoint

- **M0 Baseline Commit**: `7abb0a0` (`v0.1.0-m0-baseline`)
- **Local M1 Tests**: All M0 regression, schema initialization, idempotency, formula injection, authorization, and static checks **PASS** in `tests/app.test.js` (mocked Apps Script services).

## Verified Blockers & Final Status

- **Blocker 1**: `references/legacy/` is empty (legacy audit incomplete).
- **Blocker 2**: Cloud execution via `clasp run` returned `NOT_FOUND` (Execution API not deployed); `runChickurollPreflight()` is provided for manual execution in the Apps Script editor.
- **M1 Status**: `M1_COMPLETE_READY_FOR_M2` (core backend & database foundation verified).
