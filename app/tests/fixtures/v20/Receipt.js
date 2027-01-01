/**
 * Receipt OCR providers. Default is Gemini on the free tier.
 * Set Script Property RECEIPT_PROVIDER to "openai" to swap the implementation.
 */
var RECEIPT_PROMPT = [
  "你是收據辨識器。只輸出一個 JSON 物件，不要 markdown。",
  "讀取收據照片，抽出商店、日期、幣別、實付總額，以及每一行。",
  "每個品項都要保留原文 name，並把 nameZh 翻成繁體中文（台灣用詞）。",
  "kind 只能是 item、tax、discount、subtotal、total、payment、other。",
  "消費稅、營業稅、服務費是 tax。折扣、値引、優惠是 discount，price 用負數。",
  "小計是 subtotal。合計或總計是 total。付款、現金、信用卡、找零是 payment。",
  "品項旁的稅率記號（例如 E、T、※、軽、*）要對照收據下方的 8%對象、10%對象 等說明，換成該品項的 taxRate（0.08 或 0.1）；看不出來才填 null。",
  "日本收據常是內含稅（稅額寫在括號裡，例如 8%対象 9,573（消費税 709)），這時每行 price 照印出的金額填，不要自己加稅；括號裡的內含稅額仍以 kind tax 列出。",
  "折扣或優惠券那一行（例如 CPN、値引）照收據順序放在它所屬品項的下一行。",
  "price 與 total 是數字。currency 只能是 JPY、TWD 或 OTHER。日圓是 JPY，新台幣是 TWD。",
  "看得到西元年時 date 用 YYYY-MM-DD，否則 date 設 null，並把收據上的日期原文放進 dateText。",
  "看不清的行直接省略。",
  '{"merchant":"","date":null,"dateText":"","currency":"JPY","total":0,"items":[{"name":"","nameZh":"","price":0,"kind":"item","taxRate":null}]}',
].join("\n");

/**
 * v0.19：依旅程的當地幣別產生提示詞。JPY 旅程沿用原本的提示詞，內容完全相同。
 */
function receiptPromptFor_(trip) {
  var code = (trip && trip.currency) || "JPY";
  if (code === "JPY") return RECEIPT_PROMPT;
  var info = localCurrencyInfo(code);
  var decimals = info.decimals === 0 ? "這個幣別的金額是整數，沒有小數。" : "這個幣別的金額可以有小數，最多到小數第 2 位。";
  return RECEIPT_PROMPT.split("\n").map(function (line) {
    if (line.indexOf("price 與 total 是數字。") === 0) {
      return "price 與 total 是數字。這趟旅程的當地幣別是" + info.name + "（" + code + "）。" + decimals +
        "currency 填 " + code + "、TWD 或 OTHER：收據是" + info.name + "時填 " + code + "，新台幣是 TWD。";
    }
    if (line.indexOf('{"merchant"') === 0) return line.replace('"currency":"JPY"', '"currency":"' + code + '"');
    return line;
  }).join("\n");
}

function extractReceiptImage_(payload) {
  if (payload && payload.sample) return finishExtraction_(getSampleExtraction(), "sample");
  var base64 = String((payload && payload.base64) || "");
  var mime = String((payload && payload.mime) || "image/jpeg");
  if (!base64) throw new Error("請先選擇收據照片");
  if (base64.length > 4000000) throw new Error("照片還是太大。請裁近一點，或改拍收據的明細那一段。");
  var provider = String(PropertiesService.getScriptProperties().getProperty("RECEIPT_PROVIDER") || "gemini").toLowerCase();
  var prompt = receiptPromptFor_(tripFromSettings_());
  var text = provider === "openai" ? openAiVision_(base64, mime, prompt) : geminiVision_(base64, mime, prompt);
  var extraction = parseVisionPayload(text);
  return finishExtraction_(extraction, provider);
}

function finishExtraction_(extraction, source) {
  var trip = tripFromSettings_();
  applyReceiptDate_(extraction, trip);
  var local = trip.currency || "JPY";
  // 不是台幣的收據都當作當地幣別（模型可能仍回答 JPY）。
  if (extraction.currency !== "TWD") extraction.currency = local;
  var distributed = distributeReceipt({
    currency: extraction.currency,
    total: extraction.total,
    lines: extraction.lines,
  });
  return { source: source, extraction: extraction, distributed: distributed };
}

function applyReceiptDate_(extraction, trip) {
  if (extraction.date && extraction.date >= trip.startDate && extraction.date <= trip.endDate) return;
  var text = String(extraction.dateText || extraction.date || "");
  var match = text.match(/(\d{1,2})\s*[月/-]\s*(\d{1,2})/);
  if (!match && extraction.date && /^\d{4}-\d{2}-\d{2}$/.test(extraction.date)) {
    match = [extraction.date, extraction.date.slice(5, 7), extraction.date.slice(8, 10)];
  }
  if (!match) return;
  var inferred = inferDate(Number(match[1]), Number(match[2]), trip.startDate, trip.endDate);
  if (inferred.ok) extraction.date = inferred.iso;
}

function geminiVision_(base64, mime, prompt) {
  var props = PropertiesService.getScriptProperties();
  var key = String(props.getProperty("GEMINI_API_KEY") || "").trim();
  if (!key) {
    throw new Error("尚未設定 GEMINI_API_KEY。到 Google AI Studio 建立免費金鑰，貼到指令碼內容的「指令碼屬性」。範例收據仍可先試。");
  }
  var model = String(props.getProperty("GEMINI_MODEL") || "gemini-3.5-flash-lite").trim();
  var url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent";
  var response = UrlFetchApp.fetch(url, {
    method: "post",
    contentType: "application/json",
    headers: { "x-goog-api-key": key },
    muteHttpExceptions: true,
    payload: JSON.stringify({
      contents: [{
        parts: [
          { text: prompt || RECEIPT_PROMPT },
          { inlineData: { mimeType: mime || "image/jpeg", data: base64 } },
        ],
      }],
      generationConfig: { temperature: 0, responseMimeType: "application/json" },
    }),
  });
  var code = response.getResponseCode();
  var body = response.getContentText();
  if (code < 200 || code >= 300) {
    if (code === 400 || code === 404) {
      throw new Error("視覺模型「" + model + "」無法使用。請到 AI Studio 確認免費模型名稱，並把指令碼屬性 GEMINI_MODEL 改成那個名稱。");
    }
    if (code === 401 || code === 403) throw new Error("GEMINI_API_KEY 無效，或這個金鑰沒有權限。");
    if (code === 429) throw new Error("免費額度這會兒用完了，請稍後再試。");
    throw new Error("收據沒讀成功（" + code + "）");
  }
  var parsed = JSON.parse(body);
  var parts = (((parsed.candidates || [])[0] || {}).content || {}).parts || [];
  var text = parts.map(function (part) { return part.text || ""; }).join("\n");
  if (!text) throw new Error("視覺模型沒有回傳內容");
  return text;
}

function openAiVision_(base64, mime, prompt) {
  var props = PropertiesService.getScriptProperties();
  var key = String(props.getProperty("OPENAI_API_KEY") || "").trim();
  if (!key) throw new Error("RECEIPT_PROVIDER 是 openai，但尚未設定 OPENAI_API_KEY。");
  var base = String(props.getProperty("OPENAI_BASE_URL") || "https://api.openai.com/v1").replace(/\/$/, "");
  var model = String(props.getProperty("OPENAI_VISION_MODEL") || "gpt-4o-mini").trim();
  var response = UrlFetchApp.fetch(base + "/chat/completions", {
    method: "post",
    contentType: "application/json",
    headers: { Authorization: "Bearer " + key },
    muteHttpExceptions: true,
    payload: JSON.stringify({
      model: model,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: prompt || RECEIPT_PROMPT },
        {
          role: "user",
          content: [
            { type: "text", text: "請讀取這張收據，只輸出 JSON。" },
            { type: "image_url", image_url: { url: "data:" + (mime || "image/jpeg") + ";base64," + base64 } },
          ],
        },
      ],
    }),
  });
  var code = response.getResponseCode();
  if (code < 200 || code >= 300) {
    if (code === 401 || code === 403) throw new Error("OPENAI_API_KEY 無效。");
    if (code === 429) throw new Error("模型這會兒太忙，請稍後再試。");
    throw new Error("收據沒讀成功（" + code + "）");
  }
  var parsed = JSON.parse(response.getContentText());
  var text = (((parsed.choices || [])[0] || {}).message || {}).content || "";
  if (!text) throw new Error("視覺模型沒有回傳內容");
  return text;
}
