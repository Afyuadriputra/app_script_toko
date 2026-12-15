# M7-R2 Report — QRIS & Product Image Storage Hotfix

## 1. Root Cause Analysis (Evidence-Based)

### Actual Error Locations
- **Error 1 (`Upload QRIS Gagal — Failed to store QRIS image cleanly.`)**: Originated in `src/Code.js` (`adminUploadQrisImage`, previously line 736), where any non-`SalesError_` exception inside Drive folder/file operations (`DriveApp.getFoldersByName`, `createFolder`, `createFile`, `setSharing`) was caught and masked as `DATABASE_ERROR: Failed to store QRIS image cleanly.` without preserving the root cause.
- **Error 2 (`Gagal Simpan QRIS — Input tidak valid. Cannot enable QRIS payment without a valid QRIS image.`)**: Originated in `src/Code.js` (`adminUpdateQrisSettings`, previously line 759) as a downstream consequence of Error 1 leaving `QRIS_IMAGE_URL` empty while `Admin.html` did not disable the "Aktifkan Pembayaran QRIS" checkbox when no valid image was stored.

### Why Cloud Drive Operations Failed
1. `qrisGetOrCreateFolder_()` and `adminUploadProductImage()` used `DriveApp.getFoldersByName(...)`, which performs a Drive-wide search incompatible with least-privilege `drive.file` scope (or failed when OAuth `drive.file` consent was not yet reauthorized after manifest changes).
2. There was no read-back verification (`DriveApp.getFileById`) to confirm stored byte size and MIME type before persisting metadata.

## 2. OAuth Scope Audit
- Preserved least-privilege `https://www.googleapis.com/auth/drive.file` in `src/appsscript.json` (plus `spreadsheets`, `script.external_request`, `script.scriptapp`).
- Replaced `DriveApp.getFoldersByName(...)` with **direct folder ID lookup** (`DriveApp.getFolderById(savedId)`) backed by Script Properties (`QRIS_ASSETS_FOLDER_ID`, `PRODUCT_ASSETS_FOLDER_ID`) so the app only accesses folders and files it created.
- **Note**: Owner must run `runChickurollStorageDiagnostics` in Apps Script Editor to confirm `drive.file` OAuth consent on the cloud project. If Google Apps Script's `DriveApp` in the owner's environment still rejects `drive.file` on `createFolder`, the fallback option is to grant `https://www.googleapis.com/auth/drive` in `appsscript.json` with explicit owner approval.

## 3. Code & UX Changes
- **`src/Code.js`**:
  - Added shared `storageSaveVerifiedImage_()` and `storageGetOrCreateAssetFolder_()` used by both `adminUploadQrisImage` and `adminUploadProductImage`.
  - Added specific error codes: `DRIVE_PERMISSION_DENIED`, `STORAGE_FOLDER_UNAVAILABLE`, `INVALID_IMAGE_FORMAT`, `FILE_TOO_LARGE`, `BASE64_DECODE_FAILED`, `STORAGE_WRITE_FAILED`, `STORAGE_VERIFICATION_FAILED`, `QRIS_NOT_CONFIGURED`.
  - Added read-back verification (`getSize() === bytes.length && getMimeType() === mimeType`), automatic orphan file trashing on failure, duplicate upload suppression (`mime + ':' + sha256`), and preservation of previous QRIS metadata on failure.
  - Added zero-parameter owner-only `runChickurollStorageDiagnostics()` (and `_` alias) guarded by `assertEditorOrOwner_()`.
- **`src/Admin.html`**:
  - Added pre-upload file validation, metadata display, local image preview, upload state badge (`IDLE`, `FILE_SELECTED`, `UPLOADING`, `VERIFYING`, `SUCCESS`, `ERROR`, `TIMEOUT`), single inline error banner (no redundant double error toasts), file preservation on failure, and disabled `#qris-enabled-chk` when no valid QRIS image exists on the server.

## 4. Automated Test & Self-Healing Results
- `npm run check`: **PASS**
- `npm test` (`tests/app.test.js`): **17/17 PASS** (`550.5942 ms`), including Suite 15 testing anonymous upload rejection, `QRIS_NOT_CONFIGURED`, `FILE_TOO_LARGE`, `DRIVE_PERMISSION_DENIED`, `STORAGE_FOLDER_UNAVAILABLE`, duplicate upload deduplication, read-back verification failure + orphan trashing + previous QRIS preservation, and `runChickurollStorageDiagnostics()`.
- `npm run test:browser` (`tests/browser.test.js`): **PASS** (`10,643.8609 ms`, Chrome headless).
- **Self-Healing Fix**: In `adminUploadQrisImage`, moved `mimeType` validation before deduplication hash check after `badMime` (`image/gif` with valid PNG bytes) initially hit the deduplication shortcut. Retest PASS (17/17).

## 5. Remaining Blockers & Owner Actions
- **Cloud Storage Verification**: Mocked tests PASS, but live Google Drive storage requires the owner to push via `clasp push` (confirm `y` if manifest prompt appears) and run **`runChickurollStorageDiagnostics`** in the Apps Script Editor to approve/verify `drive.file` OAuth consent.

## 6. Final Status
`M7_R2_LOCAL_PASS_PENDING_CLOUD_AUTHORIZATION`
