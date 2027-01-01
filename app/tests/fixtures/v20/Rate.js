/**
 * v0.18：台銀日圓現鈔賣出匯率（HaoRate 開放資料）的純解析函式。
 * 不讀寫試算表、不連網，方便用存下來的真實回應做測試。
 *
 * 取的是「臺灣銀行（providerId bot）、臨櫃現鈔（deliveryMethod cash、channel branch）、
 * 銀行賣給客人（sell）」的日圓價格，單位是「1 日圓 = 多少台幣」，約 0.20～0.21。
 * 注意：rates?from=TWD&to=JPY 的 rate 欄位是「1 台幣可換多少日圓」（約 4.8），不能直接用；
 * 一律改讀 sourceQuote.providerSellPrice 或 summary 的 rates.JPY.sell。
 */

var RATE_MIN_ = 0.05;
var RATE_MAX_ = 1;

function rateNumber_(value) {
  if (value == null || value === "") return null;
  var n = typeof value === "number" ? value : Number(String(value).replace(/,/g, "").trim());
  if (!isFinite(n) || n < RATE_MIN_ || n > RATE_MAX_) return null;
  return Math.round(n * 1000000) / 1000000;
}

function isBotCashBoard_(board) {
  return Boolean(board) && board.providerId === "bot" && board.deliveryMethod === "cash" &&
    (board.channel == null || board.channel === "branch") &&
    (board.priceCurrency == null || board.priceCurrency === "TWD");
}

function isBotCashQuote_(quote) {
  if (!quote || quote.providerId !== "bot") return false;
  if (quote.status != null && quote.status !== "available") return false;
  var src = quote.sourceQuote || {};
  if (src.deliveryMethod !== "cash") return false;
  if (src.channel != null && src.channel !== "branch") return false;
  if (src.subjectCurrency != null && src.subjectCurrency !== "JPY") return false;
  if (src.priceCurrency != null && src.priceCurrency !== "TWD") return false;
  var pair = [quote.fromCurrency, quote.toCurrency].sort().join("-");
  return pair === "JPY-TWD";
}

/**
 * 從 HaoRate 的 summary.json、rates、latest.json 或 GitHub 鏡像的 provider snapshot 取出
 * 台銀日圓現鈔賣出。成功回傳 { rate, publishedAt }，找不到或格式不對回傳 null。
 */
function parseBotCashSellJpy(payload) {
  var data = payload;
  if (typeof data === "string") {
    try { data = JSON.parse(data); } catch (err) { return null; }
  }
  if (!data || typeof data !== "object") return null;
  var i, rate;
  if (Array.isArray(data.boards)) {
    for (i = 0; i < data.boards.length; i++) {
      var board = data.boards[i];
      if (!isBotCashBoard_(board) || !board.rates || !board.rates.JPY) continue;
      var jpy = board.rates.JPY;
      rate = rateNumber_(jpy.sell);
      var unit = jpy.unit == null ? 1 : Number(jpy.unit);
      if (rate != null && unit > 0 && unit !== 1) rate = rateNumber_(rate / unit);
      if (rate != null) return { rate: rate, publishedAt: board.sourcePublishedAt || data.generatedAt || "" };
    }
  }
  if (Array.isArray(data.quotes)) {
    for (i = 0; i < data.quotes.length; i++) {
      var quote = data.quotes[i];
      if (!isBotCashQuote_(quote)) continue;
      rate = rateNumber_(quote.sourceQuote.providerSellPrice);
      if (rate != null) return { rate: rate, publishedAt: quote.sourceQuote.sourcePublishedAt || data.generatedAt || "" };
    }
  }
  return null;
}

/** GitHub 鏡像的 current.json：取出 manifest 的相對路徑。 */
function haoRateManifestPath_(payload) {
  var data = payload;
  if (typeof data === "string") {
    try { data = JSON.parse(data); } catch (err) { return ""; }
  }
  var path = data && data.manifest && data.manifest.path;
  return typeof path === "string" && /^releases\/[A-Za-z0-9._-]+\.json$/.test(path) ? path : "";
}

/** GitHub 鏡像的 release manifest：取出臺灣銀行 snapshot 的相對路徑。 */
function haoRateBotSnapshotPath_(payload) {
  var data = payload;
  if (typeof data === "string") {
    try { data = JSON.parse(data); } catch (err) { return ""; }
  }
  var providers = data && Array.isArray(data.providers) ? data.providers : [];
  for (var i = 0; i < providers.length; i++) {
    if (providers[i] && providers[i].providerId === "bot" && providers[i].snapshot) {
      var path = providers[i].snapshot.path;
      if (typeof path === "string" && /^objects\/[A-Za-z0-9._-]+\.json$/.test(path)) return path;
    }
  }
  return "";
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    parseBotCashSellJpy: parseBotCashSellJpy,
    haoRateManifestPath_: haoRateManifestPath_,
    haoRateBotSnapshotPath_: haoRateBotSnapshotPath_,
  };
}
