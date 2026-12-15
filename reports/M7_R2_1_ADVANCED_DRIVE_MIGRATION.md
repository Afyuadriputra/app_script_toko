# M7-R2.1 Report — Advanced Drive API Migration & Live Storage Recovery

## 1. Actual Cloud Failure Evidence
Owner-executed `runChickurollStorageDiagnostics()` on M7-R2 returned:
- `overallStorageStatus`: `FAIL`
- `failureStage`: `FOLDER_ACCESS`
- `sanitizedRootCause`: `STORAGE_FOLDER_UNAVAILABLE: Folder penyimpanan gambar tidak dapat diakses.` (`durationMs: 53`)

## 2. OAuth Compatibility Analysis
- `DriveApp` (legacy Apps Script service) is incompatible with `https://www.googleapis.com/auth/drive.file` for `createFolder` / folder access in the cloud runtime.
- **Advanced Drive Service (`Drive` v3)** (`Drive.Files.create`, `Drive.Files.get`, `Drive.Files.update`) is officially compatible with least-privilege `https://www.googleapis.com/auth/drive.file`, allowing the app to create and manage its own asset folders and files without requesting full `drive` scope.

## 3. Advanced Drive v3 Migration Details
- **`src/appsscript.json`**: Added `enabledAdvancedServices` for `userSymbol: "Drive"`, `version: "v3"`, `serviceId: "drive"`, preserving `Asia/Jakarta`, `V8`, and all 4 least-privilege OAuth scopes.
- **`src/Code.js`**:
  - Removed all `DriveApp` calls and migrated to `Drive.Files.*` (`storageEnsureDriveV3_`, `storageGetOrCreateAssetFolder_`, `storageSaveVerifiedImage_`, `storageTrashFileSafe_`).
  - Added binary SHA-256 integrity verification (`sha256BytesHex_`) before upload and after authorized media read-back (`storageReadDriveMediaBytes_` via `https://www.googleapis.com/drive/v3/files/{id}?alt=media` with `ScriptApp.getOAuthToken()`).
  - Non-destructive folder recovery: if a stored folder ID is missing, trashed, or lacks `canAddChildren`, a new app-managed folder is created and verified before persisting its ID, without deleting existing folders or assets.
  - Controlled image delivery: QRIS (`asset://qris/<fileId>`) and active product images (`asset://product/<fileId>`) are served as `data:<mime>;base64,...` via `getPublicConfig()`, `getPublicCatalog()`, `getPublicProductDetail()`, and `getPublicAssetImage()`. Arbitrary file IDs are rejected with `FORBIDDEN`.
  - Upgraded `runChickurollStorageDiagnostics()` to test all 11 stages across both `CHICKUROLL_QRIS_ASSETS` and `CHICKUROLL_PRODUCT_ASSETS`.
- **`src/Sales.js`**: Updated `salesValidateImageUrl_()` to accept `asset://product/<id>` in addition to `http(s)://`.
- **`src/Admin.html`**: Added `ADVANCED_DRIVE_UNAVAILABLE`, `FOLDER_CREATION_FAILED`, and `INTEGRITY_VERIFICATION_FAILED` error mappings and `asset://` badge handling.

## 4. Automated & Browser Test Results
- `npm run check`: **PASS** (`Syntax check PASS`)
- `npm test` (`tests/app.test.js`): **18/18 PASS** (`653.7991 ms`), including Suite 16 (missing `Drive` service, SHA-256 mismatch + orphan cleanup, inaccessible folder recovery, controlled asset delivery, arbitrary file rejection).
- `npm run test:browser` (`tests/browser.test.js`): **PASS** (`10,480.9035 ms`).
- **Live Cloud Diagnostic Evidence**: Pending owner `clasp push` (with `y` to update `appsscript.json`) and execution of `runChickurollStorageDiagnostics()` in Apps Script Editor.

## 5. Remaining Blockers & Owner Actions
1. Run `clasp push` in `D:\Kuliah\joki\radit\web app script` and type `y` to overwrite `appsscript.json` (enables Advanced Drive Service v3 on the cloud project).
2. In Apps Script Editor, run **`runChickurollStorageDiagnostics`** in `Code.js` and verify `overallStorageStatus === "STORAGE_DIAGNOSTIC_PASS"`.
3. Note: `UrlFetchApp.fetch` to `googleapis.com/drive/v3/files/...` uses the existing `script.external_request` + `drive.file` scopes already present in `appsscript.json`.

## 6. Final Status
`M7_R2_1_LOCAL_PASS_PENDING_CLOUD_DIAGNOSTICS`
