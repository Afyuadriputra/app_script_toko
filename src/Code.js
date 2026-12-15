/**
 * =====================================================
 * CHICKUROLL SMART SALES SYSTEM
 * =====================================================
 * Module  : Web Entry Point, Config, Auth & Public RPC
 * Version : 1.0.0
 * Phase   : M1/M2 - Backend Engineering & Sales Engine
 * =====================================================
 */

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
  config.QRIS_IMAGE_URL = String(props.getProperty('QRIS_IMAGE_URL') || '').trim();
  config.ADMIN_WEB_AUTH_ENABLED = String(props.getProperty('ADMIN_WEB_AUTH_ENABLED') || 'false').trim().toLowerCase();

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

/* =====================================================
 * AUTHORIZATION FOUNDATION (DEFAULT DENY)
 * ===================================================== */

/**
 * Verify administrator authorization on the server.
 * Never trusts frontend flags, query parameters (?page=admin), or Telegram IDs.
 * Default deny if ADMIN_WEB_AUTH_ENABLED !== 'true' or no valid identity/token matches.
 * @param {Object=} authContext
 * @return {Object} { authorized: boolean, actor?: string, code?: string, message?: string }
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

  // 1. Check Google Workspace / active user email if available and whitelisted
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

  // 2. Check hashed admin access token if configured
  var expectedHash = String(props.getProperty('ADMIN_ACCESS_TOKEN_HASH') || '').trim().toLowerCase();
  var providedToken = authContext && authContext.adminToken ? String(authContext.adminToken).trim() : '';

  if (expectedHash && providedToken) {
    var providedHash = sha256Hex_(providedToken);
    if (constantTimeEquals_(providedHash, expectedHash)) {
      return { authorized: true, actor: activeEmail || 'admin-token' };
    }
  }

  dbLog_('WARN', 'Auth', 'ADMIN_AUTH_DENIED', '', 'Unauthorized admin access attempt');
  return {
    authorized: false,
    code: 'FORBIDDEN',
    message: 'Administrator authorization failed.'
  };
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
 * PUBLIC CUSTOMER RPC ENDPOINTS
 * ===================================================== */

function getPublicConfig() {
  return handleRpc_(function () {
    var config = chickurollConfig_();
    var qrisUrl = config.QRIS_IMAGE_URL || '';
    var qrisConfigured = /^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(qrisUrl);
    return {
      appName: config.APP_NAME,
      environment: config.APP_ENV,
      timezone: config.TIMEZONE,
      orderExpirationMinutes: parseInt(config.ORDER_EXPIRATION_MINUTES, 10) || 30,
      qrisConfigured: qrisConfigured,
      qrisImageUrl: qrisConfigured ? qrisUrl : '',
      checkoutEnabled: config.APP_ENV === 'development' || qrisConfigured
    };
  });
}

function getPublicCatalog(params) {
  return handleRpc_(function () {
    return salesGetActiveProducts(params);
  });
}

function getPublicProductDetail(productId) {
  return handleRpc_(function () {
    return salesGetProductDetail(productId, false);
  });
}

function submitOrder(payload) {
  return handleRpc_(function () {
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

function adminGetSalesAnalytics(auth) {
  return handleAdminRpc_(auth, function () {
    return salesGetAnalytics();
  });
}

function adminGetDatabaseHealth(auth) {
  return handleAdminRpc_(auth, function () {
    return getDatabaseHealth();
  });
}

/* =====================================================
 * INFRASTRUCTURE & PREFLIGHT (M0 COMPATIBLE + M1/M2)
 * ===================================================== */

/**
 * Integrated infrastructure preflight (M0 compatibility preserved).
 * @return {Object}
 */
function testChickurollInfrastructure() {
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

/**
 * M0 Final Infrastructure Verification (preserved).
 * @return {Object}
 */
function finalizeChickurollInfrastructure() {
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
 * Single public preflight function for the Apps Script editor.
 * Combines M0 infrastructure verification + M1 database initialization & schema validation.
 * @return {Object}
 */
function runChickurollPreflight() {
  var start = Date.now();
  chickurollHeader_('CHICKUROLL M1-M2 CLOUD PREFLIGHT');

  var infra = testChickurollInfrastructure();
  var dbInit = initializeDatabase();
  var health = getDatabaseHealth();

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
