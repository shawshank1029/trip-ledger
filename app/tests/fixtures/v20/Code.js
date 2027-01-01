// v0.18：伺服器端版號（意見回饋會記錄）。要和 App.html 的 APP_VERSION 一致。
var APP_VERSION = "Beta v0.20";

/** Web app entry points. The browser calls these with google.script.run. */

function doGet() {
  var template = HtmlService.createTemplateFromFile("Index");
  var url = "";
  try {
    url = ScriptApp.getService().getUrl() || "";
  } catch (err) {
    url = "";
  }
  template.webAppUrl = url;
  return template
    .evaluate()
    .setTitle("旅帳")
    .addMetaTag("viewport", "width=device-width, initial-scale=1")
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

function getState() {
  return withLock_(function () {
    ensureSetup_();
    return pack_("");
  });
}

function previewCommand(text) {
  return withLock_(function () {
    ensureSetup_();
    var trip = tripFromSettings_();
    var interpreted = interpretCommand(text, trip.members, trip);
    if (!interpreted.ok) return { ok: false, error: interpreted.error };
    var value = interpreted.value;
    if (value.currency !== "TWD") value.currency = trip.currency || "JPY";
    var names = trip.members
      .filter(function (member) { return value.memberIds.indexOf(member.id) !== -1; })
      .map(function (member) { return member.name; });
    // v0.18：預覽也用該日期的當日匯率（預覽不連網抓匯率）。
    var previewRate = resolveEntryRate_(value.spentOn, value.currency, trip, false);
    var rateUsed = previewRate.own ? previewRate.rate : trip.rate;
    var twdCents = toTwdCents(value.amount, value.currency, rateUsed);
    var each = names.length ? Math.round(twdCents / names.length) : 0;
    return {
      ok: true,
      spentOn: value.spentOn,
      inRange: value.inRange,
      category: value.category,
      payerName: value.payerName,
      names: names,
      note: value.note,
      amountText: value.currency !== "TWD" ? (trip.currencySymbol || "¥") + formatPlain_(value.amount) : formatTwdFromCents(Math.round(value.amount * 100)),
      twdText: formatTwdFromCents(twdCents),
      eachText: formatTwdFromCents(each),
    };
  });
}

function addCommand(text) {
  return withLock_(function () {
    ensureSetup_();
    var trip = tripFromSettings_();
    var interpreted = interpretCommand(text, trip.members, trip);
    if (!interpreted.ok) throw new Error(interpreted.error);
    var value = interpreted.value;
    if (value.currency !== "TWD") value.currency = trip.currency || "JPY";
    var names = trip.members
      .filter(function (member) { return value.memberIds.indexOf(member.id) !== -1; })
      .map(function (member) { return member.name; });
    var warning = saveExpenseRecord_({
      spentOn: value.spentOn,
      item: value.category,
      category: value.category,
      amount: value.amount,
      currency: value.currency,
      payerName: value.payerName,
      memberNames: names,
      note: value.note || "",
    });
    return pack_(value.inRange ? "已記下這一筆" : "已記下。這個日期不在行程期間", warning);
  });
}

function saveExpense(input) {
  return withLock_(function () {
    ensureSetup_();
    var warning = saveExpenseRecord_(input || {});
    return pack_("已儲存", warning);
  });
}

function deleteExpense(id) {
  return withLock_(function () {
    ensureSetup_();
    var warning = deleteExpenseById_(id);
    return pack_("已刪除", warning);
  });
}

// v0.17：刪除整張收據。每一項都沿用 deleteExpenseById_，同步清除「工作表1」。
// input = { receiptId, ids }；ids 是使用者確認時看到的品項，不會刪到確認後才出現的其他帳目。
function deleteReceiptExpenses(input) {
  return withLock_(function () {
    ensureSetup_();
    input = input || {};
    var receiptId = String(input.receiptId == null ? "" : input.receiptId).trim();
    if (!receiptId) throw new Error("找不到這張收據");
    var rows = readExpenseRows_();
    var byId = Object.create(null);
    rows.forEach(function (row) { byId[row.id] = row; });
    var ids = [];
    if (Array.isArray(input.ids)) {
      input.ids.forEach(function (id) {
        id = String(id || "");
        if (id && ids.indexOf(id) === -1) ids.push(id);
      });
    } else {
      rows.forEach(function (row) {
        if (String(row.receiptId || "").trim() === receiptId) ids.push(row.id);
      });
    }
    if (!ids.length) throw new Error("這張收據已經沒有品項");

    var deleted = [], failed = [], syncFailed = [];
    ids.forEach(function (id) {
      var row = byId[id];
      if (!row || String(row.receiptId || "").trim() !== receiptId) {
        failed.push({ id: id, item: row ? row.item : id, error: row ? "這筆不屬於這張收據" : "找不到這筆帳" });
        return;
      }
      try {
        var warning = deleteExpenseById_(id);
        deleted.push(id);
        if (warning) syncFailed.push({ id: id, item: row.item, error: warning });
      } catch (err) {
        var message = err && err.message ? err.message : String(err);
        var removed = false;
        try { removed = !findExpenseRow_(id); } catch (ignored) {}
        if (removed) {
          deleted.push(id);
          syncFailed.push({ id: id, item: row.item, error: legacySyncFail_("刪除", message) });
        } else {
          failed.push({ id: id, item: row.item, error: message });
        }
      }
    });

    // 確認之後別人才出現在同一張收據的品項不會被刪除，列出來讓使用者知道。
    readExpenseRows_().forEach(function (row) {
      if (String(row.receiptId || "").trim() === receiptId && ids.indexOf(row.id) === -1) {
        failed.push({ id: row.id, item: row.item, error: "確認刪除後才出現的品項，未刪除" });
      }
    });

    var warnings = [];
    if (syncFailed.length) {
      warnings.push("以下品項沒有同步到工作表1：" + syncFailed.map(function (f) {
        return f.item + "（" + f.error + "）";
      }).join("、"));
    }
    var result = pack_("已刪除這張收據的 " + deleted.length + " 個品項", warnings.join("；"));
    result.receiptDelete = { deleted: deleted, failed: failed, syncFailed: syncFailed };
    return result;
  });
}

function extractReceipt(payload) {
  return withLock_(function () {
    ensureSetup_();
    return extractReceiptImage_(payload || {});
  });
}

function confirmReceipt(payload) {
  return withLock_(function () {
    ensureSetup_();
    var trip = tripFromSettings_();
    var items = (payload && payload.items) || [];
    if (!items.length) throw new Error("至少要留下一個品項");
    var receiptId = Utilities.getUuid();
    var expenseIds = [];
    var warnings = [];
    var receiptRate = null; // v0.18：同一張收據的品項共用同一個匯率，只決定一次
    items.forEach(function (item) {
      var expenseId = Utilities.getUuid();
      expenseIds.push(expenseId);
      var clean = validateExpense_({
        spentOn: payload.spentOn,
        item: String(item.item || "").slice(0, 80),
        category: String(payload.category || "餐飲").slice(0, 80),
        amount: item.amount,
        currency: payload.currency,
        payerName: payload.payerName,
        memberNames: item.memberNames,
        note: [payload.merchant || "", item.original && item.original !== item.item ? item.original : ""]
          .filter(Boolean)
          .join(" · ")
          .slice(0, 200),
      }, trip);
      if (receiptRate == null) receiptRate = rateForNew_(clean, trip);
      clean.rate = receiptRate;
      assertRateResolved_(clean, trip);
      appendExpense_({
        id: expenseId,
        rate: clean.rate,
        spentOn: clean.spentOn,
        item: clean.item,
        category: clean.category,
        currency: clean.currency,
        amount: clean.amount,
        payerName: clean.payerName,
        memberNames: clean.memberNames,
        note: clean.note,
        receiptId: receiptId,
        source: "收據",
        sourceRow: "",
      });
      appendWarnings_(warnings, syncExpenseToLegacy_(clean, trip, expenseId));
    });
    appendReceiptLines_(receiptId, payload, expenseIds);
    return pack_("收據已入帳", warnings.join("；"));
  });
}

function saveSettings(input) {
  return withLock_(function () {
    ensureSetup_();
    var saved = saveSettings_(input || {});
    if (saved && saved.warning) return pack_("已儲存設定", saved.warning);
    if (saved && saved.notice) return pack_(saved.notice);
    return pack_("已儲存設定");
  });
}

function exportCsv() {
  return withLock_(function () {
    ensureSetup_();
    return buildCsv_();
  });
}

function pack_(notice, warning) {
  var state = publicState_();
  var text = notice || "";
  if (warning) text = text ? text + "。" + warning : warning;
  return { state: state, notice: text, warning: warning || "" };
}

function formatPlain_(amount) {
  var fixed = Number(amount).toFixed(amount % 1 ? 2 : 0);
  var parts = fixed.split(".");
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return parts.join(".");
}

// v0.18：設定頁「立即更新匯率」。
function updateDailyRateNow() {
  return updateDailyRate();
}
