/**
 * =====================================================
 * CHICKUROLL SMART SALES SYSTEM
 * =====================================================
 * Module  : Web Entry Point, Config, Auth & Public RPC
 * Version : 2.0.0
 * Phase   : M1-M6 - Complete Backend Entry & Security
 * =====================================================
 */

var AUTH_MAX_FAIL_ATTEMPTS_ = 5;
var AUTH_LOCKOUT_SECONDS_ = 300;
var AUTH_SESSION_TTL_SECONDS_ = 3600;
var QRIS_MAX_IMAGE_BYTES_ = 2 * 1024 * 1024; // 2 MB

/**
 * Print execution header in Apps Script logs.
 * @param {string} title
 */
function chickurollHeader_(title) {
  console.log('========================================');
  console.log(title);
  console.log('========================================');
}

/**
 * Validate and return core application configuration from Script Properties.
 * Never returns secret tokens or credentials.
 * @return {Object}
 */
function chickurollConfig_() {
  var props = PropertiesService.getScriptProperties();
  var required = ['APP_NAME', 'APP_ENV', 'SPREADSHEET_ID', 'TIMEZONE'];
  var config = {};

  for (var i = 0; i < required.length; i++) {
    var key = required[i];
    var value = String(props.getProperty(key) || '').trim();
    if (!value) {
      throw new Error('Missing property: ' + key);
    }
    config[key] = value;
  }

  if (!/^[A-Za-z0-9_-]+$/.test(config.SPREADSHEET_ID)) {
    throw new Error('Invalid SPREADSHEET_ID format.');
  }

  config.ORDER_EXPIRATION_MINUTES = String(props.getProperty('ORDER_EXPIRATION_MINUTES') || '30').trim();
  config.LOW_STOCK_THRESHOLD = String(props.getProperty('LOW_STOCK_THRESHOLD') || '5').trim();
  config.QRIS_IMAGE_URL = String(props.getProperty('QRIS_IMAGE_URL') || '').trim();
  config.QRIS_ENABLED = String(props.getProperty('QRIS_ENABLED') || 'true').trim().toLowerCase();
  config.QRIS_MERCHANT_NAME = String(props.getProperty('QRIS_MERCHANT_NAME') || '').trim();
  config.QRIS_INSTRUCTIONS = String(
    props.getProperty('QRIS_INSTRUCTIONS') ||
    'Scan QRIS dan bayar sesuai nominal tagihan, lalu kirim konfirmasi pembayaran.'
  ).trim();
  config.QRIS_VERSION = String(props.getProperty('QRIS_VERSION') || '0').trim();
  config.ADMIN_WEB_AUTH_ENABLED = String(props.getProperty('ADMIN_WEB_AUTH_ENABLED') || 'false').trim().toLowerCase();
  config.ADMIN_USERNAME = String(props.getProperty('ADMIN_USERNAME') || '').trim();
  config.ADMIN_ROLE = String(props.getProperty('ADMIN_ROLE') || 'SUPER_ADMIN').trim();
  config.ADMIN_PASSWORD_CHANGE_REQUIRED = String(props.getProperty('ADMIN_PASSWORD_CHANGE_REQUIRED') || 'false').trim().toLowerCase();
  config.STORE_NAME = String(props.getProperty('STORE_NAME') || 'CHICKUROLL').trim();
  config.STORE_DESCRIPTION = String(props.getProperty('STORE_DESCRIPTION') || '').trim();
  config.STORE_LOGO_URL = String(props.getProperty('STORE_LOGO_URL') || '').trim();
  config.STORE_CONTACT = String(props.getProperty('STORE_CONTACT') || '').trim();
  config.STORE_ADDRESS = String(props.getProperty('STORE_ADDRESS') || '').trim();
  config.STORE_OPEN_HOURS = String(props.getProperty('STORE_OPEN_HOURS') || '').trim();
  config.STORE_CLOSE_HOURS = String(props.getProperty('STORE_CLOSE_HOURS') || '').trim();
  config.STORE_IS_OPEN = String(props.getProperty('STORE_IS_OPEN') || 'true').trim().toLowerCase();
  config.STORE_CURRENCY = String(props.getProperty('STORE_CURRENCY') || 'IDR').trim();

  return config;
}

/**
 * Constant-time string comparison to prevent timing side-channels on tokens/hashes.
 * @param {string} a
 * @param {string} b
 * @return {boolean}
 */
function constantTimeEquals_(a, b) {
  var sa = String(a || '');
  var sb = String(b || '');
  if (!sa || sa.length !== sb.length) {
    return false;
  }
  var diff = 0;
  for (var i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Compute lowercase hex SHA-256 digest using Apps Script Utilities.
 * @param {string} input
 * @return {string}
 */
function sha256Hex_(input) {
  var raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(input || ''));
  var hex = [];
  for (var i = 0; i < raw.length; i++) {
    var byte = (raw[i] < 0 ? raw[i] + 256 : raw[i]).toString(16);
    hex.push(byte.length === 1 ? '0' + byte : byte);
  }
  return hex.join('');
}

/**
 * Key-stretched salted SHA-256 hash for administrator token verification.
 * @param {string} secret
 * @param {string} salt
 * @param {number=} iterations
 * @return {string}
 */
function saltedHash_(secret, salt, iterations) {
  var rounds = iterations || 100;
  var acc = String(salt || '') + ':' + String(secret || '');
  for (var i = 0; i < rounds; i++) {
    acc = sha256Hex_(acc + ':' + salt);
  }
  return acc;
}

/**
 * Recursively convert Date objects to ISO strings for google.script.run compatibility.
 * @param {*} value
 * @return {*}
 */
function serializeForClient_(value) {
  if (value === null || value === undefined) {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map(serializeForClient_);
  }
  if (typeof value === 'object') {
    var out = {};
    var keys = Object.keys(value);
    for (var i = 0; i < keys.length; i++) {
      out[keys[i]] = serializeForClient_(value[keys[i]]);
    }
    return out;
  }
  return value;
}

/**
 * Standard success response envelope.
 * @param {*} data
 * @param {string=} message
 * @return {Object}
 */
function apiSuccess_(data, message) {
  return {
    success: true,
    data: serializeForClient_(data !== undefined ? data : {}),
    message: message || 'Operation successful'
  };
}

/**
 * Standard sanitized error response envelope.
 * @param {string} code
 * @param {string} message
 * @return {Object}
 */
function apiError_(code, message) {
  return {
    success: false,
    error: {
      code: code || 'INTERNAL_ERROR',
      message: message || 'An unexpected error occurred.'
    }
  };
}

/**
 * Execute an RPC handler and map domain/unexpected errors to the standard contract.
 * @param {Function} fn
 * @param {string=} successMessage
 * @return {Object}
 */
function handleRpc_(fn, successMessage) {
  try {
    var result = fn();
    return apiSuccess_(result, successMessage);
  } catch (err) {
    if (err && err.isSalesError) {
      return apiError_(err.code, err.message);
    }
    dbLog_('ERROR', 'Code', 'RPC_EXCEPTION', '', err && err.message ? err.message : 'Unknown error');
    return apiError_('INTERNAL_ERROR', 'Operation could not be completed.');
  }
}

/**
 * Guard owner-only editor/trigger functions against anonymous web invocation via google.script.run.
 */
function assertEditorOrOwner_() {
  var effective = '';
  var active = '';
  try {
    effective = String(Session.getEffectiveUser().getEmail() || '').trim().toLowerCase();
    active = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  } catch (ignore) {}
  if (effective && active !== effective) {
    throw new Error('Forbidden: owner-only Apps Script Editor execution required.');
  }
}

/* =====================================================
 * ADMINISTRATOR AUTHENTICATION & SESSIONS (DEFAULT DENY)
 * ===================================================== */

function authGetSessionStore_() {
  var props = PropertiesService.getScriptProperties();
  var raw = String(props.getProperty('ADMIN_SESSIONS_JSON') || '{}');
  try {
    var parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e) {
    return {};
  }
}

function authSaveSessionStore_(store) {
  var now = Date.now();
  var cleaned = {};
  var keys = Object.keys(store || {});
  for (var i = 0; i < keys.length; i++) {
    var entry = store[keys[i]];
    if (entry && entry.expiresAt > now) {
      cleaned[keys[i]] = entry;
    }
  }
  PropertiesService.getScriptProperties().setProperty('ADMIN_SESSIONS_JSON', JSON.stringify(cleaned));
}

function authCheckRateLimit_() {
  var props = PropertiesService.getScriptProperties();
  var raw = String(props.getProperty('ADMIN_AUTH_RATE_LIMIT') || '');
  if (!raw) return { blocked: false, count: 0 };
  try {
    var data = JSON.parse(raw);
    var now = Date.now();
    if (data.resetAt && now > data.resetAt) {
      props.setProperty('ADMIN_AUTH_RATE_LIMIT', JSON.stringify({ count: 0, resetAt: now + AUTH_LOCKOUT_SECONDS_ * 1000 }));
      return { blocked: false, count: 0 };
    }
    if ((data.count || 0) >= AUTH_MAX_FAIL_ATTEMPTS_) {
      return { blocked: true, count: data.count, resetAt: data.resetAt };
    }
    return { blocked: false, count: data.count || 0 };
  } catch (e) {
    return { blocked: false, count: 0 };
  }
}

function authRecordFailure_() {
  var props = PropertiesService.getScriptProperties();
  var now = Date.now();
  var current = authCheckRateLimit_();
  var nextCount = (current.count || 0) + 1;
  props.setProperty('ADMIN_AUTH_RATE_LIMIT', JSON.stringify({
    count: nextCount,
    resetAt: now + AUTH_LOCKOUT_SECONDS_ * 1000
  }));
}

function authClearFailures_() {
  PropertiesService.getScriptProperties().setProperty('ADMIN_AUTH_RATE_LIMIT', '');
}

function authVerifyAdminSecret_(providedToken) {
  var props = PropertiesService.getScriptProperties();
  var expectedHash = String(props.getProperty('ADMIN_ACCESS_TOKEN_HASH') || '').trim().toLowerCase();
  var salt = String(props.getProperty('ADMIN_TOKEN_SALT') || '').trim();
  if (!expectedHash || !providedToken) {
    return false;
  }
  if (salt) {
    return constantTimeEquals_(saltedHash_(providedToken, salt), expectedHash);
  }
  // Backward-compatible SHA-256 check only for high-entropy tokens (>= 12 chars)
  if (String(providedToken).length < 12) {
    return false;
  }
  return constantTimeEquals_(sha256Hex_(providedToken), expectedHash);
}

function authValidatePasswordStrength_(password) {
  var pw = String(password || '');
  if (pw.length < 8) {
    throw SalesError_('VALIDATION_ERROR', 'Password must be at least 8 characters.');
  }
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) {
    throw SalesError_('VALIDATION_ERROR', 'Password must contain both letters and numbers.');
  }
  return pw;
}

/**
 * Owner-only internal account provisioning helper.
 * Never overwrites an existing account unless forceReset is explicitly true.
 * @param {string} username
 * @param {string} password
 * @param {Object=} options
 * @return {Object}
 */
function provisionAdminAccount_(username, password, options) {
  var opts = options || {};
  var props = PropertiesService.getScriptProperties();
  var existingHash = String(props.getProperty('ADMIN_ACCESS_TOKEN_HASH') || '').trim();

  if (existingHash && !opts.forceReset) {
    return {
      provisioned: false,
      alreadyConfigured: true,
      username: String(props.getProperty('ADMIN_USERNAME') || 'admin'),
      role: String(props.getProperty('ADMIN_ROLE') || 'SUPER_ADMIN')
    };
  }

  var uname = String(username || 'admin').trim().toLowerCase();
  if (!/^[a-z0-9_.-]{3,32}$/.test(uname)) {
    throw SalesError_('VALIDATION_ERROR', 'Invalid admin username format.');
  }
  authValidatePasswordStrength_(password);

  var salt = Utilities.getUuid().replace(/-/g, '');
  var hash = saltedHash_(password, salt);

  props.setProperties({
    ADMIN_USERNAME: uname,
    ADMIN_ROLE: String(opts.role || 'SUPER_ADMIN'),
    ADMIN_TOKEN_SALT: salt,
    ADMIN_ACCESS_TOKEN_HASH: hash,
    ADMIN_PASSWORD_CHANGE_REQUIRED: opts.requirePasswordChange !== false ? 'true' : 'false',
    ADMIN_WEB_AUTH_ENABLED: 'true',
    ADMIN_SESSIONS_JSON: '{}'
  });

  dbLog_('INFO', 'Auth', 'ADMIN_PROVISIONED', uname, 'Administrator account provisioned');
  return {
    provisioned: true,
    alreadyConfigured: false,
    username: uname,
    role: String(opts.role || 'SUPER_ADMIN'),
    passwordChangeRequired: opts.requirePasswordChange !== false
  };
}

/**
 * Verify administrator authorization on the server.
 * Supports:
 * 1) Short-lived opaque sessionToken issued by adminLogin()
 * 2) Verified Google Workspace email in ADMIN_EMAILS
 * 3) Direct high-entropy adminToken (when ADMIN_WEB_AUTH_ENABLED=true)
 * Default deny if ADMIN_WEB_AUTH_ENABLED !== 'true'.
 * @param {Object=} authContext
 * @return {Object}
 */
function authorizeAdmin_(authContext) {
  var props = PropertiesService.getScriptProperties();
  var webAuthEnabled = String(props.getProperty('ADMIN_WEB_AUTH_ENABLED') || 'false').trim().toLowerCase();

  if (webAuthEnabled !== 'true') {
    return {
      authorized: false,
      code: 'UNAUTHORIZED',
      message: 'Administrator web authentication is disabled until configured.'
    };
  }

  var credVersion = String(props.getProperty('ADMIN_ACCESS_TOKEN_HASH') || '').slice(0, 12);

  // 1. Check short-lived opaque session token
  var sessionToken = authContext && authContext.sessionToken ? String(authContext.sessionToken).trim() : '';
  if (sessionToken) {
    var sessions = authGetSessionStore_();
    var sessHash = sha256Hex_(sessionToken);
    var sess = sessions[sessHash];
    if (sess && sess.expiresAt > Date.now() && sess.credVersion === credVersion) {
      return { authorized: true, actor: sess.actor, sessionToken: sessionToken };
    }
    return {
      authorized: false,
      code: 'UNAUTHORIZED',
      message: 'Administrator session expired or invalid.'
    };
  }

  // 2. Check Google Workspace active user email if available and whitelisted
  var activeEmail = '';
  try {
    activeEmail = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  } catch (ignore) {
    activeEmail = '';
  }

  var adminEmailsRaw = String(props.getProperty('ADMIN_EMAILS') || '').trim();
  if (activeEmail && adminEmailsRaw) {
    var allowedEmails = adminEmailsRaw.split(',').map(function (e) {
      return e.trim().toLowerCase();
    }).filter(Boolean);
    if (allowedEmails.indexOf(activeEmail) !== -1) {
      return { authorized: true, actor: activeEmail };
    }
  }

  // 3. Direct username/password or adminToken check (rate-limited)
  var providedPassword = authContext && authContext.password ? String(authContext.password) : '';
  var providedUsername = authContext && authContext.username ? String(authContext.username).trim().toLowerCase() : '';
  var providedToken = authContext && authContext.adminToken ? String(authContext.adminToken).trim() : '';
  var secretToCheck = providedPassword || providedToken;

  if (secretToCheck) {
    var rl = authCheckRateLimit_();
    if (rl.blocked) {
      return {
        authorized: false,
        code: 'RATE_LIMITED',
        message: 'Too many failed authentication attempts. Please wait and try again.'
      };
    }

    var expectedUsername = String(props.getProperty('ADMIN_USERNAME') || '').trim().toLowerCase();
    if (providedPassword && expectedUsername && !constantTimeEquals_(providedUsername, expectedUsername)) {
      authRecordFailure_();
      dbLog_('WARN', 'Auth', 'ADMIN_AUTH_DENIED', '', 'Invalid administrator username');
      return {
        authorized: false,
        code: 'FORBIDDEN',
        message: 'Invalid username or password.'
      };
    }

    if (authVerifyAdminSecret_(secretToCheck)) {
      authClearFailures_();
      return {
        authorized: true,
        actor: activeEmail || expectedUsername || 'admin-token',
        username: expectedUsername || 'admin',
        role: String(props.getProperty('ADMIN_ROLE') || 'SUPER_ADMIN')
      };
    }
    authRecordFailure_();
  }

  dbLog_('WARN', 'Auth', 'ADMIN_AUTH_DENIED', '', 'Unauthorized admin access attempt');
  return {
    authorized: false,
    code: 'FORBIDDEN',
    message: 'Administrator authorization failed.'
  };
}

/**
 * Issue a short-lived opaque session token after verifying credentials.
 * @param {Object} authContext
 * @return {Object}
 */
function adminLogin(authContext) {
  return handleRpc_(function () {
    var props = PropertiesService.getScriptProperties();
    var webAuthEnabled = String(props.getProperty('ADMIN_WEB_AUTH_ENABLED') || 'false').trim().toLowerCase();
    if (webAuthEnabled !== 'true') {
      throw SalesError_('UNAUTHORIZED', 'Administrator web authentication is disabled until configured.');
    }

    var rl = authCheckRateLimit_();
    if (rl.blocked) {
      throw SalesError_('RATE_LIMITED', 'Too many failed login attempts. Try again later.');
    }

    var auth = authorizeAdmin_(authContext);
    if (!auth.authorized) {
      throw SalesError_(auth.code || 'FORBIDDEN', auth.message || 'Authentication failed.');
    }

    var rawSessionToken = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 16);
    var sessHash = sha256Hex_(rawSessionToken);
    var expiresAt = Date.now() + AUTH_SESSION_TTL_SECONDS_ * 1000;
    var credVersion = String(props.getProperty('ADMIN_ACCESS_TOKEN_HASH') || '').slice(0, 12);

    var store = authGetSessionStore_();
    store[sessHash] = {
      actor: auth.actor,
      expiresAt: expiresAt,
      credVersion: credVersion
    };
    authSaveSessionStore_(store);
    dbLog_('INFO', 'Auth', 'ADMIN_LOGIN', '', 'Session issued for ' + auth.actor);

    return {
      authenticated: true,
      actor: auth.actor,
      username: auth.username || String(props.getProperty('ADMIN_USERNAME') || 'admin'),
      role: auth.role || String(props.getProperty('ADMIN_ROLE') || 'SUPER_ADMIN'),
      passwordChangeRequired: String(props.getProperty('ADMIN_PASSWORD_CHANGE_REQUIRED') || 'false').toLowerCase() === 'true',
      sessionToken: rawSessionToken,
      expiresAt: new Date(expiresAt).toISOString()
    };
  }, 'Administrator authenticated');
}

/**
 * Change administrator password and invalidate all active sessions.
 * @param {Object} authContext
 * @param {Object} payload
 * @return {Object}
 */
function adminChangePassword(authContext, payload) {
  return handleAdminRpc_(authContext, function (actor) {
    var data = payload || {};
    var currentPw = String(data.currentPassword || '');
    var newPw = String(data.newPassword || '');

    if (!currentPw || !authVerifyAdminSecret_(currentPw)) {
      throw SalesError_('FORBIDDEN', 'Current password is incorrect.');
    }
    if (currentPw === newPw) {
      throw SalesError_('VALIDATION_ERROR', 'New password must differ from current password.');
    }
    authValidatePasswordStrength_(newPw);

    var newSalt = Utilities.getUuid().replace(/-/g, '');
    var newHash = saltedHash_(newPw, newSalt);
    var props = PropertiesService.getScriptProperties();

    props.setProperties({
      ADMIN_TOKEN_SALT: newSalt,
      ADMIN_ACCESS_TOKEN_HASH: newHash,
      ADMIN_PASSWORD_CHANGE_REQUIRED: 'false',
      ADMIN_SESSIONS_JSON: '{}'
    });

    dbLog_('INFO', 'Auth', 'ADMIN_PASSWORD_CHANGED', actor, 'Password changed and all sessions invalidated');
    return {
      passwordChanged: true,
      reauthRequired: true
    };
  }, 'Password changed successfully');
}

/**
 * Invalidate an active administrator session token.
 * @param {Object} authContext
 * @return {Object}
 */
function adminLogout(authContext) {
  return handleRpc_(function () {
    var sessionToken = authContext && authContext.sessionToken ? String(authContext.sessionToken).trim() : '';
    if (sessionToken) {
      var store = authGetSessionStore_();
      var sessHash = sha256Hex_(sessionToken);
      if (store[sessHash]) {
        delete store[sessHash];
        authSaveSessionStore_(store);
      }
    }
    return { loggedOut: true };
  }, 'Logged out');
}

/**
 * Execute a protected administrator RPC after server-side authorization.
 * @param {Object} authContext
 * @param {Function} fn
 * @param {string=} successMessage
 * @return {Object}
 */
function handleAdminRpc_(authContext, fn, successMessage) {
  var auth = authorizeAdmin_(authContext);
  if (!auth.authorized) {
    return apiError_(auth.code || 'UNAUTHORIZED', auth.message || 'Unauthorized');
  }
  return handleRpc_(function () {
    return fn(auth.actor);
  }, successMessage);
}

/* =====================================================
 * WEB APP ENTRY POINT
 * ===================================================== */

/**
 * HTTP GET entry point. Routes strictly via whitelist (no arbitrary file inclusion).
 * @param {Object=} e
 * @return {GoogleAppsScript.HTML.HtmlOutput}
 */
function doGet(e) {
  var page = (e && e.parameter && e.parameter.page) ? String(e.parameter.page).trim().toLowerCase() : 'index';
  var templateName = page === 'admin' ? 'Admin' : 'Index';
  var title = page === 'admin'
    ? 'CHICKUROLL Admin Dashboard'
    : 'CHICKUROLL Smart Sales';

  return HtmlService.createHtmlOutputFromFile(templateName)
    .setTitle(title)
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

/* =====================================================
 * QRIS IMAGE & SETTINGS MANAGEMENT (ADMIN)
 * ===================================================== */

/**
 * Validate PNG or JPEG magic bytes from decoded byte array.
 * @param {number[]} bytes
 * @param {string} mimeType
 * @return {boolean}
 */
function validateImageSignature_(bytes, mimeType) {
  if (!bytes || bytes.length < 3) return false;
  var b = bytes.map(function (x) { return x < 0 ? x + 256 : x; });
  if (mimeType === 'image/png') {
    if (b.length < 8) return false;
    return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47 &&
           b[4] === 0x0D && b[5] === 0x0A && b[6] === 0x1A && b[7] === 0x0A;
  }
  if (mimeType === 'image/jpeg') {
    return b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF;
  }
  return false;
}

function storageEnsureDriveV3_() {
  if (typeof Drive === 'undefined' || !Drive || !Drive.Files || typeof Drive.Files.create !== 'function') {
    throw SalesError_('ADVANCED_DRIVE_UNAVAILABLE', 'Advanced Drive Service (v3) belum aktif pada proyek Apps Script.');
  }
}

function sha256BytesHex_(bytes) {
  var raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes);
  var hex = [];
  for (var i = 0; i < raw.length; i++) {
    var byte = (raw[i] < 0 ? raw[i] + 256 : raw[i]).toString(16);
    hex.push(byte.length === 1 ? '0' + byte : byte);
  }
  return hex.join('');
}

function storageIsPermissionError_(err) {
  var msg = String(err && err.message ? err.message : err || '').toLowerCase();
  return msg.indexOf('permission') !== -1 ||
    msg.indexOf('authorization') !== -1 ||
    msg.indexOf('access denied') !== -1 ||
    msg.indexOf('insufficient') !== -1 ||
    msg.indexOf('403') !== -1 ||
    msg.indexOf('401') !== -1 ||
    msg.indexOf('oauth') !== -1 ||
    msg.indexOf('required scope') !== -1;
}

function storageSanitizeApiError_(err) {
  return String(err && err.message ? err.message : err || 'Unknown Drive API error')
    .replace(/ya29\.[A-Za-z0-9._-]+/g, '[REDACTED_TOKEN]')
    .slice(0, 180);
}

function storageTrashFileSafe_(fileId) {
  if (!fileId) return false;
  try {
    storageEnsureDriveV3_();
    Drive.Files.update({ trashed: true }, fileId);
    return true;
  } catch (ignore) {
    return false;
  }
}

/**
 * Retrieve raw file bytes via authorized Drive v3 media endpoint.
 * Never exposes OAuth access token to frontend.
 * @param {string} fileId
 * @return {number[]}
 */
function storageReadDriveMediaBytes_(fileId) {
  storageEnsureDriveV3_();
  var token = ScriptApp.getOAuthToken();
  var url = 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fileId) + '?alt=media';
  var res = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: { Authorization: 'Bearer ' + token },
    muteHttpExceptions: true
  });
  var code = res.getResponseCode();
  if (code === 401 || code === 403) {
    throw SalesError_('DRIVE_PERMISSION_DENIED', 'Aplikasi belum memiliki izin membaca gambar dari Google Drive (HTTP ' + code + ').');
  }
  if (code !== 200) {
    throw SalesError_('STORAGE_VERIFICATION_FAILED', 'Gagal membaca ulang file dari Google Drive (HTTP ' + code + ').');
  }
  return res.getContent();
}

/**
 * Get or create an app-managed folder using Advanced Drive Service v3 (compatible with drive.file).
 * Never deletes existing folders; verifies folder MIME, non-trashed state, and canAddChildren.
 * @param {string} folderPropKey
 * @param {string} folderName
 * @return {Object} Drive v3 folder metadata
 */
function storageGetOrCreateAssetFolder_(folderPropKey, folderName) {
  storageEnsureDriveV3_();
  var props = PropertiesService.getScriptProperties();
  var savedId = String(props.getProperty(folderPropKey) || '').trim();

  if (savedId) {
    try {
      var existing = Drive.Files.get(savedId, {
        fields: 'id,name,mimeType,trashed,capabilities(canAddChildren)'
      });
      var validFolder = Boolean(
        existing &&
        existing.id === savedId &&
        existing.mimeType === 'application/vnd.google-apps.folder' &&
        !existing.trashed &&
        (!existing.capabilities || existing.capabilities.canAddChildren !== false)
      );
      if (validFolder) {
        return existing;
      }
    } catch (err) {
      if (storageIsPermissionError_(err)) {
        throw SalesError_('DRIVE_PERMISSION_DENIED', 'Aplikasi belum memiliki izin mengakses folder Google Drive.');
      }
      // Folder missing/404/inaccessible; preserve old assets and create a fresh app-managed folder below
    }
  }

  try {
    var created = Drive.Files.create({
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder'
    });
    if (!created || !created.id) {
      throw SalesError_('FOLDER_CREATION_FAILED', 'Folder aset tidak berhasil dibuat.');
    }
    var verified = Drive.Files.get(created.id, {
      fields: 'id,name,mimeType,trashed,capabilities(canAddChildren)'
    });
    if (!verified || verified.id !== created.id || verified.trashed) {
      throw SalesError_('STORAGE_FOLDER_UNAVAILABLE', 'Folder penyimpanan gambar tidak dapat diakses setelah dibuat.');
    }
    props.setProperty(folderPropKey, verified.id);
    return verified;
  } catch (err2) {
    if (err2 && err2.isSalesError) throw err2;
    if (storageIsPermissionError_(err2)) {
      throw SalesError_('DRIVE_PERMISSION_DENIED', 'Aplikasi belum memiliki izin membuat folder di Google Drive.');
    }
    throw SalesError_('FOLDER_CREATION_FAILED', 'Folder penyimpanan gambar gagal dibuat: ' + storageSanitizeApiError_(err2));
  }
}

/**
 * Shared verified image upload pipeline using Advanced Drive Service v3:
 * Validate -> Decode Base64 -> Magic bytes -> SHA-256 -> Resolve folder -> Upload ->
 * Metadata read-back -> Binary media read-back -> SHA-256 verify -> Return.
 * Cleans up orphan file on any post-create failure.
 * @param {Object} opts
 * @return {Object}
 */
function storageSaveVerifiedImage_(opts) {
  storageEnsureDriveV3_();
  var mimeType = String(opts.mimeType || '').trim().toLowerCase();
  var base64Data = String(opts.base64Data || '').trim();
  var folderPropKey = opts.folderPropKey;
  var folderName = opts.folderName;
  var filePrefix = opts.filePrefix || 'img';
  var assetKind = opts.assetKind || 'product';

  if (mimeType !== 'image/png' && mimeType !== 'image/jpeg') {
    throw SalesError_('INVALID_IMAGE_FORMAT', 'Gunakan gambar PNG atau JPEG yang valid.');
  }
  if (!base64Data) {
    throw SalesError_('BASE64_DECODE_FAILED', 'Gambar tidak dapat dibaca. Silakan pilih ulang file.');
  }

  var cleanB64 = base64Data.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '');
  var bytes;
  try {
    bytes = Utilities.base64Decode(cleanB64);
  } catch (decErr) {
    throw SalesError_('BASE64_DECODE_FAILED', 'Gambar tidak dapat dibaca. Silakan pilih ulang file.');
  }

  if (!bytes || bytes.length === 0) {
    throw SalesError_('BASE64_DECODE_FAILED', 'Gambar tidak dapat dibaca. Silakan pilih ulang file.');
  }
  if (bytes.length > QRIS_MAX_IMAGE_BYTES_) {
    throw SalesError_('FILE_TOO_LARGE', 'Ukuran gambar melebihi batas 2 MB.');
  }
  if (!validateImageSignature_(bytes, mimeType)) {
    throw SalesError_('INVALID_IMAGE_FORMAT', 'Gunakan gambar PNG atau JPEG yang valid.');
  }

  var expectedSha256 = sha256BytesHex_(bytes);
  var folder = storageGetOrCreateAssetFolder_(folderPropKey, folderName);
  var ext = mimeType === 'image/png' ? 'png' : 'jpg';
  var uniqueSuffix = Utilities.getUuid().replace(/-/g, '').slice(0, 8);
  var safeFileName = filePrefix + '_' + Date.now() + '_' + uniqueSuffix + '.' + ext;

  var createdFile = null;
  try {
    var blob = Utilities.newBlob(bytes, mimeType, safeFileName);
    createdFile = Drive.Files.create(
      { name: safeFileName, mimeType: mimeType, parents: [folder.id] },
      blob,
      { fields: 'id,name,mimeType,size' }
    );
  } catch (writeErr) {
    if (storageIsPermissionError_(writeErr)) {
      throw SalesError_('DRIVE_PERMISSION_DENIED', 'Aplikasi belum memiliki izin menyimpan gambar ke Google Drive.');
    }
    throw SalesError_('STORAGE_WRITE_FAILED', 'Gambar belum berhasil disimpan ke Google Drive: ' + storageSanitizeApiError_(writeErr));
  }

  if (!createdFile || !createdFile.id) {
    throw SalesError_('STORAGE_WRITE_FAILED', 'Gambar belum berhasil disimpan ke Google Drive.');
  }

  var fileId = createdFile.id;
  try {
    var meta = Drive.Files.get(fileId, { fields: 'id,name,mimeType,size,trashed' });
    if (!meta || meta.trashed || Number(meta.size) !== bytes.length || meta.mimeType !== mimeType) {
      throw SalesError_('STORAGE_VERIFICATION_FAILED', 'Metadata gambar tersimpan tidak sesuai.');
    }

    var readBytes = storageReadDriveMediaBytes_(fileId);
    var actualSha256 = sha256BytesHex_(readBytes);
    if (actualSha256 !== expectedSha256) {
      throw SalesError_('INTEGRITY_VERIFICATION_FAILED', 'Verifikasi integritas SHA-256 gagal setelah upload.');
    }

    var assetRef = 'asset://' + assetKind + '/' + fileId;
    var previewDataUrl = 'data:' + mimeType + ';base64,' + cleanB64;
    return {
      fileId: fileId,
      imageUrl: assetRef,
      previewDataUrl: previewDataUrl,
      mimeType: mimeType,
      sizeBytes: bytes.length,
      sha256: expectedSha256
    };
  } catch (verErr) {
    storageTrashFileSafe_(fileId);
    if (verErr && verErr.isSalesError) throw verErr;
    if (storageIsPermissionError_(verErr)) {
      throw SalesError_('DRIVE_PERMISSION_DENIED', 'Aplikasi belum memiliki izin memverifikasi gambar di Google Drive.');
    }
    throw SalesError_('STORAGE_VERIFICATION_FAILED', 'Gambar tersimpan tetapi belum berhasil diverifikasi.');
  }
}

function isValidQrisRef_(val) {
  var s = String(val || '').trim();
  return /^asset:\/\/qris\/[A-Za-z0-9_-]{4,120}$/.test(s) || /^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(s);
}

function storageBuildDataUrl_(fileId) {
  storageEnsureDriveV3_();
  var meta = Drive.Files.get(fileId, { fields: 'id,mimeType,size,trashed' });
  if (!meta || meta.trashed || (meta.mimeType !== 'image/png' && meta.mimeType !== 'image/jpeg')) {
    throw SalesError_('NOT_FOUND', 'Asset image not available.');
  }
  var bytes = storageReadDriveMediaBytes_(fileId);
  return 'data:' + meta.mimeType + ';base64,' + Utilities.base64Encode(bytes);
}

function qrisGetHistory_() {
  var raw = String(PropertiesService.getScriptProperties().getProperty('QRIS_HISTORY_JSON') || '[]');
  try {
    var arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    return [];
  }
}

function adminGetQrisConfig(auth) {
  return handleAdminRpc_(auth, function () {
    var config = chickurollConfig_();
    var props = PropertiesService.getScriptProperties();
    var fileId = String(props.getProperty('QRIS_FILE_ID') || '').trim();
    var previewUrl = config.QRIS_IMAGE_URL;
    if (fileId && /^asset:\/\/qris\//.test(config.QRIS_IMAGE_URL)) {
      try { previewUrl = storageBuildDataUrl_(fileId); } catch (ignore) {}
    }
    return {
      qrisEnabled: config.QRIS_ENABLED === 'true',
      qrisImageUrl: previewUrl,
      qrisAssetRef: config.QRIS_IMAGE_URL,
      merchantName: config.QRIS_MERCHANT_NAME,
      instructions: config.QRIS_INSTRUCTIONS,
      version: parseInt(config.QRIS_VERSION, 10) || 0,
      historyCount: qrisGetHistory_().length
    };
  });
}

function adminUploadQrisImage(auth, payload) {
  return handleAdminRpc_(auth, function (actor) {
    var data = payload || {};
    var lock = LockService.getScriptLock();
    lock.waitLock(15000);
    var stored = null;

    try {
      var props = PropertiesService.getScriptProperties();
      var prevUrl = String(props.getProperty('QRIS_IMAGE_URL') || '');
      var prevVer = parseInt(props.getProperty('QRIS_VERSION') || '0', 10) || 0;

      var mime = String(data.mimeType || '').trim().toLowerCase();
      if (mime !== 'image/png' && mime !== 'image/jpeg') {
        throw SalesError_('INVALID_IMAGE_FORMAT', 'Gunakan gambar PNG atau JPEG yang valid.');
      }

      var cleanB64 = String(data.base64Data || '').replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '');
      var contentHash = cleanB64 ? sha256Hex_(mime + ':' + cleanB64).slice(0, 24) : '';
      var lastHash = String(props.getProperty('QRIS_LAST_IMAGE_HASH') || '');
      if (contentHash && lastHash && contentHash === lastHash && prevUrl) {
        return {
          qrisImageUrl: prevUrl,
          fileId: String(props.getProperty('QRIS_FILE_ID') || ''),
          version: prevVer,
          deduplicated: true
        };
      }

      stored = storageSaveVerifiedImage_({
        mimeType: data.mimeType,
        base64Data: data.base64Data,
        folderPropKey: 'QRIS_ASSETS_FOLDER_ID',
        folderName: 'CHICKUROLL_QRIS_ASSETS',
        filePrefix: 'qris_v' + (prevVer + 1),
        assetKind: 'qris'
      });

      var nextVer = prevVer + 1;
      var history = qrisGetHistory_();
      if (prevUrl) {
        history.push({
          version: prevVer,
          url: prevUrl,
          archivedAt: dbNowIso_()
        });
      }

      props.setProperties({
        QRIS_IMAGE_URL: stored.imageUrl,
        QRIS_FILE_ID: stored.fileId,
        QRIS_VERSION: String(nextVer),
        QRIS_LAST_IMAGE_HASH: contentHash,
        QRIS_HISTORY_JSON: JSON.stringify(history.slice(-20))
      });

      dbLog_('INFO', 'QRIS', 'QRIS_IMAGE_UPDATED', 'v' + nextVer, 'Uploaded verified QRIS (' + stored.sizeBytes + ' bytes) by ' + actor);

      return {
        qrisImageUrl: stored.previewDataUrl,
        qrisAssetRef: stored.imageUrl,
        fileId: stored.fileId,
        version: nextVer,
        sizeBytes: stored.sizeBytes,
        sha256: stored.sha256
      };
    } catch (err) {
      if (stored && stored.fileId) {
        storageTrashFileSafe_(stored.fileId);
      }
      if (err && err.isSalesError) throw err;
      throw SalesError_('STORAGE_WRITE_FAILED', 'Gambar belum berhasil disimpan ke Google Drive.');
    } finally {
      lock.releaseLock();
    }
  }, 'QRIS image uploaded');
}

function adminUpdateQrisSettings(auth, payload) {
  return handleAdminRpc_(auth, function (actor) {
    var data = payload || {};
    var props = PropertiesService.getScriptProperties();
    var updates = {};

    if (data.merchantName !== undefined) {
      updates.QRIS_MERCHANT_NAME = String(data.merchantName || '').trim().slice(0, 100);
    }
    if (data.instructions !== undefined) {
      updates.QRIS_INSTRUCTIONS = String(data.instructions || '').trim().slice(0, 400);
    }
    if (data.qrisEnabled !== undefined) {
      var wantEnable = Boolean(data.qrisEnabled);
      var currentUrl = String(props.getProperty('QRIS_IMAGE_URL') || '').trim();
      if (wantEnable && !isValidQrisRef_(currentUrl)) {
        throw SalesError_('QRIS_NOT_CONFIGURED', 'Unggah gambar QRIS yang valid sebelum mengaktifkan pembayaran.');
      }
      updates.QRIS_ENABLED = wantEnable ? 'true' : 'false';
    }

    if (Object.keys(updates).length > 0) {
      props.setProperties(updates);
      dbLog_('INFO', 'QRIS', 'QRIS_SETTINGS_UPDATED', '', 'Updated by ' + actor);
    }

    var config = chickurollConfig_();
    return {
      qrisEnabled: config.QRIS_ENABLED === 'true',
      qrisImageUrl: config.QRIS_IMAGE_URL,
      merchantName: config.QRIS_MERCHANT_NAME,
      instructions: config.QRIS_INSTRUCTIONS,
      version: parseInt(config.QRIS_VERSION, 10) || 0
    };
  }, 'QRIS settings updated');
}

/* =====================================================
 * PUBLIC CUSTOMER RPC ENDPOINTS
 * ===================================================== */

function getPublicConfig() {
  return handleRpc_(function () {
    var config = chickurollConfig_();
    var qrisUrl = config.QRIS_IMAGE_URL || '';
    var qrisValidUrl = isValidQrisRef_(qrisUrl);
    var qrisConfigured = qrisValidUrl && config.QRIS_ENABLED === 'true';
    var checkoutEnabled = config.APP_ENV === 'development'
      ? (config.QRIS_ENABLED !== 'false')
      : qrisConfigured;

    var resolvedQrisUrl = '';
    if (qrisConfigured) {
      if (/^asset:\/\/qris\//.test(qrisUrl)) {
        var fileId = String(PropertiesService.getScriptProperties().getProperty('QRIS_FILE_ID') || '').trim();
        if (fileId) {
          try { resolvedQrisUrl = storageBuildDataUrl_(fileId); } catch (ignore) { resolvedQrisUrl = ''; }
        }
      } else {
        resolvedQrisUrl = qrisUrl;
      }
    }

    return {
      appName: config.APP_NAME,
      storeName: config.STORE_NAME,
      storeDescription: config.STORE_DESCRIPTION,
      storeLogoUrl: config.STORE_LOGO_URL,
      storeContact: config.STORE_CONTACT,
      storeAddress: config.STORE_ADDRESS,
      storeOpenHours: config.STORE_OPEN_HOURS,
      storeCloseHours: config.STORE_CLOSE_HOURS,
      storeIsOpen: config.STORE_IS_OPEN === 'true',
      currency: config.STORE_CURRENCY,
      environment: config.APP_ENV,
      timezone: config.TIMEZONE,
      orderExpirationMinutes: parseInt(config.ORDER_EXPIRATION_MINUTES, 10) || 30,
      qrisConfigured: qrisConfigured,
      qrisImageUrl: resolvedQrisUrl,
      merchantName: config.QRIS_MERCHANT_NAME,
      qrisInstructions: config.QRIS_INSTRUCTIONS,
      checkoutEnabled: checkoutEnabled && config.STORE_IS_OPEN === 'true'
    };
  });
}

function getPublicAssetImage(assetKind, refId) {
  return handleRpc_(function () {
    var kind = String(assetKind || '').trim().toLowerCase();
    var id = String(refId || '').trim();
    if (kind === 'qris') {
      var config = chickurollConfig_();
      if (config.QRIS_ENABLED !== 'true' || !isValidQrisRef_(config.QRIS_IMAGE_URL)) {
        throw SalesError_('QRIS_NOT_CONFIGURED', 'QRIS tidak aktif.');
      }
      var qrisFileId = String(PropertiesService.getScriptProperties().getProperty('QRIS_FILE_ID') || '').trim();
      if (!qrisFileId) throw SalesError_('NOT_FOUND', 'Gambar QRIS tidak ditemukan.');
      return { dataUrl: storageBuildDataUrl_(qrisFileId) };
    }
    if (kind === 'product') {
      if (!id) throw SalesError_('VALIDATION_ERROR', 'product_id is required.');
      var prod = salesGetProductDetail(id, false);
      var m = /^asset:\/\/product\/([A-Za-z0-9_-]{4,120})$/.exec(String(prod.image_url || ''));
      if (!m) {
        return { dataUrl: prod.image_url || '' };
      }
      return { dataUrl: storageBuildDataUrl_(m[1]) };
    }
    throw SalesError_('FORBIDDEN', 'Akses aset ditolak.');
  });
}

function getPublicCatalog(params) {
  return handleRpc_(function () {
    var items = salesGetActiveProducts(params);
    for (var i = 0; i < items.length; i++) {
      var m = /^asset:\/\/product\/([A-Za-z0-9_-]{4,120})$/.exec(String(items[i].image_url || ''));
      if (m) {
        try { items[i].image_url = storageBuildDataUrl_(m[1]); } catch (ignore) { items[i].image_url = ''; }
      }
    }
    return items;
  });
}

function getPublicProductDetail(productId) {
  return handleRpc_(function () {
    var prod = salesGetProductDetail(productId, false);
    var m = /^asset:\/\/product\/([A-Za-z0-9_-]{4,120})$/.exec(String(prod.image_url || ''));
    if (m) {
      try { prod.image_url = storageBuildDataUrl_(m[1]); } catch (ignore) { prod.image_url = ''; }
    }
    return prod;
  });
}

function submitOrder(payload) {
  return handleRpc_(function () {
    var config = chickurollConfig_();
    var qrisValidUrl = isValidQrisRef_(config.QRIS_IMAGE_URL || '');
    if (config.QRIS_ENABLED === 'false') {
      throw SalesError_('SERVICE_UNAVAILABLE', 'QRIS checkout is currently disabled by administrator.');
    }
    if (config.APP_ENV === 'production' && !qrisValidUrl) {
      throw SalesError_('SERVICE_UNAVAILABLE', 'Merchant QRIS is not configured for production checkout.');
    }
    return salesCreateOrder(payload);
  }, 'Order created successfully');
}

function submitPaymentConfirmation(payload) {
  return handleRpc_(function () {
    return salesSubmitPaymentConfirmation(payload);
  }, 'Payment confirmation submitted for verification');
}

function getPublicOrderStatus(orderNumber, lookupToken) {
  return handleRpc_(function () {
    return salesGetPublicOrderStatus(orderNumber, lookupToken);
  });
}

function cancelPublicOrder(orderNumber, lookupToken) {
  return handleRpc_(function () {
    var num = String(orderNumber || '').trim();
    var tok = String(lookupToken || '').trim();
    if (!num || !tok) {
      throw SalesError_('VALIDATION_ERROR', 'order_number and lookup_token are required.');
    }
    var orders = dbFindWhere_('Orders', function (o) {
      return String(o.order_number) === num;
    });
    if (orders.length === 0 || !constantTimeEquals_(String(orders[0].lookup_token || ''), tok)) {
      throw SalesError_('NOT_FOUND', 'Order not found.');
    }
    return salesCancelOrder(orders[0].order_id, 'Cancelled by customer', 'customer', true);
  }, 'Order cancelled');
}

/* =====================================================
 * PROTECTED ADMINISTRATOR RPC ENDPOINTS
 * ===================================================== */

function adminCheckSession(auth) {
  return handleAdminRpc_(auth, function (actor) {
    return { authenticated: true, actor: actor };
  });
}

function adminListProducts(auth, params) {
  return handleAdminRpc_(auth, function () {
    return salesGetAllProducts(params);
  });
}

function adminCreateProduct(auth, payload) {
  return handleAdminRpc_(auth, function (actor) {
    return salesCreateProduct(payload, actor);
  }, 'Product created');
}

function adminUpdateProduct(auth, productId, payload) {
  return handleAdminRpc_(auth, function (actor) {
    return salesUpdateProduct(productId, payload, actor);
  }, 'Product updated');
}

function adminSetProductActive(auth, productId, isActive) {
  return handleAdminRpc_(auth, function (actor) {
    return salesSetProductActive(productId, isActive, actor);
  }, 'Product status updated');
}

function adminAdjustStock(auth, payload) {
  return handleAdminRpc_(auth, function (actor) {
    return salesAdjustStock(payload, actor);
  }, 'Stock adjusted');
}

function adminGetInventoryMovements(auth, params) {
  return handleAdminRpc_(auth, function () {
    return salesGetInventoryMovements(params);
  });
}

function adminListOrders(auth, params) {
  return handleAdminRpc_(auth, function () {
    return salesListOrders(params);
  });
}

function adminGetOrderDetail(auth, orderId) {
  return handleAdminRpc_(auth, function () {
    return salesGetOrderDetail(orderId);
  });
}

function adminUpdateOrderStatus(auth, orderId, newStatus) {
  return handleAdminRpc_(auth, function (actor) {
    return salesUpdateOrderStatus(orderId, newStatus, actor);
  }, 'Order status updated');
}

function adminExpireOverdueOrders(auth) {
  return handleAdminRpc_(auth, function (actor) {
    return salesExpireOverdueOrders(actor);
  }, 'Overdue orders processed');
}

function adminListPendingPayments(auth) {
  return handleAdminRpc_(auth, function () {
    return salesListPendingPayments();
  });
}

function adminVerifyPayment(auth, paymentId, note) {
  return handleAdminRpc_(auth, function (actor) {
    return salesVerifyPayment(paymentId, note, actor);
  }, 'Payment verified');
}

function adminRejectPayment(auth, paymentId, note) {
  return handleAdminRpc_(auth, function (actor) {
    return salesRejectPayment(paymentId, note, actor);
  }, 'Payment rejected');
}

function adminGetSalesAnalytics(auth, params) {
  return handleAdminRpc_(auth, function () {
    return salesGetAnalytics(params);
  });
}

function adminGetDatabaseHealth(auth) {
  return handleAdminRpc_(auth, function () {
    return getDatabaseHealth_();
  });
}

function adminGetNewOrderEvents(auth, sinceIso) {
  return handleAdminRpc_(auth, function () {
    return salesGetNewOrderEvents(sinceIso);
  });
}

function adminGetSystemReconciliation(auth) {
  return handleAdminRpc_(auth, function () {
    return salesGetSystemReconciliation();
  });
}

function adminGetRecentLogs(auth, limit) {
  return handleAdminRpc_(auth, function () {
    return dbQuery_('Logs', {
      sortBy: 'created_at',
      sortDir: 'desc',
      page: 1,
      pageSize: Math.min(100, Math.max(1, parseInt(limit, 10) || 25))
    });
  });
}

function adminGetTelegramHealth(auth) {
  return handleAdminRpc_(auth, function () {
    return telegramGetHealth_();
  });
}

function adminSendTestTelegram(auth) {
  return handleAdminRpc_(auth, function () {
    return telegramNotifyEvent_('SYSTEM_TEST', { message: 'Manual admin test from dashboard' }, { forceTest: true });
  }, 'Test notification dispatched');
}

function adminInstallTelegramTrigger(auth) {
  return handleAdminRpc_(auth, function () {
    return telegramInstallPollingTrigger_();
  }, 'Telegram polling trigger installed');
}

function adminRemoveTelegramTrigger(auth) {
  return handleAdminRpc_(auth, function () {
    return telegramRemovePollingTrigger_();
  }, 'Telegram polling trigger removed');
}

/* =====================================================
 * STORE SETTINGS, PRODUCT IMAGES & DEMO MANAGEMENT
 * ===================================================== */

function adminGetStoreConfig(auth) {
  return handleAdminRpc_(auth, function () {
    var config = chickurollConfig_();
    return {
      storeName: config.STORE_NAME,
      storeDescription: config.STORE_DESCRIPTION,
      storeLogoUrl: config.STORE_LOGO_URL,
      storeContact: config.STORE_CONTACT,
      storeAddress: config.STORE_ADDRESS,
      storeOpenHours: config.STORE_OPEN_HOURS,
      storeCloseHours: config.STORE_CLOSE_HOURS,
      storeIsOpen: config.STORE_IS_OPEN === 'true',
      orderExpirationMinutes: parseInt(config.ORDER_EXPIRATION_MINUTES, 10) || 30,
      lowStockThreshold: parseInt(config.LOW_STOCK_THRESHOLD, 10) || 5,
      currency: config.STORE_CURRENCY,
      timezone: config.TIMEZONE
    };
  });
}

function adminUpdateStoreConfig(auth, payload) {
  return handleAdminRpc_(auth, function (actor) {
    var data = payload || {};
    var props = PropertiesService.getScriptProperties();
    var updates = {};

    if (data.storeName !== undefined) {
      var sn = String(data.storeName || '').trim();
      if (!sn || sn.length > 80) throw SalesError_('VALIDATION_ERROR', 'Invalid storeName.');
      updates.STORE_NAME = sn;
    }
    if (data.storeDescription !== undefined) updates.STORE_DESCRIPTION = String(data.storeDescription || '').trim().slice(0, 300);
    if (data.storeLogoUrl !== undefined) updates.STORE_LOGO_URL = salesValidateImageUrl_(data.storeLogoUrl);
    if (data.storeContact !== undefined) updates.STORE_CONTACT = String(data.storeContact || '').trim().slice(0, 40);
    if (data.storeAddress !== undefined) updates.STORE_ADDRESS = String(data.storeAddress || '').trim().slice(0, 200);
    if (data.storeOpenHours !== undefined) updates.STORE_OPEN_HOURS = String(data.storeOpenHours || '').trim().slice(0, 20);
    if (data.storeCloseHours !== undefined) updates.STORE_CLOSE_HOURS = String(data.storeCloseHours || '').trim().slice(0, 20);
    if (data.storeIsOpen !== undefined) updates.STORE_IS_OPEN = Boolean(data.storeIsOpen) ? 'true' : 'false';
    if (data.orderExpirationMinutes !== undefined) {
      var exp = salesRequireInt_(Number(data.orderExpirationMinutes), 'orderExpirationMinutes', 5, 1440);
      updates.ORDER_EXPIRATION_MINUTES = String(exp);
    }
    if (data.lowStockThreshold !== undefined) {
      var lst = salesRequireInt_(Number(data.lowStockThreshold), 'lowStockThreshold', 0, 1000);
      updates.LOW_STOCK_THRESHOLD = String(lst);
    }

    if (Object.keys(updates).length > 0) {
      props.setProperties(updates);
      dbLog_('INFO', 'Store', 'STORE_CONFIG_UPDATED', actor, 'Store settings updated');
    }
    return adminGetStoreConfig(auth).data;
  }, 'Store settings updated');
}

function adminUploadProductImage(auth, payload) {
  return handleAdminRpc_(auth, function (actor) {
    var data = payload || {};
    var stored = storageSaveVerifiedImage_({
      mimeType: data.mimeType,
      base64Data: data.base64Data,
      folderPropKey: 'PRODUCT_ASSETS_FOLDER_ID',
      folderName: 'CHICKUROLL_PRODUCT_ASSETS',
      filePrefix: 'prod',
      assetKind: 'product'
    });
    dbLog_('INFO', 'Sales', 'PRODUCT_IMAGE_UPLOADED', stored.fileId, 'Uploaded (' + stored.sizeBytes + ' bytes) by ' + actor);
    return {
      imageUrl: stored.imageUrl,
      previewDataUrl: stored.previewDataUrl,
      fileId: stored.fileId,
      sizeBytes: stored.sizeBytes,
      sha256: stored.sha256
    };
  }, 'Product image uploaded');
}

function adminGetDatabaseInventory(auth) {
  return handleAdminRpc_(auth, function () {
    return dbInspectInventory_();
  });
}

function adminPreviewDemoSeed(auth) {
  return handleAdminRpc_(auth, function () {
    return salesPreviewDemoSeed_();
  });
}

function adminSeedDemoData(auth) {
  return handleAdminRpc_(auth, function (actor) {
    return salesSeedDemoData_(actor);
  }, 'Demo data seeded');
}

function adminGetDemoCounts(auth) {
  return handleAdminRpc_(auth, function () {
    return salesGetDemoCounts_();
  });
}

function adminCleanupDemoData(auth, confirmToken) {
  return handleAdminRpc_(auth, function (actor) {
    return salesCleanupDemoData_(confirmToken, actor);
  }, 'Demo data cleaned up');
}

/* =====================================================
 * INFRASTRUCTURE & PREFLIGHT (M0 COMPATIBLE + M1-M6)
 * ===================================================== */

function testChickurollInfrastructure() {
  assertEditorOrOwner_();
  var start = Date.now();

  chickurollHeader_('CHICKUROLL SMART SALES SYSTEM');
  console.log('Infrastructure Preflight v2.0.0');

  ScriptApp.requireScopes(
    ScriptApp.AuthMode.FULL,
    [
      'https://www.googleapis.com/auth/spreadsheets',
      'https://www.googleapis.com/auth/script.external_request'
    ]
  );
  console.log('[PASS] Required OAuth scopes');

  var results = [];

  try {
    var database = testDatabaseConnection();
    results.push({
      service: 'Google Sheets',
      status: database.success ? 'PASS' : 'FAIL'
    });
  } catch (error) {
    results.push({ service: 'Google Sheets', status: 'FAIL' });
    console.log('[FAIL] Database preflight failed.');
  }

  try {
    var telegram = testChickurollTelegram();
    results.push({
      service: 'Telegram Bot API',
      status: telegram.success ? 'PASS' : 'PENDING'
    });
  } catch (error) {
    results.push({ service: 'Telegram Bot API', status: 'FAIL' });
    console.log('[FAIL] Telegram preflight failed.');
  }

  chickurollHeader_('INFRASTRUCTURE SUMMARY');
  results.forEach(function (result) {
    console.log('[' + result.status + '] ' + result.service);
  });

  var passed = results.filter(function (r) { return r.status === 'PASS'; }).length;
  var ready = passed === results.length;

  console.log('----------------------------------------');
  console.log('Passed  : ' + passed + '/' + results.length);
  console.log('Latency : ' + (Date.now() - start) + ' ms');

  var status = ready ? 'M0_CORE_INFRASTRUCTURE_VERIFIED' : 'M0_INFRASTRUCTURE_PARTIAL';
  chickurollHeader_('STATUS: ' + status);

  return {
    success: ready,
    status: status,
    results: results
  };
}

function finalizeChickurollInfrastructure() {
  assertEditorOrOwner_();
  var start = Date.now();
  chickurollHeader_('CHICKUROLL FINAL INFRASTRUCTURE TEST');

  var props = PropertiesService.getScriptProperties();
  var config = chickurollConfig_();

  ScriptApp.requireScopes(
    ScriptApp.AuthMode.FULL,
    [
      'https://www.googleapis.com/auth/spreadsheets',
      'https://www.googleapis.com/auth/script.external_request'
    ]
  );
  console.log('[PASS] OAuth permissions');

  var db = SpreadsheetApp.openById(config.SPREADSHEET_ID);
  var oldTimezone = db.getSpreadsheetTimeZone();

  if (oldTimezone !== config.TIMEZONE) {
    db.setSpreadsheetTimeZone(config.TIMEZONE);
    SpreadsheetApp.flush();
    console.log('[FIXED] Database timezone: ' + oldTimezone + ' -> ' + config.TIMEZONE);
  }

  if (db.getSpreadsheetTimeZone() !== config.TIMEZONE || Session.getScriptTimeZone() !== config.TIMEZONE) {
    throw new Error('Timezone verification failed.');
  }
  console.log('[PASS] Timezone consistency');

  var database = testDatabaseConnection();
  if (!database.success) {
    throw new Error('Database verification failed.');
  }
  console.log('[PASS] Database infrastructure');

  var chatId = String(props.getProperty('TELEGRAM_ADMIN_CHAT_ID') || '').trim();
  var userId = String(props.getProperty('TELEGRAM_ADMIN_USER_ID') || '').trim();

  if (!/^\d+$/.test(chatId) || !/^\d+$/.test(userId)) {
    throw new Error('Invalid administrator configuration.');
  }
  if (chatId !== userId) {
    throw new Error('Expected a private administrator chat.');
  }
  console.log('[PASS] Administrator configuration');

  var bot = chickurollTelegramRequest_('getMe');
  if (bot.username !== props.getProperty('TELEGRAM_BOT_USERNAME')) {
    throw new Error('Telegram bot identity mismatch.');
  }
  console.log('[PASS] Telegram bot identity');

  var chat = chickurollTelegramRequest_('getChat', { chat_id: chatId });
  if (String(chat.id) !== chatId || chat.type !== 'private') {
    throw new Error('Administrator chat mismatch.');
  }
  console.log('[PASS] Administrator chat verified');

  var webhook = chickurollTelegramRequest_('getWebhookInfo');
  if (webhook.url) {
    throw new Error('Unexpected Telegram webhook.');
  }
  console.log('[PASS] Polling compatibility');

  var timestamp = Utilities.formatDate(new Date(), config.TIMEZONE, 'dd MMM yyyy HH:mm:ss');
  var message = [
    'CHICKUROLL SMART SALES',
    '',
    'Infrastructure Test Successful',
    'Google Apps Script: Connected',
    'Google Sheets: Connected',
    'Telegram API: Connected',
    'Administrator Chat: Verified',
    'Timezone: ' + config.TIMEZONE,
    'Environment: ' + config.APP_ENV,
    timestamp + ' WIB'
  ].join('\n');

  var sent = chickurollTelegramRequest_('sendMessage', {
    chat_id: chatId,
    text: message
  });

  if (!sent.message_id || String(sent.chat.id) !== chatId) {
    throw new Error('Notification verification failed.');
  }
  console.log('[PASS] Telegram notification sent');

  props.setProperties({
    INFRASTRUCTURE_STATUS: 'VERIFIED',
    INFRASTRUCTURE_VERIFIED_AT: new Date().toISOString(),
    TELEGRAM_ENABLED: 'false'
  });

  chickurollHeader_('STATUS: M0_INFRASTRUCTURE_VERIFIED');
  return {
    success: true,
    status: 'M0_INFRASTRUCTURE_VERIFIED',
    telegramMessageId: sent.message_id,
    latency: Date.now() - start
  };
}

/**
 * Consolidated editor preflight for M1-M2.
 * @return {Object}
 */
function runChickurollPreflight() {
  assertEditorOrOwner_();
  var start = Date.now();
  chickurollHeader_('CHICKUROLL M1-M2 CLOUD PREFLIGHT');

  var infra = testChickurollInfrastructure();
  var dbInit = initializeDatabase_();
  var health = getDatabaseHealth_();

  var ready = Boolean(infra.success && dbInit.success && health.schemaValid && health.timezoneOk);
  var status = ready ? 'PREFLIGHT_PASS' : 'PREFLIGHT_PARTIAL';

  chickurollHeader_('STATUS: ' + status);
  return {
    success: ready,
    status: status,
    infrastructure: infra,
    databaseInit: dbInit,
    databaseHealth: health,
    latency: Date.now() - start
  };
}

/**
 * Consolidated M1-M6 owner-run cloud verification in Apps Script Editor.
 * Runs M0, schema, health, Telegram identity, reconciliation, and safe TEST_ record check.
 * @return {Object}
 */
function runChickurollFinalVerification() {
  assertEditorOrOwner_();
  var start = Date.now();
  chickurollHeader_('CHICKUROLL FINAL CLOUD VERIFICATION (M1-M6)');

  var preflight = runChickurollPreflight();
  var tgHealth = telegramGetHealth_();
  var reconciliation = salesGetSystemReconciliation();
  var inventory = dbInspectInventory_();
  var demoCounts = salesGetDemoCounts_();
  var config = chickurollConfig_();
  var props = PropertiesService.getScriptProperties();

  // Safe isolated TEST_ record write + cleanup
  var testProdId = 'TEST_' + dbGenerateId_('PRD');
  var crudOk = false;
  try {
    dbInsert_('Products', {
      product_id: testProdId,
      sku: 'TEST-SKU-' + Date.now(),
      name: 'TEST Verification Item',
      description: 'Safe cloud verification record',
      category: 'Test',
      price: 1000,
      stock: 1,
      image_url: '',
      is_active: false,
      created_at: dbNowIso_(),
      updated_at: dbNowIso_()
    });
    var found = dbFindById_('Products', 'product_id', testProdId);
    crudOk = Boolean(found && found.product_id === testProdId);
  } finally {
    dbDeleteTestRecord_('Products', 'product_id', testProdId);
  }

  var allOk = Boolean(
    preflight.success &&
    tgHealth.botConnected &&
    crudOk &&
    reconciliation.healthy
  );

  var report = {
    success: allOk,
    status: allOk ? 'CLOUD_VERIFICATION_PASS' : 'CLOUD_VERIFICATION_PARTIAL',
    environment: config.APP_ENV,
    timezone: config.TIMEZONE,
    preflight: preflight.status,
    databaseSchemaValid: preflight.databaseHealth.schemaValid,
    databaseInventory: inventory,
    demoCounts: demoCounts,
    telegramBotConnected: tgHealth.botConnected,
    telegramEnabled: tgHealth.telegramEnabled,
    qrisConfigured: Boolean(config.QRIS_IMAGE_URL),
    storeConfigured: Boolean(config.STORE_NAME),
    adminProvisioned: Boolean(props.getProperty('ADMIN_ACCESS_TOKEN_HASH')),
    adminWebAuthEnabled: config.ADMIN_WEB_AUTH_ENABLED === 'true',
    isolatedCrudTest: crudOk,
    reconciliation: reconciliation,
    latency: Date.now() - start
  };

  console.log(JSON.stringify(report, null, 2));
  return report;
}

/**
 * Consolidated owner-run M6-R2 setup procedure for Apps Script Editor.
 * Can be executed directly via the Run button with zero parameters.
 * Reads ADMIN_BOOTSTRAP_PASSWORD and DEMO_SEED_APPROVED from Script Properties.
 * Never prints passwords/tokens or activates Telegram/real payments automatically.
 * @param {Object=} options
 * @return {Object}
 */
function runChickurollM6R2Setup(options) {
  assertEditorOrOwner_();
  var opts = options || {};
  var start = Date.now();
  chickurollHeader_('CHICKUROLL M6-R2 CONSOLIDATED SETUP');

  var dbInit = initializeDatabase_();
  var schema = validateDatabaseSchema_();
  var inventoryBefore = dbInspectInventory_();
  var props = PropertiesService.getScriptProperties();

  // Owner-controlled account provisioning: delete ADMIN_BOOTSTRAP_PASSWORD only AFTER success
  var bootstrapFromProp = String(props.getProperty('ADMIN_BOOTSTRAP_PASSWORD') || '');
  var bootstrapPw = opts.adminPassword || bootstrapFromProp;
  var adminStatus;
  if (bootstrapPw) {
    adminStatus = provisionAdminAccount_(opts.adminUsername || 'admin', bootstrapPw, {
      requirePasswordChange: opts.requirePasswordChange !== false,
      forceReset: Boolean(opts.forceReset)
    });
    if (bootstrapFromProp) {
      props.deleteProperty('ADMIN_BOOTSTRAP_PASSWORD');
    }
  } else {
    adminStatus = {
      provisioned: Boolean(props.getProperty('ADMIN_ACCESS_TOKEN_HASH')),
      username: String(props.getProperty('ADMIN_USERNAME') || ''),
      role: String(props.getProperty('ADMIN_ROLE') || 'SUPER_ADMIN'),
      webAuthEnabled: String(props.getProperty('ADMIN_WEB_AUTH_ENABLED') || 'false').toLowerCase() === 'true',
      note: props.getProperty('ADMIN_ACCESS_TOKEN_HASH')
        ? 'Already configured'
        : 'Set ADMIN_BOOTSTRAP_PASSWORD in Script Properties and re-run to provision.'
    };
  }

  var demoPreview = salesPreviewDemoSeed_();
  var seedApproved = opts.seedDemo === true ||
    String(props.getProperty('DEMO_SEED_APPROVED') || '').trim().toLowerCase() === 'true';
  var demoSeedResult = null;
  if (seedApproved) {
    demoSeedResult = salesSeedDemoData_('owner-setup');
  }

  var health = getDatabaseHealth_();
  var config = chickurollConfig_();
  var tgHealth = telegramGetHealth_();
  var reconciliation = salesGetSystemReconciliation();
  var inventoryAfter = dbInspectInventory_();

  var worksheetCounts = {};
  var wsKeys = Object.keys(inventoryAfter.worksheets || {});
  for (var w = 0; w < wsKeys.length; w++) {
    var wsName = wsKeys[w];
    worksheetCounts[wsName] = inventoryAfter.worksheets[wsName].totalRecords;
  }

  var report = {
    success: Boolean(dbInit.success && schema.valid && health.timezoneOk && reconciliation.healthy),
    databaseStatus: {
      databaseName: health.databaseName,
      schemaValid: schema.valid,
      timezone: health.timezone,
      timezoneOk: health.timezoneOk
    },
    adminStatus: {
      username: adminStatus.username || 'admin',
      role: adminStatus.role || 'SUPER_ADMIN',
      provisioned: Boolean(props.getProperty('ADMIN_ACCESS_TOKEN_HASH')),
      webAuthEnabled: String(props.getProperty('ADMIN_WEB_AUTH_ENABLED') || 'false').toLowerCase() === 'true',
      passwordChangeRequired: String(props.getProperty('ADMIN_PASSWORD_CHANGE_REQUIRED') || 'false').toLowerCase() === 'true'
    },
    qrisStatus: {
      qrisConfigured: Boolean(config.QRIS_IMAGE_URL),
      qrisEnabled: config.QRIS_ENABLED === 'true',
      version: parseInt(config.QRIS_VERSION, 10) || 0
    },
    telegramStatus: {
      botConnected: tgHealth.botConnected,
      telegramEnabled: tgHealth.telegramEnabled,
      pollingMode: tgHealth.pollingMode,
      triggerInstalled: tgHealth.triggerInstalled
    },
    demoSeedApproved: seedApproved,
    demoPreview: demoPreview,
    demoSeedResult: demoSeedResult,
    worksheetRecordCounts: worksheetCounts,
    reconciliation: reconciliation,
    inventoryBefore: inventoryBefore.worksheets,
    inventoryAfter: inventoryAfter.worksheets,
    latency: Date.now() - start
  };

  console.log(JSON.stringify(report, null, 2));
  return report;
}

/**
 * Owner-only Google Drive image storage diagnostic (zero parameters).
 * Tests Drive authorization, asset folder access, PNG write, read-back verification,
 * byte integrity, and safe test-file cleanup without touching active QRIS or catalog data.
 * @return {Object}
 */
function runChickurollStorageDiagnostics() {
  assertEditorOrOwner_();
  var start = Date.now();
  chickurollHeader_('CHICKUROLL ADVANCED DRIVE v3 STORAGE DIAGNOSTICS');

  var report = {
    storageProvider: 'AdvancedDriveService_v3',
    advancedDriveServiceAvailable: false,
    driveAuthorization: false,
    folderAccess: false,
    fileCreation: false,
    fileReadBack: false,
    sha256Integrity: false,
    testFileCleanup: false,
    qrisPathVerified: false,
    productPathVerified: false,
    overallStorageStatus: 'FAIL',
    failureStage: 'ADVANCED_DRIVE_SERVICE_AVAILABLE',
    sanitizedErrorClassification: '',
    sanitizedRootCause: '',
    durationMs: 0
  };

  var testPngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  var createdIds = [];

  try {
    report.failureStage = 'ADVANCED_DRIVE_SERVICE_AVAILABLE';
    storageEnsureDriveV3_();
    report.advancedDriveServiceAvailable = true;

    report.failureStage = 'DRIVE_API_AUTHORIZATION';
    ScriptApp.requireScopes(ScriptApp.AuthMode.FULL, [
      'https://www.googleapis.com/auth/drive.file',
      'https://www.googleapis.com/auth/script.external_request'
    ]);

    // Verify actual Drive v3 API operation on QRIS & Product asset folders
    report.failureStage = 'FOLDER_ACCESS_VERIFICATION';
    storageGetOrCreateAssetFolder_('QRIS_ASSETS_FOLDER_ID', 'CHICKUROLL_QRIS_ASSETS');
    storageGetOrCreateAssetFolder_('PRODUCT_ASSETS_FOLDER_ID', 'CHICKUROLL_PRODUCT_ASSETS');
    report.driveAuthorization = true;
    report.folderAccess = true;

    report.failureStage = 'IMAGE_UPLOAD';
    var qrisTest = storageSaveVerifiedImage_({
      mimeType: 'image/png',
      base64Data: testPngB64,
      folderPropKey: 'QRIS_ASSETS_FOLDER_ID',
      folderName: 'CHICKUROLL_QRIS_ASSETS',
      filePrefix: 'TEST_QRIS_DIAG',
      assetKind: 'qris'
    });
    createdIds.push(qrisTest.fileId);

    var prodTest = storageSaveVerifiedImage_({
      mimeType: 'image/png',
      base64Data: testPngB64,
      folderPropKey: 'PRODUCT_ASSETS_FOLDER_ID',
      folderName: 'CHICKUROLL_PRODUCT_ASSETS',
      filePrefix: 'TEST_PROD_DIAG',
      assetKind: 'product'
    });
    createdIds.push(prodTest.fileId);

    report.fileCreation = true;
    report.fileReadBack = true;
    report.sha256Integrity = Boolean(qrisTest.sha256 && prodTest.sha256 && qrisTest.sha256 === prodTest.sha256);
    report.qrisPathVerified = Boolean(qrisTest.fileId);
    report.productPathVerified = Boolean(prodTest.fileId);

    report.failureStage = 'TEST_FILE_CLEANUP';
    var allCleaned = true;
    for (var i = 0; i < createdIds.length; i++) {
      if (!storageTrashFileSafe_(createdIds[i])) allCleaned = false;
    }
    report.testFileCleanup = allCleaned;

    report.failureStage = 'FINAL_RECONCILIATION';
    var rec = salesGetSystemReconciliation();
    if (!rec.healthy) {
      throw SalesError_('RECONCILIATION_WARNING', 'Reconciliation reported ' + rec.issueCount + ' issue(s).');
    }

    report.failureStage = '';
    report.overallStorageStatus = 'STORAGE_DIAGNOSTIC_PASS';
  } catch (err) {
    for (var j = 0; j < createdIds.length; j++) {
      storageTrashFileSafe_(createdIds[j]);
    }
    report.sanitizedErrorClassification = (err && err.isSalesError) ? err.code : 'DRIVE_API_ERROR';
    report.sanitizedRootCause = storageSanitizeApiError_(err);
  }

  report.durationMs = Date.now() - start;
  console.log(JSON.stringify(report, null, 2));
  return report;
}

function runChickurollStorageDiagnostics_() {
  return runChickurollStorageDiagnostics();
}
