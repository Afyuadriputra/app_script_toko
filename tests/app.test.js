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
  let effectiveUserEmail = options.effectiveUserEmail || '';
  let lockCount = 0;
  let telegramMessagesSent = [];
  let faultHook = options.faultHook || null;
  let urlFetchHook = options.urlFetchHook || null;
  let driveHook = options.driveHook || null;
  const driveFolders = {};
  const driveFoldersById = {};
  const driveFiles = [];
  const driveFilesById = {};
  const triggers = [];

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
          },
          deleteProperty(k) {
            delete propsStore[k];
          }
        };
      }
    },
    LockService: {
      getScriptLock() {
        return {
          waitLock() { lockCount++; },
          tryLock() { lockCount++; return true; },
          releaseLock() { lockCount = Math.max(0, lockCount - 1); }
        };
      }
    },
    Drive: {
      Files: {
        create(resource, mediaBlob) {
          if (driveHook) driveHook('Files.create', resource, mediaBlob);
          if (resource.mimeType === 'application/vnd.google-apps.folder') {
            const folderId = 'DRV_FOLDER_' + (Object.keys(driveFoldersById).length + 1);
            const folder = {
              id: folderId,
              name: resource.name,
              mimeType: resource.mimeType,
              trashed: false,
              capabilities: { canAddChildren: true }
            };
            driveFolders[resource.name] = folder;
            driveFoldersById[folderId] = folder;
            return folder;
          }
          const fileId = 'DRV_FILE_' + (driveFiles.length + 1);
          const fileObj = {
            id: fileId,
            name: resource.name,
            mimeType: resource.mimeType,
            parents: resource.parents || [],
            bytes: mediaBlob ? mediaBlob.bytes.slice() : [],
            size: mediaBlob && mediaBlob.bytes ? mediaBlob.bytes.length : 0,
            trashed: false
          };
          driveFiles.push(fileObj);
          driveFilesById[fileId] = fileObj;
          return fileObj;
        },
        get(id) {
          if (driveHook) {
            const custom = driveHook('Files.get', id);
            if (custom) return custom;
          }
          return driveFoldersById[id] || driveFilesById[id] || null;
        },
        update(resource, id) {
          if (driveHook) driveHook('Files.update', id, resource);
          const target = driveFilesById[id] || driveFoldersById[id];
          if (target && resource && resource.trashed !== undefined) {
            target.trashed = Boolean(resource.trashed);
          }
          return target || null;
        }
      }
    },
    DriveApp: {
      Access: { ANYONE_WITH_LINK: 'ANYONE_WITH_LINK' },
      Permission: { VIEW: 'VIEW' },
      getFolderById(id) {
        if (driveHook) driveHook('getFolderById', id);
        return driveFoldersById[id] || null;
      },
      getFileById(id) {
        if (driveHook) {
          const custom = driveHook('getFileById', id);
          if (custom) return custom;
        }
        return driveFilesById[id] || null;
      },
      getFoldersByName(name) {
        const list = driveFolders[name] ? [driveFolders[name]] : [];
        let idx = 0;
        return {
          hasNext: () => idx < list.length,
          next: () => list[idx++]
        };
      },
      createFolder(name) {
        if (driveHook) driveHook('createFolder', name);
        const folderId = 'DRV_FOLDER_' + (Object.keys(driveFoldersById).length + 1);
        const folder = {
          id: folderId,
          name,
          trashed: false,
          getId() { return this.id; },
          isTrashed() { return this.trashed; },
          createFile(blob) {
            if (driveHook) driveHook('createFile', blob);
            const fileObj = {
              id: 'DRV_FILE_' + (driveFiles.length + 1),
              name: blob.name,
              mimeType: blob.mimeType,
              bytes: blob.bytes,
              trashed: false,
              sharing: null,
              getId() { return this.id; },
              getSize() { return this.bytes ? this.bytes.length : 0; },
              getMimeType() { return this.mimeType; },
              setSharing(acc, perm) { this.sharing = { acc, perm }; },
              setTrashed(v) { this.trashed = v; }
            };
            driveFiles.push(fileObj);
            driveFilesById[fileObj.id] = fileObj;
            return fileObj;
          }
        };
        driveFolders[name] = folder;
        driveFoldersById[folderId] = folder;
        return folder;
      }
    },
    Utilities: {
      getUuid() { return crypto.randomUUID(); },
      sleep() {},
      base64Decode(b64) {
        const buf = Buffer.from(b64, 'base64');
        return Array.from(buf);
      },
      base64Encode(bytes) {
        const unsigned = (bytes || []).map((b) => (b < 0 ? b + 256 : b));
        return Buffer.from(unsigned).toString('base64');
      },
      newBlob(bytes, mimeType, name) {
        return { bytes, mimeType, name };
      },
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
        const buf = Array.isArray(input)
          ? Buffer.from(input.map((b) => (b < 0 ? b + 256 : b)))
          : crypto.createHash ? Buffer.from(String(input)) : Buffer.from('');
        const digest = crypto.createHash('sha256').update(buf).digest();
        return Array.from(digest).map((b) => (b > 127 ? b - 256 : b));
      },
      DigestAlgorithm: { SHA_256: 'SHA_256' }
    },
    Session: {
      getScriptTimeZone() { return 'Asia/Jakarta'; },
      getActiveUser() { return { getEmail: () => activeUserEmail }; },
      getEffectiveUser() { return { getEmail: () => effectiveUserEmail }; }
    },
    ScriptApp: {
      AuthMode: { FULL: 'FULL' },
      requireScopes() {},
      getOAuthToken() { return 'mock-oauth-token'; },
      getProjectTriggers() { return triggers.slice(); },
      newTrigger(handlerName) {
        return {
          timeBased() {
            return {
              everyMinutes() {
                return {
                  create() {
                    const t = { getHandlerFunction: () => handlerName };
                    triggers.push(t);
                    return t;
                  }
                };
              }
            };
          }
        };
      },
      deleteTrigger(t) {
        const idx = triggers.indexOf(t);
        if (idx !== -1) triggers.splice(idx, 1);
      }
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
        if (url.indexOf('https://www.googleapis.com/drive/v3/files/') === 0) {
          const fid = decodeURIComponent(url.split('/files/')[1].split('?')[0]);
          if (driveHook) {
            const customMedia = driveHook('Files.media', fid);
            if (customMedia) return customMedia;
          }
          const f = driveFilesById[fid];
          if (!f) {
            return { getResponseCode: () => 404, getContent: () => [], getContentText: () => '{}' };
          }
          return {
            getResponseCode: () => 200,
            getContent: () => f.bytes.slice(),
            getContentText: () => ''
          };
        }
        const method = url.split('/').pop();
        if (urlFetchHook) {
          const custom = urlFetchHook(method, params);
          if (custom) return custom;
        }
        let body = {};
        if (method === 'getMe') {
          body = { ok: true, result: { username: propsStore.TELEGRAM_BOT_USERNAME, first_name: 'ChickurollBot' } };
        } else if (method === 'getWebhookInfo') {
          body = { ok: true, result: { url: '' } };
        } else if (method === 'getUpdates') {
          body = {
            ok: true,
            result: [{
              update_id: 100,
              message: {
                from: { id: 999000111, is_bot: false, first_name: 'Admin' },
                chat: { id: 999000111, type: 'private' },
                text: '/start'
              }
            }]
          };
        } else if (method === 'getChat') {
          body = { ok: true, result: { id: 999000111, type: 'private' } };
        } else if (method === 'answerCallbackQuery') {
          body = { ok: true, result: true };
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
    getDriveFiles: () => driveFiles,
    getTriggers: () => triggers,
    setFaultHook: (fn) => { faultHook = fn; },
    setUrlFetchHook: (fn) => { urlFetchHook = fn; },
    setDriveHook: (fn) => { driveHook = fn; },
    setActiveEmail: (email) => { activeUserEmail = email; },
    setEffectiveEmail: (email) => { effectiveUserEmail = email; }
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
  const token = 'adm-tok-00001';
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
  const token = 'adm-tok-00002';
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
  const token = 'adm-tok-00003';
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

/* =====================================================
 * SUITE 8: M1 HARDENED AUTH, SESSIONS & RATE LIMITING
 * ===================================================== */
test('M1 Security: Salted token hash, short-lived session, logout, and rate limiting', () => {
  const salt = 'chickuroll-salt-2026';
  const rawSecret = 'OwnerStrongSecret!2026';
  const h = createGasHarness({
    properties: {
      ADMIN_WEB_AUTH_ENABLED: 'true',
      ADMIN_TOKEN_SALT: salt
    }
  });
  h.ctx.initializeDatabase();
  h.propsStore.ADMIN_ACCESS_TOKEN_HASH = h.ctx.saltedHash_(rawSecret, salt);

  // Login issues opaque sessionToken
  const loginRes = h.ctx.adminLogin({ adminToken: rawSecret });
  assert.equal(loginRes.success, true);
  assert.ok(loginRes.data.sessionToken.length >= 32);

  // Protected RPC succeeds with sessionToken
  const sessCheck = h.ctx.adminCheckSession({ sessionToken: loginRes.data.sessionToken });
  assert.equal(sessCheck.success, true);

  // Logout invalidates sessionToken
  h.ctx.adminLogout({ sessionToken: loginRes.data.sessionToken });
  const afterLogout = h.ctx.adminCheckSession({ sessionToken: loginRes.data.sessionToken });
  assert.equal(afterLogout.success, false);
  assert.equal(afterLogout.error.code, 'UNAUTHORIZED');

  // Rate limiting after 5 failed attempts
  for (let i = 0; i < 5; i++) {
    const fail = h.ctx.adminLogin({ adminToken: 'wrong-attempt-' + i });
    assert.equal(fail.success, false);
  }
  const locked = h.ctx.adminLogin({ adminToken: rawSecret });
  assert.equal(locked.success, false);
  assert.equal(locked.error.code, 'RATE_LIMITED');
});

/* =====================================================
 * SUITE 9: M2 QRIS IMAGE MANAGEMENT & IDEMPOTENCY BINDING
 * ===================================================== */
test('M2 QRIS Management: Upload PNG/JPEG, magic-byte validation, versioning, and checkout gate', () => {
  const token = 'qris-admin-secret-123';
  const h = createGasHarness({
    properties: {
      ADMIN_WEB_AUTH_ENABLED: 'true',
      ADMIN_ACCESS_TOKEN_HASH: sha256(token)
    }
  });
  h.ctx.initializeDatabase();
  const auth = { adminToken: token };

  // Valid PNG header bytes
  const validPngB64 = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00]).toString('base64');
  const up1 = h.ctx.adminUploadQrisImage(auth, {
    fileName: 'merchant-qris.png',
    mimeType: 'image/png',
    base64Data: validPngB64
  });
  assert.equal(up1.success, true);
  assert.equal(up1.data.version, 1);
  assert.equal(up1.data.fileId, 'DRV_FILE_1');
  assert.equal(up1.data.qrisAssetRef, 'asset://qris/DRV_FILE_1');

  // Reject fake PNG (JPEG bytes labeled as image/png)
  const fakePngB64 = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10]).toString('base64');
  const badSig = h.ctx.adminUploadQrisImage(auth, {
    fileName: 'fake.png',
    mimeType: 'image/png',
    base64Data: fakePngB64
  });
  assert.equal(badSig.success, false);
  assert.equal(badSig.error.code, 'INVALID_IMAGE_FORMAT');

  // Reject unsupported MIME type
  const badMime = h.ctx.adminUploadQrisImage(auth, {
    fileName: 'bad.gif',
    mimeType: 'image/gif',
    base64Data: validPngB64
  });
  assert.equal(badMime.success, false);

  // Replace with valid JPEG -> version increments to 2 & history preserved
  const up2 = h.ctx.adminUploadQrisImage(auth, {
    fileName: 'merchant-qris-v2.jpg',
    mimeType: 'image/jpeg',
    base64Data: fakePngB64
  });
  assert.equal(up2.success, true);
  assert.equal(up2.data.version, 2);
  const cfg = h.ctx.adminGetQrisConfig(auth).data;
  assert.equal(cfg.historyCount, 1);

  // Disabling QRIS blocks new checkout
  h.ctx.adminUpdateQrisSettings(auth, { qrisEnabled: false, merchantName: 'Chickuroll Official' });
  const p = h.ctx.adminCreateProduct(auth, {
    sku: 'CR-QRIS', name: 'Roll', category: 'Roll', price: 20000, stock: 5
  }).data;
  const blockedOrder = h.ctx.submitOrder({
    customer_name: 'Test', customer_phone: '08123456789', order_type: 'PICKUP',
    idempotency_key: 'qris-disabled-key', items: [{ product_id: p.product_id, quantity: 1 }]
  });
  assert.equal(blockedOrder.success, false);
  assert.equal(blockedOrder.error.code, 'SERVICE_UNAVAILABLE');
});

test('M2 Integrity: Idempotency key payload binding and expiry vs pending_verification race', () => {
  const token = 'race-admin-secret-123';
  const h = createGasHarness({
    properties: {
      ADMIN_WEB_AUTH_ENABLED: 'true',
      ADMIN_ACCESS_TOKEN_HASH: sha256(token)
    }
  });
  h.ctx.initializeDatabase();
  const auth = { adminToken: token };

  const p1 = h.ctx.adminCreateProduct(auth, {
    sku: 'CR-R1', name: 'Roll 1', category: 'Roll', price: 15000, stock: 10
  }).data;

  const o1 = h.ctx.submitOrder({
    customer_name: 'Ayu', customer_phone: '08123456789', order_type: 'PICKUP',
    idempotency_key: 'bound-key-1', items: [{ product_id: p1.product_id, quantity: 1 }]
  });
  assert.equal(o1.success, true);

  // Reusing same idempotency_key with different quantity -> CONFLICT
  const mismatch = h.ctx.submitOrder({
    customer_name: 'Ayu', customer_phone: '08123456789', order_type: 'PICKUP',
    idempotency_key: 'bound-key-1', items: [{ product_id: p1.product_id, quantity: 3 }]
  });
  assert.equal(mismatch.success, false);
  assert.equal(mismatch.error.code, 'CONFLICT');

  // Customer submits payment confirmation BEFORE expiry
  h.ctx.submitPaymentConfirmation({
    order_number: o1.data.order.order_number,
    lookup_token: o1.data.order.lookup_token,
    payment_reference: 'REF-RACE-1'
  });

  // Backdate expires_at past now -> adminExpireOverdueOrders must NOT expire PENDING_VERIFICATION
  h.ctx.dbUpdateById_('Orders', 'order_id', o1.data.order.order_id, {
    expires_at: new Date(Date.now() - 60000).toISOString()
  });
  const exp = h.ctx.adminExpireOverdueOrders(auth).data;
  assert.equal(exp.expiredCount, 0);
  assert.equal(h.ctx.getPublicProductDetail(p1.product_id).data.stock, 9);
});

/* =====================================================
 * SUITE 10: M3 TELEGRAM COMMANDS, NOTIFICATIONS & POLLING
 * ===================================================== */
test('M3 Telegram: Indonesian commands, authorization, notifications, 429 retry, and triggers', () => {
  const token = 'tg-admin-secret-123';
  const h = createGasHarness({
    properties: {
      ADMIN_WEB_AUTH_ENABLED: 'true',
      ADMIN_ACCESS_TOKEN_HASH: sha256(token),
      TELEGRAM_ENABLED: 'true'
    }
  });
  h.ctx.initializeDatabase();
  const auth = { adminToken: token };
  h.ctx.adminCreateProduct(auth, { sku: 'CR-TG', name: 'TG Roll', category: 'Roll', price: 25000, stock: 3 });

  // All 12 commands return non-empty Indonesian text
  const cmds = ['/start', '/menu', '/help', '/dashboard', '/omzet', '/penjualan', '/pesanan', '/pending', '/stok', '/lowstock', '/terlaris', '/status'];
  for (const c of cmds) {
    const res = h.ctx.telegramHandleCommand_(c);
    assert.ok(res && typeof res.text === 'string' && res.text.length > 0, `Command ${c} failed`);
  }
  assert.ok(h.ctx.telegramHandleCommand_('/menu').reply_markup.inline_keyboard.length > 0);

  // Authorization check
  assert.equal(h.ctx.telegramIsAuthorizedAdmin_({ id: 999000111, type: 'private' }, { id: 999000111, is_bot: false }), true);
  assert.equal(h.ctx.telegramIsAuthorizedAdmin_({ id: 123456, type: 'private' }, { id: 123456, is_bot: false }), false);
  assert.equal(h.ctx.telegramIsAuthorizedAdmin_({ id: 999000111, type: 'group' }, { id: 999000111, is_bot: false }), false);

  // Polling processes authorized message, rejects unauthorized user, updates offset
  h.setUrlFetchHook((method) => {
    if (method === 'getUpdates') {
      return {
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({
          ok: true,
          result: [
            {
              update_id: 501,
              message: { from: { id: 999000111, is_bot: false }, chat: { id: 999000111, type: 'private' }, text: '/dashboard' }
            },
            {
              update_id: 502,
              message: { from: { id: 777777, is_bot: false }, chat: { id: 777777, type: 'private' }, text: '/omzet' }
            }
          ]
        })
      };
    }
    return null;
  });
  const pollRes = h.ctx.pollTelegramUpdates();
  assert.equal(pollRes.processed, 1);
  assert.equal(h.propsStore.TELEGRAM_UPDATE_OFFSET, '503');
  h.setUrlFetchHook(null);

  // Notification deduplication
  const n1 = h.ctx.telegramNotifyEvent_('ORDER_CREATED', { order_id: 'ORD_DEDUP', order_number: 'CR-1', total: 25000 });
  const n2 = h.ctx.telegramNotifyEvent_('ORDER_CREATED', { order_id: 'ORD_DEDUP', order_number: 'CR-1', total: 25000 });
  assert.equal(n1.sent, true);
  assert.equal(n2.sent, false);
  assert.equal(n2.reason, 'Duplicate notification suppressed');

  // HTTP 429 retry succeeds on second attempt
  let attempts = 0;
  h.setUrlFetchHook((method) => {
    if (method === 'sendMessage') {
      attempts++;
      if (attempts === 1) {
        return {
          getResponseCode: () => 429,
          getContentText: () => JSON.stringify({ ok: false, parameters: { retry_after: 1 } })
        };
      }
    }
    return null;
  });
  const retrySend = h.ctx.telegramNotifyEvent_('LOW_STOCK', { product_id: 'PRD_RETRY', name: 'Roll', stock: 2 });
  assert.equal(retrySend.sent, true);
  assert.equal(attempts, 2);
  h.setUrlFetchHook(null);

  // Trigger installation is idempotent
  const t1 = h.ctx.telegramInstallPollingTrigger();
  const t2 = h.ctx.telegramInstallPollingTrigger();
  assert.equal(t1.alreadyExisted, false);
  assert.equal(t2.alreadyExisted, true);
  assert.equal(h.getTriggers().length, 1);
  const rem = h.ctx.telegramRemovePollingTrigger();
  assert.equal(rem.removed, 1);
});

/* =====================================================
 * SUITE 11: M4-M6 FRONTEND SAFETY, VOICE, RECONCILIATION & BENCHMARK
 * ===================================================== */
test('M4-M6: HTML XSS safety, Voice incremental events, Reconciliation, Performance, and Final Verification', () => {
  // Verify HTML files have viewport meta and no unsafe innerHTML assignment
  for (const htmlFile of ['Index.html', 'Admin.html']) {
    const html = fs.readFileSync(path.join(SRC_DIR, htmlFile), 'utf8');
    assert.ok(html.includes('name="viewport"'), `${htmlFile} missing viewport meta`);
    assert.equal(/\.innerHTML\s*=/.test(html), false, `${htmlFile} must not assign .innerHTML directly`);
  }

  const token = 'm5-admin-secret-123';
  const h = createGasHarness({
    properties: {
      ADMIN_WEB_AUTH_ENABLED: 'true',
      ADMIN_ACCESS_TOKEN_HASH: sha256(token)
    }
  });
  h.ctx.initializeDatabase();
  const auth = { adminToken: token };

  const prod = h.ctx.adminCreateProduct(auth, {
    sku: 'CR-PERF', name: 'Chickuroll Perf', category: 'Roll', price: 25000, stock: 100
  }).data;

  // Voice incremental polling ignores historical orders before sinceIso
  const beforeIso = new Date(Date.now() + 1000).toISOString();
  const emptyEvents = h.ctx.adminGetNewOrderEvents(auth, beforeIso).data;
  assert.equal(emptyEvents.events.length, 0);

  // Local performance benchmark (20 checkouts + 50 catalog reads)
  const checkoutDurations = [];
  for (let i = 0; i < 20; i++) {
    const t0 = performance.now();
    const res = h.ctx.submitOrder({
      customer_name: 'Bench ' + i,
      customer_phone: '08123456789',
      order_type: 'PICKUP',
      idempotency_key: 'bench-key-' + i,
      items: [{ product_id: prod.product_id, quantity: 1 }]
    });
    assert.equal(res.success, true);
    checkoutDurations.push(performance.now() - t0);
  }
  const avgCheckoutMs = checkoutDurations.reduce((a, b) => a + b, 0) / checkoutDurations.length;
  assert.ok(avgCheckoutMs < 500, `Unexpectedly slow local checkout: ${avgCheckoutMs}ms`);

  // System reconciliation reports healthy
  const rec = h.ctx.adminGetSystemReconciliation(auth).data;
  assert.equal(rec.healthy, true);

  // Consolidated M1-M6 final verification passes and cleans up TEST_ record
  const finalVer = h.ctx.runChickurollFinalVerification();
  assert.equal(finalVer.success, true);
  assert.equal(finalVer.status, 'CLOUD_VERIFICATION_PASS');
  const leftoverTest = h.ctx.dbFindWhere_('Products', (p) => String(p.product_id).startsWith('TEST_'));
  assert.equal(leftoverTest.length, 0);
});

/* =====================================================
 * SUITE 12: M6-R2 ADMIN PROVISIONING, PASSWORD CHANGE & STORE CONFIG
 * ===================================================== */
test('M6-R2 Auth & Store: Provisioning, username/password login, password change, and store config', () => {
  const h = createGasHarness();
  h.ctx.initializeDatabase();

  // Weak password rejected
  assert.throws(() => h.ctx.provisionAdminAccount_('admin', 'weak'), /at least 8 characters/);

  // Provision account with synthetic test password
  const initPw = 'TestOwnerPass2026!';
  const prov = h.ctx.provisionAdminAccount_('admin', initPw, { requirePasswordChange: true });
  assert.equal(prov.provisioned, true);
  assert.equal(prov.username, 'admin');
  assert.equal(prov.role, 'SUPER_ADMIN');

  // Idempotent: second call does not overwrite existing account
  const prov2 = h.ctx.provisionAdminAccount_('admin', 'OtherPass999!', {});
  assert.equal(prov2.provisioned, false);
  assert.equal(prov2.alreadyConfigured, true);

  // Wrong username rejected
  const badUser = h.ctx.adminLogin({ username: 'wronguser', password: initPw });
  assert.equal(badUser.success, false);
  assert.equal(badUser.error.code, 'FORBIDDEN');

  // Valid username + password issues sessionToken with passwordChangeRequired=true
  const loginOk = h.ctx.adminLogin({ username: 'admin', password: initPw });
  assert.equal(loginOk.success, true);
  assert.equal(loginOk.data.username, 'admin');
  assert.equal(loginOk.data.passwordChangeRequired, true);
  const sess1 = loginOk.data.sessionToken;

  // Change password invalidates existing sessionToken
  const newPw = 'RotatedStrongPass99!';
  const cpw = h.ctx.adminChangePassword({ sessionToken: sess1 }, { currentPassword: initPw, newPassword: newPw });
  assert.equal(cpw.success, true);
  assert.equal(cpw.data.reauthRequired, true);

  const oldSessCheck = h.ctx.adminCheckSession({ sessionToken: sess1 });
  assert.equal(oldSessCheck.success, false);
  assert.equal(oldSessCheck.error.code, 'UNAUTHORIZED');

  // Login with new password succeeds and passwordChangeRequired=false
  const login2 = h.ctx.adminLogin({ username: 'admin', password: newPw });
  assert.equal(login2.success, true);
  assert.equal(login2.data.passwordChangeRequired, false);
  const auth = { sessionToken: login2.data.sessionToken };

  // Store configuration & product image upload
  const storeUpd = h.ctx.adminUpdateStoreConfig(auth, {
    storeName: 'CHICKUROLL Test',
    storeIsOpen: true,
    orderExpirationMinutes: 45,
    lowStockThreshold: 7
  });
  assert.equal(storeUpd.success, true);
  assert.equal(h.ctx.getPublicConfig().data.storeName, 'CHICKUROLL Test');

  const validPngB64 = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00]).toString('base64');
  const imgUp = h.ctx.adminUploadProductImage(auth, { mimeType: 'image/png', base64Data: validPngB64 });
  assert.equal(imgUp.success, true);
  assert.ok(imgUp.data.imageUrl.includes('DRV_FILE_'));
});

/* =====================================================
 * SUITE 13: M6-R2 DATABASE INVENTORY, DEMO SEEDING & CLEANUP
 * ===================================================== */
test('M6-R2 Seeding: Consolidated setup, 8 demo products, 30 demo orders, analytics isolation & safe cleanup', () => {
  const h = createGasHarness();
  const setupPw = 'SetupBootstrap99!';

  // Add a real product before seeding to verify preservation
  h.ctx.initializeDatabase();
  h.ctx.provisionAdminAccount_('admin', setupPw, { requirePasswordChange: false });
  const auth = { sessionToken: h.ctx.adminLogin({ username: 'admin', password: setupPw }).data.sessionToken };

  const realProd = h.ctx.adminCreateProduct(auth, {
    sku: 'REAL-001', name: 'Real Menu Item', category: 'Real', price: 35000, stock: 20
  }).data;

  // Run consolidated setup with seedDemo=true
  const setupRes = h.ctx.runChickurollM6R2Setup({ seedDemo: true });
  assert.equal(setupRes.success, true);
  assert.equal(setupRes.demoSeedResult.createdProducts, 8);
  assert.equal(setupRes.demoSeedResult.createdOrders, 30);

  // Idempotent re-seed creates 0 duplicates
  const reseed = h.ctx.adminSeedDemoData(auth).data;
  assert.equal(reseed.createdProducts, 0);
  assert.equal(reseed.createdOrders, 0);

  // Production analytics excludes DEMO_ orders by default
  const prodAnalytics = h.ctx.adminGetSalesAnalytics(auth, { includeDemo: false }).data;
  assert.equal(prodAnalytics.totalOrders, 0);
  assert.equal(prodAnalytics.totalVerifiedRevenue, 0);
  assert.equal(prodAnalytics.demoOrdersCount, 30);

  // Demo-included analytics shows seeded demo orders
  const demoAnalytics = h.ctx.adminGetSalesAnalytics(auth, { includeDemo: true }).data;
  assert.equal(demoAnalytics.totalOrders, 30);
  assert.ok(demoAnalytics.totalVerifiedRevenue > 0);

  // Database inventory audit reports exact counts
  const inv = h.ctx.adminGetDatabaseInventory(auth).data;
  assert.equal(inv.worksheets.Products.demoRecords, 8);
  assert.equal(inv.worksheets.Products.businessRecords, 1);
  assert.equal(inv.worksheets.Orders.demoRecords, 30);

  // Cleanup requires explicit confirmation token and preserves real product
  const badCleanup = h.ctx.adminCleanupDemoData(auth, 'wrong-confirm');
  assert.equal(badCleanup.success, false);

  const cleanup = h.ctx.adminCleanupDemoData(auth, 'CONFIRM_REMOVE_DEMO_DATA').data;
  assert.equal(cleanup.deleted.products, 8);
  assert.equal(cleanup.deleted.orders, 30);
  assert.equal(cleanup.reconciliation.healthy, true);

  // Real product is completely intact
  const stillThere = h.ctx.getPublicProductDetail(realProd.product_id);
  assert.equal(stillThere.success, true);
  assert.equal(stillThere.data.sku, 'REAL-001');
});

/* =====================================================
 * SUITE 14: ZERO-PARAM OWNER BOOTSTRAP & WEB CALLER GUARD
 * ===================================================== */
test('M6-R2 Owner Bootstrap: Zero-param runChickurollM6R2Setup and anonymous web invocation block', () => {
  const h = createGasHarness({
    properties: {
      ADMIN_BOOTSTRAP_PASSWORD: 'OwnerZeroParam2026!',
      DEMO_SEED_APPROVED: 'true'
    }
  });
  h.setEffectiveEmail('owner@chickuroll.local');

  // 1. Anonymous web caller (activeEmail === '') cannot invoke owner-only setup or DB init
  h.setActiveEmail('');
  assert.throws(() => h.ctx.runChickurollM6R2Setup(), /Forbidden: owner-only/);
  assert.throws(() => h.ctx.initializeDatabase(), /Forbidden: owner-only/);
  assert.throws(() => h.ctx.testDatabaseConnection(), /Forbidden: owner-only/);
  assert.throws(() => h.ctx.runChickurollFinalVerification(), /Forbidden: owner-only/);

  // 2. Owner running in Apps Script Editor (activeEmail === effectiveEmail) with ZERO parameters
  h.setActiveEmail('owner@chickuroll.local');
  const res = h.ctx.runChickurollM6R2Setup();

  assert.equal(res.success, true);
  assert.equal(res.adminStatus.username, 'admin');
  assert.equal(res.adminStatus.role, 'SUPER_ADMIN');
  assert.equal(res.adminStatus.provisioned, true);
  assert.equal(res.adminStatus.webAuthEnabled, true);
  assert.equal(res.adminStatus.passwordChangeRequired, true);
  // Temporary bootstrap password must be deleted after provisioning
  assert.equal(h.propsStore.ADMIN_BOOTSTRAP_PASSWORD, undefined);

  // Demo seeding executed via DEMO_SEED_APPROVED=true
  assert.equal(res.demoSeedApproved, true);
  assert.equal(res.demoSeedResult.createdProducts, 8);
  assert.equal(res.demoSeedResult.createdOrders, 30);
  assert.equal(res.worksheetRecordCounts.Products, 8);
  assert.equal(res.worksheetRecordCounts.Orders, 30);

  // Telegram & QRIS remain safely inactive
  assert.equal(res.telegramStatus.telegramEnabled, false);
  assert.equal(res.qrisStatus.qrisConfigured, false);
  assert.equal(res.reconciliation.healthy, true);

  // 3. Re-running with zero parameters is idempotent
  const rerun = h.ctx.runChickurollM6R2Setup();
  assert.equal(rerun.success, true);
  assert.equal(rerun.demoSeedResult.createdProducts, 0);
  assert.equal(rerun.demoSeedResult.createdOrders, 0);
});

/* =====================================================
 * SUITE 15: M7-R2 QRIS & PRODUCT IMAGE STORAGE HOTFIX
 * ===================================================== */
test('M7-R2 Storage: Verified upload, duplicate prevention, fault injection, orphan cleanup & diagnostics', () => {
  const token = 'm7r2-storage-secret-123';
  const h = createGasHarness({
    properties: {
      ADMIN_WEB_AUTH_ENABLED: 'true',
      ADMIN_ACCESS_TOKEN_HASH: sha256(token)
    }
  });
  h.ctx.initializeDatabase();
  const auth = { adminToken: token };
  const validPngB64 = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00]).toString('base64');

  // 1. Anonymous upload rejected
  const anonRes = h.ctx.adminUploadQrisImage({ adminToken: 'bad-token' }, { mimeType: 'image/png', base64Data: validPngB64 });
  assert.equal(anonRes.success, false);
  assert.equal(anonRes.error.code, 'FORBIDDEN');

  // 2. Enabling QRIS without valid image returns QRIS_NOT_CONFIGURED
  const earlyEnable = h.ctx.adminUpdateQrisSettings(auth, { qrisEnabled: true });
  assert.equal(earlyEnable.success, false);
  assert.equal(earlyEnable.error.code, 'QRIS_NOT_CONFIGURED');

  // 3. Oversized (> 2MB) rejected with FILE_TOO_LARGE
  const bigB64 = Buffer.alloc(2 * 1024 * 1024 + 10, 0).toString('base64');
  const overRes = h.ctx.adminUploadQrisImage(auth, { mimeType: 'image/png', base64Data: bigB64 });
  assert.equal(overRes.success, false);
  assert.equal(overRes.error.code, 'FILE_TOO_LARGE');

  // 4. Drive permission denied returns DRIVE_PERMISSION_DENIED
  h.setDriveHook((op) => {
    if (op === 'Files.create') throw new Error('Insufficient Permission (403)');
  });
  const permRes = h.ctx.adminUploadQrisImage(auth, { mimeType: 'image/png', base64Data: validPngB64 });
  assert.equal(permRes.success, false);
  assert.equal(permRes.error.code, 'DRIVE_PERMISSION_DENIED');

  // 5. Folder creation failure returns FOLDER_CREATION_FAILED
  h.setDriveHook((op) => {
    if (op === 'Files.create') throw new Error('Backend Drive service unavailable');
  });
  const folderErr = h.ctx.adminUploadQrisImage(auth, { mimeType: 'image/png', base64Data: validPngB64 });
  assert.equal(folderErr.success, false);
  assert.equal(folderErr.error.code, 'FOLDER_CREATION_FAILED');
  h.setDriveHook(null);

  // 6. Valid QRIS upload succeeds + duplicate identical upload is deduplicated
  const up1 = h.ctx.adminUploadQrisImage(auth, { mimeType: 'image/png', base64Data: validPngB64 });
  assert.equal(up1.success, true);
  assert.equal(up1.data.version, 1);
  assert.ok(up1.data.qrisImageUrl.startsWith('data:image/png;base64,'));

  const upDup = h.ctx.adminUploadQrisImage(auth, { mimeType: 'image/png', base64Data: validPngB64 });
  assert.equal(upDup.success, true);
  assert.equal(upDup.data.deduplicated, true);
  assert.equal(upDup.data.version, 1);

  // 7. Read-back metadata verification failure trashes orphan file AND preserves previous v1 QRIS
  const validJpegB64 = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46]).toString('base64');
  h.setDriveHook((op, id) => {
    if (op === 'Files.get' && String(id).startsWith('DRV_FILE_')) {
      return { id, size: 1, mimeType: 'image/jpeg', trashed: false };
    }
  });
  const verFail = h.ctx.adminUploadQrisImage(auth, { mimeType: 'image/jpeg', base64Data: validJpegB64 });
  assert.equal(verFail.success, false);
  assert.equal(verFail.error.code, 'STORAGE_VERIFICATION_FAILED');
  h.setDriveHook(null);

  // Orphan file was trashed and previous QRIS v1 is preserved
  const trashedFiles = h.getDriveFiles().filter((f) => f.trashed);
  assert.equal(trashedFiles.length, 1);
  assert.equal(h.ctx.adminGetQrisConfig(auth).data.version, 1);

  // 8. Owner-only storage diagnostics passes and cleans up test files
  h.setEffectiveEmail('owner@chickuroll.local');
  h.setActiveEmail('');
  assert.throws(() => h.ctx.runChickurollStorageDiagnostics(), /Forbidden: owner-only/);

  h.setActiveEmail('owner@chickuroll.local');
  const diag = h.ctx.runChickurollStorageDiagnostics();
  assert.equal(diag.overallStorageStatus, 'STORAGE_DIAGNOSTIC_PASS');
  assert.equal(diag.advancedDriveServiceAvailable, true);
  assert.equal(diag.driveAuthorization, true);
  assert.equal(diag.folderAccess, true);
  assert.equal(diag.fileCreation, true);
  assert.equal(diag.fileReadBack, true);
  assert.equal(diag.sha256Integrity, true);
  assert.equal(diag.testFileCleanup, true);
});

/* =====================================================
 * SUITE 16: M7-R2.1 ADVANCED DRIVE v3 INTEGRITY, RECOVERY & DELIVERY
 * ===================================================== */
test('M7-R2.1 Drive v3: Missing service, SHA-256 mismatch, folder recovery & controlled asset delivery', () => {
  const token = 'm7r21-drive-secret-123';
  const h = createGasHarness({
    properties: {
      ADMIN_WEB_AUTH_ENABLED: 'true',
      ADMIN_ACCESS_TOKEN_HASH: sha256(token)
    }
  });
  h.ctx.initializeDatabase();
  const auth = { adminToken: token };
  const validPngB64 = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00]).toString('base64');

  // 1. Missing/corrupted binary read-back (SHA-256 mismatch) trashes orphan file
  h.setDriveHook((op) => {
    if (op === 'Files.media') {
      return {
        getResponseCode: () => 200,
        getContent: () => [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x99, 0x99], // corrupted!
        getContentText: () => ''
      };
    }
  });
  const shaFail = h.ctx.adminUploadQrisImage(auth, { mimeType: 'image/png', base64Data: validPngB64 });
  assert.equal(shaFail.success, false);
  assert.equal(shaFail.error.code, 'INTEGRITY_VERIFICATION_FAILED');
  assert.equal(h.getDriveFiles().filter((f) => f.trashed).length, 1);
  h.setDriveHook(null);

  // 2. Inaccessible existing folder triggers non-destructive recovery to new folder
  h.propsStore.QRIS_ASSETS_FOLDER_ID = 'DRV_FOLDER_MISSING_999';
  const recoveredUp = h.ctx.adminUploadQrisImage(auth, { mimeType: 'image/png', base64Data: validPngB64 });
  assert.equal(recoveredUp.success, true);
  assert.notEqual(h.propsStore.QRIS_ASSETS_FOLDER_ID, 'DRV_FOLDER_MISSING_999');

  // 3. Controlled asset delivery: QRIS & active product allowed, arbitrary file rejected
  h.ctx.adminUpdateQrisSettings(auth, { qrisEnabled: true });
  const qrisAsset = h.ctx.getPublicAssetImage('qris', '');
  assert.equal(qrisAsset.success, true);
  assert.ok(qrisAsset.data.dataUrl.startsWith('data:image/png;base64,'));

  const arbAsset = h.ctx.getPublicAssetImage('arbitrary', recoveredUp.data.fileId);
  assert.equal(arbAsset.success, false);
  assert.equal(arbAsset.error.code, 'FORBIDDEN');

  // Product image upload + public catalog resolution
  const prodImg = h.ctx.adminUploadProductImage(auth, { mimeType: 'image/png', base64Data: validPngB64 });
  assert.equal(prodImg.success, true);
  const prod = h.ctx.adminCreateProduct(auth, {
    sku: 'CR-IMG-1', name: 'Roll With Photo', category: 'Roll', price: 20000, stock: 5, image_url: prodImg.data.imageUrl
  }).data;
  const pubCat = h.ctx.getPublicCatalog({}).data;
  assert.ok(pubCat[0].image_url.startsWith('data:image/png;base64,'));

  // 4. Missing Advanced Drive Service reports ADVANCED_DRIVE_UNAVAILABLE
  h.ctx.Drive = undefined;
  const noDrive = h.ctx.adminUploadProductImage(auth, { mimeType: 'image/png', base64Data: validPngB64 });
  assert.equal(noDrive.success, false);
  assert.equal(noDrive.error.code, 'ADVANCED_DRIVE_UNAVAILABLE');
});
