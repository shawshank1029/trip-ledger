/**
 * Sheet IO. Reads 工作表1 once, then only writes 設定 / App資料 / 收據明細.
 *
 * 工作表1 columns (row 1), left as the owner's formula sheet:
 * A 日期, B 項目, C 類型/活動, D 日幣, E 匯率 (value lives on E2),
 * F 台幣, G 備註, H 平分人數, I 平分參考(JPY), J 平分參考(TWD),
 * K 檢查, then the first name block (小明…小靜) is each person's share,
 * R 支付者. A second name block after 支付者 is the balance formulas.
 * Since v0.16 this file also updates or clears the linked row when an entry is edited or deleted,
 * and writes the entry id into column Z (App帳目id) to keep the link.
 */
// 綁定在試算表上的專案會直接用 getActiveSpreadsheet()；只有獨立專案才需要在這裡填試算表 ID。
var SPREADSHEET_ID = "";
var TAB_SETTINGS = "設定";
var TAB_EXPENSES = "App資料";
var TAB_RECEIPTS = "收據明細";
var LEGACY_TAB = "工作表1";
var RATE_MISSING_MESSAGE = "請在設定頁填匯率";
var DEFAULT_MEMBERS = ["小明", "小華", "阿美", "大雄", "小靜"];
var EXPENSE_HEADERS = ["id", "日期", "項目", "類型", "幣別", "原幣金額", "支付者", "分攤", "備註", "收據id", "來源", "來源列", "建立時間", "更新時間"];
var RECEIPT_HEADERS = ["收據id", "序號", "原文", "繁中", "金額", "幣別", "分攤", "帳目id", "店家", "日期"];
var LEGACY_LABELS = {
  日期: 1,
  項目: 1,
  "類型/活動": 1,
  日幣: 1,
  匯率: 1,
  台幣: 1,
  備註: 1,
  平分人數: 1,
  "平分參考(JPY)": 1,
  "平分參考(TWD)": 1,
  支付者: 1,
};

function spreadsheet_() {
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;
  if (!SPREADSHEET_ID) throw new Error("找不到綁定的試算表");
  return SpreadsheetApp.openById(SPREADSHEET_ID);
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function ensureSetup_() {
  ensureSheet_(TAB_SETTINGS, ["鍵", "值"]);
  ensureSheet_(TAB_EXPENSES, EXPENSE_HEADERS);
  ensureSheet_(TAB_RECEIPTS, RECEIPT_HEADERS);
  seedDefaults_();
  maybeImportLegacy_();
}

function ensureSheet_(name, headers) {
  var ss = spreadsheet_();
  var sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  var first = String(sheet.getRange(1, 1).getValue() || "");
  if (!first) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight("bold");
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function settingsMap_() {
  var sheet = ensureSheet_(TAB_SETTINGS, ["鍵", "值"]);
  var values = sheet.getDataRange().getValues();
  var map = {};
  for (var i = 1; i < values.length; i++) {
    if (values[i][0] !== "" && values[i][0] != null) map[String(values[i][0])] = values[i][1];
  }
  return map;
}

function writeSetting_(key, value) {
  var sheet = ensureSheet_(TAB_SETTINGS, ["鍵", "值"]);
  var values = sheet.getDataRange().getValues();
  for (var i = 1; i < values.length; i++) {
    if (String(values[i][0]) === key) {
      sheet.getRange(i + 1, 2).setValue(value);
      return;
    }
  }
  sheet.appendRow([key, value]);
}

function seedDefaults_() {
  var current = settingsMap_();
  // Name, dates and rate come from the 設定 tab only; no trip-specific defaults.
  // A rate found on 工作表1 E2 may be copied once; otherwise it stays empty and the app asks for it.
  if (current["匯率"] === undefined || current["匯率"] === "") {
    var legacyRate = readLegacyRate_();
    if (legacyRate) writeSetting_("匯率", legacyRate);
  }
  if (!current["成員"]) {
    var names = readLegacyMembers_();
    writeSetting_("成員", (names.length ? names : DEFAULT_MEMBERS).join("、"));
  }
}

function legacySheet_() {
  var ss = spreadsheet_();
  var named = ss.getSheetByName(LEGACY_TAB);
  if (named) return named;
  var sheets = ss.getSheets();
  for (var i = 0; i < sheets.length; i++) {
    var title = sheets[i].getName();
    if (title === TAB_EXPENSES || title === TAB_SETTINGS || title === TAB_RECEIPTS) continue;
    if (String(sheets[i].getRange(1, 1).getValue()) === "日期") return sheets[i];
  }
  return null;
}

function readLegacyRate_() {
  var sheet = legacySheet_();
  if (!sheet) return null;
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn() || 1).getValues()[0];
  var rateCol = headerIndex_(headers)["匯率"];
  if (rateCol == null) return null;
  var value = num_(sheet.getRange(2, rateCol + 1).getValue());
  return value && value > 0 ? value : null;
}

function readLegacyMembers_() {
  var layout = legacyLayout_();
  return layout ? layout.members : [];
}

function legacyLayout_() {
  var sheet = legacySheet_();
  if (!sheet) return null;
  var lastCol = Math.max(sheet.getLastColumn(), 1);
  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (cell) {
    return String(cell || "").trim();
  });
  var index = headerIndex_(headers);
  var payerCol = index["支付者"];
  if (payerCol == null) payerCol = headers.length;
  var members = [];
  for (var c = 0; c < payerCol; c++) {
    if (!headers[c] || LEGACY_LABELS[headers[c]]) continue;
    members.push({ name: headers[c], column: c });
  }
  return { sheet: sheet, headers: headers, index: index, members: members.map(function (m) { return m.name; }), memberCols: members };
}

function maybeImportLegacy_() {
  if (String(settingsMap_()["已匯入工作表1"]) === "是") return;
  if (expenseCount_() > 0) {
    writeSetting_("已匯入工作表1", "是");
    return;
  }
  var layout = legacyLayout_();
  var imported = 0;
  if (layout && layout.index["項目"] != null) {
    var sheet = layout.sheet;
    var lastRow = sheet.getLastRow();
    if (lastRow >= 3) {
      var values = sheet.getRange(3, 1, lastRow - 2, sheet.getLastColumn()).getValues();
      var trip = tripFromSettings_();
      for (var i = 0; i < values.length; i++) {
        var record = legacyRecord_(values[i], layout, i + 3, trip);
        if (record) {
          appendExpense_(record);
          imported += 1;
        }
      }
    }
  }
  writeSetting_("已匯入工作表1", "是");
  return imported;
}

function legacyRecord_(row, layout, sheetRow, trip) {
  var item = String(row[layout.index["項目"]] || "").trim();
  if (!item || item === "TOTAL") return null;
  var jpy = num_(row[layout.index["日幣"]]);
  var twd = num_(row[layout.index["台幣"]]);
  var currency = jpy ? "JPY" : "TWD";
  var amount = jpy || twd;
  if (!amount || amount <= 0) return null;
  var spentOn = snapLegacyDate_(row[layout.index["日期"]], trip);
  if (!spentOn) return null;
  var shareNames = [];
  layout.memberCols.forEach(function (member) {
    var value = row[member.column];
    if (value === "" || value == null) return;
    var n = num_(value);
    if (n === 0) return;
    shareNames.push(member.name);
  });
  if (!shareNames.length) shareNames = trip.members.map(function (member) { return member.name; });
  var payer = String(row[layout.index["支付者"]] || "").trim();
  return {
    id: Utilities.getUuid(),
    spentOn: spentOn,
    item: item,
    category: String(row[layout.index["類型/活動"]] || item).trim() || item,
    currency: currency,
    amount: amount,
    payerName: payer,
    memberNames: shareNames,
    note: String(row[layout.index["備註"]] || "").trim(),
    receiptId: "",
    source: "工作表1",
    sourceRow: sheetRow,
  };
}

function snapLegacyDate_(value, trip) {
  var iso = isoFromSheetValue_(value);
  if (!iso) return "";
  var parts = iso.split("-");
  var inferred = inferDate(Number(parts[1]), Number(parts[2]), trip.startDate, trip.endDate);
  if (inferred.ok && inferred.inRange) return inferred.iso;
  return iso;
}

function isoFromSheetValue_(value) {
  if (Object.prototype.toString.call(value) === "[object Date]" && !isNaN(value.getTime())) {
    var tz = spreadsheet_().getSpreadsheetTimeZone() || "Asia/Taipei";
    return Utilities.formatDate(value, tz, "yyyy-MM-dd");
  }
  if (typeof value === "number" && isFinite(value) && value > 20000 && value < 80000) {
    var serial = new Date(Math.round((value - 25569) * 86400000));
    return serial.getUTCFullYear() + "-" + pad2_(serial.getUTCMonth() + 1) + "-" + pad2_(serial.getUTCDate());
  }
  var text = String(value || "").trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  var md = text.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/);
  if (!md) return "";
  var year = md[3] ? Number(md[3]) : 2026;
  if (year < 100) year += 2000;
  return year + "-" + pad2_(md[1]) + "-" + pad2_(md[2]);
}

function tripFromSettings_() {
  var map = settingsMap_();
  var names = String(map["成員"] || "")
    .split(/[、,\n]/)
    .map(function (name) { return name.trim(); })
    .filter(Boolean);
  if (!names.length) names = DEFAULT_MEMBERS.slice();
  var rate = num_(map["匯率"]);
  if (!(rate > 0)) rate = null;
  return {
    name: String(map["名稱"] || ""),
    startDate: settingDate_(map["開始"]),
    endDate: settingDate_(map["結束"]),
    rate: rate,
    rateMissing: rate == null,
    members: names.map(function (name, position) {
      return { id: name, name: name, position: position };
    }),
  };
}

function settingDate_(value) {
  if (value === "" || value == null) return "";
  if (Object.prototype.toString.call(value) === "[object Date]") return isoFromSheetValue_(value);
  return String(value).slice(0, 10);
}

function expenseCount_() {
  return readExpenseRows_().length;
}

function readExpenseRows_() {
  var sheet = ensureSheet_(TAB_EXPENSES, EXPENSE_HEADERS);
  var values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];
  var index = headerIndex_(values[0]);
  if (index.id == null) return [];
  var rows = [];
  for (var i = 1; i < values.length; i++) {
    var id = String(values[i][index.id] || "").trim();
    if (!id) continue;
    rows.push({
      sheetRow: i + 1,
      id: id,
      spentOn: isoFromSheetValue_(values[i][index["日期"]]),
      item: String(values[i][index["項目"]] || ""),
      category: String(values[i][index["類型"]] || ""),
      currency: String(values[i][index["幣別"]] || "TWD") === "JPY" ? "JPY" : "TWD",
      amount: num_(values[i][index["原幣金額"]]) || 0,
      payerName: String(values[i][index["支付者"]] || ""),
      shareText: String(values[i][index["分攤"]] || ""),
      note: String(values[i][index["備註"]] || ""),
      receiptId: String(values[i][index["收據id"]] || ""),
      source: String(values[i][index["來源"]] || ""),
      sourceRow: values[i][index["來源列"]] || "",
    });
  }
  return rows;
}

function publicState_() {
  var trip = tripFromSettings_();
  var rows = readExpenseRows_();
  var memberNameList = trip.members.map(function (member) { return member.name; });
  var expenses = rows.map(function (row) {
    var share = parseShareCell_(row.shareText, memberNameList);
    row.memberNames = share.names;
    var ordered = trip.members.filter(function (member) {
      return row.memberNames.indexOf(member.name) !== -1;
    });
    var twdCents = toTwdCents(row.amount, row.currency, trip.rate);
    var custom = customSharesFor_(share, ordered, row.amount);
    var parts = custom
      ? splitCustomToTwdCents(twdCents, ordered, row.payerName, custom, row.currency, trip.rate)
      : splitEqualWithRemainder(twdCents, ordered, row.payerName);
    return {
      id: row.id,
      spentOn: row.spentOn,
      item: row.item,
      category: row.category,
      amount: row.amount,
      currency: row.currency,
      payerName: row.payerName,
      payerId: row.payerName,
      memberNames: ordered.map(function (member) { return member.name; }),
      splitMode: custom ? "custom" : "equal",
      customShares: custom ? ordered.map(function (member) { return { name: member.name, amount: custom[member.name] }; }) : [],
      note: row.note,
      receiptId: row.receiptId,
      source: row.source,
      twdCents: twdCents,
      shares: ordered.map(function (member, index) {
        return { name: member.name, memberId: member.id, twdCents: parts[index] || 0 };
      }),
    };
  });
  expenses.sort(function (a, b) {
    if (a.spentOn !== b.spentOn) return a.spentOn < b.spentOn ? 1 : -1;
    return 0;
  });
  var summary = buildSummary(trip.members, expenses);
  var props = PropertiesService.getScriptProperties();
  return {
    receiptMerchants: rows.some(function (row) { return row.receiptId.trim() !== ""; }) ? readReceiptMerchants_() : {},
    trip: {
      name: trip.name,
      startDate: trip.startDate,
      endDate: trip.endDate,
      rate: trip.rate,
      rateText: trip.rateMissing ? "未設定" : formatRate(trip.rate),
      rateMissing: trip.rateMissing,
    },
    members: trip.members,
    expenses: expenses,
    summary: {
      totalTwdCents: summary.totalTwdCents,
      totalText: formatTwdFromCents(summary.totalTwdCents),
      balances: summary.balances.map(function (balance) {
        return {
          name: balance.name,
          position: balance.position,
          paidCents: balance.paidCents,
          owedCents: balance.owedCents,
          netCents: balance.netCents,
          paidText: formatTwdFromCents(balance.paidCents),
          owedText: formatTwdFromCents(balance.owedCents),
          netText: formatTwdFromCents(Math.abs(balance.netCents)),
          direction: balance.netCents > 0 ? "receive" : balance.netCents < 0 ? "pay" : "even",
        };
      }),
      transfers: summary.transfers.map(function (transfer) {
        return {
          fromName: transfer.fromName,
          toName: transfer.toName,
          text: formatTwdFromCents(transfer.amountCents),
        };
      }),
    },
    receipt: {
      provider: String(props.getProperty("RECEIPT_PROVIDER") || "gemini"),
      ready: Boolean(props.getProperty("GEMINI_API_KEY") || props.getProperty("OPENAI_API_KEY")),
    },
  };
}


// v0.17：只讀取「收據明細」的店家，給明細頁的收據母項顯示；失敗時由前端改用備註。
function readReceiptMerchants_() {
  var merchants = {};
  try {
    var sheet = spreadsheet_().getSheetByName(TAB_RECEIPTS);
    if (!sheet) return merchants;
    var values = sheet.getDataRange().getValues();
    if (values.length < 2) return merchants;
    var index = headerIndex_(values[0]);
    if (index["收據id"] == null || index["店家"] == null) return merchants;
    for (var i = 1; i < values.length; i++) {
      var id = String(values[i][index["收據id"]] || "").trim();
      var raw = values[i][index["店家"]];
      var merchant = String(raw == null ? "" : raw).trim();
      if (id && merchant && !Object.prototype.hasOwnProperty.call(merchants, id)) {
        Object.defineProperty(merchants, id, { value: merchant, enumerable: true, writable: true, configurable: true });
      }
    }
  } catch (err) {
    return {};
  }
  return merchants;
}

// ---------------------------------------------------------------------------
// v0.16：App資料 與 工作表1 的連結（工作表1 Z 欄「App帳目id」）
// 每一筆 App 帳目的 id 寫在工作表1 同一列的 Z 欄。之後修改／刪除都用 id 找列，
// 所以有人手動插入、刪除或重新排序工作表1 的列，連結也不會跑掉。
// Z 欄只放 id，不影響 A–X 的公式與總計。
// ---------------------------------------------------------------------------
var LEGACY_ID_COL = 26; // Z
var LEGACY_ID_HEADER = "App帳目id";
var LEGACY_FORMULA_COLS = { 6: 1, 9: 1, 10: 1, 11: 1 }; // F, I, J, K：只放公式，永遠不清除

function legacySyncFail_(action, reason) {
  return "這筆已在 App " + action + "，但沒有同步到工作表1：" + reason;
}

function legacyIdText_(value) {
  return String(value == null ? "" : value).trim();
}

// 讀出工作表1 的欄位位置、成員欄與每一列（第 3 列起）的內容與 Z 欄 id。
function legacyTable_() {
  var sheet = spreadsheet_().getSheetByName(LEGACY_TAB);
  if (!sheet) return null;
  var lastCol = Math.max(sheet.getLastColumn(), 1);
  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (cell) {
    return String(cell || "").trim();
  });
  var index = headerIndex_(headers);
  var payerCol = index["支付者"];
  if (payerCol == null) return { sheet: sheet, error: "工作表1 找不到「支付者」欄" };
  var memberCols = {};
  for (var c = 0; c < payerCol; c++) {
    if (!headers[c] || LEGACY_LABELS[headers[c]] || headers[c] === "檢查" || LEGACY_FORMULA_COLS[c + 1]) continue;
    if (memberCols[headers[c]] == null) memberCols[headers[c]] = c;
  }
  var lastRow = Math.max(sheet.getLastRow(), 2);
  var width = Math.max(lastCol, LEGACY_ID_COL);
  var values = sheet.getRange(1, 1, lastRow, width).getValues();
  var rows = [];
  for (var r = 3; r <= lastRow; r++) {
    var row = values[r - 1] || [];
    rows.push({
      row: r,
      values: row,
      id: legacyIdText_(row[LEGACY_ID_COL - 1]),
      item: String(row[index["項目"]] == null ? "" : row[index["項目"]]).trim(),
    });
  }
  return {
    sheet: sheet,
    headers: headers,
    index: index,
    payerCol: payerCol,
    memberCols: memberCols,
    members: Object.keys(memberCols),
    rows: rows,
    lastRow: lastRow,
    idHeader: legacyIdText_((values[0] || [])[LEGACY_ID_COL - 1]),
  };
}

function legacyRowsWithId_(table, id) {
  return table.rows.filter(function (entry) { return entry.id === id; }).map(function (entry) { return entry.row; });
}

function ensureLegacyIdColumn_(sheet) {
  if (typeof sheet.getMaxColumns === "function" && typeof sheet.insertColumnsAfter === "function") {
    var max = sheet.getMaxColumns();
    if (max < LEGACY_ID_COL) sheet.insertColumnsAfter(max, LEGACY_ID_COL - max);
  }
}

function writeLegacyId_(table, row, id) {
  var sheet = table.sheet;
  ensureLegacyIdColumn_(sheet);
  if (!table.idHeader) {
    sheet.getRange(1, LEGACY_ID_COL).setValue(LEGACY_ID_HEADER);
    table.idHeader = LEGACY_ID_HEADER;
  }
  var cell = sheet.getRange(row, LEGACY_ID_COL);
  cell.setValue(id);
  if (typeof cell.setFontColor === "function") cell.setFontColor("#999999");
}

// 檢查這筆帳能不能寫進工作表1（與新增時相同的檢查），並算出 L–P 的分攤金額。
function legacyPlan_(record, trip, table) {
  var memberCols = table.memberCols;
  var payerName = String(record.payerName || "").trim();
  if (table.members.indexOf(payerName) === -1) {
    return { error: "支付者「" + payerName + "」和工作表1 第 1 列的成員名字不一致" };
  }
  var splitters = trip.members
    .filter(function (member) { return record.memberNames.indexOf(member.name) !== -1; })
    .map(function (member) { return member.name; });
  if (!splitters.length) return { error: "沒有分攤成員" };
  for (var k = 0; k < splitters.length; k++) {
    if (memberCols[splitters[k]] == null) return { error: "分攤成員「" + splitters[k] + "」不在工作表1 第 1 列" };
  }
  var currency = record.currency === "JPY" ? "JPY" : "TWD";
  if (currency === "JPY" && trip.rateMissing) return { error: RATE_MISSING_MESSAGE };
  var twdCents = toTwdCents(record.amount, currency, trip.rate);
  var splitterObjs = splitters.map(function (name) { return { name: name }; });
  var parts = record.splitMode === "custom" && record.customMap
    ? splitCustomToTwdCents(twdCents, splitterObjs, payerName, record.customMap, currency, trip.rate)
    : splitEqualWithRemainder(twdCents, splitterObjs, payerName);
  return { payerName: payerName, splitters: splitters, currency: currency, parts: parts };
}

// 把一筆帳寫到工作表1 第 row 列。新增與修改共用，算法完全相同。
// 只寫 A、B、C、D、F（台幣時）、G、H、成員分攤欄、R；F／I／J／K 的公式保持不動。
function writeLegacyRow_(table, row, record, plan) {
  var sheet = table.sheet;
  sheet.getRange(row, 1).setValue(legacyDateValue_(record.spentOn));
  sheet.getRange(row, 2).setValue(String(record.item || ""));
  sheet.getRange(row, 3).setValue(String(record.category || ""));
  if (plan.currency === "JPY") {
    sheet.getRange(row, 4).setValue(Number(record.amount));
    // 原本是台幣（F 是數字）改成日幣時，把 F 還原成 =D*匯率 公式。
    var f = sheet.getRange(row, 6).getValue();
    if (!(typeof f === "string" && f.charAt(0) === "=")) setCellFormula_(sheet, row, 6, "=D" + row + "*E$2");
  } else {
    sheet.getRange(row, 4).setValue("");
    sheet.getRange(row, 6).setValue(Number(record.amount));
  }
  sheet.getRange(row, 7).setValue(record.note ? String(record.note) : "");
  sheet.getRange(row, 8).setValue(plan.splitters.length);
  table.members.forEach(function (name) {
    var i = plan.splitters.indexOf(name);
    sheet.getRange(row, table.memberCols[name] + 1).setValue(i === -1 ? "" : Math.round(plan.parts[i]) / 100);
  });
  sheet.getRange(row, table.payerCol + 1).setValue(plan.payerName);
}

// 工作表1 第 2 列 L–P 的合計是 =SUM(L3:L93) 這種固定範圍；若新列超過範圍，就把範圍延伸到新列。
function extendLegacyTotals_(sheet, target) {
  for (var c = 12; c <= 16; c++) {
    var cell = sheet.getRange(2, c);
    var f = cell.getValue();
    if (typeof f !== "string") continue;
    var m = f.match(/^=SUM\(([A-Z]+)(\d+):([A-Z]+)(\d+)\)$/i);
    if (!m || Number(m[4]) >= target) continue;
    setCellFormula_(sheet, 2, c, "=SUM(" + m[1] + m[2] + ":" + m[3] + target + ")");
  }
}

function appendLegacyLinked_(table, record, trip, id, action) {
  var plan = legacyPlan_(record, trip, table);
  if (plan.error) return legacySyncFail_(action, plan.error);
  var sheet = table.sheet;
  var target = legacyNextRow_(sheet);
  if (target > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), target - sheet.getMaxRows());
  writeLegacyRow_(table, target, record, plan);
  extendLegacyTotals_(sheet, target);
  if (id) writeLegacyId_(table, target, id);
  return "";
}

/**
 * 新增一筆帳後同步到「工作表1」，並在 Z 欄寫入這筆帳的 id。
 * 不會丟出錯誤：成功或沒有工作表1 時回傳 ""，否則回傳警告文字。
 */
function syncExpenseToLegacy_(record, trip, id) {
  try {
    var table = legacyTable_();
    if (!table) return "";
    if (table.error) return syncSkip_(table.error);
    return appendLegacyLinked_(table, record, trip, id, "存進");
  } catch (err) {
    return syncSkip_(err && err.message ? err.message : String(err));
  }
}

// 找出某筆 App 帳目在工作表1 的列。
// 1) Z 欄 id 相同 → 就是那一列（重複出現時視為衝突，不動任何列）。
// 2) 沒有 id 連結時，用「日期＋項目＋金額＋支付者＋分攤」找還沒有 id 的列：
//    只有剛好一列、而且這組內容在 App資料 裡也只有這一筆時才採用並補上 id；
//    否則回報找不到或多筆無法判斷，絕不猜。
function locateLegacyRow_(table, id, trip, before) {
  var hits = legacyRowsWithId_(table, id);
  if (hits.length === 1) return { row: hits[0], how: "id" };
  if (hits.length > 1) return { conflict: "工作表1 有 " + hits.length + " 列都記著這筆帳的 id（第 " + hits.join("、") + " 列），無法判斷要改哪一列" };
  var mine = before;
  if (!mine) return { none: true };
  var key = appMatchKey_(mine, trip);
  if (!key) return { none: true };
  // 修改前內容相同的其他 App 帳目若還在，就不能確定是哪一列。
  var otherApps = readExpenseRows_().filter(function (row) { return row.id !== id && appMatchKey_(row, trip) === key; });
  var candidates = table.rows.filter(function (entry) {
    return !entry.id && legacyRowHasData_(entry) && legacyKeysFor_(entry, table, trip).indexOf(key) !== -1;
  });
  if (candidates.length === 1 && otherApps.length === 0) return { row: candidates[0].row, how: "match" };
  if (candidates.length >= 1) {
    return { conflict: "工作表1 第 " + candidates.map(function (c) { return c.row; }).join("、") + " 列內容相同，無法判斷是哪一列，請先執行 linkSheet1Rows() 檢查" };
  }
  return { none: true };
}

/**
 * App 修改一筆帳後，更新工作表1 對應的那一列；找不到對應列時，新增一列並連結。
 * 不會丟出錯誤。
 */
function syncEditedExpenseToLegacy_(id, record, trip, before) {
  try {
    var table = legacyTable_();
    if (!table) return "";
    if (table.error) return legacySyncFail_("修改", table.error);
    var found = locateLegacyRow_(table, id, trip, before);
    if (found.conflict) return legacySyncFail_("修改", found.conflict);
    if (found.none) return appendLegacyLinked_(table, record, trip, id, "修改");
    var plan = legacyPlan_(record, trip, table);
    if (plan.error) return legacySyncFail_("修改", plan.error);
    writeLegacyRow_(table, found.row, record, plan);
    if (found.how === "match") writeLegacyId_(table, found.row, id);
    return "";
  } catch (err) {
    return legacySyncFail_("修改", err && err.message ? err.message : String(err));
  }
}

/**
 * App 刪除一筆帳後，清除工作表1 對應那一列的資料（保留 F／I／J／K 公式，不刪整列，
 * 所以其他列的公式與第 2 列合計都不受影響）。沒有對應列時不動工作表1。
 */
function syncDeletedExpenseToLegacy_(id, before, trip) {
  try {
    var table = legacyTable_();
    if (!table) return "";
    if (table.error) return legacySyncFail_("刪除", table.error);
    var hits = legacyRowsWithId_(table, id);
    var row = 0;
    if (hits.length > 1) {
      return legacySyncFail_("刪除", "工作表1 有 " + hits.length + " 列都記著這筆帳的 id（第 " + hits.join("、") + " 列），為避免刪錯沒有清除");
    }
    if (hits.length === 1) row = hits[0];
    else if (before) {
      // 還沒連結 id 的舊資料：用刪除前的內容找唯一相符、且尚未連結的列。
      var key = appMatchKey_(before, trip);
      var sameKeyApps = key ? readExpenseRows_().filter(function (r) { return appMatchKey_(r, trip) === key; }).length : 0;
      var candidates = key ? table.rows.filter(function (entry) {
        return !entry.id && legacyRowHasData_(entry) && legacyKeysFor_(entry, table, trip).indexOf(key) !== -1;
      }) : [];
      if (candidates.length === 1 && sameKeyApps === 0) row = candidates[0].row;
      else if (candidates.length >= 1) {
        return legacySyncFail_("刪除", "工作表1 第 " + candidates.map(function (c) { return c.row; }).join("、") + " 列內容相同，無法判斷是哪一列，沒有清除");
      }
    }
    if (!row) return "";
    clearLegacyRow_(table, row);
    return "";
  } catch (err) {
    return legacySyncFail_("刪除", err && err.message ? err.message : String(err));
  }
}

function setCellFormula_(sheet, row, col, formula) {
  var cell = sheet.getRange(row, col);
  if (typeof cell.setFormula === "function") cell.setFormula(formula);
  else cell.setValue(formula);
}

function clearLegacyRow_(table, row) {
  var sheet = table.sheet;
  var width = Math.max(sheet.getLastColumn(), LEGACY_ID_COL);
  var values = sheet.getRange(row, 1, 1, width).getValues()[0];
  for (var c = 1; c <= width; c++) {
    if (LEGACY_FORMULA_COLS[c]) continue;
    var v = values[c - 1];
    if (v === "" || v == null) continue;
    if (typeof v === "string" && v.charAt(0) === "=") continue; // 任何公式都保留
    sheet.getRange(row, c).setValue("");
  }
  var f = values[5];
  if (!(typeof f === "string" && f.charAt(0) === "=")) setCellFormula_(sheet, row, 6, "=D" + row + "*E$2");
}

function legacyRowHasData_(entry) {
  if (!entry.item || entry.item === "TOTAL") return false;
  return true;
}

function legacyDateIsoForMatch_(value) {
  if (typeof value === "number" && isFinite(value) && value > 0) {
    var d = new Date(Math.round((value - 25569) * 86400000));
    return d.getUTCFullYear() + "-" + pad2_(d.getUTCMonth() + 1) + "-" + pad2_(d.getUTCDate());
  }
  return isoFromSheetValue_(value);
}

function amountKey_(value) {
  var n = num_(value);
  if (n == null || !isFinite(n)) return "";
  return String(Math.round(n * 100));
}

// App資料 一列的比對鍵：日期｜項目｜幣別｜金額｜支付者｜分攤（含自訂金額）
function appMatchKey_(row, trip) {
  var names = trip.members.map(function (m) { return m.name; });
  var share = parseShareCell_(row.shareText, names);
  var splitters = trip.members.filter(function (m) { return share.names.indexOf(m.name) !== -1; }).map(function (m) { return m.name; });
  if (!splitters.length || !row.item) return "";
  var split;
  if (share.custom) {
    split = "C:" + splitters.map(function (n) { return n + ":" + amountKey_(share.amounts[n]); }).join(",");
  } else {
    split = "E:" + splitters.join(",");
  }
  var date = legacyDateIsoForMatch_(row.spentOn);
  if (!date) return "";
  return [date, String(row.item).trim(), row.currency, amountKey_(row.amount), String(row.payerName || "").trim(), split].join("|");
}

// 工作表1 一列的比對鍵，格式與 appMatchKey_ 相同。
// 平均分攤：L–P 有金額的成員就是分攤者。
// 自訂金額：把 L–P 的台幣換回原幣（台幣直接用；日幣除以匯率），四捨五入到小數 2 位。
function legacyMatchKey_(entry, table, trip, forceCustom) {
  var row = entry.values;
  var index = table.index;
  var jpy = num_(row[index["日幣"]]);
  var fRaw = row[index["台幣"]];
  var twd = typeof fRaw === "string" && fRaw.charAt(0) === "=" ? null : num_(fRaw);
  var currency = jpy ? "JPY" : "TWD";
  var amount = jpy || twd;
  if (!amount) return "";
  var date = legacyDateIsoForMatch_(row[index["日期"]]);
  if (!date) return "";
  var shares = [];
  table.members.forEach(function (name) {
    var v = row[table.memberCols[name]];
    var n = num_(v);
    if (v === "" || v == null || !n) return;
    shares.push({ name: name, twd: n });
  });
  if (!shares.length) return "";
  var ordered = trip.members.filter(function (m) {
    return shares.some(function (s) { return s.name === m.name; });
  }).map(function (m) { return m.name; });
  var byName = {};
  shares.forEach(function (s) { byName[s.name] = s.twd; });
  var split;
  if (forceCustom) {
    if (currency === "JPY" && !(trip.rate > 0)) return "";
    split = "C:" + ordered.map(function (n) {
      var orig = currency === "JPY" ? byName[n] / trip.rate : byName[n];
      return n + ":" + String(Math.round(orig * 100));
    }).join(",");
  } else {
    split = "E:" + ordered.join(",");
  }
  var payer = String(row[index["支付者"]] == null ? "" : row[index["支付者"]]).trim();
  return [date, entry.item, currency, amountKey_(amount), payer, split].join("|");
}

function legacyKeysFor_(entry, table, trip) {
  var keys = [];
  var eq = legacyMatchKey_(entry, table, trip, false);
  var cu = legacyMatchKey_(entry, table, trip, true);
  if (eq) keys.push(eq);
  if (cu && cu !== eq) keys.push(cu);
  return keys;
}

/**
 * 一次性連結：把既有的 App資料 與工作表1 各列用 Z 欄 id 連起來。
 * 在 Apps Script 編輯器執行；不會在部署或開啟 App 時自動執行。
 *   linkSheet1Rows()      或 linkSheet1Rows(true)  → 只檢查、只回報，不寫入
 *   linkSheet1Rows(false)                          → 實際寫入 Z 欄 id
 * 只連結「日期＋項目＋金額＋支付者＋分攤」完全一致、而且兩邊都只有一筆的組合；
 * 有多筆相同或找不到的，只列出來，不猜。
 */
function linkSheet1Rows(dryRun) {
  return withLock_(function () {
    var write = dryRun === false;
    var report = { dryRun: !write, linked: [], alreadyLinked: [], ambiguous: [], unmatchedApp: [], unmatchedSheet: [], conflicts: [], written: 0 };
    var table = legacyTable_();
    if (!table) { report.error = "找不到工作表1"; return finishLinkReport_(report); }
    if (table.error) { report.error = table.error; return finishLinkReport_(report); }
    var trip = tripFromSettings_();
    var apps = readExpenseRows_();
    var appById = {};
    apps.forEach(function (a) { appById[a.id] = a; });

    var linkedApps = {};
    var idCount = {};
    table.rows.forEach(function (entry) {
      if (entry.id) idCount[entry.id] = (idCount[entry.id] || 0) + 1;
    });
    table.rows.forEach(function (entry) {
      if (!entry.id) return;
      if (idCount[entry.id] > 1) {
        report.conflicts.push("工作表1 第 " + entry.row + " 列的 id 重複出現");
        linkedApps[entry.id] = true;
        return;
      }
      if (!appById[entry.id]) {
        report.conflicts.push("工作表1 第 " + entry.row + " 列的 id 在 App資料 裡找不到（可能已在 App 刪除）");
        return;
      }
      linkedApps[entry.id] = true;
      report.alreadyLinked.push("第 " + entry.row + " 列 ↔ " + appById[entry.id].item);
    });

    var openApps = apps.filter(function (a) { return !linkedApps[a.id]; });
    var openRows = table.rows.filter(function (entry) { return !entry.id && legacyRowHasData_(entry); });

    // 以 App 的比對鍵分組
    var groups = {};
    var order = [];
    openApps.forEach(function (a) {
      var key = appMatchKey_(a, trip);
      if (!key) { report.unmatchedApp.push(appLabel_(a) + "（資料不完整）"); return; }
      if (!groups[key]) { groups[key] = { apps: [], rows: [] }; order.push(key); }
      groups[key].apps.push(a);
    });
    var rowUsed = {};
    openRows.forEach(function (entry) {
      var keys = legacyKeysFor_(entry, table, trip);
      var matchedKeys = keys.filter(function (k) { return groups[k]; });
      if (!matchedKeys.length) {
        report.unmatchedSheet.push("工作表1 第 " + entry.row + " 列「" + entry.item + "」");
        return;
      }
      matchedKeys.forEach(function (k) { groups[k].rows.push(entry); });
    });
    order.forEach(function (key) {
      var g = groups[key];
      var rows = g.rows.filter(function (entry, i) { return g.rows.indexOf(entry) === i; });
      // 同一列若同時符合另一組（例如平均分攤與自訂金額兩種解讀），不能確定，列為無法判斷。
      var shared = rows.some(function (entry) {
        return order.some(function (other) { return other !== key && groups[other].rows.indexOf(entry) !== -1; });
      });
      if (g.apps.length === 1 && rows.length === 1 && !shared) {
        var a = g.apps[0];
        report.linked.push("第 " + rows[0].row + " 列 ↔ " + appLabel_(a));
        rowUsed[rows[0].row] = true;
        if (write) {
          writeLegacyId_(table, rows[0].row, a.id);
          report.written += 1;
        }
        return;
      }
      if (rows.length === 0) {
        g.apps.forEach(function (a) { report.unmatchedApp.push(appLabel_(a)); });
        return;
      }
      rows.forEach(function (entry) { rowUsed[entry.row] = true; });
      report.ambiguous.push(
        "App " + g.apps.map(appLabel_).join("、") + " ↔ 工作表1 第 " + rows.map(function (e) { return e.row; }).join("、") + " 列（內容相同，無法一對一）"
      );
    });
    // 對到某個多筆組合的列，不算 unmatchedSheet；上面只把完全沒對到的列列入。
    return finishLinkReport_(report);
  });
}

function appLabel_(a) {
  return "「" + a.item + "」" + (a.spentOn || "") + " " + a.amount + " " + a.currency;
}

function finishLinkReport_(report) {
  var lines = [];
  lines.push(report.dryRun ? "【試跑】只檢查，沒有寫入任何資料" : "【實際執行】已寫入 " + report.written + " 個連結");
  if (report.error) lines.push("錯誤：" + report.error);
  lines.push((report.dryRun ? "可連結：" : "已連結：") + report.linked.length + " 筆");
  report.linked.forEach(function (s) { lines.push("  - " + s); });
  lines.push("原本已連結：" + report.alreadyLinked.length + " 筆");
  lines.push("無法判斷（多筆內容相同）：" + report.ambiguous.length + " 筆");
  report.ambiguous.forEach(function (s) { lines.push("  - " + s); });
  lines.push("App資料 找不到對應的工作表1 列：" + report.unmatchedApp.length + " 筆");
  report.unmatchedApp.forEach(function (s) { lines.push("  - " + s); });
  lines.push("工作表1 找不到對應的 App資料：" + report.unmatchedSheet.length + " 筆");
  report.unmatchedSheet.forEach(function (s) { lines.push("  - " + s); });
  lines.push("id 衝突：" + report.conflicts.length + " 筆");
  report.conflicts.forEach(function (s) { lines.push("  - " + s); });
  report.text = lines.join("\n");
  try { Logger.log(report.text); } catch (e) {}
  return report;
}

function syncSkip_(reason) {
  return "這筆已存進 App，但沒有同步到工作表1：" + reason;
}

// First row >= 3 right after the last row that has a value in column A or B.
function legacyNextRow_(sheet) {
  var last = sheet.getLastRow();
  if (last < 3) return 3;
  var values = sheet.getRange(1, 1, last, 2).getValues();
  var lastUsed = 2;
  for (var r = 3; r <= last; r++) {
    var a = values[r - 1][0];
    var b = values[r - 1][1];
    if ((a !== "" && a != null) || (String(b == null ? "" : b).trim() !== "")) lastUsed = r;
  }
  return lastUsed + 1;
}

function legacyDateValue_(iso) {
  var m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0);
}

function appendWarnings_(list, warning) {
  if (warning && list.indexOf(warning) === -1) list.push(warning);
}

function appendExpense_(record) {
  var now = new Date().toISOString();
  ensureSheet_(TAB_EXPENSES, EXPENSE_HEADERS).appendRow([
    record.id,
    record.spentOn,
    record.item,
    record.category,
    record.currency,
    record.amount,
    record.payerName,
    shareCellText_(record),
    record.note || "",
    record.receiptId || "",
    record.source || "手動",
    record.sourceRow || "",
    now,
    now,
  ]);
}

function saveExpenseRecord_(input) {
  var trip = tripFromSettings_();
  var clean = validateExpense_(input, trip);
  if (input.id) {
    var rowNumber = findExpenseRow_(String(input.id));
    if (!rowNumber) throw new Error("找不到這筆帳");
    var sheet = ensureSheet_(TAB_EXPENSES, EXPENSE_HEADERS);
    var existing = sheet.getRange(rowNumber, 1, 1, EXPENSE_HEADERS.length).getValues()[0];
    var before = expenseRowById_(String(input.id));
    sheet.getRange(rowNumber, 1, 1, EXPENSE_HEADERS.length).setValues([[
      existing[0],
      clean.spentOn,
      clean.item,
      clean.category,
      clean.currency,
      clean.amount,
      clean.payerName,
      shareCellText_(clean),
      clean.note,
      existing[9],
      existing[10],
      existing[11],
      existing[12],
      new Date().toISOString(),
    ]]);
    return syncEditedExpenseToLegacy_(String(input.id), clean, trip, before);
  }
  var newId = Utilities.getUuid();
  appendExpense_({
    id: newId,
    spentOn: clean.spentOn,
    item: clean.item,
    category: clean.category,
    currency: clean.currency,
    amount: clean.amount,
    payerName: clean.payerName,
    memberNames: clean.memberNames,
    splitMode: clean.splitMode,
    customShares: clean.customShares,
    note: clean.note,
    receiptId: "",
    source: "手動",
    sourceRow: "",
  });
  return syncExpenseToLegacy_(clean, trip, newId);
}

function validateExpense_(input, trip) {
  var item = String(input.item || input.category || "").trim();
  var category = String(input.category || item).trim();
  if (!item || item.length > 80 || category.length > 80) throw new Error("項目和類型請各留 1 到 80 字");
  var spentOn = String(input.spentOn || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(spentOn)) throw new Error("日期格式要是 YYYY-MM-DD");
  var currency = input.currency === "JPY" ? "JPY" : input.currency === "TWD" ? "TWD" : "";
  if (!currency) throw new Error("請選日幣或台幣");
  var amount = Number(input.amount);
  if (!isFinite(amount) || amount <= 0 || amount > 10000000) throw new Error("金額需要大於 0");
  if (currency === "JPY" && trip.rateMissing) throw new Error(RATE_MISSING_MESSAGE);
  var note = String(input.note || "").trim();
  if (note.length > 200) throw new Error("備註請在 200 字以內");
  var known = {};
  trip.members.forEach(function (member) { known[member.name] = true; });
  if (!known[input.payerName]) throw new Error("找不到支付者：" + (input.payerName || ""));
  var names = [];
  (input.memberNames || []).forEach(function (name) {
    if (!known[name]) throw new Error("找不到成員：" + name);
    if (names.indexOf(name) === -1) names.push(name);
  });
  var ordered = trip.members.filter(function (member) { return names.indexOf(member.name) !== -1; }).map(function (member) { return member.name; });
  if (!ordered.length) throw new Error("至少要有一位分攤成員");
  var custom = validateCustomSplit_(input, ordered, amount, currency);
  return {
    spentOn: spentOn,
    item: item,
    category: category,
    currency: currency,
    amount: amount,
    payerName: input.payerName,
    memberNames: ordered,
    splitMode: custom ? "custom" : "equal",
    customShares: custom ? custom.list : [],
    customMap: custom ? custom.map : null,
    note: note,
  };
}

/**
 * 自訂金額分攤 (App資料「分攤」欄):
 *   平均分攤 (舊格式): 小明、阿美
 *   自訂金額:         小明:3000、阿美:2000   (金額為該筆帳的原幣別)
 * A cell is custom only when every 「、」 part is 「名字:金額」 and the part is not itself a member name.
 */
var SHARE_COLON_ = /[:：]/;

function parseShareCell_(text, memberNames) {
  var known = {};
  (memberNames || []).forEach(function (name) { known[name] = true; });
  var tokens = String(text || "")
    .split("、")
    .map(function (token) { return token.trim(); })
    .filter(Boolean);
  var entries = tokens.map(function (token) {
    if (known[token]) return { name: token, custom: false };
    var m = token.match(/^(.*?)\s*[:：]\s*([^:：]*)$/);
    if (m && m[1].trim()) {
      var raw = m[2].trim().replace(/,/g, "");
      var value = raw === "" ? NaN : Number(raw);
      return { name: m[1].trim(), custom: true, amount: isFinite(value) ? value : null };
    }
    return { name: token, custom: false };
  });
  var allCustom = entries.length > 0 && entries.every(function (entry) { return entry.custom; });
  var names = [];
  var amounts = {};
  entries.forEach(function (entry) {
    if (names.indexOf(entry.name) === -1) names.push(entry.name);
    if (entry.custom) amounts[entry.name] = entry.amount;
  });
  return { names: names, custom: allCustom, amounts: amounts };
}

function formatShareAmount_(amount) {
  var n = Math.round(Number(amount) * 100) / 100;
  return String(n);
}

function shareCellText_(record) {
  if (record && record.splitMode === "custom" && record.customShares && record.customShares.length) {
    return record.customShares
      .map(function (share) { return share.name + ":" + formatShareAmount_(share.amount); })
      .join("、");
  }
  return (record.memberNames || []).join("、");
}

function shareCellTextForRename_(text, memberNames, keptFrom) {
  var share = parseShareCell_(text, memberNames);
  if (share.custom) {
    return share.names
      .map(function (name) {
        var amount = share.amounts[name];
        return (keptFrom[name] || name) + ":" + (amount == null ? "" : formatShareAmount_(amount));
      })
      .join("、");
  }
  return share.names
    .map(function (name) { return keptFrom[name] || name; })
    .join("、");
}

// Returns { name: amount } when the stored custom amounts are usable for these splitters, else null (→ equal split).
function customSharesFor_(share, ordered, total) {
  if (!share.custom || !ordered.length) return null;
  var map = {};
  var sum = 0;
  for (var i = 0; i < ordered.length; i++) {
    var value = share.amounts[ordered[i].name];
    if (!(typeof value === "number" && isFinite(value) && value > 0)) return null;
    map[ordered[i].name] = value;
    sum += Math.round(value * 100);
  }
  if (sum !== Math.round(Number(total) * 100)) return null;
  return map;
}

function validateCustomSplit_(input, ordered, amount, currency) {
  if (!input || input.splitMode !== "custom") return null;
  var unit = currency === "JPY" ? "日幣" : "台幣";
  ordered.forEach(function (name) {
    if (SHARE_COLON_.test(name) || name.indexOf("、") !== -1) throw new Error("成員名字含有「:」或「、」，不能使用自訂金額");
  });
  var given = {};
  var list = input.customShares;
  if (list && !Array.isArray(list) && typeof list === "object") {
    list = Object.keys(list).map(function (name) { return { name: name, amount: list[name] }; });
  }
  (list || []).forEach(function (share) {
    if (!share) return;
    var name = String(share.name || "").trim();
    if (ordered.indexOf(name) === -1) throw new Error("自訂金額裡有未勾選的分攤成員：" + name);
    given[name] = share.amount;
  });
  var sumMinor = 0;
  var out = [];
  var map = {};
  ordered.forEach(function (name) {
    var raw = given[name];
    var value = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw.trim().replace(/,/g, "")) : NaN;
    if (!isFinite(value)) throw new Error("請填寫 " + name + " 的自訂金額");
    if (value <= 0) throw new Error(name + " 的自訂金額要大於 0");
    var minor = Math.round(value * 100);
    if (Math.abs(value * 100 - minor) > 1e-6) throw new Error("自訂金額最多到小數第 2 位");
    sumMinor += minor;
    map[name] = minor / 100;
    out.push({ name: name, amount: minor / 100 });
  });
  var totalMinor = Math.round(Number(amount) * 100);
  if (sumMinor !== totalMinor) {
    var diff = Math.abs(totalMinor - sumMinor) / 100;
    throw new Error(
      "自訂金額加總 " + formatShareAmount_(sumMinor / 100) + " 和總額 " + formatShareAmount_(totalMinor / 100) +
      " 不一致（" + (sumMinor < totalMinor ? "還差 " : "超過 ") + formatShareAmount_(diff) + " " + unit + "）"
    );
  }
  return { list: out, map: map };
}

function deleteExpenseById_(id) {
  var rowNumber = findExpenseRow_(String(id || ""));
  if (!rowNumber) throw new Error("找不到這筆帳");
  var before = expenseRowById_(String(id || ""));
  var trip = tripFromSettings_();
  ensureSheet_(TAB_EXPENSES, EXPENSE_HEADERS).deleteRow(rowNumber);
  return syncDeletedExpenseToLegacy_(String(id || ""), before, trip);
}

function expenseRowById_(id) {
  var rows = readExpenseRows_();
  for (var i = 0; i < rows.length; i++) if (rows[i].id === id) return rows[i];
  return null;
}

function findExpenseRow_(id) {
  var sheet = ensureSheet_(TAB_EXPENSES, EXPENSE_HEADERS);
  var last = sheet.getLastRow();
  if (last < 2) return 0;
  var ids = sheet.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === id) return i + 2;
  return 0;
}

function appendReceiptLines_(receiptId, payload, expenseIds) {
  var sheet = ensureSheet_(TAB_RECEIPTS, RECEIPT_HEADERS);
  (payload.items || []).forEach(function (item, index) {
    sheet.appendRow([
      receiptId,
      index + 1,
      item.original || "",
      item.item || "",
      item.amount,
      payload.currency,
      (item.memberNames || []).join("、"),
      expenseIds[index] || "",
      payload.merchant || "",
      payload.spentOn || "",
    ]);
  });
}

function saveSettings_(input) {
  var name = String(input.name || "").trim();
  if (!name || name.length > 40) throw new Error("請填 1 到 40 字的行程名稱");
  var startDate = String(input.startDate || "");
  var endDate = String(input.endDate || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    throw new Error("日期格式要是 YYYY-MM-DD");
  }
  if (startDate > endDate) throw new Error("結束日要在開始日之後");
  var rate = Number(input.rate);
  if (!isFinite(rate) || rate <= 0 || rate >= 100) throw new Error("匯率要是大於 0 的數字，例如 0.210");
  var incoming = input.members || [];
  var renamed = [];
  var seen = {};
  incoming.forEach(function (member) {
    var next = String(member.name || "").trim();
    if (!next) return;
    if (next.length > 20) throw new Error("成員名字請在 20 字以內");
    if (seen[next]) throw new Error("成員名稱不能重複");
    seen[next] = true;
    renamed.push({ from: String(member.from || "").trim(), name: next });
  });
  if (!renamed.length) throw new Error("至少要有一位成員");
  if (renamed.length > 20) throw new Error("成員最多 20 人");
  var oldNames = tripFromSettings_().members.map(function (member) { return member.name; });
  var keptFrom = {};
  renamed.forEach(function (member) {
    if (member.from) keptFrom[member.from] = member.name;
  });
  var removed = oldNames.filter(function (name) { return !keptFrom[name]; });
  var rows = readExpenseRows_();
  var memberNameList = oldNames;
  rows.forEach(function (row) { row.memberNames = parseShareCell_(row.shareText, memberNameList).names; });
  renamed.forEach(function (member) {
    if (SHARE_COLON_.test(member.name)) throw new Error("成員名字不能含有「:」或「：」");
  });
  removed.forEach(function (name) {
    var used = rows.some(function (row) {
      return row.payerName === name || row.memberNames.indexOf(name) !== -1;
    });
    if (used) throw new Error(name + "還有帳，先改記到別人才能移除");
  });
  rows.forEach(function (row) {
    var payer = keptFrom[row.payerName] || row.payerName;
    var cell = shareCellTextForRename_(row.shareText, memberNameList, keptFrom);
    if (payer === row.payerName && cell === String(row.shareText || "").trim()) return;
    var sheet = ensureSheet_(TAB_EXPENSES, EXPENSE_HEADERS);
    var index = headerIndex_(sheet.getRange(1, 1, 1, EXPENSE_HEADERS.length).getValues()[0]);
    sheet.getRange(row.sheetRow, index["支付者"] + 1).setValue(payer);
    sheet.getRange(row.sheetRow, index["分攤"] + 1).setValue(cell);
  });
  writeSetting_("名稱", name);
  writeSetting_("開始", startDate);
  writeSetting_("結束", endDate);
  writeSetting_("匯率", rate);
  writeSetting_("成員", renamed.map(function (member) { return member.name; }).join("、"));
}

function buildCsv_() {
  var state = publicState_();
  var headers = ["日期", "項目", "類型", "幣別", "原幣金額", "匯率", "台幣", "支付者", "分攤", "備註"];
  var lines = [headers.join(",")];
  state.expenses.slice().reverse().forEach(function (expense) {
    lines.push([
      expense.spentOn,
      expense.item,
      expense.category,
      expense.currency === "JPY" ? "日幣" : "台幣",
      expense.amount,
      state.trip.rateText,
      expense.twdCents / 100,
      expense.payerName,
      expense.splitMode === "custom"
        ? expense.customShares.map(function (share) { return share.name + ":" + formatShareAmount_(share.amount); }).join("、")
        : expense.memberNames.join("、"),
      expense.note,
    ].map(csvCell_).join(","));
  });
  lines.push("");
  lines.push("姓名,已付台幣,應付台幣,結餘台幣");
  state.summary.balances.forEach(function (balance) {
    var sign = balance.direction === "pay" ? -1 : 1;
    lines.push([balance.name, balance.paidCents / 100, balance.owedCents / 100, (sign * Math.abs(balance.netCents)) / 100].join(","));
  });
  lines.push("");
  lines.push("誰付給誰,付給,台幣");
  state.summary.transfers.forEach(function (transfer) {
    lines.push([transfer.fromName, transfer.toName, transfer.text.replace("NT$", "")].map(csvCell_).join(","));
  });
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

function csvCell_(value) {
  var text = value == null ? "" : String(value);
  if (/[",\n\r]/.test(text)) return '"' + text.replace(/"/g, '""') + '"';
  return text;
}

function headerIndex_(headers) {
  var map = {};
  headers.forEach(function (header, index) {
    var key = String(header || "").trim();
    if (key && map[key] == null) map[key] = index;
  });
  return map;
}

function num_(value) {
  if (typeof value === "number" && isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    var parsed = Number(value.replace(/,/g, ""));
    if (isFinite(parsed)) return parsed;
  }
  return null;
}

function pad2_(value) {
  return ("0" + Number(value)).slice(-2);
}
