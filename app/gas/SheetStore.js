/**
 * Sheet IO. Reads 工作表1 once, then only writes 設定 / App資料 / 收據明細.
 *
 * 工作表1 columns (row 1), left as the owner's formula sheet:
 * A 日期, B 項目, C 類型/活動, D 日幣, E 匯率 (value lives on E2),
 * F 台幣, G 備註, H 平分人數, I 平分參考(JPY), J 平分參考(TWD),
 * K 檢查, then the first name block (小明…小靜) is each person's share,
 * R 支付者. A second name block after 支付者 is the balance formulas.
 * This file never calls setValue on that sheet.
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


/**
 * Sync one newly saved expense to 「工作表1」 as a plain-value row.
 * Never throws: returns "" on success or when the sheet is absent, otherwise a warning.
 * Only A, B, C, D (JPY), F (TWD), G, H, the member share columns and R are written.
 */
function syncExpenseToLegacy_(record, trip) {
  try {
    var sheet = spreadsheet_().getSheetByName(LEGACY_TAB);
    if (!sheet) return "";
    var lastCol = Math.max(sheet.getLastColumn(), 1);
    var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (cell) {
      return String(cell || "").trim();
    });
    var index = headerIndex_(headers);
    var payerCol = index["支付者"];
    if (payerCol == null) return syncSkip_("工作表1 找不到「支付者」欄");
    var memberCols = {};
    for (var c = 0; c < payerCol; c++) {
      if (!headers[c] || LEGACY_LABELS[headers[c]]) continue;
      if (memberCols[headers[c]] == null) memberCols[headers[c]] = c;
    }
    var payerName = String(record.payerName || "").trim();
    var headerNames = Object.keys(memberCols);
    if (headerNames.indexOf(payerName) === -1) {
      return syncSkip_("支付者「" + payerName + "」和工作表1 第 1 列的成員名字不一致");
    }
    var splitters = trip.members
      .filter(function (member) { return record.memberNames.indexOf(member.name) !== -1; })
      .map(function (member) { return member.name; });
    if (!splitters.length) return syncSkip_("沒有分攤成員");
    for (var k = 0; k < splitters.length; k++) {
      if (memberCols[splitters[k]] == null) return syncSkip_("分攤成員「" + splitters[k] + "」不在工作表1 第 1 列");
    }
    var currency = record.currency === "JPY" ? "JPY" : "TWD";
    if (currency === "JPY" && trip.rateMissing) return syncSkip_(RATE_MISSING_MESSAGE);
    var twdCents = toTwdCents(record.amount, currency, trip.rate);
    var splitterObjs = splitters.map(function (name) { return { name: name }; });
    var parts = record.splitMode === "custom" && record.customMap
      ? splitCustomToTwdCents(twdCents, splitterObjs, payerName, record.customMap, currency, trip.rate)
      : splitEqualWithRemainder(twdCents, splitterObjs, payerName);
    var target = legacyNextRow_(sheet);
    if (target > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), target - sheet.getMaxRows());
    sheet.getRange(target, 1).setValue(legacyDateValue_(record.spentOn));
    sheet.getRange(target, 2).setValue(String(record.item || ""));
    sheet.getRange(target, 3).setValue(String(record.category || ""));
    if (currency === "JPY") sheet.getRange(target, 4).setValue(Number(record.amount));
    else sheet.getRange(target, 6).setValue(Number(record.amount));
    if (record.note) sheet.getRange(target, 7).setValue(String(record.note));
    sheet.getRange(target, 8).setValue(splitters.length);
    splitters.forEach(function (name, i) {
      sheet.getRange(target, memberCols[name] + 1).setValue(Math.round(parts[i]) / 100);
    });
    sheet.getRange(target, payerCol + 1).setValue(payerName);
    return "";
  } catch (err) {
    return syncSkip_(err && err.message ? err.message : String(err));
  }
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
    return "";
  }
  appendExpense_({
    id: Utilities.getUuid(),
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
  return syncExpenseToLegacy_(clean, trip);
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
  ensureSheet_(TAB_EXPENSES, EXPENSE_HEADERS).deleteRow(rowNumber);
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
