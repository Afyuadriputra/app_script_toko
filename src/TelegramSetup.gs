
/**
 * =====================================================
 * CHICKUROLL SMART SALES SYSTEM
 * =====================================================
 * Module  : Infrastructure Preflight
 * Version : 2.0.0
 * Phase   : M0 - Infrastructure Engineering
 *
 * Services:
 * - Google Apps Script
 * - Google Sheets Database
 * - Telegram Bot API
 * - Script Properties
 * - OAuth Authorization
 *
 * Environment: Development
 * Timezone   : Asia/Jakarta
 * =====================================================
 */


/**
 * Print execution header.
 */
function chickurollHeader_(title) {
  console.log("========================================");
  console.log(title);
  console.log("========================================");
}


/**
 * Validate application configuration.
 */
function chickurollConfig_() {
  const props = PropertiesService.getScriptProperties();

  const required = [
    "APP_NAME",
    "APP_ENV",
    "SPREADSHEET_ID",
    "TIMEZONE"
  ];

  const config = {};

  required.forEach(key => {
    const value = String(
      props.getProperty(key) || ""
    ).trim();

    if (!value) {
      throw new Error("Missing property: " + key);
    }

    config[key] = value;
  });

  if (!/^[A-Za-z0-9_-]+$/.test(config.SPREADSHEET_ID)) {
    throw new Error("Invalid SPREADSHEET_ID format.");
  }

  return config;
}


/**
 * Test Google Sheets database.
 */
function testDatabaseConnection() {
  const start = Date.now();

  chickurollHeader_("CHICKUROLL DATABASE PREFLIGHT");

  const config = chickurollConfig_();

  console.log("[PASS] Script Properties");
  console.log("Application : " + config.APP_NAME);
  console.log("Environment : " + config.APP_ENV);

  // Verify timezone.
  const timezone = Session.getScriptTimeZone();

  if (timezone !== config.TIMEZONE) {
    throw new Error("Script timezone mismatch.");
  }

  console.log("[PASS] Script timezone: " + timezone);

  // Connect to Google Sheets.
  const db = SpreadsheetApp.openById(
    config.SPREADSHEET_ID
  );

  console.log("[PASS] Database connected");
  console.log("Database    : " + db.getName());
  console.log(
    "DB Timezone : " + db.getSpreadsheetTimeZone()
  );

  if (db.getSpreadsheetTimeZone() !== config.TIMEZONE) {
    console.log("[WARNING] Spreadsheet timezone mismatch");
  }

  // Prevent concurrent script write operations.
  const lock = LockService.getScriptLock();

  lock.waitLock(15000);

  let testId;

  try {
    const headers = [
      "Timestamp",
      "Service",
      "Status",
      "Test_ID"
    ];

    let sheet = db.getSheetByName("System_Test");

    // Initialize test worksheet.
    if (!sheet) {
      sheet = db.insertSheet("System_Test");

      sheet.getRange(1, 1, 1, headers.length)
        .setValues([headers])
        .setBackground("#13203b")
        .setFontColor("#FFFFFF")
        .setFontWeight("bold");

      sheet.setFrozenRows(1);

      sheet.autoResizeColumns(1, 4);

      console.log("[PASS] System_Test initialized");
    }

    // Verify worksheet schema.
    const actualHeaders = sheet
      .getRange(1, 1, 1, headers.length)
      .getValues()[0];

    if (
      JSON.stringify(actualHeaders) !==
      JSON.stringify(headers)
    ) {
      throw new Error("System_Test schema mismatch.");
    }

    console.log("[PASS] Worksheet schema verified");

    // Write test.
    testId = Utilities.getUuid();

    const row = sheet.getLastRow() + 1;

    sheet.getRange(row, 1, 1, 4).setValues([[
      new Date(),
      "Google Apps Script",
      "PENDING",
      testId
    ]]);

    SpreadsheetApp.flush();

    console.log("[PASS] Database write");

    // Read the exact test record.
    const record = sheet
      .getRange(row, 1, 1, 4)
      .getValues()[0];

    if (
      record[3] !== testId ||
      record[1] !== "Google Apps Script"
    ) {
      throw new Error("Database read verification failed.");
    }

    console.log("[PASS] Database read");

    // Mark the test record as successful.
    sheet.getRange(row, 3).setValue("PASS");

    SpreadsheetApp.flush();

    if (sheet.getRange(row, 3).getValue() !== "PASS") {
      throw new Error("Test status verification failed.");
    }

    console.log("[PASS] Test record verified");

  } finally {
    lock.releaseLock();
  }

  const latency = Date.now() - start;

  console.log("Test ID     : " + testId);
  console.log("Latency     : " + latency + " ms");

  chickurollHeader_("STATUS: M0_DATABASE_CONNECTED");

  return {
    success: true,
    service: "Google Sheets",
    database: db.getName(),
    testId: testId,
    latency: latency
  };
}


/**
 * Safe Telegram API request for infrastructure tests.
 * Never logs the token or request URL.
 */
function chickurollTelegramRequest_(method, payload = {}) {
  const props = PropertiesService.getScriptProperties();

  const token = String(
    props.getProperty("TELEGRAM_BOT_TOKEN") || ""
  ).trim();

  if (!/^\d+:[A-Za-z0-9_-]+$/.test(token)) {
    throw new Error("Invalid Telegram token configuration.");
  }

  let response;

  try {
    response = UrlFetchApp.fetch(
      "https://api.telegram.org/bot" + token + "/" + method,
      {
        method: "post",
        contentType: "application/json",
        payload: JSON.stringify(payload),
        muteHttpExceptions: true
      }
    );

  } catch (error) {
    // Do not expose the raw exception or token.
    throw new Error(
      "Telegram request failed: " + method +
      ". Check OAuth and external connectivity."
    );
  }

  const status = response.getResponseCode();

  let result;

  try {
    result = JSON.parse(response.getContentText());
  } catch (error) {
    throw new Error("Invalid Telegram API response.");
  }

  if (status !== 200 || !result.ok) {
    throw new Error(
      "Telegram API error: HTTP " + status
    );
  }

  return result.result;
}


/**
 * Telegram integration preflight.
 *
 * This function does not enable polling triggers
 * or automatically grant administrator access.
 */
function testChickurollTelegram() {
  const start = Date.now();
  const props = PropertiesService.getScriptProperties();

  chickurollHeader_("CHICKUROLL TELEGRAM PREFLIGHT");

  const username = props.getProperty(
    "TELEGRAM_BOT_USERNAME"
  );

  const mode = props.getProperty("TELEGRAM_MODE");

  if (!username || mode !== "polling") {
    throw new Error("Invalid Telegram configuration.");
  }

  // Verify bot identity.
  const bot = chickurollTelegramRequest_("getMe");

  if (bot.username !== username) {
    throw new Error("Telegram bot identity mismatch.");
  }

  console.log("[PASS] Telegram API connected");
  console.log("[PASS] Bot identity verified");
  console.log("Bot name : " + bot.first_name);
  console.log("Username : @" + bot.username);

  // Check polling compatibility.
  const webhook = chickurollTelegramRequest_(
    "getWebhookInfo"
  );

  if (webhook.url) {
    throw new Error(
      "Webhook detected. Polling cannot proceed."
    );
  }

  console.log("[PASS] Polling mode available");

  // Discover candidate administrators.
  const updates = chickurollTelegramRequest_(
    "getUpdates",
    { timeout: 0 }
  );

  const candidates = new Map();

  updates.forEach(update => {
    const msg = update.message;

    if (
      msg &&
      msg.from &&
      !msg.from.is_bot &&
      msg.chat.type === "private" &&
      msg.text === "/start"
    ) {
      candidates.set(String(msg.from.id), {
        name: msg.from.first_name,
        chatId: msg.chat.id,
        userId: msg.from.id
      });
    }
  });

  if (candidates.size === 0) {
    console.log("[PENDING] Send /start to your bot.");

    return {
      success: false,
      connected: true,
      status: "TELEGRAM_USER_DISCOVERY_PENDING"
    };
  }

  candidates.forEach(user => {
    console.log("----------------------------------------");
    console.log("Telegram admin candidate:");
    console.log("Name    : " + user.name);
    console.log("Chat ID : " + user.chatId);
    console.log("User ID : " + user.userId);
  });

  console.log("[PASS] Telegram user discovery");
  console.log("Candidates : " + candidates.size);
  console.log("Latency    : " + (Date.now() - start) + " ms");

  chickurollHeader_("STATUS: M0_TELEGRAM_API_CONNECTED");

  return {
    success: true,
    service: "Telegram Bot API",
    username: bot.username,
    candidateCount: candidates.size
  };
}


/**
 * Integrated infrastructure preflight.
 */
function testChickurollInfrastructure() {
  const start = Date.now();

  chickurollHeader_("CHICKUROLL SMART SALES SYSTEM");
  console.log("Infrastructure Preflight v2.0.0");

  // Require necessary OAuth permissions.
  ScriptApp.requireScopes(
    ScriptApp.AuthMode.FULL,
    [
      "https://www.googleapis.com/auth/spreadsheets",
      "https://www.googleapis.com/auth/script.external_request"
    ]
  );

  console.log("[PASS] Required OAuth scopes");

  const results = [];

  // Test database.
  try {
    const database = testDatabaseConnection();

    results.push({
      service: "Google Sheets",
      status: database.success ? "PASS" : "FAIL"
    });

  } catch (error) {
    results.push({
      service: "Google Sheets",
      status: "FAIL"
    });

    console.log("[FAIL] Database preflight failed.");
  }

  // Test Telegram.
  try {
    const telegram = testChickurollTelegram();

    results.push({
      service: "Telegram Bot API",
      status: telegram.success ? "PASS" : "PENDING"
    });

  } catch (error) {
    results.push({
      service: "Telegram Bot API",
      status: "FAIL"
    });

    console.log("[FAIL] Telegram preflight failed.");
  }

  // Execution summary.
  chickurollHeader_("INFRASTRUCTURE SUMMARY");

  results.forEach(result => {
    console.log(
      "[" + result.status + "] " + result.service
    );
  });

  const passed = results.filter(
    result => result.status === "PASS"
  ).length;

  const ready = passed === results.length;

  console.log("----------------------------------------");
  console.log("Passed  : " + passed + "/" + results.length);
  console.log("Latency : " + (Date.now() - start) + " ms");

  const status = ready
    ? "M0_CORE_INFRASTRUCTURE_VERIFIED"
    : "M0_INFRASTRUCTURE_PARTIAL";

  chickurollHeader_("STATUS: " + status);

  return {
    success: ready,
    status: status,
    results: results
  };
}
