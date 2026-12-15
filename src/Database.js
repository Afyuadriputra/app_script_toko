/**
 * =====================================================
 * CHICKUROLL SMART SALES SYSTEM
 * =====================================================
 * Module  : Database Layer (Schema, Migration, DAL)
 * Version : 1.0.0
 * Phase   : M1 - Backend Engineering
 * =====================================================
 */

var DB_SCHEMA_VERSION_ = '1';

var DB_SCHEMAS_ = {
  Products: [
    'product_id',
    'sku',
    'name',
    'description',
    'category',
    'price',
    'stock',
    'image_url',
    'is_active',
    'created_at',
    'updated_at'
  ],
  Inventory: [
    'inventory_id',
    'product_id',
    'movement_type',
    'quantity',
    'stock_before',
    'stock_after',
    'reference_id',
    'idempotency_key',
    'note',
    'created_by',
    'created_at'
  ],
  Orders: [
    'order_id',
    'order_number',
    'lookup_token',
    'customer_name',
    'customer_phone',
    'order_type',
    'subtotal',
    'discount',
    'total',
    'order_status',
    'payment_status',
    'idempotency_key',
    'expires_at',
    'notes',
    'created_at',
    'updated_at'
  ],
  Order_Items: [
    'order_item_id',
    'order_id',
    'product_id',
    'product_name',
    'unit_price',
    'quantity',
    'subtotal',
    'created_at'
  ],
  Payments: [
    'payment_id',
    'order_id',
    'payment_method',
    'amount',
    'payment_status',
    'payment_reference',
    'verification_note',
    'verified_by',
    'verified_at',
    'created_at',
    'updated_at'
  ],
  Logs: [
    'log_id',
    'level',
    'module',
    'action',
    'reference_id',
    'message',
    'created_at'
  ],
  System_Test: [
    'Timestamp',
    'Service',
    'Status',
    'Test_ID'
  ]
};

/**
 * Open the configured Google Sheets database.
 * @return {GoogleAppsScript.Spreadsheet.Spreadsheet}
 */
function dbGetSpreadsheet_() {
  var config = chickurollConfig_();
  return SpreadsheetApp.openById(config.SPREADSHEET_ID);
}

/**
 * Get a whitelisted worksheet by name.
 * @param {string} sheetName
 * @return {GoogleAppsScript.Spreadsheet.Sheet}
 */
function dbGetSheet_(sheetName) {
  if (!Object.prototype.hasOwnProperty.call(DB_SCHEMAS_, sheetName)) {
    throw new Error('Unauthorized worksheet access: ' + sheetName);
  }
  var db = dbGetSpreadsheet_();
  var sheet = db.getSheetByName(sheetName);
  if (!sheet) {
    throw new Error('Worksheet not initialized: ' + sheetName);
  }
  return sheet;
}

/**
 * Generate a unique identifier with a readable prefix.
 * @param {string} prefix
 * @return {string}
 */
function dbGenerateId_(prefix) {
  var raw = Utilities.getUuid().replace(/-/g, '').slice(0, 12).toUpperCase();
  return (prefix || 'ID') + '_' + raw;
}

/**
 * Get current ISO-8601 timestamp string.
 * @return {string}
 */
function dbNowIso_() {
  return new Date().toISOString();
}

/**
 * Prevent spreadsheet formula injection on string cells without altering numbers/booleans.
 * @param {*} value
 * @return {*}
 */
function dbSanitizeCell_(value) {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  var str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    return "'" + str;
  }
  return str;
}

/**
 * Convert a sheet row array to a plain object using header mapping.
 * @param {string[]} headers
 * @param {Array} row
 * @return {Object}
 */
function dbRowToObject_(headers, row) {
  var obj = {};
  for (var i = 0; i < headers.length; i++) {
    var val = row[i];
    if (val instanceof Date) {
      val = val.toISOString();
    }
    obj[headers[i]] = val;
  }
  return obj;
}

/**
 * Convert an object to a sheet row array using header mapping.
 * @param {string[]} headers
 * @param {Object} obj
 * @return {Array}
 */
function dbObjectToRow_(headers, obj) {
  var row = [];
  for (var i = 0; i < headers.length; i++) {
    var key = headers[i];
    var val = Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : '';
    row.push(dbSanitizeCell_(val));
  }
  return row;
}

/**
 * Initialize all required worksheets idempotently without destroying existing data.
 * @return {Object} Initialization summary
 */
function initializeDatabase() {
  assertEditorOrOwner_();
  return initializeDatabase_();
}

function initializeDatabase_() {
  var config = chickurollConfig_();
  var db = dbGetSpreadsheet_();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);

  var created = [];
  var existing = [];
  var migrationPreview = [];

  try {
    if (db.getSpreadsheetTimeZone() !== config.TIMEZONE) {
      db.setSpreadsheetTimeZone(config.TIMEZONE);
      SpreadsheetApp.flush();
    }

    var sheetNames = Object.keys(DB_SCHEMAS_);
    for (var i = 0; i < sheetNames.length; i++) {
      var name = sheetNames[i];
      var expectedHeaders = DB_SCHEMAS_[name];
      var sheet = db.getSheetByName(name);

      if (!sheet) {
        sheet = db.insertSheet(name);
        sheet.getRange(1, 1, 1, expectedHeaders.length)
          .setValues([expectedHeaders])
          .setBackground('#13203b')
          .setFontColor('#FFFFFF')
          .setFontWeight('bold');
        sheet.setFrozenRows(1);
        created.push(name);
      } else {
        var lastCol = Math.max(sheet.getLastColumn(), expectedHeaders.length);
        var lastRow = sheet.getLastRow();

        if (lastRow === 0) {
          sheet.getRange(1, 1, 1, expectedHeaders.length)
            .setValues([expectedHeaders])
            .setBackground('#13203b')
            .setFontColor('#FFFFFF')
            .setFontWeight('bold');
          sheet.setFrozenRows(1);
          created.push(name);
        } else {
          var actualHeaders = sheet.getRange(1, 1, 1, expectedHeaders.length).getValues()[0];
          var mismatch = JSON.stringify(actualHeaders) !== JSON.stringify(expectedHeaders);
          if (mismatch) {
            migrationPreview.push({
              sheet: name,
              expected: expectedHeaders,
              actual: actualHeaders,
              action: 'MANUAL_REVIEW_REQUIRED_NO_OVERWRITE'
            });
          }
          existing.push(name);
        }
      }
    }

    var props = PropertiesService.getScriptProperties();
    props.setProperty('DATABASE_SCHEMA_VERSION', DB_SCHEMA_VERSION_);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }

  return {
    success: migrationPreview.length === 0,
    schemaVersion: DB_SCHEMA_VERSION_,
    timezone: db.getSpreadsheetTimeZone(),
    created: created,
    existing: existing,
    migrationPreview: migrationPreview
  };
}

/**
 * Validate all worksheet headers against the expected schema.
 * @return {Object} Validation result
 */
function validateDatabaseSchema() {
  assertEditorOrOwner_();
  return validateDatabaseSchema_();
}

function validateDatabaseSchema_() {
  var db = dbGetSpreadsheet_();
  var sheetNames = Object.keys(DB_SCHEMAS_);
  var issues = [];
  var sheets = {};

  for (var i = 0; i < sheetNames.length; i++) {
    var name = sheetNames[i];
    var expected = DB_SCHEMAS_[name];
    var sheet = db.getSheetByName(name);

    if (!sheet) {
      issues.push('Missing worksheet: ' + name);
      sheets[name] = { exists: false, valid: false };
      continue;
    }

    if (sheet.getLastRow() < 1) {
      issues.push('Empty header row in worksheet: ' + name);
      sheets[name] = { exists: true, valid: false };
      continue;
    }

    var actual = sheet.getRange(1, 1, 1, expected.length).getValues()[0];
    var matches = JSON.stringify(actual) === JSON.stringify(expected);
    if (!matches) {
      issues.push('Header mismatch in worksheet: ' + name);
    }
    sheets[name] = {
      exists: true,
      valid: matches,
      rowCount: Math.max(0, sheet.getLastRow() - 1)
    };
  }

  return {
    valid: issues.length === 0,
    schemaVersion: DB_SCHEMA_VERSION_,
    issues: issues,
    sheets: sheets
  };
}

/**
 * Return database health summary.
 * @return {Object}
 */
function getDatabaseHealth() {
  assertEditorOrOwner_();
  return getDatabaseHealth_();
}

function getDatabaseHealth_() {
  var config = chickurollConfig_();
  var db = dbGetSpreadsheet_();
  var validation = validateDatabaseSchema_();
  var props = PropertiesService.getScriptProperties();

  return {
    connected: true,
    databaseName: db.getName(),
    timezone: db.getSpreadsheetTimeZone(),
    expectedTimezone: config.TIMEZONE,
    timezoneOk: db.getSpreadsheetTimeZone() === config.TIMEZONE,
    schemaVersion: props.getProperty('DATABASE_SCHEMA_VERSION') || '0',
    schemaValid: validation.valid,
    issues: validation.issues,
    sheets: validation.sheets
  };
}

/**
 * Batch-read all records from a whitelisted worksheet.
 * @param {string} sheetName
 * @return {Object[]}
 */
function dbReadAll_(sheetName) {
  var sheet = dbGetSheet_(sheetName);
  var lastRow = sheet.getLastRow();
  if (lastRow <= 1) {
    return [];
  }
  var headers = DB_SCHEMAS_[sheetName];
  var values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
  var results = [];
  for (var i = 0; i < values.length; i++) {
    results.push(dbRowToObject_(headers, values[i]));
  }
  return results;
}

/**
 * Find a single record by ID field.
 * @param {string} sheetName
 * @param {string} idField
 * @param {string} idValue
 * @return {Object|null}
 */
function dbFindById_(sheetName, idField, idValue) {
  var target = String(idValue || '');
  if (!target) {
    return null;
  }
  var records = dbReadAll_(sheetName);
  for (var i = 0; i < records.length; i++) {
    if (String(records[i][idField]) === target) {
      return records[i];
    }
  }
  return null;
}

/**
 * Find records matching a predicate function.
 * @param {string} sheetName
 * @param {Function} predicateFn
 * @return {Object[]}
 */
function dbFindWhere_(sheetName, predicateFn) {
  var records = dbReadAll_(sheetName);
  var matched = [];
  for (var i = 0; i < records.length; i++) {
    if (predicateFn(records[i])) {
      matched.push(records[i]);
    }
  }
  return matched;
}

/**
 * Query records with optional filter, sort, and pagination.
 * @param {string} sheetName
 * @param {Object=} options
 * @return {Object}
 */
function dbQuery_(sheetName, options) {
  var opts = options || {};
  var records = opts.filter ? dbFindWhere_(sheetName, opts.filter) : dbReadAll_(sheetName);

  if (opts.sortBy) {
    var field = opts.sortBy;
    var desc = opts.sortDir === 'desc';
    records.sort(function (a, b) {
      var av = a[field];
      var bv = b[field];
      if (av === bv) return 0;
      if (av === undefined || av === null) return desc ? 1 : -1;
      if (bv === undefined || bv === null) return desc ? -1 : 1;
      return (av < bv ? -1 : 1) * (desc ? -1 : 1);
    });
  }

  var total = records.length;
  var page = Math.max(1, parseInt(opts.page, 10) || 1);
  var pageSize = Math.min(200, Math.max(1, parseInt(opts.pageSize, 10) || 50));
  var start = (page - 1) * pageSize;
  var items = records.slice(start, start + pageSize);

  return {
    items: items,
    total: total,
    page: page,
    pageSize: pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize))
  };
}

/**
 * Insert a single record into a whitelisted worksheet.
 * @param {string} sheetName
 * @param {Object} record
 * @return {Object}
 */
function dbInsert_(sheetName, record) {
  var inserted = dbInsertMany_(sheetName, [record]);
  return inserted[0];
}

/**
 * Batch-insert multiple records into a whitelisted worksheet.
 * @param {string} sheetName
 * @param {Object[]} records
 * @return {Object[]}
 */
function dbInsertMany_(sheetName, records) {
  if (!records || records.length === 0) {
    return [];
  }
  var sheet = dbGetSheet_(sheetName);
  var headers = DB_SCHEMAS_[sheetName];
  var rows = [];
  for (var i = 0; i < records.length; i++) {
    rows.push(dbObjectToRow_(headers, records[i]));
  }
  var startRow = sheet.getLastRow() + 1;
  sheet.getRange(startRow, 1, rows.length, headers.length).setValues(rows);
  return records;
}

/**
 * Update a single record by ID using batch read + single row write.
 * @param {string} sheetName
 * @param {string} idField
 * @param {string} idValue
 * @param {Object} updates
 * @return {Object|null} Updated record or null if not found
 */
function dbUpdateById_(sheetName, idField, idValue, updates) {
  var sheet = dbGetSheet_(sheetName);
  var headers = DB_SCHEMAS_[sheetName];
  var idIndex = headers.indexOf(idField);
  if (idIndex === -1) {
    throw new Error('Unknown ID field ' + idField + ' for ' + sheetName);
  }
  var lastRow = sheet.getLastRow();
  if (lastRow <= 1) {
    return null;
  }

  var values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
  var target = String(idValue || '');
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][idIndex]) === target) {
      var currentObj = dbRowToObject_(headers, values[i]);
      var keys = Object.keys(updates);
      for (var k = 0; k < keys.length; k++) {
        currentObj[keys[k]] = updates[keys[k]];
      }
      var newRow = dbObjectToRow_(headers, currentObj);
      sheet.getRange(i + 2, 1, 1, headers.length).setValues([newRow]);
      return currentObj;
    }
  }
  return null;
}

/**
 * Delete records matching a TEST_ prefix (strictly for test cleanup).
 * @param {string} sheetName
 * @param {string} idField
 * @param {string} idValue
 * @return {boolean}
 */
function dbDeleteTestRecord_(sheetName, idField, idValue) {
  var target = String(idValue || '');
  if (target.indexOf('TEST_') !== 0) {
    throw new Error('Refusing to delete non-test record: ' + target);
  }
  var sheet = dbGetSheet_(sheetName);
  var headers = DB_SCHEMAS_[sheetName];
  var idIndex = headers.indexOf(idField);
  var lastRow = sheet.getLastRow();
  if (lastRow <= 1 || idIndex === -1) {
    return false;
  }
  var values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
  for (var i = values.length - 1; i >= 0; i--) {
    if (String(values[i][idIndex]) === target) {
      sheet.deleteRow(i + 2);
      return true;
    }
  }
  return false;
}

/**
 * Delete only records whose primary ID starts strictly with 'DEMO_'.
 * Never deletes real business records or records matched only by display name.
 * @param {string} sheetName
 * @param {string} idField
 * @return {number} Number of deleted demo rows
 */
function dbDeleteDemoRecords_(sheetName, idField) {
  var sheet = dbGetSheet_(sheetName);
  var headers = DB_SCHEMAS_[sheetName];
  var idIndex = headers.indexOf(idField);
  var lastRow = sheet.getLastRow();
  if (lastRow <= 1 || idIndex === -1) {
    return 0;
  }
  var values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
  var deleted = 0;
  for (var i = values.length - 1; i >= 0; i--) {
    var idVal = String(values[i][idIndex] || '');
    if (idVal.indexOf('DEMO_') === 0) {
      sheet.deleteRow(i + 2);
      deleted++;
    }
  }
  return deleted;
}

/**
 * Inspect all 7 worksheets and produce a sanitized database inventory report.
 * Never exposes customer PII or modifies existing records.
 * @return {Object}
 */
function dbInspectInventory_() {
  var db = dbGetSpreadsheet_();
  var sheetNames = Object.keys(DB_SCHEMAS_);
  var idFields = {
    Products: 'product_id',
    Inventory: 'inventory_id',
    Orders: 'order_id',
    Order_Items: 'order_item_id',
    Payments: 'payment_id',
    Logs: 'log_id',
    System_Test: 'Test_ID'
  };

  var orderIdSet = {};
  var ordersSheet = db.getSheetByName('Orders');
  if (ordersSheet && ordersSheet.getLastRow() > 1) {
    var ordRows = dbReadAll_('Orders');
    for (var oi = 0; oi < ordRows.length; oi++) {
      if (ordRows[oi].order_id) {
        orderIdSet[String(ordRows[oi].order_id)] = true;
      }
    }
  }

  var worksheets = {};
  for (var i = 0; i < sheetNames.length; i++) {
    var name = sheetNames[i];
    var expected = DB_SCHEMAS_[name];
    var sheet = db.getSheetByName(name);
    if (!sheet) {
      worksheets[name] = {
        exists: false,
        headerAvailable: false,
        schemaCompatible: false,
        totalRecords: 0,
        activeRecords: null,
        demoRecords: 0,
        testRecords: 0,
        businessRecords: 0,
        duplicateIds: 0,
        invalidRecords: 0,
        missingRelationships: 0
      };
      continue;
    }

    var lastRow = sheet.getLastRow();
    var headerAvailable = lastRow >= 1;
    var schemaCompatible = false;
    if (headerAvailable) {
      var actualHeaders = sheet.getRange(1, 1, 1, expected.length).getValues()[0];
      schemaCompatible = JSON.stringify(actualHeaders) === JSON.stringify(expected);
    }

    var records = lastRow > 1 ? dbReadAll_(name) : [];
    var idField = idFields[name];
    var seenIds = {};
    var duplicateIds = 0;
    var invalidRecords = 0;
    var demoRecords = 0;
    var testRecords = 0;
    var activeRecords = name === 'Products' ? 0 : null;
    var missingRelationships = 0;

    for (var r = 0; r < records.length; r++) {
      var rec = records[r];
      var idVal = String(rec[idField] || '').trim();
      if (!idVal) {
        invalidRecords++;
      } else {
        if (seenIds[idVal]) duplicateIds++;
        seenIds[idVal] = true;
      }

      if (idVal.indexOf('DEMO_') === 0 || String(rec.reference_id || '').indexOf('DEMO_') === 0) {
        demoRecords++;
      } else if (idVal.indexOf('TEST_') === 0 || name === 'System_Test') {
        testRecords++;
      }

      if (name === 'Products') {
        if (rec.is_active === true || String(rec.is_active).toLowerCase() === 'true') {
          activeRecords++;
        }
        if ((Number(rec.price) || 0) < 0 || (Number(rec.stock) || 0) < 0) {
          invalidRecords++;
        }
      }

      if ((name === 'Order_Items' || name === 'Payments') && rec.order_id && !orderIdSet[String(rec.order_id)]) {
        missingRelationships++;
      }
    }

    worksheets[name] = {
      exists: true,
      headerAvailable: headerAvailable,
      schemaCompatible: schemaCompatible,
      totalRecords: records.length,
      activeRecords: activeRecords,
      demoRecords: demoRecords,
      testRecords: testRecords,
      businessRecords: Math.max(0, records.length - demoRecords - testRecords),
      duplicateIds: duplicateIds,
      invalidRecords: invalidRecords,
      missingRelationships: missingRelationships
    };
  }

  return {
    databaseName: db.getName(),
    timezone: db.getSpreadsheetTimeZone(),
    inspectedAt: dbNowIso_(),
    worksheets: worksheets
  };
}

/**
 * Write a sanitized audit/event log entry to the Logs worksheet.
 * Never throws to avoid masking primary business errors.
 * @param {string} level
 * @param {string} module
 * @param {string} action
 * @param {string} referenceId
 * @param {string} message
 */
function dbLog_(level, module, action, referenceId, message) {
  try {
    var safeMsg = String(message || '').replace(/\d{6,}:[A-Za-z0-9_-]{20,}/g, '[REDACTED_TOKEN]');
    if (safeMsg.length > 500) {
      safeMsg = safeMsg.slice(0, 497) + '...';
    }
    dbInsert_('Logs', {
      log_id: dbGenerateId_('LOG'),
      level: String(level || 'INFO').toUpperCase(),
      module: String(module || 'SYSTEM'),
      action: String(action || 'EVENT'),
      reference_id: String(referenceId || ''),
      message: safeMsg,
      created_at: dbNowIso_()
    });
  } catch (ignore) {
    // Logging must not break primary execution.
  }
}

/**
 * Test Google Sheets database connection (M0 compatibility preserved).
 * @return {Object}
 */
function testDatabaseConnection() {
  assertEditorOrOwner_();
  var start = Date.now();

  chickurollHeader_('CHICKUROLL DATABASE PREFLIGHT');

  var config = chickurollConfig_();

  console.log('[PASS] Script Properties');
  console.log('Application : ' + config.APP_NAME);
  console.log('Environment : ' + config.APP_ENV);

  var timezone = Session.getScriptTimeZone();
  if (timezone !== config.TIMEZONE) {
    throw new Error('Script timezone mismatch.');
  }
  console.log('[PASS] Script timezone: ' + timezone);

  var db = SpreadsheetApp.openById(config.SPREADSHEET_ID);
  console.log('[PASS] Database connected');
  console.log('Database    : ' + db.getName());
  console.log('DB Timezone : ' + db.getSpreadsheetTimeZone());

  if (db.getSpreadsheetTimeZone() !== config.TIMEZONE) {
    console.log('[WARNING] Spreadsheet timezone mismatch');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);

  var testId;
  try {
    var headers = DB_SCHEMAS_.System_Test;
    var sheet = db.getSheetByName('System_Test');

    if (!sheet) {
      sheet = db.insertSheet('System_Test');
      sheet.getRange(1, 1, 1, headers.length)
        .setValues([headers])
        .setBackground('#13203b')
        .setFontColor('#FFFFFF')
        .setFontWeight('bold');
      sheet.setFrozenRows(1);
      sheet.autoResizeColumns(1, 4);
      console.log('[PASS] System_Test initialized');
    }

    var actualHeaders = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
    if (JSON.stringify(actualHeaders) !== JSON.stringify(headers)) {
      throw new Error('System_Test schema mismatch.');
    }
    console.log('[PASS] Worksheet schema verified');

    testId = Utilities.getUuid();
    var row = sheet.getLastRow() + 1;

    sheet.getRange(row, 1, 1, 4).setValues([[
      new Date(),
      'Google Apps Script',
      'PENDING',
      testId
    ]]);
    SpreadsheetApp.flush();
    console.log('[PASS] Database write');

    var record = sheet.getRange(row, 1, 1, 4).getValues()[0];
    if (record[3] !== testId || record[1] !== 'Google Apps Script') {
      throw new Error('Database read verification failed.');
    }
    console.log('[PASS] Database read');

    sheet.getRange(row, 3).setValue('PASS');
    SpreadsheetApp.flush();

    if (sheet.getRange(row, 3).getValue() !== 'PASS') {
      throw new Error('Test status verification failed.');
    }
    console.log('[PASS] Test record verified');
  } finally {
    lock.releaseLock();
  }

  var latency = Date.now() - start;
  console.log('Test ID     : ' + testId);
  console.log('Latency     : ' + latency + ' ms');
  chickurollHeader_('STATUS: M0_DATABASE_CONNECTED');

  return {
    success: true,
    service: 'Google Sheets',
    database: db.getName(),
    testId: testId,
    latency: latency
  };
}
