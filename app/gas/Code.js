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
    var names = trip.members
      .filter(function (member) { return value.memberIds.indexOf(member.id) !== -1; })
      .map(function (member) { return member.name; });
    var twdCents = toTwdCents(value.amount, value.currency, trip.rate);
    var each = names.length ? Math.round(twdCents / names.length) : 0;
    return {
      ok: true,
      spentOn: value.spentOn,
      inRange: value.inRange,
      category: value.category,
      payerName: value.payerName,
      names: names,
      note: value.note,
      amountText: value.currency === "JPY" ? "¥" + formatPlain_(value.amount) : formatTwdFromCents(Math.round(value.amount * 100)),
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
      appendExpense_({
        id: expenseId,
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
    saveSettings_(input || {});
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
