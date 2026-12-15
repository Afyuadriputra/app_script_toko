# M3 Report — Telegram Bot Engineering & Automation

## Objective
Implement `@ChickurollRaditBot` Indonesian command handler, strict administrator allowlist authorization, event-driven notifications with deduplication/retry, and idempotent time-driven polling automation.

## Implemented Features
- **API Client (`src/Telegram.js`)**: `chickurollTelegramRequest_()` with bounded retry on HTTP 429 (`retry_after`) and 5xx, non-retryable classification on HTTP 401/403/409, and zero token logging.
- **Authorization**: `telegramIsAuthorizedAdmin_()` enforces `TELEGRAM_ADMIN_CHAT_ID`, `TELEGRAM_ADMIN_USER_ID`, and `chat.type === 'private'`. `/start` never auto-promotes users.
- **Indonesian Commands**: `/start`, `/menu` (inline keyboard), `/help`, `/dashboard`, `/omzet`, `/penjualan`, `/pesanan`, `/pending`, `/stok`, `/lowstock`, `/terlaris`, `/status`.
- **Automated Notifications**: `ORDER_CREATED`, `PAYMENT_SUBMITTED`, `PAYMENT_VERIFIED`, `PAYMENT_REJECTED`, `ORDER_PROCESSING`, `ORDER_READY`, `ORDER_COMPLETED`, `ORDER_CANCELLED`, `LOW_STOCK` with `TELEGRAM_SENT_EVENTS_JSON` deduplication. Order creation never rolls back if Telegram fails.
- **Polling & Triggers**: `pollTelegramUpdates()` uses `LockService.tryLock(1000)` and persistent `TELEGRAM_UPDATE_OFFSET`. `telegramInstallPollingTrigger()` and `telegramRemovePollingTrigger()` manage the 1-minute trigger idempotently.

## Testing Evidence
- Local unit & integration tests (Mocked `UrlFetchApp` & `ScriptApp`): **PASS** (Suite 10 in `tests/app.test.js`).
- Live polling activation: Kept disabled (`TELEGRAM_ENABLED=false`) until owner confirms bot token rotation and OAuth reauthorization (`script.scriptapp`).

## Final Status
`M3_LOCAL_COMPLETE_PENDING_TOKEN_ROTATION_AND_CLOUD_ACTIVATION`
