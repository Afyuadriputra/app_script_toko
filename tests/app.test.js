'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'src');
const JS_FILES = ['Code.js', 'Database.js', 'Sales.js', 'Telegram.js'];

/**
 * Create a realistic in-memory mock of Google Apps Script services
 * and load all src/*.js files into an isolated VM context.
 */
function createGasHarness(options = {}) {
  const propsStore = Object.assign({
    APP_NAME: 'CHICKUROLL_SMART_SALES',
    APP_ENV: 'development',
    SPREADSHEET_ID: '1MockSpreadsheetId_123456',
    TIMEZONE: 'Asia/Jakarta',
    TELEGRAM_ENABLED: 'false',
    TELEGRAM_BOT_TOKEN: '123456789:MockBotTokenForLocalUnitTestingOnly',
    TELEGRAM_BOT_USERNAME: 'ChickurollRaditBot',
    TELEGRAM_MODE: 'polling',
    TELEGRAM_ADMIN_CHAT_ID: '999000111',
    TELEGRAM_ADMIN_USER_ID: '999000111',
    ADMIN_WEB_AUTH_ENABLED: 'false'
  }, options.properties || {});

  const sheetsStore = {};
  let spreadsheetTz = options.spreadsheetTz || 'Asia/Jakarta';
  let activeUserEmail = options.activeUserEmail || '';
  let lockCount = 0;
  let telegramMessagesSent = [];
  let faultHook = options.faultHook || null;

  function makeRange(sheetObj, row, col, numRows, numCols) {
    return {
      getValues() {
        const out = [];
        for (let r = 0; r < numRows; r++) {
          const rowArr = sheetObj.data[row - 1 + r] || [];
          const slice = [];
          for (let c = 0; c < numCols; c++) {
            const val = rowArr[col - 1 + c];
            slice.push(val !== undefined ? val : '');
          }
          out.push(slice);
        }
        return out;
      },
      getValue() {
        return this.getValues()[0][0];
      },
      setValues(values) {
        if (faultHook) {
          faultHook('setValues', sheetObj.name, values);
        }
        for (let r = 0; r < values.length; r++) {
          const targetRow = row - 1 + r;
          if (!sheetObj.data[targetRow]) {
            sheetObj.data[targetRow] = [];
          }
          for (let c = 0; c < values[r].length; c++) {
            sheetObj.data[targetRow][col - 1 + c] = values[r][c];
          }
        }
        return this;
      },
      setValue(val) {
        return this.setValues([[val]]);
      },
      setBackground() { return this; },
      setFontColor() { return this; },
      setFontWeight() { return this; }
    };
  }

  function makeSheet(name) {
    const sheetObj = {
      name,
      data: [],
      getLastRow() { return sheetObj.data.length; },
      getLastColumn() { return sheetObj.data.length > 0 ? sheetObj.data[0].length : 0; },
      getRange(row, col, numRows = 1, numCols = 1) {
        return makeRange(sheetObj, row, col, numRows, numCols);
      },
      setFrozenRows() {},
      autoResizeColumns() {},
      deleteRow(rowNum) {
        sheetObj.data.splice(rowNum - 1, 1);
      }
    };
    return sheetObj;
  }

  const mockSpreadsheet = {
    getName() { return 'CHICKUROLL_SMART_SALES_DB'; },
    getSpreadsheetTimeZone() { return spreadsheetTz; },
    setSpreadsheetTimeZone(tz) { spreadsheetTz = tz; },
    getSheetByName(name) { return sheetsStore[name] || null; },
    insertSheet(name) {
      if (sheetsStore[name]) throw new Error('Duplicate sheet: ' + name);
      sheetsStore[name] = makeSheet(name);
      return sheetsStore[name];
    }
  };

  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    Error,
    Map,
    Set,
    parseInt,
    parseFloat,
    isNaN,
    SpreadsheetApp: {
      openById(id) {
        if (id !== propsStore.SPREADSHEET_ID) {
          throw new Error('Spreadsheet not found: ' + id);
        }
        return mockSpreadsheet;
      },
      flush() {}
    },
    PropertiesService: {
      getScriptProperties() {
        return {
          getProperty(k) { return Object.prototype.hasOwnProperty.call(propsStore, k) ? propsStore[k] : null; },
          setProperty(k, v) { propsStore[k] = String(v); },
          setProperties(obj) {
            Object.keys(obj).forEach((k) => { propsStore[k] = String(obj[k]); });
          }
        };
      }
    },
    LockService: {
      getScriptLock() {
        return {
          waitLock() { lockCount++; },
          releaseLock() { lockCount = Math.max(0, lockCount - 1); }
        };
      }
    },
    Utilities: {
      getUuid() { return crypto.randomUUID(); },
      formatDate(date, tz, pattern) {
        const d = new Date(date);
        // Convert to Asia/Jakarta (UTC+7)
        const jkt = new Date(d.getTime() + 7 * 3600 * 1000);
        const yyyy = jkt.getUTCFullYear();
        const mm = String(jkt.getUTCMonth() + 1).padStart(2, '0');
        const dd = String(jkt.getUTCDate()).padStart(2, '0');
        const hh = String(jkt.getUTCHours()).padStart(2, '0');
        const mi = String(jkt.getUTCMinutes()).padStart(2, '0');
        const ss = String(jkt.getUTCSeconds()).padStart(2, '0');
        if (pattern === 'yyyy-MM-dd') return `${yyyy}-${mm}-${dd}`;
        if (pattern === 'yyyyMMdd') return `${yyyy}${mm}${dd}`;
        return `${dd} ${mm} ${yyyy} ${hh}:${mi}:${ss}`;
      },
      computeDigest(_alg, input) {
        const buf = crypto.createHash('sha256').update(String(input)).digest();
        return Array.from(buf).map((b) => (b > 127 ? b - 256 : b));
      },
      DigestAlgorithm: { SHA_256: 'SHA_256' }
    },
    Session: {
      getScriptTimeZone() { return 'Asia/Jakarta'; },
      getActiveUser() { return { getEmail: () => activeUserEmail }; }
    },
    ScriptApp: {
      AuthMode: { FULL: 'FULL' },
      requireScopes() {}
    },
    HtmlService: {
      XFrameOptionsMode: { DEFAULT: 'DEFAULT' },
      createHtmlOutputFromFile(name) {
        return {
          _file: name,
          _title: '',
          setTitle(t) { this._title = t; return this; },
          setXFrameOptionsMode() { return this; }
        };
      }
    },
    UrlFetchApp: {
      fetch(url, params) {
        const method = url.split('/').pop();
        let body = {};
        if (method === 'getMe') {
          body = { ok: true, result: { username: propsStore.TELEGRAM_BOT_USERNAME, first_name: 'ChickurollBot' } };
        } else if (method === 'getWebhookInfo') {
          body = { ok: true, result: { url: '' } };
        } else if (method === 'getUpdates') {
          body = {
            ok: true,
            result: [{
              message: {
                from: { id: 999000111, is_bot: false, first_name: 'Admin' },
                chat: { id: 999000111, type: 'private' },
                text: '/start'
              }
            }]
          };
        } else if (method === 'getChat') {
          body = { ok: true, result: { id: 999000111, type: 'private' } };
        } else if (method === 'sendMessage') {
          const payload = JSON.parse(params.payload || '{}');
          telegramMessagesSent.push(payload);
          body = { ok: true, result: { message_id: telegramMessagesSent.length, chat: { id: Number(payload.chat_id) } } };
        }
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify(body)
        };
      }
    }
  };

  vm.createContext(sandbox);
  for (const file of JS_FILES) {
    const code = fs.readFileSync(path.join(SRC_DIR, file), 'utf8');
    vm.runInContext(code, sandbox, { filename: file });
  }

  return {
    ctx: sandbox,
    propsStore,
    sheetsStore,
    getLockCount: () => lockCount,
    getTelegramSent: () => telegramMessagesSent,
    setFaultHook: (fn) => { faultHook = fn; },
    setActiveEmail: (email) => { activeUserEmail = email; }
  };
}

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

/* =====================================================
 * SUITE 1: STATIC ANALYSIS, SYNTAX & SECURITY CHECKS
 * ===================================================== */
test('Static architecture, syntax, duplicate functions, and secret leakage checks', () => {
  const srcFiles = fs.readdirSync(SRC_DIR);
  assert.ok(srcFiles.length <= 7, 'src/ must contain at most 7 main files');
  assert.ok(!srcFiles.some((f) => f.endsWith('.gs.js')), 'No double .gs.js extension allowed');

  const globalFunctions = new Map();
  const tokenRegex = /\b\d{8,}:[A-Za-z0-9_-]{30,}\b/;

  for (const file of JS_FILES) {
    const fullPath = path.join(SRC_DIR, file);
    const content = fs.readFileSync(fullPath, 'utf8');

    // Syntax validation via vm.Script
    new vm.Script(content, { filename: file });

    // No hardcoded Telegram tokens
    assert.equal(tokenRegex.test(content), false, `Potential hardcoded token in ${file}`);

    // No duplicate top-level function declarations
    const fnMatches = content.matchAll(/^function\s+([A-Za-z0-9_$]+)\s*\(/gm);
    for (const m of fnMatches) {
      const fnName = m[1];
      assert.equal(globalFunctions.has(fnName), false, `Duplicate global function ${fnName} in ${file} and ${globalFunctions.get(fnName)}`);
      globalFunctions.set(fnName, file);
    }
  }
});

/* =====================================================
 * SUITE 2: M0 REGRESSION & INFRASTRUCTURE
 * ===================================================== */
test('M0 regression: testDatabaseConnection, testChickurollInfrastructure, finalizeChickurollInfrastructure', () => {
  const h = createGasHarness();
  const dbRes = h.ctx.testDatabaseConnection();
  assert.equal(dbRes.success, true);
  assert.equal(dbRes.service, 'Google Sheets');
  assert.equal(h.getLockCount(), 0);

  const infraRes = h.ctx.testChickurollInfrastructure();
  assert.equal(infraRes.success, true);
  assert.equal(infraRes.status, 'M0_CORE_INFRASTRUCTURE_VERIFIED');

  const finRes = h.ctx.finalizeChickurollInfrastructure();
  assert.equal(finRes.success, true);
  assert.equal(finRes.status, 'M0_INFRASTRUCTURE_VERIFIED');
  assert.equal(h.propsStore.TELEGRAM_ENABLED, 'false');
});

/* =====================================================
 * SUITE 3: M1 DATABASE INITIALIZATION, MIGRATION & DAL
 * ===================================================== */
test('M1: Database initialization is idempotent and preserves historical data', () => {
  const h = createGasHarness();
  const init1 = h.ctx.initializeDatabase();
  assert.equal(init1.success, true);
  assert.equal(init1.created.length, 7);
  assert.equal(h.propsStore.DATABASE_SCHEMA_VERSION, '1');

  // Insert historical record
  h.ctx.dbInsert_('Logs', {
    log_id: 'LOG_HIST_1',
    level: 'INFO',
    module: 'Test',
    action: 'KEEP',
    reference_id: '',
    message: 'Historical row',
    created_at: new Date().toISOString()
  });

  // Re-run initialization
  const init2 = h.ctx.initializeDatabase();
  assert.equal(init2.success, true);
  assert.equal(init2.created.length, 0);
  assert.equal(init2.existing.length, 7);

  const logs = h.ctx.dbReadAll_('Logs');
  assert.equal(logs.length, 1);
  assert.equal(logs[0].log_id, 'LOG_HIST_1');

  const health = h.ctx.getDatabaseHealth();
  assert.equal(health.schemaValid, true);
  assert.equal(health.timezoneOk, true);
});

test('M1: Formula injection neutralization and whitelisted sheet access', () => {
  const h = createGasHarness();
  h.ctx.initializeDatabase();

  assert.equal(h.ctx.dbSanitizeCell_('=CMD|"/C calc"!A0'), "'=CMD|\"/C calc\"!A0");
  assert.equal(h.ctx.dbSanitizeCell_('+1234'), "'+1234");
  assert.equal(h.ctx.dbSanitizeCell_(25000), 25000);
  assert.equal(h.ctx.dbSanitizeCell_(true), true);

  assert.throws(() => h.ctx.dbGetSheet_('ArbitrarySheet'), /Unauthorized worksheet access/);
});

/* =====================================================
 * SUITE 4: M1 AUTHORIZATION & ROUTING
 * ===================================================== */
test('M1: Authorization enforces default deny, token hash, and email whitelist', () => {
  const adminToken = 'super-secret-admin-token-2026';
  const h = createGasHarness({
    properties: {
      ADMIN_WEB_AUTH_ENABLED: 'false',
      ADMIN_ACCESS_TOKEN_HASH: sha256(adminToken),
      ADMIN_EMAILS: 'owner@chickuroll.local'
    }
  });
  h.ctx.initializeDatabase();

  // Disabled by default -> deny even with valid token
  const resDisabled = h.ctx.adminCheckSession({ adminToken });
  assert.equal(resDisabled.success, false);
  assert.equal(resDisabled.error.code, 'UNAUTHORIZED');

  // Enable web auth
  h.propsStore.ADMIN_WEB_AUTH_ENABLED = 'true';

  // Wrong token -> FORBIDDEN
  const resBad = h.ctx.adminCheckSession({ adminToken: 'wrong-token' });
  assert.equal(resBad.success, false);
  assert.equal(resBad.error.code, 'FORBIDDEN');

  // Valid token -> success
  const resGood = h.ctx.adminCheckSession({ adminToken });
  assert.equal(resGood.success, true);
  assert.equal(resGood.data.authenticated, true);

  // Valid email without token -> success
  h.setActiveEmail('owner@chickuroll.local');
  const resEmail = h.ctx.adminCheckSession({});
  assert.equal(resEmail.success, true);
  assert.equal(resEmail.data.actor, 'owner@chickuroll.local');

  // doGet whitelist routing
  assert.equal(h.ctx.doGet({ parameter: { page: 'admin' } })._file, 'Admin');
  assert.equal(h.ctx.doGet({ parameter: { page: '../../etc/passwd' } })._file, 'Index');
});

/* =====================================================
 * SUITE 5: M2 PRODUCT & INVENTORY ENGINE
 * ===================================================== */
test('M2: Product management, SKU uniqueness, validation, and inventory adjustments', () => {
  const token = 'adm-tok-1';
  const h = createGasHarness({
    properties: {
      ADMIN_WEB_AUTH_ENABLED: 'true',
      ADMIN_ACCESS_TOKEN_HASH: sha256(token)
    }
  });
  h.ctx.initializeDatabase();
  const auth = { adminToken: token };

  const p1 = h.ctx.adminCreateProduct(auth, {
    sku: 'CR-ORI',
    name: 'Chickuroll Original',
    category: 'Chicken Roll',
    price: 25000,
    stock: 10,
    is_active: true
  });
  assert.equal(p1.success, true);
  assert.equal(p1.data.price, 25000);

  // Duplicate SKU rejected
  const dup = h.ctx.adminCreateProduct(auth, {
    sku: 'cr-ori',
    name: 'Duplicate',
    category: 'Chicken Roll',
    price: 20000,
    stock: 5
  });
  assert.equal(dup.success, false);
  assert.equal(dup.error.code, 'CONFLICT');

  // Negative price rejected
  const neg = h.ctx.adminCreateProduct(auth, {
    sku: 'CR-NEG',
    name: 'Bad Price',
    category: 'Chicken Roll',
    price: -1000,
    stock: 5
  });
  assert.equal(neg.success, false);
  assert.equal(neg.error.code, 'VALIDATION_ERROR');

  // Inactive product hidden from public catalog
  const p2 = h.ctx.adminCreateProduct(auth, {
    sku: 'CR-HID',
    name: 'Hidden Roll',
    category: 'Special',
    price: 30000,
    stock: 5,
    is_active: false
  });
  assert.equal(p2.success, true);
  const catalog = h.ctx.getPublicCatalog({});
  assert.equal(catalog.data.length, 1);
  assert.equal(catalog.data[0].sku, 'CR-ORI');

  // Stock adjustment + idempotency + over-deduction protection
  const adj1 = h.ctx.adminAdjustStock(auth, {
    product_id: p1.data.product_id,
    movement_type: 'STOCK_IN',
    quantity: 5,
    idempotency_key: 'adj-1'
  });
  assert.equal(adj1.success, true);
  assert.equal(adj1.data.product.stock, 15);

  const adjReplay = h.ctx.adminAdjustStock(auth, {
    product_id: p1.data.product_id,
    movement_type: 'STOCK_IN',
    quantity: 5,
    idempotency_key: 'adj-1'
  });
  assert.equal(adjReplay.data.idempotentReplay, true);
  assert.equal(adjReplay.data.product.stock, 15);

  const overOut = h.ctx.adminAdjustStock(auth, {
    product_id: p1.data.product_id,
    movement_type: 'STOCK_OUT',
    quantity: 999
  });
  assert.equal(overOut.success, false);
  assert.equal(overOut.error.code, 'INSUFFICIENT_STOCK');
});

/* =====================================================
 * SUITE 6: M2 CHECKOUT, IDEMPOTENCY, QRIS & ANALYTICS
 * ===================================================== */
test('M2: End-to-end checkout, server-side pricing, QRIS verification, and analytics', () => {
  const token = 'adm-tok-2';
  const h = createGasHarness({
    properties: {
      ADMIN_WEB_AUTH_ENABLED: 'true',
      ADMIN_ACCESS_TOKEN_HASH: sha256(token)
    }
  });
  h.ctx.initializeDatabase();
  const auth = { adminToken: token };

  const p1 = h.ctx.adminCreateProduct(auth, {
    sku: 'CR-CHEESE',
    name: 'Chickuroll Cheese',
    category: 'Chicken Roll',
    price: 30000,
    stock: 5
  }).data;

  // Reject manipulated/invalid cart inputs
  assert.equal(h.ctx.submitOrder({
    customer_name: 'Budi', customer_phone: '08123456789', order_type: 'PICKUP',
    idempotency_key: 'k1', items: []
  }).error.code, 'VALIDATION_ERROR');

  assert.equal(h.ctx.submitOrder({
    customer_name: 'Budi', customer_phone: '08123456789', order_type: 'PICKUP',
    idempotency_key: 'k2', items: [{ product_id: p1.product_id, quantity: 0 }]
  }).error.code, 'VALIDATION_ERROR');

  assert.equal(h.ctx.submitOrder({
    customer_name: 'Budi', customer_phone: '08123456789', order_type: 'PICKUP',
    idempotency_key: 'k3', items: [{ product_id: p1.product_id, quantity: 1.5 }]
  }).error.code, 'VALIDATION_ERROR');

  // Valid checkout (client attempts to pass fake price: 1 -> must be ignored!)
  const ordRes = h.ctx.submitOrder({
    customer_name: 'Budi',
    customer_phone: '08123456789',
    order_type: 'PICKUP',
    idempotency_key: 'checkout-uuid-1',
    items: [{ product_id: p1.product_id, quantity: 3, price: 1 }]
  });
  assert.equal(ordRes.success, true);
  assert.equal(ordRes.data.order.total, 90000);
  assert.equal(ordRes.data.order.order_status, 'PENDING_PAYMENT');
  assert.equal(ordRes.data.payment.payment_status, 'UNPAID');

  // Stock reserved: 5 - 3 = 2
  assert.equal(h.ctx.getPublicProductDetail(p1.product_id).data.stock, 2);

  // Idempotent retry returns same order without deducting stock again
  const retryRes = h.ctx.submitOrder({
    customer_name: 'Budi',
    customer_phone: '08123456789',
    order_type: 'PICKUP',
    idempotency_key: 'checkout-uuid-1',
    items: [{ product_id: p1.product_id, quantity: 3 }]
  });
  assert.equal(retryRes.success, true);
  assert.equal(retryRes.data.idempotentReplay, true);
  assert.equal(h.ctx.getPublicProductDetail(p1.product_id).data.stock, 2);

  // Concurrent/second checkout exceeding remaining stock fails
  const overRes = h.ctx.submitOrder({
    customer_name: 'Siti',
    customer_phone: '08129876543',
    order_type: 'PICKUP',
    idempotency_key: 'checkout-uuid-2',
    items: [{ product_id: p1.product_id, quantity: 3 }]
  });
  assert.equal(overRes.success, false);
  assert.equal(overRes.error.code, 'INSUFFICIENT_STOCK');

  // Admin cannot confirm order before payment verification
  const earlyConfirm = h.ctx.adminUpdateOrderStatus(auth, ordRes.data.order.order_id, 'CONFIRMED');
  assert.equal(earlyConfirm.success, false);
  assert.equal(earlyConfirm.error.code, 'PAYMENT_VERIFICATION_REQUIRED');

  // Customer submits QRIS confirmation
  const paySub = h.ctx.submitPaymentConfirmation({
    order_number: ordRes.data.order.order_number,
    lookup_token: ordRes.data.order.lookup_token,
    payment_reference: 'QRIS-REF-001'
  });
  assert.equal(paySub.success, true);
  assert.equal(paySub.data.payment_status, 'PENDING_VERIFICATION');

  // Unauthorized payment verification rejected
  const unauthVerify = h.ctx.adminVerifyPayment({ adminToken: 'bad' }, ordRes.data.payment.payment_id, 'ok');
  assert.equal(unauthVerify.success, false);
  assert.equal(unauthVerify.error.code, 'FORBIDDEN');

  // Authorized admin verifies payment
  const verifyRes = h.ctx.adminVerifyPayment(auth, ordRes.data.payment.payment_id, 'Mutasi verified');
  assert.equal(verifyRes.success, true);
  assert.equal(verifyRes.data.payment.payment_status, 'PAID');
  assert.equal(verifyRes.data.order.order_status, 'CONFIRMED');
  // Stock must NOT be deducted a second time!
  assert.equal(h.ctx.getPublicProductDetail(p1.product_id).data.stock, 2);

  // Duplicate payment verification rejected
  const dupVerify = h.ctx.adminVerifyPayment(auth, ordRes.data.payment.payment_id, 'again');
  assert.equal(dupVerify.success, false);
  assert.equal(dupVerify.error.code, 'CONFLICT');

  // Paid order cannot be cancelled via unpaid public cancel
  const cancelPaid = h.ctx.cancelPublicOrder(ordRes.data.order.order_number, ordRes.data.order.lookup_token);
  assert.equal(cancelPaid.success, false);
  assert.equal(cancelPaid.error.code, 'INVALID_ORDER_STATE');

  // Analytics reflects verified PAID revenue
  const analytics = h.ctx.adminGetSalesAnalytics(auth).data;
  assert.equal(analytics.totalVerifiedRevenue, 90000);
  assert.equal(analytics.todayVerifiedRevenue, 90000);
  assert.equal(analytics.totalProductsSold, 3);
  assert.equal(analytics.bestSellingProduct.product_id, p1.product_id);
  // Telegram boundary: no live messages sent while TELEGRAM_ENABLED=false
  assert.equal(h.getTelegramSent().length, 0);
});

/* =====================================================
 * SUITE 7: M2 CANCELLATION, EXPIRATION & FAULT RECOVERY
 * ===================================================== */
test('M2: Order cancellation, expiration stock release, and partial-write fault recovery', () => {
  const token = 'adm-tok-3';
  const h = createGasHarness({
    properties: {
      ADMIN_WEB_AUTH_ENABLED: 'true',
      ADMIN_ACCESS_TOKEN_HASH: sha256(token)
    }
  });
  h.ctx.initializeDatabase();
  const auth = { adminToken: token };

  const p1 = h.ctx.adminCreateProduct(auth, {
    sku: 'CR-SPICY',
    name: 'Chickuroll Spicy',
    category: 'Chicken Roll',
    price: 28000,
    stock: 10
  }).data;

  // 1. Cancel unpaid order releases stock once
  const o1 = h.ctx.submitOrder({
    customer_name: 'Andi',
    customer_phone: '0811112222',
    order_type: 'DINE_IN',
    idempotency_key: 'cancel-test-1',
    items: [{ product_id: p1.product_id, quantity: 4 }]
  }).data;
  assert.equal(h.ctx.getPublicProductDetail(p1.product_id).data.stock, 6);

  const cancelRes = h.ctx.cancelPublicOrder(o1.order.order_number, o1.order.lookup_token);
  assert.equal(cancelRes.success, true);
  assert.equal(cancelRes.data.stockReleased, true);
  assert.equal(h.ctx.getPublicProductDetail(p1.product_id).data.stock, 10);

  // 2. Expiration releases overdue order stock
  const o2 = h.ctx.submitOrder({
    customer_name: 'Rina',
    customer_phone: '0813334444',
    order_type: 'PICKUP',
    idempotency_key: 'expire-test-1',
    items: [{ product_id: p1.product_id, quantity: 2 }]
  }).data;
  assert.equal(h.ctx.getPublicProductDetail(p1.product_id).data.stock, 8);

  // Backdate expires_at in DB
  h.ctx.dbUpdateById_('Orders', 'order_id', o2.order.order_id, {
    expires_at: new Date(Date.now() - 60000).toISOString()
  });

  const expRes = h.ctx.adminExpireOverdueOrders(auth);
  assert.equal(expRes.success, true);
  assert.equal(expRes.data.expiredCount, 1);
  assert.equal(h.ctx.getPublicProductDetail(p1.product_id).data.stock, 10);

  // 3. Fault injection during Payments insert triggers compensation and restores stock
  h.setFaultHook((op, sheetName) => {
    if (op === 'setValues' && sheetName === 'Payments') {
      throw new Error('Simulated Sheets write failure on Payments');
    }
  });

  const failCheckout = h.ctx.submitOrder({
    customer_name: 'FaultUser',
    customer_phone: '0815556666',
    order_type: 'PICKUP',
    idempotency_key: 'fault-test-1',
    items: [{ product_id: p1.product_id, quantity: 5 }]
  });
  h.setFaultHook(null);

  assert.equal(failCheckout.success, false);
  assert.equal(failCheckout.error.code, 'DATABASE_ERROR');
  // Stock must be restored back to 10 by compensation!
  assert.equal(h.ctx.getPublicProductDetail(p1.product_id).data.stock, 10);
  assert.equal(h.getLockCount(), 0);
});
