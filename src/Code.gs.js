
/**
 * CHICKUROLL SMART SALES
 * M0 - Infrastructure Preflight
 */

function testDatabaseConnection() {
  const start = Date.now();
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty("SPREADSHEET_ID");

  console.log("====================================");
  console.log("CHICKUROLL INFRASTRUCTURE PREFLIGHT");
  console.log("====================================");

  if (!id) {
    throw new Error("SPREADSHEET_ID belum diatur.");
  }

  // Database connection
  const db = SpreadsheetApp.openById(id);

  console.log("[PASS] Database connected");
  console.log("Database: " + db.getName());
  console.log("Timezone: " + Session.getScriptTimeZone());

  // Initialize test sheet
  let sheet = db.getSheetByName("System_Test");

  if (!sheet) {
    sheet = db.insertSheet("System_Test");

    sheet.appendRow([
      "Timestamp",
      "Service",
      "Status",
      "Test_ID"
    ]);

    sheet.getRange("A1:D1")
      .setBackground("#13203b")
      .setFontColor("#FFFFFF")
      .setFontWeight("bold");

    sheet.setFrozenRows(1);
  }

  // Write test
  const testId = Utilities.getUuid();

  sheet.appendRow([
    new Date(),
    "Google Apps Script",
    "PASS",
    testId
  ]);

  SpreadsheetApp.flush();

  console.log("[PASS] Database write");

  // Read test
  const values = sheet.getRange(
    2, 4, sheet.getLastRow() - 1, 1
  ).getValues().flat();

  if (!values.includes(testId)) {
    throw new Error("Database read failed.");
  }

  console.log("[PASS] Database read");
  console.log("[PASS] Script Properties");

  sheet.autoResizeColumns(1, 4);

  console.log("Latency: " + (Date.now() - start) + " ms");
  console.log("====================================");
  console.log("STATUS: M0_DATABASE_CONNECTED");
  console.log("====================================");
}



/**
 * =====================================================
 * CHICKUROLL SMART SALES
 * M0 - Final Infrastructure Verification
 * =====================================================
 */

function finalizeChickurollInfrastructure() {
  const start = Date.now();

  chickurollHeader_(
    "CHICKUROLL FINAL INFRASTRUCTURE TEST"
  );

  const props = PropertiesService.getScriptProperties();
  const config = chickurollConfig_();

  // 1. Verify required OAuth permissions.
  ScriptApp.requireScopes(
    ScriptApp.AuthMode.FULL,
    [
      "https://www.googleapis.com/auth/spreadsheets",
      "https://www.googleapis.com/auth/script.external_request"
    ]
  );

  console.log("[PASS] OAuth permissions");

  // 2. Synchronize spreadsheet timezone.
  const db = SpreadsheetApp.openById(
    config.SPREADSHEET_ID
  );

  const oldTimezone = db.getSpreadsheetTimeZone();

  if (oldTimezone !== config.TIMEZONE) {
    db.setSpreadsheetTimeZone(config.TIMEZONE);
    SpreadsheetApp.flush();

    console.log(
      "[FIXED] Database timezone: " +
      oldTimezone + " -> " + config.TIMEZONE
    );
  }

  if (
    db.getSpreadsheetTimeZone() !== config.TIMEZONE ||
    Session.getScriptTimeZone() !== config.TIMEZONE
  ) {
    throw new Error("Timezone verification failed.");
  }

  console.log("[PASS] Timezone consistency");

  // 3. Verify database read/write.
  const database = testDatabaseConnection();

  if (!database.success) {
    throw new Error("Database verification failed.");
  }

  console.log("[PASS] Database infrastructure");

  // 4. Verify administrator configuration.
  const chatId = String(
    props.getProperty("TELEGRAM_ADMIN_CHAT_ID") || ""
  ).trim();

  const userId = String(
    props.getProperty("TELEGRAM_ADMIN_USER_ID") || ""
  ).trim();

  if (!/^\d+$/.test(chatId) || !/^\d+$/.test(userId)) {
    throw new Error("Invalid administrator configuration.");
  }

  if (chatId !== userId) {
    throw new Error(
      "Expected a private administrator chat."
    );
  }

  console.log("[PASS] Administrator configuration");

  // 5. Verify bot identity.
  const bot = chickurollTelegramRequest_("getMe");

  if (
    bot.username !==
    props.getProperty("TELEGRAM_BOT_USERNAME")
  ) {
    throw new Error("Telegram bot identity mismatch.");
  }

  console.log("[PASS] Telegram bot identity");

  // 6. Verify private destination chat.
  const chat = chickurollTelegramRequest_("getChat", {
    chat_id: chatId
  });

  if (
    String(chat.id) !== chatId ||
    chat.type !== "private"
  ) {
    throw new Error("Administrator chat mismatch.");
  }

  console.log("[PASS] Administrator chat verified");

  // 7. Verify polling compatibility.
  const webhook = chickurollTelegramRequest_(
    "getWebhookInfo"
  );

  if (webhook.url) {
    throw new Error("Unexpected Telegram webhook.");
  }

  console.log("[PASS] Polling compatibility");

  // 8. Send a manual infrastructure notification.
  const timestamp = Utilities.formatDate(
    new Date(),
    config.TIMEZONE,
    "dd MMM yyyy HH:mm:ss"
  );

  const message = [
    "🍗 CHICKUROLL SMART SALES",
    "",
    "✅ Infrastructure Test Successful",
    "",
    "🟢 Google Apps Script: Connected",
    "🟢 Google Sheets: Connected",
    "🟢 Telegram API: Connected",
    "🟢 Administrator Chat: Verified",
    "🟢 Timezone: " + config.TIMEZONE,
    "",
    "📊 Environment: " + config.APP_ENV,
    "🕒 " + timestamp + " WIB",
    "",
    "🚀 Core infrastructure is ready.",
    "",
    "This is a development test notification."
  ].join("\n");

  const sent = chickurollTelegramRequest_(
    "sendMessage",
    {
      chat_id: chatId,
      text: message
    }
  );

  if (
    !sent.message_id ||
    String(sent.chat.id) !== chatId
  ) {
    throw new Error("Notification verification failed.");
  }

  console.log("[PASS] Telegram notification sent");
  console.log("Message ID: " + sent.message_id);

  // 9. Save verified infrastructure metadata.
  props.setProperties({
    INFRASTRUCTURE_STATUS: "VERIFIED",
    INFRASTRUCTURE_VERIFIED_AT: new Date().toISOString(),
    TELEGRAM_ENABLED: "false"
  });

  console.log("[PASS] Infrastructure metadata saved");
  console.log("[INFO] Automatic Telegram polling disabled");

  console.log(
    "Total latency: " + (Date.now() - start) + " ms"
  );

  chickurollHeader_(
    "STATUS: M0_INFRASTRUCTURE_VERIFIED"
  );

  return {
    success: true,
    status: "M0_INFRASTRUCTURE_VERIFIED",
    telegramMessageId: sent.message_id,
    latency: Date.now() - start
  };
}
