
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
